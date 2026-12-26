import {WebSocket} from 'ws';
import {validSelection,routes} from '../src/outputs/routing.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {Aedes} from 'aedes';
import {connectAsync} from 'mqtt';
import {changeDevice} from '../src/catalog.mjs';
import {combine} from '../src/modules/index.mjs';
import {createMonitor} from '../src/monitor.mjs';
import {connect} from '../src/modules/hue/werte.mjs';
import {loadBase,reconcile} from '../src/modules/hue/bestand.mjs';
import {discovery,decode} from '../src/outputs/discovery.mjs';
import {withdraw} from '../src/outputs/mqtt.mjs';
import {checkHomeePorts} from '../src/ports.mjs';

const demo={action:'add',module:'demo_default',name:'Testlicht'};
test('Kanalzuordnung bleibt bei Pause und Neustart erhalten',async()=>{
  const shelly={action:'add',module:'shelly',name:'Stecker',ip:'192.168.1.40',channel:0,meters:true};
  const cfg=changeDevice(changeDevice({},shelly),demo);
  const paused=changeDevice(cfg,{action:'toggle',id:10000,enabled:false});
  assert.throws(()=>changeDevice(cfg,{...shelly,name:'Noch einmal'}));
  const runtime=combine(null,paused,()=>{},createMonitor());
  assert.deepEqual(runtime.model.entries.map(e=>e.node.id),[10000,10001]);
  assert.deepEqual(runtime.model.entries[0].node.attributes.map(a=>a.type),[1,267,267,4,4]);
  await assert.rejects(runtime.command(100001,10000,1));
  await runtime.command(100012,10001,64);
  assert.equal(runtime.model.controls.get(10001)[2].value,64);
  const restored=combine(null,cfg,()=>{},createMonitor());
  assert.deepEqual(restored.model.entries[1].node.attributes.map(a=>a.id),[100011,100012]);
});
test('Hue-Wiederherstellung, getrennte Nummern und kombinierte MQTT-Befehle',async()=>{
  const light={id:'lamp',type:'light',id_v1:'/lights/1',metadata:{name:'Licht'},on:{on:true},
    dimming:{brightness:80},color:{xy:{x:0.3,y:0.3}},color_temperature:{mirek:330,mirek_valid:true,mirek_schema:{mirek_minimum:153,mirek_maximum:500}}};
  const data={light:[light],room:[],zone:[],grouped_light:[],zigbee_connectivity:[],device:[]};
  const saved={version:1,identity:'HUEBRIDGE',entries:reconcile(loadBase(null),data).entries};
  const model=reconcile(loadBase(saved),data);
  const puts=[];
  const hue=connect(model,()=>{},async(...args)=>puts.push(args),()=>{});
  hue.event(light,false,false);
  const runtime=combine({...hue,model},changeDevice({},demo),()=>{},createMonitor());
  assert.deepEqual(runtime.model.entries.map(r=>r.node.id),[101,10000]);
  assert.deepEqual(model.entries[0].node.attributes.map(a=>a.id),saved.entries[0].node.attributes.map(a=>a.id));
  const controls=model.controls.get(101);
  const entity=discovery(model.entries[0],controls,'demo',false);
  assert.equal(entity.commandTopic,null);
  assert.equal(entity.state.color_temp,330);
  assert.equal(entity.state.brightness,204);
  const decodeLight=obj=>decode(Buffer.from(JSON.stringify(obj)),controls,'light');
  for(const payload of [{brightness:-1},{brightness:256},{color_temp:501},{state:'toggle'},{color:{r:1,g:0,b:2},color_temp:250}])
    assert.throws(()=>decodeLight(payload));
  const values=decodeLight({state:'ON',brightness:153,color_temp:250});
  const result=await runtime.control({nodeId:101,rid:'lamp',type:2,value:60,values,sender:'MQTT'});
  assert.equal(result.ok,true);
  assert.deepEqual(puts,[['light','lamp',{on:{on:true},dimming:{brightness:60},color_temperature:{mirek:250}}]]);
});

test('Nur ein Ziel pro Gerät und kompatible MQTT-Funktionen',()=>{
  const snapshot={ready:true,devices:[{id:1,mqtt:true,controls:{1:{}}},{id:2,mqtt:false},{id:3,mqtt:true}]};
  const output={mode:'parallel',ids:[1],hihIds:[2],write:[1]};
  assert.equal(validSelection(output,snapshot,{}),true);
  assert.deepEqual([1,2,3].map(routes(output)),['mqtt','hih','local']);
  for(const change of [{hihIds:[1]},{ids:[2],write:[],hihIds:[]},{ids:[1,3],write:[3]},{hihIds:[555]}])
    assert.equal(validSelection({...output,...change},snapshot,{}),false);
  assert.throws(()=>routes({...output,hihIds:[1]}));
});

