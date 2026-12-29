import test from 'node:test';
import assert from 'node:assert/strict';
import {changeDevice} from '../src/catalog.mjs';
import {combine} from '../src/modules/index.mjs';
import {configureExperts,createProjection,validateExpert} from '../src/expert.mjs';
import HomeeAPI from '../src/homeeAPI.mjs';

const relay=()=>changeDevice({output:{mode:'hih'}},{action:'add',module:'shelly',name:'Relais',
  ip:'192.168.1.25',channels:[{channel:0,fields:['pwr_in']},{channel:1,fields:[]}]});
const build=cfg=>combine(null,cfg,()=>{},{}).model.entries;
const plan={name:'Tor',image:'nodeicon_switch',profile:16,fields:[{id:100001,name:'Status',read:2000006,write:100001}]};
test('Expertenmodus · Vorschau, getrennte Kanäle, Live-Status, Neustart und Rückkehr zur Vorlage',()=>{
  const cfg=relay(),next=structuredClone(cfg);
  const input={action:'expert',id:10000};
  const [card]=configureExperts(cfg,next,{...input,preview:true});
  assert.deepEqual(next,cfg);
  assert.equal(card.fields[1].write,null);
  assert.match(card.fields[2].read,/Kanal 1/);
  const item={id:card.id,rid:card.rid,plan};
  configureExperts(cfg,next,{...input,experts:[item]});
  const restored=JSON.parse(JSON.stringify(next)),entries=build(restored);
  const {commands,plans}=createProjection(entries,restored);
  assert.deepEqual([...commands],[[100001,100001]]);
  const api=Object.create(HomeeAPI.prototype),events=[];
  api.wss={clients:[{readyState:1,send:json=>events.push(JSON.parse(json))}]};
  const node=entries[0].node;
  api.setNodes([node],new Map(),new Map(),plans);
  const a=node.attributes[2];
  a.current_value=a.target_value=1;
  const [result]=api.nodesFor({});
  assert.equal(result.name,'Tor');assert.equal(result.image,'nodeicon_switch');assert.equal(result.profile,16);
  assert.equal(result.attributes.length,1);
  assert.deepEqual(result.attributes[0],{...a,id:100001,instance:0,name:'Status'});
  for(const attribute of node.attributes)api.send({attribute});
  assert.deepEqual(events,[{attribute:result.attributes[0]}]);
  api.send({node});
  assert.deepEqual(events[1].node,result);
  assert.equal(node.name,'Relais');assert.equal(node.attributes.length,3);
  assert.equal(node.attributes[0].current_value,0);
  item.plan=null;
  configureExperts(cfg,next,{...input,experts:[item]});
  assert.deepEqual(next,cfg);
});
test('Expertenmodus · Fremd-IDs, falsche Typen, doppelte Slots und Schreibzugriff auf Sensoren ablehnen',()=>{
  const cfg=relay(),[{node}]=build(cfg);
  for(const change of [{read:999},{write:999},{read:100002},{write:100002},{id:100002,read:100002,write:100002}]){
    assert.throws(()=>validateExpert(node,{...plan,fields:[{...plan.fields[0],...change}]}));
  }
  assert.throws(()=>validateExpert(node,{...plan,fields:[...plan.fields,...plan.fields]}));
  assert.throws(()=>validateExpert(node,{...plan,fields:[]}));
  assert.throws(()=>validateExpert(node,{...plan,image:'../../'}));
  cfg.devices[0].expert={...plan,fields:[{...plan.fields[0],write:null}]};
  const {commands,plans}=createProjection(build(cfg),cfg);
  assert.equal(commands.size,0);
  assert.equal(plans.get(node.id).inventory(node).attributes[0].editable,0);
  cfg.devices[0].expert.fields[0].write=2000006;
  assert.equal(createProjection(build(cfg),cfg).commands.get(100001),2000006);
});
test('Expertenmodus · mehrere Geräte beim Anlegen und unabhängige Hue-Zuordnung',()=>{
  const cfg=changeDevice(relay(),{action:'add',module:'demo_default',name:'Licht'});
  const cards=configureExperts({},cfg,{action:'add',preview:true});
  assert.equal(cards.length,2);
  configureExperts({},cfg,{action:'add',experts:cards.map(({id,rid},i)=>({id,rid,plan:i?null:plan}))});
  assert.deepEqual(cfg.devices[0].expert,plan);
  assert.equal(cfg.devices[1].expert,undefined);
  const hue={id:123,rid:'light-id',name:'Licht',profile:16,attrs:[{id:1231,type:1,min:0,max:1,editable:1,instance:0}]};
  configureExperts({},cfg,{action:'expert',id:hue.id,experts:[{id:hue.id,rid:hue.rid,plan:{...plan,
    fields:[{name:'Licht',id:1231,read:1231,write:null}]}}]},hue);
  const entry={node:{...hue,attributes:hue.attrs},rid:hue.rid};
  assert.equal(createProjection([entry],cfg).commands.size,0);
  assert.equal(createProjection([{...entry,rid:'other'}],cfg).plans.size,0);
});

test('HiH · Typ, Einheit, Schreibschutz und Instanzen gelten für Inventar und Events',()=>{
  const cfg=relay(),entries=build(cfg),node=entries[0].node;
  const fields=node.attributes.map((a,i)=>({id:a.id,name:'Test '+i,type:1,unit:i?'%':'°C',
    read:a.id,write:i?null:a.id,editable:i?0:1}));
  cfg.devices[0].expert=validateExpert(node,{...plan,fields});
  const {plans,commands}=createProjection(entries,cfg);
  assert.deepEqual([...commands],[[fields[0].id,fields[0].id]]);
  const api=Object.create(HomeeAPI.prototype),events=[];
  api.broadcast=e=>events.push(e.attribute);
  api.setNodes([node],new Map(),new Map(),plans);
  const out=api.hihNode(node).attributes;
  assert.equal(new Set(out.map(a=>a.instance)).size,3);
  assert.equal(out[2].instance,node.attributes[2].instance);
  assert.deepEqual(out.map(a=>[a.type,a.unit,a.editable]),[[1,'%C2%B0C',1],[1,'%25',0],[1,'%25',0]]);
  for(const attribute of node.attributes)api.send({attribute});
  assert.deepEqual(events,out);
  assert.notEqual(node.attributes[1].type,1);
  for(const bad of [{type:0},{type:'1'},{type:1.2},{unit:'a\nb'},{editable:2},{editable:0},{write:null}]){
    assert.throws(()=>validateExpert(node,{...plan,fields:[{...fields[0],...bad}]}));
  }
});

import {profiles,images,types} from '../src/homee-catalog.mjs';
test('Expertenkatalog · alle Kennungen auswählbar und vom Server akzeptiert',()=>{
  const [{node}]=build(relay());
  assert.equal(Object.keys(types).length,381);
  assert.equal(Object.keys(profiles).length,146);
  assert.equal(Object.keys(images).length,81);
  assert.equal(profiles[6002],'Geschirrspüler');
  assert.equal(types[214],'Restlaufzeit');
  assert.equal(images.nodeicon_speaker,'Lautsprecher');
  for(const image of Object.keys(images))validateExpert(node,{...plan,image});
  for(const id of Object.keys(profiles))validateExpert(node,{...plan,profile:+id});
  for(const id of Object.keys(types))validateExpert(node,{...plan,fields:[{...plan.fields[0],type:+id}]});
});
