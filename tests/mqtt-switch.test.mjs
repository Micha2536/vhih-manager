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
