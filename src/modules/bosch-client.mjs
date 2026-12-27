import fs from 'node:fs/promises';
import tls from 'node:tls';
import https from 'node:https';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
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
function connect(host,port,client,done){
  const socket=tls.connect({host,port,rejectUnauthorized:false,cert:client?.cert,key:client?.key});
  const closed=()=>fail(Error('TLS closed'));
  const fail=err=>{socket.off('close',closed);socket.destroy();done(err)};
  socket.once('close',closed);
  socket.once('error',fail);
  socket.setTimeout(5000,()=>socket.destroy(Error('TLS timeout')));
  socket.once('secureConnect',()=>{
    socket.off('error',fail);
    socket.off('close',closed);
    const pin=socket.getPeerCertificate().fingerprint256;
    if(!pin||client&&pin!==client.pins[port])return fail(new BoschError('Controller-Zertifikat geändert. IP und Zertifikat prüfen.'));
    done(null,socket,pin);
  });
}
export async function inspect(host){
  file(host);
  const pairs=await Promise.all([8443,8444].map(port=>new Promise((resolve,reject)=>{
    connect(host,port,null,(err,socket,pin)=>{
      if(err)return reject(err);
      socket.destroy();
      resolve([port,pin]);
    });
  })));
  return Object.fromEntries(pairs);
}

export function request(host,client,resource,body,password){
  const port=password?8443:8444;
  const agent=new https.Agent({keepAlive:false});
  agent.createConnection=(_,cb)=>connect(host,port,client,cb);
  return new Promise((resolve,reject)=>{
    const headers={'Content-Type':'application/json'};
    if(password)headers.Systempassword=Buffer.from(password).toString('base64');
    else headers['api-version']='3.2';
    const req=https.request({host,port,agent,path:'/smarthome/'+resource,headers,
      method:password?'POST':body?'PUT':'GET',signal:AbortSignal.timeout(10000)},res=>{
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
        if(body)return resolve();
        try{resolve(JSON.parse(Buffer.concat(chunks).toString()))}catch{reject(Error('JSON'))}
      });
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  }).finally(()=>agent.destroy());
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
  if(!client)throw new BoschError('Controller zuerst koppeln.');
  const get=resource=>request(host,client,resource);
  const [devices,services,rooms]=await Promise.all([get('devices'),get('services'),get('rooms').catch(()=>[])]);
  if(!Array.isArray(devices)||!Array.isArray(services))throw Error('Bosch response');
  return {devices,services,rooms:Array.isArray(rooms)?rooms:[],client};
}
