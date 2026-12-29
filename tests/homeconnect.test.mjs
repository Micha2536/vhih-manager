import test from 'node:test';
import assert from 'node:assert/strict';
import {homeConnect,consumeEvents} from '../src/homeconnect.mjs';
import {combine} from '../src/modules/index.mjs';
import {updateAppliance} from '../src/modules/homeconnect.mjs';
import {discovery} from '../src/outputs/discovery.mjs';
import {configureExperts,createProjection} from '../src/expert.mjs';
import {publicModules} from '../src/catalog.mjs';

const haId='BSH-example-1';
const list={data:{homeappliances:[{name:'Geschirrspüler',type:'Dishwasher',brand:'Bosch',haId,connected:true}]}};
const device={verification_uri:'https://api.home-connect.com/verify',user_code:'TEST',device_code:'internal-only',expires_in:300,interval:5};
const clientId='abc123'.repeat(10);
test('Home Connect · Device Flow, Wartezeiten, Tokenwechsel, Geräteauswahl und Expertenvorschau',async()=>{
  let t=1000,stored,requests=0;
  const responses=[device,{error:'authorization_pending'},{error:'slow_down'},
    {access_token:'test-access',refresh_token:'test-refresh',expires_in:120},
    {access_token:'renewed',expires_in:86400},list];
  const api=homeConnect({now:()=>t,get:()=>stored,save:v=>stored=v,request:async(url,options)=>{
    requests++;
    assert.equal(new URL(url).origin,'https://api.home-connect.com');
    if(requests===1)assert.equal(options.body.get('scope'),'IdentifyAppliance Monitor');
    if(requests===5)assert.equal(options.body.get('refresh_token'),'test-refresh');
    if(requests===6)assert.equal(options.headers.Authorization,'Bearer renewed');
    const data=responses.shift();
    return Response.json(data,{status:data.error?400:200});
  }});
  const first=await api.authorize({clientId});
  assert.equal(first.code,'TEST');assert.ok(!JSON.stringify(first).includes(device.device_code));
  const poll=()=>api.authorize({ticket:first.ticket});
  assert.equal((await poll()).wait,5);assert.equal(requests,1);
  t+=5000;assert.equal((await poll()).wait,5);
  t+=5000;assert.equal((await poll()).wait,10);
  t+=10000;assert.ok((await poll()).ok);
  t+=90000;const found=await api.search();
  assert.equal(stored.refresh_token,'test-refresh');
  const input={action:'add',scan:found.token,devices:[{haId,name:'Küche'}],route:'hih'};
  const cfg=api.prepare({},input);
  assert.throws(()=>api.prepare(cfg,input));
  assert.throws(()=>api.prepare({},{...input,devices:[{haId:'unknown',name:'Test'}]}));
  assert.ok(!JSON.stringify(publicModules(cfg)).includes('test-refresh'));
  const [preview]=configureExperts({},cfg,{...input,preview:true});
  assert.ok(preview.fields.every(a=>a.write===null));
  assert.equal(preview.fields.length,4);
});
test('Home Connect · Live-Status, Geräteausfall und MQTT ohne Schreibbefehle',async()=>{
  const cfg={devices:[{module:'homeconnect',id:10001,enabled:true,name:'Gerät',source:{haId}}]};
  const runtime=combine(null,cfg,()=>{},{record(){}});
  const [stop]=runtime.start();
  try{
    const row=runtime.model.entries[0];
    const parts=['event: STATUS\r\ndata: {"items":[{"key":"BSH.Common.Status.OperationState","value":"BSH.Common.EnumType.OperationState.Run"}]}\r\n\r',
      '\nevent: NOTIFY\ndata: {"items":[{"key":"BSH.Common.Option.RemainingProgramTime","value":121}]}\n\n'];
    const stream=new ReadableStream({start(c){for(const p of parts)c.enqueue(new TextEncoder().encode(p));c.close()}});
    await consumeEvents(stream,(_,items)=>updateAppliance(haId,{items,online:true}),()=>{});
    const result=discovery(row,{},'test',true);
    assert.deepEqual(result.commands,[]);
    assert.equal(row.node.state,1);
    assert.equal(result.state.a30001001,'Läuft');
    assert.equal(result.state.a30001004,3);
    assert.ok(row.node.attributes.every(a=>a.editable===0));
    updateAppliance(haId,{online:false});
    assert.equal(row.node.state,2);
  }finally{stop()}
});
test('Home Connect · keine Freigabe über fremde Hosts und keine Token im Fehler',async()=>{
  const client=homeConnect({request:async()=>Response.json({...device,verification_uri:'https://home-connect.com.invalid/'})});
  await assert.rejects(client.authorize({clientId}),/Bestätigungsseite/);
});
test('Home Connect · laufendes Programm bei Neustart, Ereignisse und Beenden',async()=>{
  const abort=new AbortController(),updates=[];
  const service=homeConnect({get:()=>({expires:Date.now()+3600000,refresh_token:'test',access_token:'test'}),
    request:async url=>{
      if(url.endsWith('/events'))return new Response('event: NOTIFY\ndata: {"items":[{"key":"BSH.Common.Option.ProgramProgress","value":70}]}\n\n');
      if(url.endsWith('/status'))return Response.json({data:{status:[{key:'BSH.Common.Status.OperationState',value:'BSH.Common.EnumType.OperationState.Run'}]}});
      if(url.endsWith('/programs/active'))return Response.json({data:{options:[{key:'BSH.Common.Option.ProgramProgress',value:60}]}});
      throw Error('unbekannt');
    }});
  await service.watch(haId,abort.signal,state=>{
    updates.push(state);
    if(updates.length===3||state.online===false)abort.abort();
  });
  assert.equal(updates[0].online,true);
  assert.deepEqual(updates.slice(1).map(s=>s.items[0].value),[60,70]);
});

