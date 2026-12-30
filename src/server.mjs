import {robotSetup,RobotError} from './roborock.mjs';
import * as catalog from './homee-catalog.mjs';
import {wavePair} from './zwave-pair.mjs';
import {homeConnect,ConnectError} from './homeconnect.mjs';
import {waveHost} from './zwave-host.mjs';
import {configureExperts} from './expert.mjs';
import {templates,profiles,formats} from './modules/modbus-profiles.mjs';
import {normalize,busTypes} from './modules/sources.mjs';
import {readBus} from './modules/modbus.mjs';
import {mqttTemplates} from './modules/mqtt-profiles.mjs';
import {previewInput} from './modules/mqtt-input.mjs';
let testingBus=false,testingMqtt=false;
import {waveSetup} from './zwave-setup.mjs';
import {WaveError} from './modules/zwave-client.mjs';
import {sonosSetup} from './sonos-setup.mjs';
import {SonosError} from './modules/sonos.mjs';
import {boschSetup} from './bosch-setup.mjs';
import {BoschError} from './modules/bosch-client.mjs';
import {veluxSetup} from './velux-setup.mjs';
import {scanVelux,startPair,finishPair} from './modules/velux.mjs';
import {motionSetup} from './motion-setup.mjs';
import {scanMotion} from './modules/motionblinds.mjs';
import {search,inspect} from './modules/shelly/search.mjs';
import {usesHih,usesMqtt,validSelection} from './outputs/routing.mjs';
import {publicModules,renameHue,changeDevice,runnable,paired} from './catalog.mjs';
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
const robots=robotSetup(),appliances=homeConnect(),zui=waveHost();
const zwave=waveSetup(),manageWave=wavePair(zwave.invalidate),bosch=boschSetup(),sonos=sonosSetup();
let boschScanning=false;
const motion=motionSetup(),velux=veluxSetup();
let searching,scanning=false,veluxScanning=false;
let child, wanted=runnable(config), busy=false, seq=0, retry;
const waiting=new Map();
const files={'/roborock.js':'text/javascript','/homeconnect.js':'text/javascript','/expert.js':'text/javascript','/zwave.js':'text/javascript','/sonos.js':'text/javascript','/bosch-profiles.js':'text/javascript','/bosch.js':'text/javascript','/modbus.js':'text/javascript','/sources.js':'text/javascript','/hue':'text/html','/manager.js':'text/javascript','/manager.css':'text/css','/':'text/html','/panel.js':'text/javascript','/monitor.js':'text/javascript',
  '/panel.css':'text/css','/monitor.css':'text/css','/bridge.svg':'image/svg+xml'};
const basic='Basic '+Buffer.from('admin:'+creds.admin).toString('base64');