for(const mode of ['mqtt','parallel'])test(mode+' mit echtem Testbroker, Freigaben, Rückmeldung und Abmeldung',{timeout:12000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-mqtt-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const broker=await Aedes.createBroker();
  const server=net.createServer(broker.handle);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();broker.close()});
  const host='127.0.0.1',port=server.address().port;
  const peer=await connectAsync({host,port,protocol:'mqtt',reconnectPeriod:0});
  t.after(()=>peer.end(true));
  const messages=[];
  peer.on('message',(topic,data)=>messages.push([topic,data.length?JSON.parse(data.toString()):null]));
  await peer.subscribeAsync(['homeassistant/device/+/config','vhih/+/+/state']);
  const output={mode,host,port,ids:[10000,10001],write:[10000],hihIds:mode==='parallel'?[10003]:[]};
  const config=changeDevice(changeDevice(changeDevice({output},demo),{...demo,name:'Nur lesen'}),{...demo,name:'Privat'});
  if(mode==='parallel')config.devices.push({...config.devices[0],id:10003,name:'Nur HiH'});
  const uid='001122334455';
  for(const [name,value] of Object.entries({config,identity:{uid,token:'a'.repeat(64)},access:{homee:'b'.repeat(18),admin:'c'.repeat(20)}}))
    fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value));
  const proc=fork('src/worker.mjs',[],{env:{...process.env,DATA_DIR:dir},execArgv:[]});
  t.after(()=>proc.kill());
  async function until(fn){
    for(let i=0;i<120;i++){if(fn())return;await delay(20)}
    assert.fail('MQTT-Meldung fehlt');
  }
  const topic='homeassistant/device/vhih_'+uid+'_10000/config';
  const base='vhih/'+uid+'/10000/';
  await until(()=>messages.filter(([topic])=>topic.endsWith('/config')).length>=2);
  assert.equal(messages.some(([topic])=>topic.includes('10002')),false);
  assert.equal(messages.find(([key])=>key===topic)[1].components.licht.command_topic,base+'set');
  const responses=[];
  if(mode==='mqtt')await checkHomeePorts();
  else{
    const ws=new WebSocket('ws://127.0.0.1:7681/connection?access_token='+'a'.repeat(64));
    t.after(()=>ws.terminate());
    await once(ws,'open');
    ws.on('message',buf=>responses.push(JSON.parse(buf)));
    ws.send('GET:nodes');
    await until(()=>responses.length);
    assert.deepEqual(responses[0].nodes.map(n=>n.id),[10003]);
    ws.send('PUT:nodes/0/attributes?IDs=100001,100021,100031&target_value=1');
    await until(()=>responses.some(r=>r.attribute?.id===100031));
    proc.send({id:9,view:'devices'});
    const [{data}]=await once(proc,'message');
    assert.deepEqual(data.devices.map(d=>[d.output,d.controls[1].value]),[['mqtt',0],['mqtt',0],['local',0],['hih',1]]);
    assert.equal(data.clients,1);
    assert.equal(data.broker,true);
  }
  await peer.publishAsync('vhih/'+uid+'/10001/set','{"state":"ON"}');
  await peer.publishAsync(base+'set','{"state":"ON","brightness":153}');
  await until(()=>messages.some(([key,v])=>key===base+'state'&&v.state==='ON'&&v.brightness===153));
  assert.equal(messages.some(([key,v])=>key.endsWith('/10001/state')&&v.state==='ON'),false);
  assert.ok(responses.every(r=>!r.attribute||r.attribute.node_id===10003));
  assert.ok(!messages.some(([key])=>key.includes('10003')));
  await withdraw(output,uid,output.ids);
  await until(()=>messages.some(([key,v])=>key===topic&&v===null));
});

test('HiH liefert beide Rollos mit stabilen IDs über GET:Nodes und GET:all', {timeout:8000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-rollos-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let config={output:{mode:'hih'},lastDeviceId:10004};
  for(const n of [1,2])config=changeDevice(config,{action:'add',module:'motionblinds',route:'hih',
    name:'Rollo '+n,source:{host:'192.168.1.31',mac:'AABBCCDDEEFF000'+n}});
  const token='a'.repeat(64);
  for(const [name,value] of Object.entries({config,identity:{uid:'001122334455',token},access:{homee:'b'.repeat(18),admin:'c'.repeat(20)}}))
    fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value));
  // No gateway credentials, so the worker must publish the nodes even when offline.
  const proc=fork('src/worker.mjs',[],{env:{...process.env,DATA_DIR:dir},execArgv:[]});
  t.after(()=>proc.kill());
  for(let i=0;i<60;i++){
    proc.send({id:i,view:'devices'});
    const [{data}]=await once(proc,'message');
    if(data.ready)break;
    await delay(30);
  }
  const ws=new WebSocket('ws://127.0.0.1:7681/connection?access_token='+token);
  t.after(()=>ws.terminate());
  await once(ws,'open');
  for(const query of ['GET:Nodes','GET:all']){
    ws.send(query);
    const message=JSON.parse((await once(ws,'message'))[0]);
    const nodes=(message.all||message).nodes;
    assert.deepEqual(nodes.map(n=>n.id),[10005,10006]);
    for(const n of nodes){
      assert.equal(n.profile,2004);
      const voltage=n.attributes[2];
      assert.deepEqual([voltage.name,voltage.unit,voltage.editable,voltage.step_value],['Accuspannung','text',0,0.01]);
      assert.equal(voltage.data,'–');
      assert.equal(n.image,'nodeicon_shutter');
      assert.equal(decodeURIComponent(n.attributes[0].unit),'%');
      assert.deepEqual(n.attributes.map(a=>[a.id,a.node_id,a.type]),[15,135,45].map((type,i)=>[n.id*10+i+1,n.id,type]));
    }
  }
  proc.send({id:99,view:'events'});
  const [{data}]=await once(proc,'message');
  for(const query of ['GET:Nodes','GET:all']){
    assert.ok(data.events.some(e=>e.text===query+' · 2 Geräte gesendet · MotionBlinds #10005, #10006'&&e.sender.includes('WS-')));
  }
});
