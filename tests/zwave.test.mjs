import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocketServer,WebSocket} from 'ws';
import {connectWave,address} from '../src/modules/zwave-client.mjs';
import {describe,reading} from '../src/modules/zwave-fields.mjs';
import wave,{createWave,scanWave} from '../src/modules/zwave.mjs';
import {waveSetup} from '../src/zwave-setup.mjs';
import {changeDevice} from '../src/catalog.mjs';
import {combine} from '../src/modules/index.mjs';
import {createMonitor} from '../src/monitor.mjs';
import {discovery,decode} from '../src/outputs/discovery.mjs';
import HomeeAPI from '../src/homeeAPI.mjs';

const host='192.168.1.40',port=3000,homeId=123456;
const source={host,port,homeId};
const channel=(endpoint,commandClass=37,value=false)=>[
  {commandClass,property:'currentValue',endpoint,value,metadata:{readable:true}},
  {commandClass,property:'targetValue',endpoint,metadata:{writeable:true,readable:false}}
];
const relay={nodeId:7,name:'Doppelschalter',ready:true,status:4,manufacturerId:12,productType:1,productId:4,
  values:[...channel(0),...channel(2),...channel(1),{commandClass:50,property:'value',propertyKey:9,value:1.5,metadata:{unit:'kWh'}}]};
const sensor={nodeId:8,name:'Fenster',ready:true,status:1,values:[
  {commandClass:113,property:'Access Control',propertyKey:'Door state',value:22},
  {commandClass:49,property:'Air temperature',value:68,metadata:{unit:'°F'}},
  {commandClass:49,property:'Humidity',value:47,metadata:{unit:'%'}},
  {commandClass:128,property:'level',value:80},
  {commandClass:99,property:'code',value:'private',metadata:{secret:true}}]};
const dimmer={nodeId:9,name:'Dimmer',ready:true,values:channel(0,38,99)};
const nodes=[{nodeId:1},relay,sensor,dimmer];
const snapshot={nodes,controller:1,homeId};
const find=()=>scanWave(source,(_,h)=>{queueMicrotask(()=>h.ready(snapshot));return {close(){}}});
async function setup(){
  const wizard=waveSetup(find);
  const result=await wizard.search({host,port});
  const input={scan:result.token,devices:result.devices.map(d=>({nodeId:d.nodeId,name:d.name})),route:'hih'};
  return {cfg:wizard.prepare({},input),wizard,input,result};
}

test('Z-Wave · Auswahl, stabile IDs, keine Rohdaten, kein zweiter Import',async()=>{
  for(const ip of ['example.com','127.0.0.1','8.8.8.8'])assert.throws(()=>address({host:ip,port}));
  const {cfg,wizard,input,result}=await setup();
  assert.deepEqual(result.devices.map(d=>d.nodeId),[7,8,9]);
  assert.equal(JSON.stringify([result,cfg]).includes('private'),false);
  assert.throws(()=>wizard.prepare(cfg,input),/bereits/);
  assert.throws(()=>wizard.prepare({},{...input,scan:'wrong'}));
  const d=cfg.devices[0];
  const next=changeDevice(cfg,{action:'edit',module:'zwave',id:d.id,name:'Bad',source:{host,port:3001,nodeId:42}});
  assert.equal(next.devices[0].source.nodeId,7);
  assert.equal(next.devices[0].source.port,3001);
  assert.deepEqual(describe({...relay,values:[...relay.values].reverse()},homeId),describe(relay,homeId));
  assert.equal(describe({...dimmer,deviceClass:{generic:{key:17},specific:{key:5}}},homeId).points.length,0);
  assert.equal(describe({...relay,deviceClass:{generic:{key:16},specific:{key:5}}},homeId).points.some(p=>p.writable),false);
  assert.equal(reading({type:14,id:{commandClass:113}},23),0);
  assert.equal(reading({type:25,id:{commandClass:113}},8),1);
});

