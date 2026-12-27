import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {Aedes} from 'aedes';
import {connectAsync} from 'mqtt';
import {changeDevice} from '../src/catalog.mjs';
import {combine} from '../src/modules/index.mjs';
import {readBus,decodeRegister} from '../src/modules/modbus.mjs';
import {decodeInput} from '../src/modules/mqtt-input.mjs';
import {motionRequest,motionCommand} from '../src/modules/motionblinds.mjs';
import {account} from '../src/modules/velux.mjs';
import {discovery,decode} from '../src/outputs/discovery.mjs';

const host='192.168.1.25';
const add=(module,source)=>changeDevice({},{action:'add',module,source,name:'Test'});
const bus={host,port:502,unit:2,interval:10,points:[0,1].map(address=>({
  type:5,name:'Fühler '+address,address,format:'i16',factor:0.1,bank:address?'holding':'input'}))};
const source={host,port:1883,points:[
  {type:5,name:'Temperatur',topic:'test/status',path:'a.temp'},
  {type:1,name:'Schalter',topic:'test/switch',command:'test/command'}]};
const model=cfg=>combine(null,cfg,()=>{},{record(){}}).model;
test('Modbus: zwei Fühler, feste Instanzen und IDs nach Bearbeitung',()=>{
  const cfg=add('modbus',bus);
  const a=model(cfg).entries[0].node.attributes;
  assert.deepEqual(a.map(r=>r.instance),[0,1]);
  assert.ok(a.every(r=>!r.editable&&r.minimum<0));
  const device=structuredClone(cfg.devices[0]);
  device.source.points.shift();
  const updated=changeDevice(cfg,{...device,action:'edit'});
  const [b]=model(updated).entries[0].node.attributes;
  assert.equal(b.id,a[1].id);
  assert.equal(b.instance,1);
  assert.throws(()=>add('modbus',{...bus,host:'example.org'}));
  assert.throws(()=>add('modbus',{...bus,points:[{...bus.points[0],format:'float',address:65535}]}));
  assert.equal(decodeRegister(Buffer.from('00004120','hex'),{format:'float',factor:1,swap:true}),10);
});
test('Modbus TCP liest FC04 und FC03 mit Unit und Vorzeichen',async t=>{
  const received=[];
  const server=net.createServer(socket=>socket.on('data',req=>{
    received.push([req[6],req[7],req.readUInt16BE(8),req.readUInt16BE(10)]);
    const response=Buffer.alloc(11);
    req.copy(response,0,0,8);
    response.writeUInt16BE(5,4);
    response[8]=2;
    response.writeInt16BE(req[7]===4?-45:237,9);
    socket.write(response);
  }));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const data=await readBus({...bus,host:'127.0.0.1',port:server.address().port});
  assert.deepEqual(data,[-4.5,23.7]);
  assert.deepEqual(received,[[2,4,0,1],[2,3,1,1]]);
});
test('MQTT-Eingang trennt Befehle und Status',()=>{
  const [p,s]=source.points;
  assert.throws(()=>add('mqtt',{...source,points:[p,{...s,command:p.topic}]}));
  assert.throws(()=>add('mqtt',{...source,points:[{...p,topic:'vhih/other/state'}]}));
  assert.throws(()=>decodeInput(Buffer.from('{"a":{}}'),p));
  assert.equal(decodeInput(Buffer.from('{"a":{"temp":-5.2}}'),p),-5.2);
  assert.equal(decodeInput(Buffer.from('false'),s),0);
});
test('MQTT-Eingang mit lokalem Broker, Schaltbefehl und Rückmeldung',{timeout:6000},async t=>{
  const broker=await Aedes.createBroker();
  const server=net.createServer(broker.handle);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port;
  const peer=await connectAsync({host:'127.0.0.1',port,protocol:'mqtt',reconnectPeriod:0});
  let stop;
  t.after(()=>{stop?.();peer.end(true);server.close();broker.close()});
  await peer.subscribeAsync('test/command');
  await peer.publishAsync('test/status','{"a":{"temp":-6.5}}',{retain:true,qos:1});
  await peer.publishAsync('test/switch','OFF',{retain:true,qos:1});
  const cfg=add('mqtt',{...source,port});
  cfg.devices[0].source.host='127.0.0.1';
  const mqttStateDir=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-input-'));
  t.after(()=>fs.rmSync(mqttStateDir,{recursive:true,force:true}));
  let ready,changed;
  const online=new Promise(r=>ready=r),ack=new Promise(r=>changed=r);
  const runtime=combine(null,cfg,data=>{
    if(data.node?.state===1)ready();
    if(data.attribute?.type===1&&data.attribute.current_value===1)changed();
  },{record(){}},{mqttStateDir});
  [stop]=runtime.start();
  await online;
  const row=runtime.model.entries[0];
  assert.equal(row.node.attributes[0].current_value,-6.5);
  const msg=once(peer,'message');
  await runtime.command(row.node.attributes[1].id,row.node.id,1);
  const [topic,bytes]=await msg;
  assert.equal(topic,'test/command');assert.equal(bytes.toString(),'ON');
  assert.equal(row.node.attributes[1].current_value,0);
  await peer.publishAsync('test/switch','ON');
  await ack;
  const d=discovery(row,runtime.model.controls.get(row.node.id),'uid',true);
  assert.equal(d.state.state,'ON');
  assert.equal(d.config.components.schalter.name,'Schalter');
});
test('MotionBlinds adressiert nur den Motor im Gateway und exportiert einen Antrieb',async()=>{
  const motor={host,mac:'AABBCCDDEEFF'};
  const cfg=add('motionblinds',motor);
  const runtime=model(cfg),row=runtime.entries[0];
  const d=discovery(row,runtime.controls.get(row.node.id),'uid',true);
  assert.equal(d.config.components.cover.position_open,0);
  const voltage=row.node.attributes.find(a=>a.type===195);
  const component=d.config.components['a'+voltage.id];
  assert.equal(component.device_class,'voltage');
  assert.equal(component.unit_of_measurement,'V');
  assert.equal(component.name,'Akkuspannung');
  assert.deepEqual(decode(Buffer.from('STOP'),{},'motionblinds'),{135:2});
  assert.deepEqual(decode(Buffer.from('37'),{},'motionblinds',true),{15:37});
  assert.throws(()=>decode(Buffer.from('137'),{},'motionblinds',true));
  const list={token:'0'.repeat(16),data:[{mac:motor.mac,deviceType:'10000000'}]};
  const send=async(_,r)=>r.msgType==='GetDeviceList'?list:r;
  const req=await motionRequest(motor,'x'.repeat(16),motionCommand(15,35),send);
  assert.deepEqual(req.data,{targetPosition:35});
  assert.equal(req.mac,motor.mac);
  assert.equal(req.msgType,'WriteDevice');
  assert.equal(motionCommand(135,2).operation,2);
  await assert.rejects(motionRequest({...motor,mac:'000000000000'},'x'.repeat(16),{},send));
});
test('VELUX aktualisiert Zugang einmal, prüft Ziel und invertiert Position',async()=>{
  let refresh=0,saved,body;
  const client=account(()=>({client_id:'app',client_secret:'secret',refresh_token:'old',sign_key_id:'key'}),
    next=>saved=next,async(endpoint,options)=>{
      if(endpoint==='oauth2/token'){refresh++;return {access_token:'access',refresh_token:'new'}}
      if(endpoint==='api/homestatus')return {body:{home:{id:'home',modules:[{id:'motor',bridge:'b',current_position:25}]}}};
      body=JSON.parse(options.body);return {};
    });
  const s={home:'home',motor:'motor'};
  const [state]=await Promise.all([client.status(s),client.status(s)]);
  assert.equal(refresh,1);assert.equal(saved.refresh_token,'new');
  assert.equal(state.position,75);
  await client.move(s,15,30);
  assert.equal(body.home.modules[0].target_position,70);
  await assert.rejects(client.move({...s,motor:'other'},15,10));
});

