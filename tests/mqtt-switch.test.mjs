import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {once} from 'node:events';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {Aedes} from 'aedes';
import {connectAsync} from 'mqtt';
import {changeDevice} from '../src/catalog.mjs';
import {withdraw} from '../src/outputs/mqtt.mjs';

test('Ein-Kanal-Schalter · Discovery, Erststart, echte Rückmeldung und Neustart ohne Schaltbefehl',{timeout:16000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-input-'));
  const broker=await Aedes.createBroker();
  const server=net.createServer(broker.handle);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const host='127.0.0.1',port=server.address().port,uid='001122334455';
  const peer=await connectAsync({host,port,protocol:'mqtt',reconnectPeriod:0});
  let proc;
  t.after(async()=>{
    if(proc?.exitCode===null&&!proc.signalCode){proc.kill();await once(proc,'exit')}
    peer.end(true);server.close();broker.close();fs.rmSync(dir,{recursive:true,force:true});
  });
  const base='vhih/'+uid+'/10000/',available=base+'availability',manager='vhih/'+uid+'/availability';
  const configTopic='homeassistant/device/vhih_'+uid+'_10000/config',state=base+'state';
  const messages=[];
  const on=topic=>messages.filter(x=>x[0]===topic).map(x=>x[1]);
  const states=()=>on(state).map(s=>JSON.parse(s).state);
  const wait=async fn=>{
    for(let i=0;i<200;i++){if(fn())return;await delay(20)}
    assert.fail('MQTT-Meldung fehlt · '+JSON.stringify(messages));
  };
  peer.on('message',(topic,data)=>messages.push([topic,data.toString()]));
  await peer.subscribeAsync([configTopic,available,manager,state,'test/set']);
  const output={mode:'mqtt',host,port,ids:[10000],write:[10000]};
  const config=changeDevice({output},{action:'add',module:'mqtt',name:'Schalter',source:{
    host:'192.168.1.25',port,template:'switch',profile:16,points:[{type:1,name:'Kanal',topic:'test/status',command:'test/set'}]}});
  config.devices[0].source.host=host;
  for(const [name,value] of Object.entries({config,identity:{uid,token:'a'.repeat(64)},access:{homee:'b'.repeat(18),admin:'c'.repeat(20)}}))
    fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value));
  const boot=()=>{
    messages.length=0;
    proc=fork('src/worker.mjs',[],{env:{...process.env,DATA_DIR:dir},execArgv:[]});
  };
  const stop=async()=>{
    proc.kill();await once(proc,'exit');
    await wait(()=>on(manager).at(-1)==='offline');
  };
  boot();
  await wait(()=>states().length>0);
  const d=JSON.parse(on(configTopic)[0]);
  assert.deepEqual(d.availability,[{topic:manager},{topic:available}]);
  assert.equal(d.availability_mode,'all');
  assert.equal(on(manager).at(-1),'online');
  assert.equal(on(available).at(-1),'online');
  assert.equal(states()[0],'OFF');
  assert.deepEqual(on('test/set'),[]);
  await peer.publishAsync(base+'set','ON');
  await wait(()=>on('test/set').includes('ON'));
  assert.equal(states().at(-1),'OFF');
  await peer.publishAsync('test/status','ON');
  await wait(()=>states().includes('ON'));
  await peer.publishAsync(base+'set','OFF');
  await wait(()=>on('test/set').includes('OFF'));
  await stop();
  boot();
  await wait(()=>states().length>=2);
  assert.deepEqual(states(),['ON','ON']);
  assert.deepEqual(on('test/set'),[]);
  await stop();
  await peer.publishAsync('test/status','OFF',{retain:true,qos:1});
  boot();
  await wait(()=>states().length>0);
  assert.equal(states()[0],'OFF');
  assert.deepEqual(on('test/set'),[]);
  await stop();
  await withdraw(output,uid,[10000]);
  await wait(()=>on(manager).at(-1)===''&&on(available).at(-1)===''&&on(configTopic).at(-1)==='');
});

