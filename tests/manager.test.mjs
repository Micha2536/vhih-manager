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

test('Nur MQTT mit echtem Testbroker, Freigaben, Rückmeldung und Abmeldung',{timeout:12000},async t=>{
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
  const output={mode:'mqtt',host,port,ids:[10000,10001],write:[10000]};
  const config=changeDevice(changeDevice(changeDevice({output},demo),{...demo,name:'Nur lesen'}),{...demo,name:'Privat'});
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
  await checkHomeePorts();
  await peer.publishAsync('vhih/'+uid+'/10001/set','{"state":"ON"}');
  await peer.publishAsync(base+'set','{"state":"ON","brightness":153}');
  await until(()=>messages.some(([key,v])=>key===base+'state'&&v.state==='ON'&&v.brightness===153));
  assert.equal(messages.some(([key,v])=>key.endsWith('/10001/state')&&v.state==='ON'),false);
  await withdraw(output,uid,output.ids);
  await until(()=>messages.some(([key,v])=>key===topic&&v===null));
});
