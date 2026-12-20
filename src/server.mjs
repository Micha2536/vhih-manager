import {publicModules,changeDevice,runnable,paired} from './catalog.mjs';
import http from 'node:http';
import fs from 'node:fs';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {init,save,read,stateFile,equal,localIp} from './storage.mjs';
import {pair} from './modules/hue/pair.mjs';

import {checkHomeePorts} from './ports.mjs';

import {withdraw} from './outputs/mqtt.mjs';
const {config,creds,identity}=init();
const port=Number(process.env.PANEL_PORT||8100);
let child, wanted=runnable(config), busy=false, seq=0, retry;
const waiting=new Map();
const files={'/hue':'text/html','/manager.js':'text/javascript','/manager.css':'text/css','/':'text/html','/panel.js':'text/javascript','/monitor.js':'text/javascript',
  '/panel.css':'text/css','/monitor.css':'text/css','/bridge.svg':'image/svg+xml'};
const basic='Basic '+Buffer.from('admin:'+creds.admin).toString('base64');

function start(){
  if(child||!runnable(config))return;
  clearTimeout(retry);
  wanted=true;
  const proc=fork(new URL('./worker.mjs',import.meta.url),[],{execArgv:[]});
  child=proc;
  proc.on('message',({id,data})=>waiting.get(id)?.(data));
  proc.on('error',err=>console.error('Bridge-Prozess',err.code));
  proc.on('exit',()=>{
    child=null;
    for(const finish of waiting.values())finish(null);
    if(wanted)retry=setTimeout(start,10000);
  });
}
async function stop(){
  wanted=false;
  clearTimeout(retry);
  if(!child)return;
  const proc=child;
  const exited=once(proc,'exit');
  proc.kill();
  const timeout=setTimeout(()=>proc.kill('SIGKILL'),4000);
  try{await exited}finally{clearTimeout(timeout)}
}
function workerRequest(view,command){
  if(!child?.connected||waiting.size>=32)return Promise.resolve(null);
  return new Promise(resolve=>{
    const id=++seq;
    const finish=data=>{clearTimeout(timer);waiting.delete(id);resolve(data)};
    const timer=setTimeout(()=>finish(null),command?15000:3000);
    waiting.set(id,finish);
    child.send({id,view,command},err=>{if(err)finish(null)});
  });
}
function publicConfig(){
  return {output:config.output||{mode:"hih"},ip:config.ip,paired:paired(config),canStart:runnable(config),...publicModules(config),zone:config.zone,
    abfrageintervall:config.abfrageintervall,state:child?'active':wanted?'activating':'inactive'};
}
async function api(req,res){
  const json=(data,status=200)=>{
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify(data));
  };
  const error=(message,status=400)=>json({error:message},status);
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
  if(req.url==='/health')return json({ok:true});
  if(!equal(req.headers.authorization||'',basic)){
    res.setHeader('WWW-Authenticate','Basic realm="vHiH Manager"');
    return error('Anmeldung erforderlich',401);
  }
  const url=new URL(req.url,'http://localhost');
  const path=url.pathname;
  if(req.method==='GET' && Object.hasOwn(files,path)){
    const asset=path==='/'||path==='/hue'?'/hue.html':path;
    const body=fs.readFileSync(new URL('../web'+asset,import.meta.url));
    res.writeHead(200,{'Content-Type':files[path]+'; charset=utf-8'});
    return res.end(body);
  }
  if(req.method==='GET' && path==='/api/config')return json(publicConfig());
  if(req.headers['x-hue-panel']!=='1'||(req.headers['sec-fetch-site']||'same-origin')!=='same-origin')
    return error('Anfrage abgelehnt',403);
  if(req.method==='GET' && path==='/api/monitor'){
    const view=url.searchParams.get('view');
    if(view==='backup' && fs.existsSync(stateFile))return json(read(stateFile));
    if(!['status','devices','events'].includes(view))return error('Ansicht fehlt',404);
    const data=await workerRequest(view);
    if(data)return json(data);
    return error('Dienst nicht bereit',503);
  }
  if(req.method!=='POST'||!['/api/config','/api/control','/api/modules','/api/output'].includes(path))return error('Unbekannter Pfad',404);
  if(!req.headers['content-type']?.startsWith('application/json'))return error('JSON erwartet',415);
  if(busy)return error('Aktion läuft bereits',409);
  let raw='';
  req.setEncoding('utf8');
  for await(const part of req){raw+=part;if(raw.length>32768)return error('Anfrage zu groß',413)}
  let input;
  try{input=JSON.parse(raw)}catch{return error('Ungültiges JSON')}
  if(busy)return error('Aktion läuft bereits',409);
  if(path==='/api/control'){
    const {nodeId,rid,type,value}=input||{};
    if(!Number.isSafeInteger(nodeId)||typeof rid!=='string'||!rid||![1,2,23,42].includes(type)||!Number.isInteger(value))
      return error('Ungültiger Gerätebefehl');
    const result=await workerRequest('control',{nodeId,rid,type,value});
    if(!result)return error('Keine Antwort vom Bridge-Dienst.',503);
    return result.ok?json({ok:true}):error(result.error,result.status);
  }
  busy=true;
  try {
    if(path==='/api/output'){
      if(input?.revision!==(config.revision||0))return error('Einstellungen wurden geändert. Bitte neu laden.',409);
      const {mode,host,port,ids,write}=input;
      if(!['mqtt','local','hih'].includes(mode))return error('Unbekannter Verbindungsweg');
      const old=config.output||{mode:'hih'};
      if(mode==='hih'&&old.mode!=='hih'){
        try{await checkHomeePorts()}catch{return error('homee-Ports sind belegt. Eigene LAN-IP verwenden.',409)}
      }
      if(mode==='mqtt'){
        if(!localIp(host)||!Number.isInteger(port)||port<1||port>65535)return error('Lokale Broker-IP und Port prüfen.');
        if(!Array.isArray(ids)||!ids.length||!Array.isArray(write)||ids.some(id=>!Number.isSafeInteger(id))||
            new Set(ids).size!==ids.length||write.some(id=>!ids.includes(id)))return error('Mindestens ein kompatibles Gerät auswählen.');
        const snapshot=await workerRequest('devices');
        if(!snapshot?.ready||ids.some(id=>!snapshot.devices.some(d=>d.id===id&&d.mqtt&&
          (!write.includes(id)||d.controls?.[1]||old.write?.includes(id)))))
          return error('Gerät oder Schaltfunktion nicht verfügbar. Bitte Liste aktualisieren.',409);
      }
      const output=mode==='mqtt'?{mode,host,port,ids,write}:{mode};
      const next={...config,output,revision:input.revision+1};
      const wasRunning=wanted;
      await stop();
      try{
        if(old.mode==='mqtt'){
          const same=mode==='mqtt'&&host===old.host&&port===old.port;
          await withdraw(old,identity.uid,old.ids.filter(id=>!same||!ids.includes(id)));
        }
        save(next);
      }catch{
        if(wasRunning)start();
        return error('Umstellung fehlgeschlagen. Bisherigen MQTT-Broker und Schreibrechte prüfen.',502);
      }
      Object.assign(config,next);
      if(runnable(config))start();
      return json(publicConfig());
    }
    if(path==='/api/modules'){
      if(input?.action==='toggle'&&config.output?.ids?.includes(input.id)&&!input.enabled)
        return error('Gerät zuerst in der MQTT-Auswahl abwählen.',409);
      if(input?.revision!==(config.revision||0))return error('Liste wurde geändert. Bitte neu laden.',409);
      let updated;
      try{updated=changeDevice(config,input)}catch(e){return error(e.message)}
      save(updated);
      Object.assign(config,updated);
      await stop();
      if(runnable(config))start();
      return json(publicConfig());
    }
    const {action,field,value,previous}=input||{};
    const next={...config,revision:(config.revision||0)+1};
    if(action==='save'){
      if(!['ip','zone','abfrageintervall'].includes(field))return error('Ungültiges Feld');
      if(config[field]!==previous)return error('Einstellung wurde bereits geändert. Bitte neu laden.',409);
      if(field==='ip'?!localIp(value):typeof value!=='boolean')return error('Ungültiger Wert');
      next[field]=value;
    }else if(action==='pair'){
      if(!localIp(config.ip)||input.ip!==config.ip)return error('Bitte zuerst die Hue-IP speichern.');
      let result;
      try{result=await pair(config.ip)}catch{return error('IP prüfen, Link-Taste drücken und erneut koppeln.',502)}
      Object.assign(next,result);
    }else if(['start','stop','restart'].includes(action)){
      if(action!=='stop' && !runnable(config))return error('Zuerst ein Gerät anlegen oder Hue koppeln.');
      if(action!=='start')await stop();
      if(action!=='stop')start();
      return json(publicConfig());
    }else return error('Unbekannte Aktion');
    save(next);
    Object.assign(config,next);
    return json(publicConfig());
  }finally{busy=false}
}
const server=http.createServer({requestTimeout:15000},(req,res)=>api(req,res).catch(e=>{
  console.error('Panel-Fehler',e.code||e.name);
  if(!res.headersSent)res.writeHead(500);
  res.end();
}));
server.listen(port,process.env.PANEL_BIND||'0.0.0.0',()=>{
  console.log('vHiH Manager bereit auf Port',server.address().port);
  if(wanted)start();
});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{
  server.close();
  await stop();
  process.exit(0);
});
