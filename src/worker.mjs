import {enoceanEvent} from './modules/enocean.mjs';
import {sonosEvent} from './modules/sonos.mjs';
import {echoReply} from './modules/echo.mjs';
import {audioReply} from './modules/audio.mjs';
import robots,{robotReply} from './modules/roborock.mjs';
import {updateAppliance} from './modules/homeconnect.mjs';
import {createProjection} from './expert.mjs';
import {scanVelux,startPair} from './modules/velux.mjs';
import {scanMotion} from './modules/motionblinds.mjs';
import {usesHih,usesMqtt,routes} from './outputs/routing.mjs';
import {startMqtt} from './outputs/mqtt.mjs';
import {checkHomeePorts} from './ports.mjs';
import HomeeAPI from './homeeAPI.mjs';
import {createMonitor} from './monitor.mjs';
import {automations} from './automations.mjs';
import {init,dir} from './storage.mjs';
import {useHue} from './catalog.mjs';
import {liveDevices} from './live.mjs';
import {discover} from './modules/hue/index.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const credentials=init();
const {config}=credentials;
const mode=config.output?.mode||'hih';
let route=routes(config.output);
const monitor=createMonitor(mode,id=>route(id),process.env.VHIH_LOG_IPC==='1'?event=>{
  if(process.connected)process.send({event},()=>{});
}:undefined);
const log=(...args)=>console.log(new Date().toISOString(),'[Manager]',...args);
let control,reload,detach,flows;
let streaming=false;
const dirty=new Set();
function publishDevice(id){
  if(!streaming||!process.connected)return;
  const device=monitor.snapshot('devices',id).devices[0];
  if(device)process.send({device},()=>{});
}
monitor.deviceChanged=id=>{
  if(!streaming||dirty.has(id))return;
  dirty.add(id);
  queueMicrotask(()=>{if(dirty.delete(id))publishDevice(id)});
};
function refreshInventory(){
  if(streaming&&process.connected)process.send({inventoryChanged:true},()=>{});
}
process.on('message',async ({id,view,command})=>{
  if(view==='deviceStream'){streaming=command;return}

  if(view==='automations'){
    let data;
    try{
      data=flows?.request(command)??{error:'Automationen nicht bereit.'};
      if(!data.error&&['save','delete','toggle'].includes(command?.op))refreshInventory();
    }
    catch(e){data={error:e.code?'Automationen konnten nicht gespeichert werden.':e.message}}
    if(process.connected)process.send({id,data});
    return;
  }
  if(view==='reload'||view==='detach'){
    let data=false;
    try{data=view==='reload'?reload?.(init().config):detach?.(command)}
    catch(e){log('Geräteabgleich fehlgeschlagen',e.name)}
    if(process.connected)process.send({id,data:!!data});
    return;
  }
  if(view==='enocean')return enoceanEvent(command);
  if(view==='sonos-event')return sonosEvent(command);
  if(view==='echo')return echoReply(command);
  if(view==='audio')return audioReply(command);
  if(view==='robot-refresh')return robots.refresh(command.nodeId);
  if(view==='robot')return robotReply(command);
  if(view==='appliance')return updateAppliance(command.haId,command.state);
  if(view==='velux-search'||view==='velux-pair'){
    const data=view==='velux-pair'?await startPair(command):await scanVelux(command,config);
    if(process.connected)process.send({id,data});
    return;
  }
  if(view==='motion-search'){
    const data=await scanMotion(command).catch(()=>null);
    if(process.connected)process.send({id,data});
    return;
  }
  if(view==='control'){
    let data=null;
    monitor.record('panel',command.sender==='Webhook'?'Webhook · Auslösen':'Bedienung',command.nodeId,undefined,command.value,command.type,command.sender||'Panel');
    try{if(control)data=await control(command)}catch{monitor.record('error','Panel-Befehl fehlgeschlagen')}
    if(!data?.ok)monitor.record('error','Bedienung fehlgeschlagen',command.nodeId);
    if(process.connected)process.send({id,data});
    return;
  }
  if(['status','events','devices'].includes(view)){
    const data=monitor.snapshot(view);
    if(view==='devices'&&flows){
      const usage=flows.deviceUsage();
      for(const device of data.devices)device.automations=usage.get(device.id)||[];
    }
    process.send({id,data});
  }
});
process.once('disconnect',()=>process.exit(0));

