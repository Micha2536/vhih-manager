import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {search,inspect} from '../src/modules/shelly/search.mjs';
import {changeDevice} from '../src/catalog.mjs';
import {combine} from '../src/modules/index.mjs';
import {routes} from '../src/outputs/routing.mjs';

const ip='192.168.1.25';
test('mDNS berücksichtigt nur lokale Shellys und schließt den Socket',async()=>{
  const browser=new EventEmitter();
  let closed=0;
  browser.destroy=()=>closed++;
  browser.query=(name,type)=>{
    const record={name,type,data:'Stecker.'+name,ttl:120};
    for(const address of [ip,ip,'127.0.0.1','203.0.113.1'])
      browser.emit('response',{answers:[record]},{address});
    browser.emit('response',{answers:[{...record,ttl:0},{...record,type:'A'}]},{address:'10.0.0.1'});
  };
  assert.deepEqual(await search(()=>browser,20),[{name:'Stecker',ip}]);
  assert.equal(closed,1);
  browser.query=()=>browser.emit('error',Error('bind'));
  await assert.rejects(search(()=>browser,20),/bind/);
  assert.equal(closed,2);
});
test('RPC erkennt nur Schaltkanäle und deren Messwerte, auch bei Nullwerten',async()=>{
  const call=async(_,method)=>method==='Shelly.GetDeviceInfo'?{id:'Stecker',gen:2}:{
    'switch:1':{output:true,apower:0,aenergy:{total:0}},'switch:0':{output:false},
    'switch:2':{},'switch:17':{output:true},'cover:0':{output:true}};
  assert.deepEqual((await inspect(ip,call)).channels,[
    {channel:0,on:false,fields:[]},{channel:1,on:true,fields:['pwr_in','pwr_out','eng_in']}]);
  await assert.rejects(inspect('127.0.0.1',call));
  await assert.rejects(inspect(ip,async()=>({id:'invalid'})));
});
test('Alpha-2-Messwerte behalten ID und Instanz bei Änderung der Auswahl',()=>{
  const device={id:10000,name:'Stecker',module:'shelly',ip,channel:0,enabled:true,meters:true};
  const cfg={devices:[device],output:{mode:'parallel',ids:[],write:[],hihIds:[10000]}};
  const attrs=c=>combine(null,c,()=>{},{}).model.entries[0].node.attributes.map(a=>[a.id,a.instance]);
  assert.deepEqual(attrs(cfg),[[100001,0],[100002,0],[100003,1],[100004,0],[100005,1]]);
  const edit={...device,action:'edit',name:'Lampe',fields:['pwr_out','eng_in'],route:'mqtt',write:true};
  const updated=changeDevice(cfg,edit);
  assert.deepEqual(attrs(updated),[[100001,0],[100003,1],[100004,0]]);
  assert.equal(routes(updated.output)(10000),'mqtt');
  assert.deepEqual(updated.output.write,[10000]);
  assert.equal(routes(cfg.output)(10000),'hih');
  const paused=changeDevice(updated,{action:'toggle',id:10000,enabled:false});
  assert.deepEqual(paused.output,updated.output);
  const local=changeDevice(paused,{...edit,route:'local'});
  assert.equal(local.devices[0].enabled,false);
  assert.deepEqual(local.output.ids,[]);
  assert.deepEqual(local.output.write,[]);
  assert.throws(()=>changeDevice(cfg,{...edit,fields:['invalid']}));
  assert.throws(()=>changeDevice({...cfg,output:{mode:'hih'}},edit));
});

import {discovery} from '../src/outputs/discovery.mjs';
import {startMqtt} from '../src/outputs/mqtt.mjs';
import {setTimeout as delay} from 'node:timers/promises';

