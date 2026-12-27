import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {defaultApp} from '../src/modules/velux-defaults.mjs';import {account,settings} from '../src/modules/velux.mjs';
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

function appFiles(t){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-velux-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const write=(name,data)=>fs.writeFileSync(path.join(folder,name+'.json'),JSON.stringify(data),{mode:0o600});
  return {load:fresh=>settings(fresh,folder),override:app=>write('velux-client',app),save:data=>write('velux',data)};
}
test('VELUX · Neuinstallation mit E-Mail, Neustart und Tokenwechsel ohne eigene App-Datei',async t=>{
  const {load,save,override}=appFiles(t);
  let saved;
  const store=data=>{saved=data;save(data)};
  const calls=[];
  async function cloud(endpoint,{body}){
    if(endpoint==='oauth2/token'){
      for(const field of ['client_id','client_secret'])assert.ok(defaultApp[field]&&body.get(field)===defaultApp[field]);
      calls.push(body.get('grant_type'));
      if(calls.length===1)assert.equal(body.get('username'),login.email);
      else assert.equal(body.get('refresh_token'),'refresh-1');
      return {refresh_token:'refresh-'+calls.length,access_token:'test-access'};
    }
    if(endpoint==='api/homesdata')return {homes:[{id:'house',modules:[{id:'motor',type:'NXO'}]}]};
    if(endpoint==='api/homestatus')return {modules:[{id:'motor',current_position:25}]};
    assert.fail(endpoint);
  }
  const first=await account(load,store,cloud).discover(login);
  assert.equal(first.devices[0].position,75);
  assert.deepEqual(Object.keys(saved).sort(),['app','refresh_token']);
  assert.ok(!JSON.stringify(first).includes(defaultApp.client_secret));
  override({client_id:'custom',client_secret:'custom-secret'});
  await account(load,store,cloud).discover();
  assert.deepEqual(calls,['password','refresh_token']);
  assert.equal(saved.refresh_token,'refresh-2');
  assert.equal(load(true).client_id,'custom');
});
test('VELUX · lokale App, bestehender Client und ungültige Konfiguration',t=>{
  const {load,save,override}=appFiles(t);
  override({client_id:'custom',client_secret:'sample',sign_key_id:'key'});
  assert.equal(load(true).sign_key_id,'key');
  save({client_id:'existing',client_secret:'previous',refresh_token:'saved'});
  assert.equal(load().client_id,'existing');
  assert.equal(load(true).client_id,'custom');
  override({client_id:'incomplete'});
  assert.throws(()=>load(true),/velux-client.json/);
  assert.equal(load().refresh_token,'saved');
});