test('Backofen · Alpha 7.23 übernimmt Fortschritt und Laufzeit als schreibgeschützte Zahlen',()=>{
  const device={module:'homeconnect',id:10028,enabled:true,name:'Backofen',source:{haId},
    expert:{name:'Backofen',profile:2000,image:'default',fields:['Betriebszustand','Tür','Programmfortschritt','Restzeit'].map((name,i)=>({
      name,type:45,unit:'text',id:30028001+i,read:30028001+i,write:null,editable:0
    }))}};
  const cfg={devices:[device]};
  const runtime=combine(null,cfg,()=>{},{record(){}});
  const [stop]=runtime.start();
  try{
    const {node}=runtime.model.entries[0];
    const {plans,commands}=createProjection(runtime.model.entries,cfg);
    const plan=plans.get(node.id);
    assert.equal(commands.size,0);
    const progress='BSH.Common.Option.ProgramProgress',remaining='BSH.Common.Option.RemainingProgramTime';
    updateAppliance(haId,{items:[{key:progress,value:2},{key:remaining,value:1800}]});
    const result=plan.inventory(node);
    assert.equal(result.profile,2000);
    assert.deepEqual(result.attributes.slice(2).map(a=>[a.id,a.type,a.current_value,a.target_value,a.unit,a.editable,a.instance]),
      [[30028003,2,2,2,'%25',0,0],[30028004,214,30,30,'min',0,0]]);
    assert.equal(result.attributes[2].maximum,100);
    updateAppliance(haId,{items:[{key:progress,value:101},{key:remaining,value:-1}]});
    assert.deepEqual(plan.events(node.attributes[3]),[result.attributes[3]]);
    updateAppliance(haId,{items:[{key:'BSH.Common.Status.OperationState',value:'Finished'}]});
    assert.deepEqual(node.attributes.slice(2).map(a=>a.current_value),[100,0]);
  }finally{stop()}
});