test('Ein Shelly mit zwei Ausgängen, unabhängigen HiH-, Panel- und MQTT-Befehlen und Messwerten',async t=>{
  const channels=[0,1].map(channel=>({channel,fields:['pwr_in','eng_in']}));
  const cfg=changeDevice({},{action:'add',module:'shelly',name:'Doppel',ip,channels});
  const monitor={record(){},mqtt(){}};
  const runtime=combine(null,cfg,()=>{},monitor);
  assert.equal(runtime.model.entries.length,1);
  const [row]=runtime.model.entries;
  const {node}=row;
  const attrs=type=>node.attributes.filter(a=>a.type===type);
  for(const type of [1,267,4])assert.deepEqual(attrs(type).map(a=>a.instance),[0,1]);
  assert.equal(new Set(node.attributes.map(a=>a.id)).size,6);
  const calls=[],on=[false,false];
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const {method,params}=JSON.parse(options.body);
    if(method==='Switch.Set'){
      calls.push(params.id);
      on[params.id]=params.on;
      return Response.json({result:{}});
    }
    assert.equal(method,'Shelly.GetStatus');
    return Response.json({result:Object.fromEntries(on.map((output,i)=>['switch:'+i,
      {output,apower:10+i,aenergy:{total:42+i}}]))});
  });
  node.state=1;
  await Promise.all(attrs(1).map(a=>runtime.command(a.id,node.id,1)));
  assert.deepEqual(calls,[0,1]);
  assert.deepEqual(attrs(267).map(a=>a.current_value),[10,11]);
  assert.deepEqual(attrs(4).map(a=>a.current_value),[42,43]);
  const panel={nodeId:node.id,rid:row.rid,type:1,value:0,instance:0};
  assert.ok((await runtime.control(panel)).ok);
  assert.equal((await runtime.control({...panel,instance:2})).status,409);
  assert.deepEqual(on,[false,true]);
  const d=discovery(row,runtime.model.controls.get(node.id),'test',true);
  assert.equal(d.commands.length,2);
  assert.equal(d.state.state,'OFF');
  assert.equal(d.state['a'+attrs(1)[1].id],'ON');
  const topics=[];
  const client=Object.assign(new EventEmitter(),{connected:true,publishAsync:async()=>{},
    subscribe:topic=>topics.push(topic),publish(){},end(){}});
  const mqtt=startMqtt({settings:{ids:[node.id],write:[node.id]},uid:'test',runtime,monitor,client});
  t.after(()=>mqtt.stop());
  client.emit('connect');
  await delay(5);
  assert.deepEqual(topics,d.commands.map(c=>c.topic));
  client.emit('message',topics[1],Buffer.from('OFF'),{retain:false});
  await delay(10);
  assert.deepEqual(calls,[0,1,0,1]);
  assert.deepEqual(on,[false,false]);
  const edited=changeDevice(cfg,{action:'edit',module:'shelly',name:'Doppel',id:node.id,ip,
    channels:[channels[1],{channel:0,fields:['pwr_in','pwr_out','eng_in']}]});
  const newer=combine(null,edited,()=>{},monitor).model.entries[0].node.attributes;
  for(const a of node.attributes)assert.equal(newer.find(b=>b.id===a.id).instance,a.instance);
  assert.equal(newer.find(a=>a.name.includes('Einspeisung')).instance,2);
});

test('Alpha-3-Einträge nur bestätigt zusammenführen und entfernte IDs reservieren',()=>{
  const devices=[1,0].map((channel,i)=>({channel,id:10000+i,name:'Alt'+i,ip,module:'shelly',enabled:true}));
  const cfg={devices,output:{mode:'parallel',ids:[10001],write:[10001],hihIds:[10000]}};
  const input={...devices[0],action:'edit',channels:[{channel:0},{channel:1}]};
  assert.throws(()=>changeDevice(cfg,input));
  assert.throws(()=>changeDevice(cfg,{...input,mergeIds:[10001],channels:[{channel:1}]}));
  const result=changeDevice(cfg,{...input,mergeIds:[10001]});
  assert.equal(result.devices.length,1);
  assert.deepEqual(result.output.ids,[]);
  assert.deepEqual(result.output.write,[]);
  assert.deepEqual(result.devices[0].channels.map(c=>c.channel),[1,0]);
  assert.equal(changeDevice(result,{action:'add',name:'Test',module:'demo_default'}).devices[1].id,10002);
  assert.equal(cfg.devices.length,2);
});