test('HiH und Panel verwenden dieselbe Motorinstanz, MQTT folgt und Statuscodes sind keine Befehle',async t=>{
  const {default:motion,motionState}=await import('../src/modules/motionblinds.mjs');
  const sent=[],writes=[],states=[];
  t.mock.method(motion,'start',ctx=>{
    ctx.motion=motionState(ctx.emit);
    states.push(ctx.motion);
    ctx.motion.update({position:0});
    ctx.online(true);
  });
  t.mock.method(motion,'handleCommand',ctx=>ctx.motion.command(ctx.attribute.type,ctx.value,
    async(data,onSent)=>{writes.push(data);onSent()}));
  const cfg=changeDevice(add('motionblinds',{host,mac:'AABBCCDDEEFF0001'}),
    {action:'add',module:'motionblinds',source:{host,mac:'AABBCCDDEEFF0002'},name:'Zwei'});
  const runtime=combine(null,cfg,msg=>{if(msg.attribute)sent.push({...msg.attribute})},{record(){}});
  runtime.start();
  const [first,second]=runtime.model.entries;
  const controls=runtime.model.controls.get(first.node.id);
  const mqtt=()=>discovery(first,controls,'test',true).state;
  const direction=first.node.attributes[1];
  assert.equal(direction.maximum,4);
  assert.equal(controls[135].max,2);
  await runtime.command(direction.id,first.node.id,1,'HiH');
  assert.equal(mqtt().cover_state,'closing');
  assert.equal(second.node.attributes[1].current_value,0);
  assert.equal(direction.target_value,1);
  assert.equal(direction.last_value,0);
  await runtime.command(direction.id,first.node.id,0,'HiH');
  assert.equal(mqtt().cover_state,'opening');
  states[0].update({position:0},'Report');
  assert.equal(mqtt().cover_state,'open');
  const panel=(type,value)=>runtime.control({rid:first.rid,nodeId:first.node.id,type,value});
  assert.ok((await panel(15,100)).ok);
  states[0].update({position:100},'Report');
  assert.equal(mqtt().cover_state,'closed');
  await assert.rejects(runtime.command(direction.id,0,3),/Ungültiger Wert/);
  assert.equal((await panel(135,4)).status,409);
  assert.deepEqual(writes,[{operation:0},{operation:1},{targetPosition:100}]);
  assert.deepEqual(sent.filter(a=>a.id===direction.id).map(a=>a.current_value),[0,4,3,0,4,1]);
});