test('Z-Wave · ein Socket, Instanzen, Live-Status, HiH, MQTT und Wiederverbindung',async t=>{
  const {cfg}=await setup();
  let callbacks,connections=0;
  const writes=[];
  const provider=createWave((_,handlers)=>{
    callbacks=handlers;connections++;
    return {close(){},write(...args){writes.push(args)}};
  },5);
  t.mock.method(wave,'start',provider.start);
  t.mock.method(wave,'handleCommand',provider.handleCommand);
  const monitor=createMonitor();
  const runtime=combine(null,cfg,()=>{},monitor);
  monitor.ready(runtime.model);
  const stops=runtime.start();
  t.after(()=>stops.forEach(stop=>stop()));
  assert.equal(connections,1);
  callbacks.ready(snapshot);
  const [a,b,c]=runtime.model.entries;
  const api=Object.create(HomeeAPI.prototype);
  api.setNodes([a.node,b.node,c.node],new Map(),new Map(runtime.model.entries.map(r=>[r.node.id,r.hihFields])));
  const [sw,contact,light]=api.nodesFor({});
  assert.deepEqual(sw.attributes.map(x=>[x.type,x.instance,x.current_value]),[[1,0,0],[1,1,0],[4,0,1500]]);
  assert.equal(contact.state,1);
  assert.equal(contact.attributes.find(x=>x.type===5).current_value,20);
  assert.equal(contact.attributes.find(x=>x.type===14).current_value,1);
  assert.equal(light.attributes[1].current_value,100);
  await runtime.command(sw.attributes[1].id,0,1);
  assert.deepEqual(writes[0],[7,{commandClass:37,endpoint:2,property:'targetValue'},true]);
  assert.equal(a.node.attributes[1].current_value,0);
  callbacks.event({source:'node',nodeId:7,event:'value updated',args:{...channel(2)[0],newValue:true}});
  assert.equal(a.node.attributes[1].current_value,1);
  const d=discovery(a,runtime.model.controls.get(sw.id),'test',true);
  assert.deepEqual(d.commands.map(c=>c.instance),[0,1]);
  assert.equal(d.state['a'+sw.attributes[1].id],'ON');
  assert.equal(discovery(b,{},'test',true).commands.length,0);
  assert.deepEqual(decode(Buffer.from('33'),{},'zwave',false,true),{2:33});
  await runtime.command(light.attributes[1].id,0,100);
  assert.equal(writes.at(-1)[2],99);
  callbacks.event({source:'node',nodeId:7,event:'dead'});
  await assert.rejects(runtime.command(sw.attributes[0].id,0,1));
  callbacks.event({source:'node',nodeId:7,event:'alive'});
  assert.equal(a.node.state,1);
  callbacks.error(Error('offline'));
  assert.equal(a.node.state,2);
  await delay(20);
  assert.equal(connections,2);
  callbacks.ready({...snapshot,nodes:[{...relay,productId:99},sensor,dimmer]});
  await assert.rejects(runtime.command(sw.attributes[0].id,0,1));
  assert.equal(b.node.state,1);
  callbacks.event({source:'controller',event:'node removed',node:sensor});
  assert.equal(b.node.state,2);
});

