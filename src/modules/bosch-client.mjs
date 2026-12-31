import fs from 'node:fs/promises';
import tls from 'node:tls';
import https from 'node:https';
import path from 'node:path';
import {randomBytes,X509Certificate} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {atomic,dir,localIp,read} from '../storage.mjs';

export class BoschError extends Error {}
function file(host){
  if(!localIp(host))throw new BoschError('Private IPv4-Adresse des Controllers eingeben.');
  return path.join(dir,'bosch-'+host+'.json');
}
export function credentials(host){
  try{return read(file(host))}catch(e){if(e.code==='ENOENT')return null;throw e}
}

export async function identity(){
  const id='oss_vhih_manager_'+randomBytes(8).toString('hex');
  const temp=await fs.mkdtemp(path.join(dir,'.bosch-'));
  const privateFile=path.join(temp,'private.pem');
  try{
    const {stdout:cert}=await promisify(execFile)('openssl',['req','-x509','-nodes','-days','3650',
      '-newkey','rsa:2048','-sha256','-keyout',privateFile,'-subj','/CN='+id],{timeout:15000});
    return {id,key:await fs.readFile(privateFile,'utf8'),cert};
  }finally{await fs.rm(temp,{recursive:true,force:true})}
}

// No HTTP headers may leave the socket until the approved certificate matches.
function connect(host,port,client,done,observe=false){
  const socket=tls.connect({host,port,rejectUnauthorized:false,cert:client?.cert,key:client?.key});
  const closed=()=>fail(Object.assign(Error(),{code:'TLS_CLOSED'}));
  const fail=err=>{socket.off('close',closed);socket.destroy();done(err)};
  socket.once('close',closed);
  socket.once('error',fail);
  socket.setTimeout(10000,()=>socket.destroy(Object.assign(Error(),{code:'ETIMEDOUT'})));
  socket.once('secureConnect',()=>{
    socket.off('error',fail);
    socket.off('close',closed);
    const pin=socket.getPeerCertificate().fingerprint256;
    if(!pin||!observe&&pin!==client.pins[port])return fail(new BoschError('Controller-Zertifikat geändert. IP und Zertifikat prüfen.'));
    done(null,socket,pin);
  });
}
function connectionError(port,err){
  if(err instanceof BoschError)return err;
  const hints=new Map([
    ['ECONNREFUSED','Verbindung abgelehnt'],
    ['EHOSTUNREACH','Controller vom Container aus nicht erreichbar'],
    ['ENETUNREACH','Keine Netzwerkroute vom Container'],
    ['ETIMEDOUT','Zeitüberschreitung'],
    ['ABORT_ERR','Zeitüberschreitung'],
    ['ECONNRESET','Verbindung zurückgesetzt'],
    ['TLS_CLOSED','TLS-Verbindung vorzeitig geschlossen'],
    ['EACCES','Zugriff verweigert'],
    ['ENOENT','OpenSSL fehlt im Container']
  ]);
  const code=/^[A-Z][A-Z_0-9]{1,70}$/.test(err.code)?err.code:'TLS';
  return new BoschError('Bosch · TCP '+port+' · '+(hints.get(code)||'TLS-Verbindung fehlgeschlagen')+' ('+code+')'+
    (port===8443?' · Kopplungsmodus vor der Prüfung aktivieren.':''));
}