function start(){
  if(child||!runnable(config))return;
  clearTimeout(retry);
  wanted=true;
  const proc=fork(new URL('./worker.mjs',import.meta.url),[],{execArgv:[]});
  child=proc;
  const session=new AbortController();
  proc.once('exit',()=>session.abort());
  proc.on('message',({id,data,watch,robot})=>{
    if(robot){
      const reply=result=>{if(proc.connected)proc.send({view:'robot',command:{id:robot.id,result}},()=>{})};
      robots.execute(config,robot).then(reply,()=>reply(null));
      return;
    }
    if(!watch)return waiting.get(id)?.(data);
    for(const d of config.devices||[]){
      if(!d.enabled||d.module!=='homeconnect')continue;
      const {haId}=d.source;
      appliances.watch(haId,session.signal,state=>{
        if(proc.connected)proc.send({view:'appliance',command:{haId,state}},()=>{});
      }).catch(()=>console.error('Home Connect · Überwachung unterbrochen'));
    }
  });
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
    const timer=setTimeout(()=>finish(null),command?.rid?.startsWith('roborock-')?51000:view==='velux-search'?45000:command?15000:3000);
    waiting.set(id,finish);
    child.send({id,view,command},err=>{if(err)finish(null)});
  });
}
function publicConfig(){
  return {robotAvailable:robots.available(),robotPaired:robots.paired(),waveHost:zui.status(),homeConnectPaired:appliances.paired(),output:config.output||{mode:"hih"},ip:config.ip,paired:paired(config),canStart:runnable(config),...publicModules(config),zone:config.zone,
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
  if(req.method==='GET'&&path==='/api/mqtt/profiles')return json({templates:mqttTemplates,profiles,types:busTypes});
  if(req.method==='GET'&&path==='/api/modbus/profiles')return json({templates,profiles,formats,types:busTypes});
  if(req.method==='GET' && path==='/api/shelly/search'){
    searching??=search().finally(()=>{searching=null});
    try{return json({devices:await searching})}
    catch{return error('mDNS nicht verfügbar. Bitte IP manuell eingeben.',503)}
  }
  if(req.method==='GET' && path==='/api/shelly/inspect'){
    const ip=url.searchParams.get('ip');
    if(!localIp(ip))return error('Bitte eine lokale IPv4-Adresse angeben.');
    try{return json(await inspect(ip))}
    catch{return error('Shelly antwortet nicht. IP, Generation und Passwortschutz prüfen.',502)}
  }
  if(req.method==='GET' && path==='/api/monitor'){
    const view=url.searchParams.get('view');
    if(view==='backup' && fs.existsSync(stateFile))return json(read(stateFile));
    if(!['status','devices','events'].includes(view))return error('Ansicht fehlt',404);
    const data=await workerRequest(view);
    if(data)return json(data);
    return error('Dienst nicht bereit',503);
  }
  if(req.method!=='POST'||!['/api/roborock/selection','/api/roborock/clean','/api/roborock/code','/api/roborock/login','/api/roborock/search','/api/homeconnect/pair','/api/homeconnect/search','/api/zwave/install','/api/zwave/manage','/api/zwave/search','/api/sonos/search','/api/bosch/inspect','/api/bosch/search','/api/mqtt/test','/api/modbus/test','/api/velux/pair','/api/velux/search','/api/motion/search','/api/config','/api/control','/api/modules','/api/output'].includes(path))return error('Unbekannter Pfad',404);
  if(!req.headers['content-type']?.startsWith('application/json'))return error('JSON erwartet',415);
  if(busy||(veluxScanning&&path!=='/api/control'))return error('Aktion läuft bereits',409);
  let raw='';
  req.setEncoding('utf8');
  const limit=['/api/mqtt/test','/api/modules'].includes(path)?196608:32768;
  for await(const part of req){raw+=part;if(raw.length>limit)return error('Anfrage zu groß',413)}
  let input;
  try{input=JSON.parse(raw)}catch{return error('Ungültiges JSON')}
  if(busy||(veluxScanning&&path!=='/api/control'))return error('Aktion läuft bereits',409);
  if(path.startsWith('/api/roborock/')){
    if(!robots.available())return error('Roborock benötigt den 64-Bit-Container des Managers.',503);
    try{
      const op=path.split('/').pop();
      if(['selection','clean'].includes(op)&&!child?.connected)return error('Bridge-Dienst starten.',503);
      const result=await robots.panel(op,input,config);
      if(op==='clean'&&child?.connected)child.send({view:'robot-refresh',command:{nodeId:input.nodeId}},()=>{});
      return json(result);
    }
    catch(e){return error(e instanceof RobotError?e.message:'Roborock-Anfrage fehlgeschlagen.',502)}
  }
  if(path==='/api/zwave/manage'){
    try{return json(manageWave(input))}
    catch(e){return error(e instanceof WaveError?e.message:'Z-Wave-Vorgang fehlgeschlagen.',409)}
  }
  if(path==='/api/zwave/install'){
    try{return json(zui.install())}catch(e){return error(e.code?'Installationsanforderung fehlgeschlagen.':e.message)}
  }
  if(path==='/api/homeconnect/pair'||path==='/api/homeconnect/search'){
    try{return json(path.endsWith('/pair')?await appliances.authorize(input):await appliances.search())}
    catch(e){return error(e instanceof ConnectError?e.message:'Home Connect nicht erreichbar. Internet und Freigabe prüfen.',502)}
  }
  if(path==='/api/zwave/search'){
    try{return json(await zwave.search(input))}
    catch(e){return error(e instanceof WaveError?e.message:'Z-Wave-Abfrage fehlgeschlagen.',502)}
  }
  if(path==='/api/sonos/search'){
    try{return json(await sonos.search(input?.host))}
    catch(e){return error(e instanceof SonosError?e.message:'Sonos-Suche fehlgeschlagen.',502)}
  }
  if(path==='/api/mqtt/test'){
    if(testingMqtt)return error('Es läuft schon ein MQTT-Test.',409);
    let source;
    try{source=normalize('mqtt',input)}catch(e){return error(e.message)}
    testingMqtt=true;
    try{return json(await previewInput(source))}
    catch(e){return error(e.message,502)}
    finally{testingMqtt=false}
  }
  if(path==='/api/modbus/test'){
    if(testingBus)return error('Es läuft schon ein Registertest.',409);
    let source;
    try{source=normalize('modbus',input)}catch(e){return error(e.message)}
    testingBus=true;
    try{return json({values:await readBus(source)})}
    catch{return error('Keine Verbindung. Server-IP und Port prüfen.',502)}
    finally{testingBus=false}
  }
  if(path==='/api/bosch/inspect'||path==='/api/bosch/search'){
    if(boschScanning)return error('Bosch-Abfrage läuft bereits.',409);
    boschScanning=true;
    try{return json(path.endsWith('/inspect')?await bosch.inspect(input):await bosch.search(input,config))}
    catch(e){return error(e instanceof BoschError?e.message:'Bosch · Lokaler Fehler. OpenSSL und Zugriffsrechte auf das Datenverzeichnis prüfen.',502)}
    finally{boschScanning=false}
  }
  if(path==='/api/velux/pair'){
    veluxScanning=true;
    try{return json(await velux.pair(input,args=>child?workerRequest('velux-pair',args):startPair(args),finishPair))}
    catch(e){return error(e.message)}
    finally{veluxScanning=false}
  }
  if(path==='/api/velux/search'){
    veluxScanning=true;
    try{
      const args={email:input?.email,password:input?.password};
      const result=child?await workerRequest('velux-search',args):await scanVelux(args,config);
      return json(velux.found(result));
    }catch(e){return error(e.message)}
    finally{veluxScanning=false}
  }
  if(path==='/api/motion/search'){
    if(scanning)return error('Gateway-Abfrage läuft bereits.',409);
    scanning=true;
    try{
      const data=await motion.search(input||{},async args=>{
        if(child)return workerRequest('motion-search',args);
        return scanMotion(args);
      });
      return json(data);
    }catch(e){return error(e.message)}
    finally{scanning=false}
  }
  if(path==='/api/control'){
    const {nodeId,rid,type,value,instance=0}=input||{};
    if(!Number.isInteger(instance)||instance<0||instance>999||
      (instance&&!(rid==='zwave-'+nodeId&&[1,2].includes(type))&&!(type===1&&['shelly-'+nodeId,'mqtt-'+nodeId,'bosch-'+nodeId,'sonos-'+nodeId,'roborock-'+nodeId].includes(rid))))return error('Ungültiger Kanal');
    if(!Number.isSafeInteger(nodeId)||typeof rid!=='string'||!rid||!Number.isFinite(value)||
      !(type===6?rid==='bosch-'+nodeId&&value>=5&&value<=30&&Number.isInteger(value*2):
        [1,2,23,42,15,135].includes(type)&&Number.isInteger(value)))
      return error('Ungültiger Gerätebefehl');
    if([15,135].includes(type)&&!['motionblinds-'+nodeId,'velux-'+nodeId].includes(rid))return error('Ungültiger Antrieb');
    const result=await workerRequest('control',{nodeId,rid,type,value,instance});
    if(!result)return error('Keine Antwort vom Bridge-Dienst.',503);
    return result.ok?json({ok:true,confirmed:result.confirmed}):error(result.error,result.status);
  }
  busy=true;
  try {
    if(path==='/api/output'){
      if(input?.revision!==(config.revision||0))return error('Einstellungen wurden geändert. Bitte neu laden.',409);
      const {mode,host,port,ids,write}=input;
      if(!['mqtt','local','hih','parallel'].includes(mode))return error('Unbekannter Verbindungsweg');
      const old=config.output||{mode:'hih'};
      if(usesHih(mode)&&!usesHih(old.mode)){
        try{await checkHomeePorts()}catch{return error('homee-Ports sind belegt. Eigene LAN-IP verwenden.',409)}
      }
      if(usesMqtt(mode)){
        if(!localIp(host)||!Number.isInteger(port)||port<1||port>65535)return error('Lokale Broker-IP und Port prüfen.');
        const snapshot=await workerRequest('devices');
        if(!validSelection(input,snapshot,old))
          return error('Bitte Zuordnung prüfen und mindestens ein kompatibles MQTT-Gerät auswählen.',409);
      }
      const output=usesMqtt(mode)?{mode,host,port,ids,write}:{mode};
      if(mode==='parallel')output.hihIds=input.hihIds;
      const next={...config,output,revision:input.revision+1};
      const wasRunning=wanted;
      await stop();
      try{
        if(usesMqtt(old.mode)){
          const same=usesMqtt(mode)&&host===old.host&&port===old.port;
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
      if(input?.revision!==(config.revision||0))return error('Liste wurde geändert. Bitte neu laden.',409);
      let updated,commit,hue;
      try{
        if(input.action==='robot-program'){
          updated=await robots.saveProgram(config,input);
        }else if(input.action==='expert'){
          updated=structuredClone(config);
          updated.revision=(config.revision||0)+1;
          if(!config.devices?.some(d=>d.id===input.id)){
            hue=(await workerRequest('devices'))?.devices?.find(d=>d.id===input.id&&d.rid&&d.rid===input.rid);
            if(!hue)throw Error('Hue-Gerät nicht verfügbar. Bitte Liste aktualisieren.');
          }
        }else if(input.module==='hue'&&input.action==='edit'){
          updated=renameHue(config,input,await workerRequest('devices'));
        }else if(input.module==='roborock'&&input.action==='add'){
          updated=robots.prepare(config,input);
        }else if(input.module==='homeconnect'&&input.action==='add'){
          updated=appliances.prepare(config,input);
        }else if(input.module==='zwave'&&input.action==='add'){
          updated=zwave.prepare(config,input);
        }else if(input.module==='sonos'&&input.action==='add'){
          updated=sonos.prepare(config,input);
        }else if(input.module==='bosch'&&input.action==='add'){
          updated=bosch.prepare(config,input);
        }else if(input.module==='velux'&&input.action==='add'){
          updated=velux.prepare(config,input);
        }else if(input.module==='motionblinds'&&input.scan){
          ({updated,commit}=motion.prepare(config,input));
        }else{
          if(input.module==='velux'&&input.action==='edit'){
            const current=config.devices?.find(d=>d.id===input.id&&d.module==='velux');
            if(!current)return error('VELUX-Gerät nicht gefunden.');
            input.source=current.source;
          }
          if(input.module==='motionblinds'&&input.action!=='toggle'){
            const old=config.devices?.find(d=>d.id===input.id)?.source;
            if(input.action!=='edit'||!old||input.source?.host!==old.host||input.source?.mac!==old.mac)
              return error('Bitte zuerst die Geräte abfragen.');
          }
          updated=changeDevice(config,input);
        }
        if(input.action==='expert'||(['add','edit'].includes(input.action)&&input.module!=='hue')){
          if(input.preview===true||Array.isArray(input.experts)){
            const fresh=input.action==='add';
            const appliancesToEdit=(updated.devices||[]).filter(d=>d.module==='homeconnect'&&
              (fresh?!config.devices?.some(old=>old.id===d.id):d.id===input.id));
            await Promise.all(appliancesToEdit.map(d=>appliances.expand(d,input.preview===true)));
          }
          const cards=configureExperts(config,updated,input,hue);
          if(input.preview===true)return json({cards,catalog});
        }else if(input.preview||input.experts)throw Error('Keine Vorschau verfügbar.');
      }catch(e){return error(e.message)}
      const old=config.output;
      const removed=old?.ids?.filter(id=>!updated.output.ids.includes(id))||[];
      const running=wanted;
      await stop();
      try{
        if(removed.length)await withdraw(old,identity.uid,removed);
        if(commit)commit(save);else save(updated);
      }catch{
        if(running)start();
        return error('Änderung fehlgeschlagen. MQTT-Broker und Schreibrechte prüfen.',502);
      }
      Object.assign(config,updated);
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
  robots.close();
  await stop();
  process.exit(0);
});