test('Discovery · Sensor ohne Messwerte, zwei Kanäle und eigenes JSON-Thema',{timeout:12000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-availability-'));
  const broker=await Aedes.createBroker();
  const server=net.createServer(broker.handle);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const host='127.0.0.1',port=server.address().port,uid='112233445566';
  const peer=await connectAsync({host,port,protocol:'mqtt',reconnectPeriod:0});
  let proc;
  t.after(async()=>{
    if(proc?.exitCode===null&&!proc.signalCode){proc.kill();await once(proc,'exit')}
    peer.end(true);server.close();broker.close();fs.rmSync(dir,{recursive:true,force:true});
  });
  let dualClient;
  broker.on('subscribe',(subscriptions,client)=>{
    if(subscriptions.some(s=>s.topic==='room/1/state'))dualClient=client;
  });
  const messages=new Map();
  const base='vhih/'+uid+'/';
  peer.on('message',(topic,data)=>messages.set(topic.slice(base.length),data.toString()));
  await peer.subscribeAsync(base+'#');
  async function wait(fn){
    for(let i=0;i<350;i++){if(fn())return;await delay(20)}
    assert.fail(JSON.stringify([...messages]));
  }
  let config={output:{mode:'mqtt',host,port,ids:[10000,10001,10002],write:[10001]}};
  const sensor=[{name:'Temperatur',type:5,topic:'room/temp'},{name:'Feuchte',type:7,topic:'room/humidity'}];
  const dual=[1,2].map(n=>({name:'Kanal '+n,type:1,topic:'room/'+n+'/state',command:'room/'+n+'/set'}));
  const availability={topic:'room/status',path:'device.online',online:'true',offline:'false'};
  for(const [name,source] of [['Klima',{points:sensor}],['Schalter',{points:dual}],['Mit LWT',{points:sensor,availability}]]){
    config=changeDevice(config,{action:'add',module:'mqtt',name,source:{host:'192.168.1.25',port,...source}});
  }
  for(const d of config.devices)d.source.host=host;
  for(const [name,value] of Object.entries({config,identity:{uid,token:'a'.repeat(64)},access:{homee:'b'.repeat(18),admin:'c'.repeat(20)}}))
    fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value));
  proc=fork('src/worker.mjs',[],{env:{...process.env,DATA_DIR:dir},execArgv:[]});
  const online=id=>messages.get(id+'/availability')==='online';
  await wait(()=>online(10000)&&online(10001)&&messages.has('10001/state')&&messages.has('10000/state'));
  assert.deepEqual(JSON.parse(messages.get('10000/state')),{});
  assert.deepEqual(Object.values(JSON.parse(messages.get('10001/state'))),['OFF','OFF']);
  assert.equal(online(10002),false);
  await peer.publishAsync('room/status','{"device":{"online":true}}');
  await wait(()=>online(10002));
  await peer.publishAsync('room/temp','22.5');
  await wait(()=>messages.get('10002/state')?.includes('22.5'));
  await peer.publishAsync('room/humidity','invalid');
  await peer.publishAsync('room/status','{"device":{"online":false}}');
  await wait(()=>!online(10002));
  assert.equal(online(10000),true);
  await peer.publishAsync('room/temp','24');
  await wait(()=>messages.get('10000/state')?.includes('24'));
  assert.equal(online(10002),false);
  await peer.publishAsync('room/status','{"device":{"online":true}}');
  await wait(()=>online(10002)&&messages.get('10002/state')?.includes('24'));
  await peer.publishAsync('room/2/state','ON');
  await wait(()=>Object.values(JSON.parse(messages.get('10001/state')))[1]==='ON');
  dualClient.conn.destroy();
  await wait(()=>!online(10001));
  assert.ok(online(10000));
  messages.delete('10001/state');
  await wait(()=>online(10001)&&messages.has('10001/state'));
  assert.deepEqual(Object.values(JSON.parse(messages.get('10001/state'))),['OFF','ON']);
});
