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
const monitor=createMonitor(mode);
const log=(...args)=>console.log(new Date().toISOString(),'[Manager]',...args);
let control;
process.on('message',async ({id,view,command})=>{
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
  const api=mode==='hih'?new HomeeAPI(config.alias||'HUEBRIDGE',credentials):null;
  let mqtt;
  function send(value,origin){
    api?.send(JSON.stringify(value));
    mqtt?.publish(value.attribute?.node_id??value.node?.id);
    monitor.update(value,origin);
  }
  const hue=useHue(config)?await discover({config,send,monitor,log}):null;
  const runtime=combine(hue,config,send,monitor);
  const model=runtime.model;
  const nodes=model.entries.map(e=>e.node);
  if(api)await checkHomeePorts();
  hue?.persist();
  monitor.ready(model);
  control=runtime.control;
  if(api){
    api.setNodes(nodes);
    api.on('PUT:attributes',(id,node,target,_parsed,sender)=>{
      runtime.command(id,node,target,sender).catch(err=>{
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
  }else if(mode==='mqtt'){
    mqtt=startMqtt({settings:config.output,uid:credentials.identity.uid,runtime,monitor});
  }
  runtime.start();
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