test('Home Connect · zusätzliche Statusquellen bleiben nach dem Speichern unter derselben ID erreichbar',async()=>{
  const key='BSH.Common.Status.RemoteControlActive';
  const client=homeConnect({get:()=>({expires:Date.now()+3600000,refresh_token:'test',access_token:'test'}),
    request:async()=>Response.json({data:{status:[{key,value:true},{key,value:true}]}})});
  const d={id:10029,enabled:true,name:'Spüler',module:'homeconnect',source:{haId,model:'Bosch Dishwasher'}};
  const cfg={devices:[d]};
  await client.expand(d,true);
  const input={id:d.id,action:'expert'};
  const [card]=configureExperts(cfg,cfg,{...input,preview:true});
  assert.equal(card.suggested[0],2000);
  assert.deepEqual(card.extraKeys,[key]);
  const slot=card.fields[4];
  assert.equal(slot.selected,false);
  const plan={name:d.name,profile:6002,image:'nodeicon_pot',fields:[{id:slot.id,name:slot.name,read:slot.id,write:null}]};
  configureExperts(cfg,cfg,{...input,experts:[{...card,plan}]});
  const runtime=combine(null,cfg,()=>{},{record(){}});
  const [stop]=runtime.start();
  try{
    updateAppliance(haId,{items:[{key,value:true}]});
    const out=createProjection(runtime.model.entries,cfg).plans.get(d.id).inventory(runtime.model.entries[0].node);
    assert.deepEqual(out.attributes.map(a=>[a.id,a.data]),[[30029005,'Ja']]);
  }finally{stop()}
});

for(const model of ['Bosch Oven','Siemens Dishwasher']){
  test(model+' · HiH-Profil 2000, Inventar, Live-Werte, Migration und eigene Auswahl',()=>{
    const device={module:'homeconnect',id:10001,enabled:true,name:'Gerät',source:{haId,model,extraKeys:['BSH.Common.Status.RemoteControlActive']}};
    const cfg={devices:[device]},input={action:'expert',id:device.id};
    const preview=()=>configureExperts(cfg,cfg,{...input,preview:true})[0];
    const card=preview();
    assert.equal(card.profile,2000);
    assert.deepEqual(card.fields.filter(a=>a.selected).map(a=>a.output.type),[45,45,3,214]);
    const runtime=combine(null,cfg,()=>{},{record(){}});
    const [stop]=runtime.start();
    try{
      const [row]=runtime.model.entries;
      const build=()=>createProjection(runtime.model.entries,cfg);
      const projection=()=>build().plans.get(device.id);
      updateAppliance(haId,{items:[{key:'BSH.Common.Option.ProgramProgress',value:22},
        {key:'BSH.Common.Option.RemainingProgramTime',value:1800}]});
      const result=projection().inventory(row.node);
      assert.equal(result.profile,2000);
      assert.equal(result.image,'default');
      assert.deepEqual(result.attributes.map(a=>[a.id,a.type,a.instance,a.unit,a.editable]),[
        [30001001,45,0,'text',0],[30001002,45,1,'text',0],[30001003,3,0,'%25',0],[30001004,214,0,'min',0]]);
      assert.equal(build().commands.size,0);
      assert.equal(row.node.attributes[2].type,2);
      assert.equal(discovery(row,{},'test',true).state.a30001003,22);
      assert.deepEqual(projection().events(row.node.attributes[2]),[result.attributes[2]]);
      const old={name:'Eigener Name',image:'nodeicon_pot',profile:6002,numericTimers:true,
        fields:card.fields.map(a=>({id:a.id,name:a.name,read:a.id,write:null,type:a.type,unit:a.unit}))};
      device.expert=old;
      const migrated=projection().inventory(row.node);
      assert.equal(migrated.name,old.name);
      assert.equal(migrated.profile,2000);
      assert.equal(migrated.image,'default');
      assert.equal(migrated.attributes.length,5);
      assert.deepEqual(migrated.attributes.slice(0,4),result.attributes);
      assert.equal(preview().existing.profile,2000);
      configureExperts(cfg,cfg,{...input,experts:[{...card,plan:old}]});
      assert.equal(projection().inventory(row.node).profile,6002);
      configureExperts(cfg,cfg,{...input,experts:[{...card,plan:null}]});
      assert.deepEqual(projection().inventory(row.node),result);
    }finally{stop()}
  });
}
