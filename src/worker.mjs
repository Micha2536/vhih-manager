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
import {init} from './storage.mjs';
import {useHue} from './catalog.mjs';
import {combine} from './modules/index.mjs';
import {discover} from './modules/hue/index.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const credentials=init();
const {config}=credentials;
const mode=config.output?.mode||'hih';
const route=routes(config.output);
const monitor=createMonitor(mode,route);
const log=(...args)=>console.log(new Date().toISOString(),'[Manager]',...args);
let control;
process.on('message',async ({id,view,command})=>{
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
    try{if(control)data=await control(command)}catch{monitor.record('error','Panel-Befehl fehlgeschlagen')}
    if(process.connected)process.send({id,data});
    return;
  }
  if(['status','events','devices'].includes(view)) process.send({id,data:monitor.snapshot(view)});
});
process.once('disconnect',()=>process.exit(0));

async function start(){
  const api=usesHih(mode)?new HomeeAPI(config.alias||'HUEBRIDGE',credentials):null;
  let mqtt;
  function send(value,origin){
    const id=value.attribute?.node_id??value.node?.id;
    if(route(id)==='hih')api?.send(value);
    if(route(id)==='mqtt')mqtt?.publish(id);
    monitor.update(value,origin);
  }
  const hue=useHue(config)?await discover({config,send,monitor,log}):null;
  const runtime=combine(hue,config,send,monitor);
  const model=runtime.model;
  const nodes=model.entries.map(e=>e.node).filter(n=>route(n.id)==='hih');
  const hihFields=new Map(model.entries.filter(e=>e.hihFields).map(e=>[e.node.id,e.hihFields]));

  if(api)await checkHomeePorts();
  hue?.persist();
  for(const {node,rid} of hue?.model.entries||[]){
    const alias=config.hueNames?.[node.id];
    if(alias&&alias.rid===rid)node.name=alias.name;
  }
  monitor.ready(model);
  control=runtime.control;
  if(api){
    const motors=new Map((config.devices||[]).filter(d=>d.module==='motionblinds')
      .map(d=>[d.id,d.source.voltageType??45]));
    const {plans,commands}=createProjection(model.entries.filter(e=>route(e.node.id)==='hih'),config);
    for(const entry of model.entries)entry.expert=plans.get(entry.node.id)?.summary;
    api.setNodes(nodes,motors,hihFields,plans);
    api.on('inventory-sent',(query,list,sender)=>{
      const ids=list.filter(n=>motors.has(n.id)).map(n=>'#'+n.id);
      const detail=ids.length?ids.slice(0,12).join(', ')+(ids.length>12?' …':''):'keine';
      monitor.record('system',query+' · '+list.length+' Geräte gesendet · MotionBlinds '+detail,null,null,null,null,sender);
    });
    api.on('PUT:attributes',(id,node,target,_parsed,sender)=>{
      const backend=commands.get(Number(id));
      if(backend===undefined)return;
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
  if(usesMqtt(mode)){
    mqtt=startMqtt({settings:config.output,uid:credentials.identity.uid,runtime,monitor});
  }
  runtime.start();
  if(process.connected&&config.devices?.some(d=>d.enabled&&d.module==='homeconnect'))process.send({watch:true});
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