test('Z-Wave · lokaler WebSocket mit Version, Interview, Ereignis, Schreibantwort und falschem Netz',{timeout:5000},async t=>{
  const wss=new WebSocketServer({host:'127.0.0.1',port:0});
  await once(wss,'listening');
  t.after(()=>{for(const ws of wss.clients)ws.terminate();wss.close()});
  const open=()=>new WebSocket('ws://127.0.0.1:'+wss.address().port);
  const seen=[];
  wss.on('connection',ws=>{
    const send=msg=>ws.send(JSON.stringify(msg));
    send({type:'version',minSchemaVersion:0,maxSchemaVersion:53,homeId});
    ws.on('message',buf=>{
      const msg=JSON.parse(buf);seen.push(msg.command);
      const result=msg.command==='start_listening'?{state:{controller:{homeId,ownNodeId:1},nodes}}:
        msg.command==='node.set_value'?{success:msg.value===true}:{};
      send({type:'result',messageId:msg.messageId,success:true,result});
      if(msg.command==='node.set_value')send({type:'event',event:{source:'node',event:'alive',nodeId:7}});
    });
  });
  assert.equal((await scanWave(source,(s,h)=>connectWave(s,h,open))).length,3);
  const events=[];
  let client;
  await new Promise((resolve,reject)=>{client=connectWave(source,{ready:resolve,error:reject,event:e=>events.push(e)},open)});
  t.after(()=>client.close());
  await client.write(7,channel(1)[1],true);
  await assert.rejects(client.write(7,channel(1)[1],false));
  assert.equal(events[0].event,'alive');
  assert.deepEqual(seen.slice(0,2),['initialize','start_listening']);
  await assert.rejects(scanWave({...source,homeId:42},(s,h)=>connectWave(s,h,open)),/Home-ID/);
});

import {wavePair} from '../src/zwave-pair.mjs';

test('Anlernen und Entfernen · WebSocket-Bestätigung mit Node-ID nach Stopp',{timeout:5000},async t=>{
  const wss=new WebSocketServer({host:'127.0.0.1',port:0});
  await once(wss,'listening');
  t.after(()=>{for(const ws of wss.clients)ws.terminate();wss.close()});
  const open=()=>new WebSocket('ws://127.0.0.1:'+wss.address().port);
  let changes=0;
  const manage=wavePair(()=>changes++,(s,h)=>connectWave(s,h,open),1500);
  wss.on('connection',ws=>{
    const send=msg=>ws.send(JSON.stringify(msg));
    const emit=event=>send({type:'event',event:{source:'controller',event,node:{nodeId:9}}});
    send({type:'version',minSchemaVersion:0,maxSchemaVersion:53,homeId});
    ws.on('message',buf=>{
      const {command,messageId,options}=JSON.parse(buf);
      const mode=command.split('controller.begin_')[1];
      if(mode==='inclusion')assert.equal(options.strategy,0);
      if(mode)emit(mode+' started');
      send({type:'result',messageId,success:true,result:mode?{success:true}:{state:{controller:{homeId},nodes:[]}}});
      if(mode){emit(mode+' stopped');emit(mode==='inclusion'?'node added':'node removed')}
    });
  });
  assert.throws(()=>manage({...source,action:'exclusion'}));
  for(const action of ['inclusion','exclusion']){
    const {ticket}=manage({...source,action,confirm:true});
    assert.throws(()=>manage({...source,action,confirm:true}));
    const status=()=>manage({action:'status',ticket});
    while(!status().done)await delay(5);
    assert.equal(status().nodeId,9);
  }
  assert.equal(changes,2);
});
test('Z-Wave · Ablehnung, falsches Ticket, Abbruch, Stopp ohne Gerät und Zeitlimit',async()=>{
  for(const mode of ['busy','cancel','stop','expiry']){
    let handlers,stops=0;
    const manage=wavePair(()=>assert.fail(),(s,h)=>{
      handlers=h;
      return {close(){},async manage(action,start){if(!start)stops++;return mode!=='busy'}};
    },30,5);
    const {ticket}=manage({...source,action:'inclusion'});
    assert.throws(()=>manage({action:'cancel',ticket:'falsch'}));
    await handlers.ready();
    if(mode==='cancel')manage({action:'cancel',ticket});
    if(mode==='stop')handlers.event({source:'controller',event:'inclusion stopped'});
    await delay(50);
    const state=manage({action:'status',ticket});
    assert.equal(state.done,true);assert.equal(state.nodeId,undefined);
    assert.equal(stops,['cancel','expiry'].includes(mode)?1:0);
  }
});