// Some controllers send the server certificate before rejecting a handshake
// without a registered client. Inspect only the leaf, never send HTTP here.
export function observeCertificate(host,port){
  return new Promise((resolve,reject)=>{
    const child=execFile('openssl',['s_client','-showcerts','-connect',host+':'+port],
      {timeout:8000,maxBuffer:262144},(err,stdout)=>{
        const leaf=stdout.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0];
        if(!leaf)return reject(err||Error('TLS'));
        try{resolve(new X509Certificate(leaf).fingerprint256)}catch(e){reject(e)}
      });
    child.stdin?.on('error',()=>{});
    child.stdin?.end();
  });
}
export async function inspect(host,port,client){
  file(host);
  if(![8443,8444].includes(port))throw new BoschError('Ungültiger Bosch-Port.');
  try{
    return await new Promise((resolve,reject)=>{
      connect(host,port,client,(err,socket,pin)=>{
        if(err)return reject(err);
        socket.destroy();
        resolve(pin);
      },true);
    });
  }catch(err){
    if(!['ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','ETIMEDOUT','EACCES'].includes(err.code)){
      try{return await observeCertificate(host,port)}
      catch(fallback){if(fallback.code==='ENOENT')throw connectionError(port,fallback)}
    }
    throw connectionError(port,err);
  }
}
export function approveApi(host,id,pin){
  const client=credentials(host);
  if(!client||client.id!==id||client.pins[8444])throw new BoschError('Kopplung geändert. Controller erneut prüfen.');
  client.pins[8444]=pin;
  atomic(file(host),JSON.stringify(client));
}

export function request(host,client,resource,body,password,signal){
  const rpc=resource===null;
  const timeout=rpc&&body[0].method==="RE/longPoll"?35000:10000;
  const port=password?8443:8444;
  const agent=new https.Agent({keepAlive:false});
  agent.createConnection=(_,cb)=>connect(host,port,client,(error,socket)=>{
    if(socket)socket.setTimeout(timeout);
    cb(error,socket);
  });
  return new Promise((resolve,reject)=>{
    const headers={'Content-Type':'application/json'};
    if(password)headers.Systempassword=Buffer.from(password).toString('base64');
    else headers['api-version']='3.2';
    const req=https.request({host,port,agent,path:rpc?'/remote/json-rpc':'/smarthome/'+resource,headers,
      method:password||rpc?'POST':body?'PUT':'GET',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout)},res=>{
      const chunks=[];
      let size=0;
      res.on('error',reject);
      res.on('data',chunk=>{
        if((size+=chunk.length)>8388608)res.destroy(Error('Response limit'));
        else chunks.push(chunk);
      });
      res.on('end',()=>{
        if(res.statusCode<200||res.statusCode>=300)return reject(new BoschError('Bosch HTTP '+res.statusCode+
          (password?' · Taste und Systempasswort prüfen.':' · Kopplung und Zugriffsrechte prüfen.')));
        if(body&&!rpc)return resolve();
        try{resolve(JSON.parse(Buffer.concat(chunks).toString()))}catch{reject(new BoschError('Bosch · TCP 8444 · Ungültige JSON-Antwort.'))}
      });
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  }).catch(err=>{throw connectionError(port,err)}).finally(()=>agent.destroy());
}
export async function pair(host,pins,password){
  if(typeof password!=='string'||!password||password.length>512)throw new BoschError('Systempasswort eingeben.');
  const client={...await identity(),pins};
  const certificate=client.cert.replace(/[\r\n]/g,'').replace('BEGIN CERTIFICATE-----','BEGIN CERTIFICATE-----\r')
    .replace('-----END','\r-----END');
  await request(host,{pins},'clients',{'@type':'client',id:client.id,name:client.id,
    primaryRole:'ROLE_RESTRICTED_CLIENT',certificate},password);
  atomic(file(host),JSON.stringify(client));
}
export async function snapshot(host){
  const client=credentials(host);
  if(!client?.pins[8444])throw new BoschError('Controller koppeln und Zertifikat für TCP 8444 bestätigen.');
  const get=resource=>request(host,client,resource);
  const [devices,services,rooms]=await Promise.all([get('devices'),get('services'),get('rooms').catch(()=>[])]);
  if(!Array.isArray(devices)||!Array.isArray(services))throw new BoschError('Bosch · TCP 8444 · Keine Geräte- oder Dienstliste erhalten.');
  return {devices,services,rooms:Array.isArray(rooms)?rooms:[],client};
}