test('HiH-Spannungsanzeige lässt sich am gleichen Motor umstellen',()=>{
  const source={host,mac:'AABBCCDDEEFF0001'};
  let cfg=add('motionblinds',source);
  const id=cfg.devices[0].id;
  const edit=voltageType=>changeDevice(cfg,{action:'edit',module:'motionblinds',id,name:'Test',source:{...source,voltageType}});
  for(const type of [3,195,45]){
    cfg=edit(type);
    assert.equal(cfg.devices[0].source.voltageType??45,type);
    assert.equal(cfg.devices[0].id,id);
    assert.equal(model(cfg).entries[0].node.attributes[2].type,195);
  }
  assert.throws(()=>edit(999),/Akkuspannung/);
});

test('Modbus TCP liefert gültige Register trotz SMA-Fehlwert und illegaler Adresse',async t=>{
  const server=net.createServer(socket=>socket.on('data',req=>{
    const index=req.readUInt16BE(8);
    const response=Buffer.alloc(index===1?9:11);
    req.copy(response,0,0,8);
    response.writeUInt16BE(response.length-6,4);
    response[8]=2;
    if(index===1)response[7]|=0x80;
    else response.writeInt16BE(index===0?-32768:240,9);
    socket.write(response);
  }));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const points=[0,1,2].map(address=>({...bus.points[0],address,sma:true}));
  const values=await readBus({...bus,host:'127.0.0.1',port:server.address().port,points});
  assert.deepEqual(values,[null,null,24]);
});
