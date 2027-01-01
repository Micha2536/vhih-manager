import {calendarService} from './calendar.mjs';
import {receiver} from './enocean.mjs';
import {sonosEvents} from './sonos-events.mjs';
import {audioWebhook} from './audio-webhook.mjs';
import {echoService} from './echo.mjs';
import {audioService} from './audio.mjs';
import {AudioError} from './modules/audio.mjs';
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
import {batteryUpdate} from './modules/bosch-fields.mjs';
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
import {atomic,dir,init,save,read,stateFile,equal,localIp} from './storage.mjs';
import {pair} from './modules/hue/pair.mjs';

import {checkHomeePorts} from './ports.mjs';

import {withdraw} from './outputs/mqtt.mjs';
import {eventLog} from './event-log.mjs';
const {config,creds,identity}=init();
const calendars=calendarService(dir);
const journal=eventLog(dir+'/live-log.sqlite');
function trace(direction,text,id,kind){
  const device=config.devices?.find(d=>d.id===id);
  journal.append({direction,text,id:device?.id,name:device?.name,kind:device?.module||kind});
}
const port=Number(process.env.PANEL_PORT||8100);
const echo=echoService();
const audio=audioService(config,port,{trace,echo});
const hook=audioWebhook(config,workerRequest,()=>busy);
const robots=robotSetup(),appliances=homeConnect(),zui=waveHost();
const zwave=waveSetup(),manageWave=wavePair(zwave.invalidate),bosch=boschSetup(),sonos=sonosSetup();
let boschScanning=false;
const motion=motionSetup(),velux=veluxSetup();
let searching,scanning=false,veluxScanning=false;
let child, wanted=runnable(config), busy=false, seq=0, retry;
const radio=receiver(command=>{
  if(child?.connected)child.send({view:'enocean',command},()=>{});
});
const deviceStreams=new Set();
function addRuns(rows){
      for(const row of rows)if(row.kind==='roborock'){
        const programs=config.devices.find(d=>d.id===row.id)?.programs||[];
        row.runs=Object.fromEntries(programs.filter(p=>!p.deleted&&robotRuns[p.id]).map(p=>[p.id,robotRuns[p.id]]));
      }
}
function writeLive(res,payload){
  if(res.destroyed||res.writableEnded)return;
  if(res.writableLength>1024*1024)return res.destroy();
  res.write(JSON.stringify(payload)+'\n');
}
function broadcast(payload){
  for(const res of deviceStreams)if(res.liveReady)writeLive(res,payload);
}
let heartbeat;
async function deviceStream(res){
  if(!child?.connected){res.writeHead(503);res.end();return}
  res.writeHead(200,{'Content-Type':'application/x-ndjson','X-Accel-Buffering':'no','Cache-Control':'no-store'});
  if(!deviceStreams.size){
    child.send({view:'deviceStream',command:true},()=>{});
    heartbeat=setInterval(async ()=>{
      const status=await workerRequest('status');
      if(status)broadcast({status});
      else closeStreams();
    },15000);
  }
  deviceStreams.add(res);
  res.once('close',()=>{
    deviceStreams.delete(res);
    if(!deviceStreams.size){
      clearInterval(heartbeat);
      if(child?.connected)child.send({view:'deviceStream',command:false},()=>{});
    }
  });
  const initial=await workerRequest('devices');
  if(!initial?.ready)return res.end();
  addRuns(initial.devices);
  writeLive(res,{initial});
  res.liveReady=true;
}
function closeStreams(){
  for(const res of deviceStreams)res.end();
}
const waiting=new Map();
const sonosSubscriptions=sonosEvents({port:()=>server.address().port,trace,
  deliver:command=>{
    if(child?.connected)child.send({view:'sonos-event',command},()=>{});
  }});
const files={'/echo.js':'text/javascript','/calendar.js':'text/javascript','/calendar.css':'text/css','/automations.js':'text/javascript','/automations.css':'text/css','/audio.js':'text/javascript','/roborock.js':'text/javascript','/homeconnect.js':'text/javascript','/expert.js':'text/javascript','/zwave.js':'text/javascript','/sonos.js':'text/javascript','/bosch-profiles.js':'text/javascript','/bosch.js':'text/javascript','/modbus.js':'text/javascript','/sources.js':'text/javascript','/hue':'text/html','/manager.js':'text/javascript','/manager.css':'text/css','/':'text/html','/panel.js':'text/javascript','/monitor.js':'text/javascript',
  '/panel.css':'text/css','/monitor.css':'text/css','/bridge.svg':'image/svg+xml'};
