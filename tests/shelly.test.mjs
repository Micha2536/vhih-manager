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
