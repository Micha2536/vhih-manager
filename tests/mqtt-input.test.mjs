import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {Aedes} from 'aedes';
import {connectAsync} from 'mqtt';
import {mqttTemplates} from '../src/modules/mqtt-profiles.mjs';
import {normalize} from '../src/modules/sources.mjs';
import mqtt,{previewInput,decodeInput} from '../src/modules/mqtt-input.mjs';
import {combine} from '../src/modules/index.mjs';
import {discovery} from '../src/outputs/discovery.mjs';

const settings=id=>{
  const t=mqttTemplates.find(x=>x.id===id);
  return normalize('mqtt',{host:'192.168.1.25',port:1883,template:id,profile:t.profile,base:t.base,
    points:t.points.map(p=>({...p,topic:p.topic.replace('{topic}',t.base),command:p.command?.replace('{topic}',t.base)}))});
};
const model=source=>combine(null,{devices:[{module:'mqtt',name:'Test',id:10001,enabled:true,source}]},()=>{},{record(){}}).model;
test('MQTT-Vorlagen behalten Profil, Einheiten und Instanzen',()=>{
  for(const t of mqttTemplates){
    const source=settings(t.id);
    const m=model(source),row=m.entries[0];
    assert.equal(row.node.profile,t.profile);
    const d=discovery(row,m.controls.get(10001),'test',true);
    assert.equal(Object.keys(d.config.components).length,t.points.length);
    assert.equal(d.commands.length,t.points.filter(p=>p.command).length);
    for(const a of row.node.attributes){
      if(a.type===4)assert.equal(d.config.components['a'+a.id].unit_of_measurement,'kWh');
    }
  }
  const both=settings('dual');
  const attrs=model(both).entries[0].node.attributes;
  assert.deepEqual(attrs.map(a=>a.instance),[0,1]);
  assert.throws(()=>normalize('mqtt',{...both,points:both.points.slice(1)},both));
  const replacement=normalize('mqtt',{...both,points:[{...both.points[0],slot:undefined}]},both);
  assert.equal(replacement.points[0].instance,0);
  assert.ok(replacement.points[0].slot>both.last);
  const next=normalize('mqtt',{...both,profile:0,points:both.points.map(p=>({...p,name:'Test '+p.instance}))},both);
  assert.deepEqual(model(next).entries[0].node.attributes.map(a=>a.id),attrs.map(a=>a.id));
});
test('MQTT · Faktor, Offset und Eingabegrenzen',()=>{
  const s=settings('climate'),p={...s.points[0],slot:undefined};
  assert.equal(decodeInput(Buffer.from('{"temperature":231}'),{...p,factor:0.1,offset:-2}),21.1);
  assert.throws(()=>decodeInput(Buffer.from('{"temperature":231}'),{...p,max:200}));
  for(const patch of [{topic:'vhih/test'},{topic:'x/#'},{factor:0},{min:200,max:1},{path:'a..b'},{step:0}]){
    assert.throws(()=>normalize('mqtt',{...s,points:[{...p,...patch}]}));
  }
  assert.equal(normalize('mqtt',{...s,points:Array(64).fill(p)}).points.length,64);
  assert.throws(()=>normalize('mqtt',{...s,points:Array(65).fill(p)}));
});
test('MQTT-Vorschau liest retained JSON, meldet fehlende Pfade und sendet keine Befehle',{timeout:6000},async t=>{
  const broker=await Aedes.createBroker();
  const server=net.createServer(broker.handle);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const host='127.0.0.1',port=server.address().port;
  const peer=await connectAsync({host,port,protocol:'mqtt',reconnectPeriod:0});
  t.after(()=>{peer.end(true);server.close();broker.close()});
  const source={...settings('zigbee-plug'),host,port};
  await peer.publishAsync(source.base,'{"state":"ON","power":21,"energy":1.2,"voltage":230}',{retain:true,qos:1});
  const commands=[];
  broker.on('publish',packet=>{if(packet.topic===source.points[0].command)commands.push(packet.payload.toString())});
  const {values,errors}=await previewInput(source,2000);
  assert.deepEqual(values,[1,21,1.2,230,null]);
  assert.equal(errors.at(-1),'JSON-Pfad prüfen');
  assert.deepEqual(commands,[]);
  await peer.subscribeAsync(source.points[0].command);
  const delivered=once(peer,'message');
  await mqtt.handleCommand({client:peer,device:{source},attribute:{instance:0},value:0});
  const [topic,bytes]=await delivered;
  assert.equal(topic,source.points[0].command);
  assert.equal(bytes.toString(),'{"state":"OFF"}');
  const check=await previewInput({...source,availability:{topic:source.base,path:'state',online:'on',offline:'off'}},2000);
  assert.equal(check.available,true);
  assert.equal(check.received,true);
  const missing=await previewInput({...settings('switch'),host,port},350);
  assert.deepEqual(missing.errors,['Keine Nachricht']);
});

test('Erreichbarkeit · eigene Themen und eindeutige Statuswerte',()=>{
  const s=settings('switch'),availability={topic:'haus/licht/availability'};
  assert.deepEqual(normalize('mqtt',{...s,availability},s).availability,
    {...availability,path:'',online:'online',offline:'offline'});
  for(const change of [{topic:'vhih/status'},{topic:'test/#'},{topic:s.points[0].command},{online:'Offline'},{path:'a..b'}])
    assert.throws(()=>normalize('mqtt',{...s,availability:{...availability,...change}},s));
});