const basic='Basic '+Buffer.from('admin:'+creds.admin).toString('base64');

const historyFile=dir+'/robot-runs.json';
let robotRuns={};
try{if(fs.existsSync(historyFile))robotRuns=read(historyFile)}catch{console.warn('Roborock-Verlauf nicht lesbar.')}
function recordRun(robot,message){
  if(robot.action!=='program'||!Number.isSafeInteger(robot.programId))return;
  const ids=new Set(config.devices?.flatMap(d=>d.programs?.filter(p=>!p.deleted).map(p=>p.id)||[]));
  if(!ids.has(robot.programId))return;
  robotRuns[robot.programId]={time:Date.now(),message};
  broadcast({programId:robot.programId,run:robotRuns[robot.programId]});
  for(const key of Object.keys(robotRuns))if(!ids.has(Number(key)))delete robotRuns[key];
  try{atomic(historyFile,JSON.stringify(robotRuns))}catch{console.warn('Roborock-Verlauf nicht gespeichert.')}
}
function start(){
  if(child||!runnable(config))return;
  clearTimeout(retry);
  wanted=true;
  const proc=fork(new URL('./worker.mjs',import.meta.url),[],{execArgv:[],env:{...process.env,VHIH_LOG_IPC:'1'}});
  child=proc;
  proc.send({view:'enocean',command:radio.status()},()=>{});
  const watches=new Map();
  proc.once('exit',()=>{sonosSubscriptions.close();for(const w of watches.values())w.abort()});
  proc.on('message',({id,data,watch,robot,echo:command,audio:job,event,sonosWatch,boschBatteries,device,inventoryChanged,rocker})=>{
    if(command){
      const {id,nodeId,uid,op,slot}=command;
      const d=config.devices?.find(d=>d.enabled&&d.module==='echo'&&d.id===nodeId&&d.source.uid===uid);
      const reply=(error,data)=>{if(proc.connected)proc.send({view:'echo',command:{id,error,data}},()=>{})};
      if(!d||child!==proc||!['play','volume','stop','pause','state','station'].includes(op))return reply('Echo nicht verfügbar.');
      const value=op==='station'?d.source.stations.find(s=>s.slot===slot):command.value;
      Promise.resolve().then(()=>echo.request({uid,op,value})).then(data=>reply(null,data),e=>reply(e instanceof AudioError?e.message:'Amazon nicht erreichbar.'));
      return;
    }
    if(rocker){
      const d=config.devices?.find(d=>d.id===rocker.nodeId&&d.enabled&&d.module==='enocean'&&d.source.kind==='fsb');
      const reply=ok=>{if(proc.connected)proc.send({view:'enocean',command:{ticket:rocker.ticket,ok}},()=>{})};
      if(!d||child!==proc||!d.source.channel||d.source.sender!==rocker.sender||d.source.channel!==rocker.channel)return reply(false);
      radio.press(d.source.channel,rocker.up).then(reply,()=>reply(false));
      return;
    }
    if(inventoryChanged)return closeStreams();
    if(device){
      addRuns([device]);
      return broadcast({device});
    }
    if(boschBatteries){
      const upgrade=()=>{
        if(child!==proc||!wanted||!proc.connected)return;
        if(busy){setTimeout(upgrade,1000).unref();return}
        const update=batteryUpdate(config,boschBatteries.host,boschBatteries.ids);
        if(!update)return;
        busy=true;
        updateDevices(update.next,[]).then(()=>trace('system','Bosch · Batteriestatus ergänzt · '+update.added,undefined,'bosch'))
          .catch(()=>trace('error','Bosch · Batteriestatus konnte nicht ergänzt werden',undefined,'bosch'))
          .finally(()=>{busy=false});
      };
      upgrade();
      return;
    }
    if(sonosWatch)return sonosSubscriptions.watch(sonosWatch);
    if(event)return journal.append(event);
    if(job){
      const reply=error=>{if(proc.connected)proc.send({view:'audio',command:{id:job.id,error}},()=>{})};
      audio.trigger(job).then(()=>reply(null),e=>reply(e instanceof AudioError?e.message:'Durchsage fehlgeschlagen.'));
      return;
    }
    if(robot){
      const reply=result=>{if(proc.connected)proc.send({view:'robot',command:{id:robot.id,result}},()=>{})};
      robots.execute(config,robot).then(result=>{
        reply(result);
        recordRun(robot,'Startbefehl angenommen');
      },e=>{
        const message=e instanceof RobotError?e.message:'Keine Bestätigung. Roboterstatus prüfen.';
        reply(robot.action==='program'?{rejected:message}:null);
        recordRun(robot,message);
      });
      return;
    }
    if(!watch)return waiting.get(id)?.(data);
    const active=(config.devices||[]).filter(d=>d.enabled&&d.module==='homeconnect');
    for(const [id,w] of watches)if(!active.some(d=>d.source.haId===id&&JSON.stringify(d.source)===w.key)){
      w.abort();watches.delete(id);
    }
    for(const d of active){
      const {haId}=d.source;
      if(watches.has(haId))continue;
      const session=new AbortController();
      session.key=JSON.stringify(d.source);
      watches.set(haId,session);
      appliances.watch(haId,session.signal,state=>{
        if(!session.signal.aborted&&proc.connected)proc.send({view:'appliance',command:{haId,state}},()=>{});
      }).catch(()=>console.error('Home Connect · Überwachung unterbrochen'));
    }
  });
  proc.on('error',err=>console.error('Bridge-Prozess',err.code));
  proc.on('exit',()=>{
    child=null;
    closeStreams();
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
// Withdraw retained topics only after the running publisher has detached them.
async function updateDevices(next,removed,commit){
  const running=wanted;
  let live=child?.connected;
  if(live&&removed.length)live=await workerRequest('detach',removed);
  if(!live)await stop();
  try{
    if(removed.length){
      await withdraw(config.output,identity.uid,removed);
      for(const id of removed)trace('mqttOut','Discovery abgemeldet',id);
    }
    if(commit)commit(save);else save(next);
  }catch(e){
    if(live&&removed.length&&!await workerRequest('reload'))await stop();
    if(running)start();
    throw e;
  }
  Object.assign(config,next);
  if(live&&await workerRequest('reload'))return 'live';
  if(live)await stop();
  if(runnable(config))start();
  return !runnable(config)?'stopped':running?'restart':'started';
}
function workerRequest(view,command){
  if(!child?.connected||waiting.size>=32)return Promise.resolve(null);
  return new Promise(resolve=>{
    const id=++seq;
    const finish=data=>{clearTimeout(timer);waiting.delete(id);resolve(data)};
    const timer=setTimeout(()=>finish(null),command?.rid?.startsWith('audio-')?63000:command?.rid?.startsWith('roborock-')?51000:view==='velux-search'?45000:command?15000:3000);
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
  res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
  if(req.url.startsWith('/sonos/events/'))return sonosSubscriptions.notify(req,res);
  if(req.url.startsWith('/hook/tts/')){
    trace('panel','Webhook · Text empfangen',null,'audio');
    res.once('finish',()=>trace(res.statusCode>=400?'error':'fromModule','Webhook · HTTP '+res.statusCode,null,'audio'));
    return hook(req,json);
  }
  if(req.url.startsWith('/clip/')&&audio.serve(req,res)){
    trace('fromBackend','Lautsprecher · Audioabruf',null,'audio');
    res.once('finish',()=>trace('toBackend','Audiodatei · HTTP '+res.statusCode,null,'audio'));
    return;
  }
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
  if(req.method==='GET'&&path==='/api/audio/hooks'){
    const ip=req.socket.localAddress?.replace(/^::ffff:/,'');
    return json({...hook.status(),lan:localIp(ip)?'http://'+ip+':'+req.socket.localPort:''});
  }
  if(req.method==='GET'&&path==='/api/devices/live')return deviceStream(res);
  if(req.method==='GET'&&path==='/api/enocean/trace'){
    const after=url.searchParams.get('after');
    const sender=(url.searchParams.get('sender')||'').toUpperCase();
    if(sender&&!/^[A-F0-9]{8}$/.test(sender))return error('Sender-ID prüfen.');
    return json(radio.trace(after===null?null:Number(after),config.devices,sender));
  }
  if(req.method==='GET'&&path==='/api/enocean')return json({...radio.status(),shutters:radio.recentShutters()});
  if(req.method==='GET'&&path==='/api/audio')return json(audio.status());
  if(req.method==='POST'&&path==='/api/audio/upload'){
    try{return json(await audio.upload(req,url.searchParams.get('name')))}
    catch(e){return error(e instanceof AudioError?e.message:'Upload fehlgeschlagen.')}
  }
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
    if(view==='events'){
      const status=await workerRequest('status');
      return json({...status,status,...journal.page(url.searchParams)});
    }
    const data=await workerRequest(view);
    if(data&&view==='devices'){
      addRuns(data.devices||[]);
    }
    if(data)return json(data);
    return error('Dienst nicht bereit',503);
  }
  if(req.method!=='POST'||!['/api/echo','/api/calendar','/api/enocean/probe','/api/automations','/api/audio/probe','/api/audio/preview','/api/audio/install','/api/audio/remove','/api/audio/test','/api/roborock/selection','/api/roborock/clean','/api/roborock/code','/api/roborock/login','/api/roborock/search','/api/homeconnect/pair','/api/homeconnect/search','/api/zwave/install','/api/zwave/manage','/api/zwave/search','/api/sonos/search','/api/bosch/inspect','/api/bosch/search','/api/mqtt/test','/api/modbus/test','/api/velux/pair','/api/velux/search','/api/motion/search','/api/config','/api/control','/api/modules','/api/output'].includes(path))return error('Unbekannter Pfad',404);
  if(!req.headers['content-type']?.startsWith('application/json'))return error('JSON erwartet',415);
  if(path!=='/api/automations'&&(busy||(veluxScanning&&path!=='/api/control')))return error('Aktion läuft bereits',409);
  let raw='';
  req.setEncoding('utf8');
  const limit=path==='/api/calendar'?3*1024*1024:['/api/mqtt/test','/api/modules'].includes(path)?196608:32768;
  for await(const part of req){raw+=part;if(raw.length>limit)return error('Anfrage zu groß',413)}
  let input;
  try{input=JSON.parse(raw)}catch{return error('Ungültiges JSON')}
  if((busy||(veluxScanning&&path!=='/api/control'))&&!(path==='/api/automations'&&['stop','runs'].includes(input?.op)))return error('Aktion läuft bereits',409);
  if(path==='/api/echo'){
    try{return json(await echo.api(input?.op))}
    catch(e){return error(e instanceof AudioError?e.message:'Echo-Anbindung prüfen.')}
  }
  if(path==='/api/calendar'){
    if(!['list','feed','filter','refresh','delete'].includes(input?.op))return error('Kalenderaktion ungültig.');
    try{return json(await calendars.request(input)||{error:'Kalender fehlt.'})}
    catch(e){return error(e.code?'Kalender konnte nicht gespeichert werden.':e.message)}
  }
  if(path==='/api/enocean/probe'){
    const {channel,up,nodeId,revision}=input||{};
    if(!Number.isInteger(channel)||channel<1||channel>127||typeof up!=='boolean')return error('Sendekanal und Richtung prüfen.');
    if(revision!==(config.revision||0))return error('Bestand geändert. Bitte neu laden.',409);
    const devices=(config.devices||[]).filter(d=>d.module==='enocean');
    const current=devices.find(d=>d.id===nodeId);
    if(nodeId!=null&&(!current?.enabled||current.source.kind!=='fsb'))return error('Aktor nicht verfügbar.');
    if(devices.some(d=>d!==current&&d.source.channel===channel))return error('Sendekanal bereits vergeben.',409);
    if(!radio.status().usb?.online)return error('USB-Stick nicht bereit.',409);
    trace('toBackend','Aktor-ID suchen · Kanal '+channel+' · '+(up?'Auf':'Ab'),nodeId,'enocean');
    try{
      const result=await radio.probe(channel,up);
      const note=!result.sent?'Senden unbestätigt':result.ambiguous?'Mehrere Sender':result.sender?
        result.sender+(result.stopped?' · Stopp bestätigt':result.ended?' · Endlage':' · Stopp unbestätigt'):'Keine passende Fahrmeldung';
      trace(result.sender?'fromBackend':'error','Aktor-ID · '+note,nodeId,'enocean');
      return json(result);
    }catch{return error('EnOcean-Stick beschäftigt oder Verbindung unterbrochen.',409)}
  }
  if(path==='/api/automations'){
    const result=await workerRequest('automations',input);
    if(!result)return error('Bitte zunächst ein Gerät einrichten und den Dienst starten.',503);
    return result.error?error(result.error):json(result);
  }
  // All paths here have passed the explicit POST allowlist.
  const [, ,kind,op]=path.split('/');
  if(op){
    const nodeId=input?.nodeId;
    const label=({probe:'Verbindung prüfen',preview:'Vorschau',test:'Test',search:'Geräte suchen',install:'Installation',remove:'Entfernen',manage:'Anlernen / Entfernen',inspect:'Controller prüfen',pair:'Koppeln',selection:'Räume und Zonen',clean:'Reinigung',login:'Anmeldung',code:'Anmeldecode'})[op]||op;
    trace('panel',label,nodeId,kind);
    trace('toModule',label,nodeId,kind);
    res.once('finish',()=>trace(res.statusCode>=400?'error':'fromModule',label+' · HTTP '+res.statusCode,nodeId,kind));
  }
  if(path.startsWith('/api/audio/')){
    try{
      if(path==='/api/audio/probe')return json(await audio.probe(input.targets,input.classic,input.interruptRadio));
      if(path==='/api/audio/install')return json(await audio.install(input.voice,input.force));
      if(path==='/api/audio/remove')return json(audio.remove(input.id));
      if(path==='/api/audio/preview'){
        const data=await audio.preview(input);
        res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':data.length});
        return res.end(data);
      }
      await audio.play(input.item,input.volume,true);
      return json({ok:true});
    }catch(e){return error(e instanceof AudioError?e.message:'Audioaktion fehlgeschlagen.')}
  }
  if(path.startsWith('/api/roborock/')){
    if(!robots.available())return error('Roborock benötigt den 64-Bit-Container des Managers.',503);
    try{
      const op=path.split('/').pop();
      if(['selection','clean'].includes(op)&&!child?.connected)return error('Bridge-Dienst starten.',503);
      trace('toBackend','Roborock · '+op,input.nodeId,'roborock');
      const result=await robots.panel(op,input,config);
      trace('fromBackend','Roborock · '+op,input.nodeId,'roborock');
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
      (instance&&type!==177&&!(rid==='zwave-'+nodeId&&[1,2].includes(type))&&!(type===1&&['echo-'+nodeId,'audio-'+nodeId,'shelly-'+nodeId,'mqtt-'+nodeId,'bosch-'+nodeId,'sonos-'+nodeId,'roborock-'+nodeId].includes(rid))))return error('Ungültiger Kanal');
    if(!Number.isSafeInteger(nodeId)||typeof rid!=='string'||!rid||!Number.isFinite(value)||
      !(type===6?rid==='bosch-'+nodeId&&value>=5&&value<=30&&Number.isInteger(value*2):
        type===177?instance>0&&[0,1].includes(value):[1,2,23,42,15,135].includes(type)&&Number.isInteger(value)))
      return error('Ungültiger Gerätebefehl');
    if([15,135].includes(type)&&!(type===135&&rid==='enocean-'+nodeId)&&!['motionblinds-'+nodeId,'velux-'+nodeId].includes(rid))return error('Ungültiger Antrieb');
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
      if(old.mode===mode&&(!usesMqtt(mode)||host===old.host&&port===old.port)){
        try{
          const applied=await updateDevices(next,(old.ids||[]).filter(id=>!ids.includes(id)));
          return json({...publicConfig(),applied});
        }catch{return error('Umstellung fehlgeschlagen. MQTT-Broker und Schreibrechte prüfen.',502)}
      }
      const wasRunning=wanted;
      await stop();
      try{
        if(usesMqtt(old.mode)){
          const same=usesMqtt(mode)&&host===old.host&&port===old.port;
          const removed=old.ids.filter(id=>!same||!ids.includes(id));
          await withdraw(old,identity.uid,removed);
          for(const id of removed)trace('mqttOut','Discovery abgemeldet',id);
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
        if(input.teachFsb)return error('Bitte Seite neu laden und Aktor-ID vor dem Speichern ermitteln.');
        if(input.action==='delete'){
          updated=changeDevice(config,input);
        }else if(input.action==='robot-program'){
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
          if(input.module==='echo'&&input.action==='add'){
            const {devices}=await echo.api('status');
            if(!devices?.some(d=>d.uid===input.source?.uid))throw Error('Bitte Echo neu auswählen.');
          }
          updated=changeDevice(config,input);
          if(input.module==='audio'&&['add','edit'].includes(input.action)){
            const d=input.action==='add'?updated.devices.at(-1):updated.devices.find(d=>d.id===input.id);
            audio.validate(d.source);
          }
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
      try{
        const applied=await updateDevices(updated,removed,commit);
        return json({...publicConfig(),applied});
      }catch{return error('Änderung fehlgeschlagen. MQTT-Broker und Schreibrechte prüfen.',502)}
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
  closeStreams();
  server.close();
  echo.stop();
  robots.close();
  await stop();
  journal.close();
  process.exit(0);
});
