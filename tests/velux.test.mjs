import test from 'node:test';
import assert from 'node:assert/strict';
import {account} from '../src/modules/velux.mjs';
import {veluxSetup} from '../src/velux-setup.mjs';
import {combine} from '../src/modules/index.mjs';
import {routes} from '../src/outputs/routing.mjs';
import {discovery} from '../src/outputs/discovery.mjs';

const login={email:'test@example.invalid',password:'private-test'};
function fixture(){
  const calls=[];
  let stored={client_id:'app',client_secret:'sample'};
  const client=account(()=>stored,data=>stored=data,async(endpoint,options)=>{
    calls.push(endpoint);
    if(endpoint==='oauth2/token'){
      assert.equal(options.body.get('user_prefix'),'velux');
      assert.equal(options.body.get('username'),login.email);
      assert.equal(options.body.get('password'),login.password);
      return {refresh_token:'new-refresh',access_token:'session'};
    }
    if(endpoint==='api/homesdata'){
      assert.equal(options.method,'GET');
      assert.equal(options.headers.Authorization,'Bearer session');
      return {body:{homes:[{id:'a',name:'Haus',modules:[
        {id:'one',type:'NXO',name:'Links',bridge:'hub'},{id:'two',type:'NXO',name:'Rechts'},
        {id:'hub',type:'NXG'}]},{id:'b',name:'Garten',modules:[{id:'three',type:'NXO',name:'Dach'}]}]}};
    }
    if(endpoint==='api/homestatus'){
      const id=options.body.get('home_id');
      return {body:{home:{id,modules:id==='a'?[{id:'one',states:{current_position:'84'}},
        {id:'two',connected:false,current_position:50}]:[{id:'three',position:0,bridge:'b1'}]}}};
    }
    if(endpoint==='syncapi/v1/setstate'){
      const mod=JSON.parse(options.body).home.modules[0];
      assert.deepEqual([mod.id,mod.bridge,mod.target_position],['one','hub',70]);
      return {};
    }
    assert.fail(endpoint);
  });
  return {client,calls,stored:()=>stored};
}
test('VELUX sucht Häuser und NXO-Motoren ohne Fahrt und gibt keine Zugangsdaten zurück',async()=>{
  const {client,calls,stored}=fixture();
  const data=await client.discover(login);
  assert.deepEqual(data.devices.map(d=>[d.house,d.name,d.position]),[['Haus','Links',16],['Haus','Rechts',null],['Garten','Dach',100]]);
  assert.equal(stored().refresh_token,'new-refresh');
  assert.doesNotMatch(JSON.stringify(stored()),/private-test|example.invalid/);
  assert.doesNotMatch(JSON.stringify(data),/private-test|session|new-refresh|sample/);
  assert.equal(calls.includes('syncapi/v1/setstate'),false);
  await client.discover();
  assert.equal(calls.filter(s=>s==='oauth2/token').length,1);
  await assert.rejects(client.move(data.devices[1],15,50));
  await client.move(data.devices[0],15,30);
});
test('VELUX schützt vorhandenes Konto und lehnt unvollständige Zugangsdaten ab',async()=>{
  const {client,stored,calls}=fixture();
  await assert.rejects(client.discover({email:login.email}),/Passwort/);
  assert.equal(calls.length,0);
  await assert.rejects(client.discover(login,[{home:'fremd',motor:'other'}]),/unverändert/);
  assert.equal(stored().refresh_token,undefined);
});
test('VELUX-Auswahl ist atomar, hält IDs stabil und trennt HiH und MQTT',async()=>{
  const setup=veluxSetup(),found=setup.found(await fixture().client.discover(login));
  const cfg={output:{mode:'parallel',ids:[],hihIds:[],write:[]},revision:7,lastDeviceId:10005};
  const add={scan:found.token,motors:found.devices.slice(0,2),route:'hih'};
  assert.throws(()=>setup.prepare(cfg,{...add,scan:'wrong'}));
  assert.throws(()=>setup.prepare(cfg,{...add,motors:[found.devices[0],{home:'a',motor:'other'}]}));
  assert.equal(cfg.devices,undefined);
  const added=setup.prepare(cfg,add);
  assert.equal(added.revision,8);
  assert.throws(()=>setup.prepare(added,{...add,motors:[{...found.devices[0],name:'Anderer Name'}]}),/vorhanden/);
  const next=setup.prepare(added,{scan:found.token,motors:[found.devices[2]],route:'mqtt',write:true});
  const route=routes(next.output);
  const {entries,controls}=combine(null,JSON.parse(JSON.stringify(next)),()=>{},{record(){}}).model;
  assert.deepEqual(entries.map(r=>[r.node.id,route(r.node.id)]),[[10006,'hih'],[10007,'hih'],[10008,'mqtt']]);
  assert.deepEqual(entries[0].node.attributes.map(a=>[a.id,a.type,a.maximum]),[[100061,15,100],[100062,135,4]]);
  assert.equal(discovery(entries[2],controls.get(10008),'test',true).config.components.cover.position_open,0);
});