async function start(){
  const api=usesHih(mode)?new HomeeAPI(config.alias||'HUEBRIDGE',credentials):null;
  let mqtt;
  function send(value,origin){
    const id=value.attribute?.node_id??value.node?.id;
    monitor.update(value,origin);
    if(streaming&&value.attribute?.type===40){
      dirty.delete(id);
      publishDevice(id);
    }else monitor.deviceChanged(id);
    flows?.update(value);
    if(route(id)==='hih')api?.send(value);
    if(route(id)==='mqtt')mqtt?.publish(id,false,value);
  }
  const hue=useHue(config)?await discover({config,send,monitor,log}):null;
  const runtime=liveDevices(hue,send,monitor);
  try{
    flows=automations({runtime,monitor,file:dir+'/automations.json'});
    setInterval(()=>flows.tick(),10000).unref();
  }catch{monitor.record('error','Automationen nicht geladen. automations.json prüfen.')}
  let motors,commands;
  function apply(next,initial=false){
    if(['ip','pin','key','zone','abfrageintervall','hueEnabled','alias'].some(k=>next[k]!==config[k])||
      (next.output?.mode||'hih')!==mode)return false;
    const names=new Map(runtime.model.entries.map(({node})=>[node.id,node.name]));
    const before=route;
    route=routes(next.output);
    const activate=runtime.prepare(next)();
    const model=runtime.model;
    for(const {node,rid} of hue?.model.entries||[]){
      const alias=next.hueNames?.[node.id];
      if(alias&&alias.rid===rid)node.name=alias.name;
    }
    monitor.ready(model);
    flows?.rebuild();
    refreshInventory();
    if(api){
      const entries=model.entries.filter(e=>route(e.node.id)==='hih');
      motors=new Map((next.devices||[]).filter(d=>d.module==='motionblinds')
        .map(d=>[d.id,d.source.voltageType??45]));
      const fields=new Map(entries.filter(e=>e.hihFields).map(e=>[e.node.id,e.hihFields]));
      const projection=createProjection(entries,next);
      commands=projection.commands;
      for(const entry of model.entries)entry.expert=projection.plans.get(entry.node.id)?.summary;
      const previous=new Map(api.nodes?.map(n=>[n.id,n]));
      api.setNodes(entries.map(e=>e.node),motors,fields,projection.plans);
      if(!initial){
        for(const {node} of entries)if(previous.get(node.id)!==node||names.get(node.id)!==node.name||before(node.id)!=='hih'||
          JSON.stringify(config.devices?.find(d=>d.id===node.id)?.expert)!==JSON.stringify(next.devices?.find(d=>d.id===node.id)?.expert)||
          JSON.stringify(config.hueExperts?.[node.id])!==JSON.stringify(next.hueExperts?.[node.id]))api.send({node});
      }
    }
    if(usesMqtt(mode)){
      if(mqtt)mqtt.refresh(next.output);
      else mqtt=startMqtt({settings:next.output,uid:credentials.identity.uid,runtime,monitor});
    }
    const needsWatch=[config,next].some(c=>c.devices?.some(d=>d.enabled&&d.module==='homeconnect'));
    Object.assign(config,next);
    activate();
    if(process.connected&&needsWatch)
      process.send({watch:true});
    return true;
  }
  if(api)await checkHomeePorts();
  hue?.persist();
  apply(config,true);
  control=runtime.control;
  reload=apply;
  detach=ids=>{mqtt?.detach(ids);return true};
  if(api){
    api.on('traffic',monitor.traffic);
    api.on('inventory-sent',(query,list,sender)=>{
      const ids=list.filter(n=>motors.has(n.id)).map(n=>'#'+n.id);
      const detail=ids.length?ids.slice(0,12).join(', ')+(ids.length>12?' …':''):'keine';
      monitor.record('homeeOut',query+' · '+list.length+' Geräte gesendet · MotionBlinds '+detail,null,null,null,null,sender);
    });
    api.on('PUT:attributes',(id,node,target,_parsed,sender)=>{
      const backend=commands.get(Number(id));
      const attr=Number(id),n=Number(target);
      monitor.traffic('homeeIn','PUT attributes',sender,Number(node)||undefined,
        Number.isSafeInteger(attr)?attr:undefined,Number.isFinite(n)&&target!=null?n:undefined);
      if(backend===undefined){
        monitor.record('error','Kein freigegebenes Steuerziel',Number(node)||undefined,Number.isSafeInteger(attr)?attr:undefined,null,null,sender);
        return;
      }
      runtime.command(backend,node,target,sender).catch(err=>{
        log('PUT',id,err.message);
        monitor.record('error','Schaltbefehl fehlgeschlagen',undefined,Number(id),null,null,sender);
      });
    });
    api.on('client-label',sender=>monitor.record('system','Anmeldung · Eigenangabe',null,null,null,null,sender));
    api.on('client-identified',sender=>monitor.record('system','Kopplung · Eigenangabe',null,null,null,null,sender));
    api.on('tool-login',message=>monitor.record('system','homee-tool.de · '+message));
    api.wss.on('connection',ws=>{
      monitor.socket(ws);
      ws.on('error',err=>log('WebSocket',err.message));
    });
    api.start();
  }
  hue?.start();
}

async function run() {
  // Solange die Erkennung fehlschlägt, keine leere Liste anbieten.
  for (;;) {
    try { return await start(); }
    catch (err) {
      monitor.failure('Start',err);
      log('Start fehlgeschlagen',err.message,'– erneute Prüfung in 30 s');
      await delay(30000);
    }
  }
}
run().catch(e=>{log('Start abgebrochen',e.message);process.exitCode=1;});
