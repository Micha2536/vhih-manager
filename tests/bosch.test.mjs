import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import https from 'node:https';
import {once} from 'node:events';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-bosch-'));
process.env.DATA_DIR=dir;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const api=await import('../src/modules/bosch-client.mjs');
const {boschSetup}=await import('../src/bosch-setup.mjs');
const {inventory,refresh,command}=await import('../src/modules/bosch.mjs');
const {combine}=await import('../src/modules/index.mjs');
const {changeDevice}=await import('../src/catalog.mjs');
const {discovery,decode}=await import('../src/outputs/discovery.mjs');
const host='192.168.1.25';
function sample(){
  return {
    devices:['climate','left','right','switch','contact','unknown','empty'].map(id=>({id,name:id,roomId:'room'})),
    rooms:[{id:'room',name:'Wohnzimmer'}],
    services:[
      ['climate','RoomClimateControl',{'@type':'climateControlState',setpointTemperature:'20.5',operationMode:'MANUAL'}],
      ['climate','HumidityLevel',{humidity:40}],
      ['left','TemperatureLevel',{temperature:20}],
      ['left','ValveTappet',{position:20}],
      ['right','ValveTappet',{position:70}],
      ['switch','PowerSwitch',{'@type':'powerSwitchState',switchState:'ON'}],
      ['contact','ShutterContact',{value:'OPEN'}],
      ['unknown','NewSensor',{mode:'SAFE',token:'hidden',password:'hidden',deep:{}}]
    ].map(([deviceId,id,state])=>({deviceId,id,state}))
  };
}

test('Bosch · Raumregelung, getrennte Ventile, Fremdgeräte und Status ohne Dienste',()=>{
  const data=sample();
  const rows=inventory(host,data);
  assert.equal(rows.length,5);
  const {source,name}=rows[0];
  assert.equal(name,'Raumklima Wohnzimmer');
  const extra=inventory(host,data,new Map([['climate',1],['left',1]]));
  assert.equal(extra.find(r=>r.source.id==='right').source.members.length,1);
  assert.deepEqual(source.members.map(m=>m.id),['climate','left','right']);
  assert.deepEqual(rows[3].source.points.map(p=>p.key),['mode']);
  assert.equal(rows[4].source.points[0].name,'Gerätestatus');
  const emitted=[];
  const ctx={device:{source},emit:(...args)=>emitted.push(args),markStale:x=>ctx.stale=x,online:x=>ctx.ok=x};
  data.services.reverse();
  refresh(ctx,data);
  assert.equal(ctx.ok,true);
  assert.deepEqual(emitted.filter(([type])=>type===18),[[18,20,0],[18,70,1]]);
  assert.ok(emitted.some(a=>a[4]==='Manuell'));
  const attr={type:6,instance:0};
  assert.deepEqual(command(source,attr,21.5,data),{resource:'devices/climate/services/RoomClimateControl/state',
    body:{'@type':'climateControlState',setpointTemperature:'21.5'}});
  for(const n of [4,31,20.25,NaN])assert.throws(()=>command(source,attr,n,data));
  assert.throws(()=>command(source,{type:18,instance:1},10,data));
  data.devices[0].roomId='other';
  refresh(ctx,data);
  assert.equal(ctx.ok,false);
  assert.throws(()=>command(source,attr,18,data));
});

test('Bosch · Zuordnung nur aus Suchergebnis, kein Austauschen von IDs, MQTT-Schalter',async()=>{
  const setup=boschSetup({snapshot:async()=>sample()});
  const result=await setup.search({host},{});
  const input={scan:result.token,devices:result.devices.map(d=>({...d,source:{host:'invalid'}})),route:'mqtt',write:true};
  const config={output:{mode:'parallel'}};
  const cfg=setup.prepare(config,input);
  assert.equal(cfg.revision,1);
  assert.deepEqual(cfg.output.write,[10001]);
  assert.throws(()=>setup.prepare(cfg,input));
  assert.throws(()=>setup.prepare(config,{...input,scan:'wrong'}));
  const next=changeDevice(cfg,{action:'edit',module:'bosch',id:10000,name:'Heizung',source:{host:'invalid'}});
  assert.equal(next.devices[0].source.host,host);
  const model=c=>combine(null,c,()=>{},{record(){}}).model;
  const {entries,controls}=model(cfg);
  assert.deepEqual(entries[0].node.attributes,model(next).entries[0].node.attributes);
  assert.equal(entries[0].node.attributes.find(a=>a.type===6).step_value,0.5);
  assert.equal(discovery(entries[0],controls.get(10000),'uid',true).commands.length,0);
  assert.equal(discovery(entries[1],controls.get(10001),'uid',true).commands.length,1);
  assert.deepEqual(decode(Buffer.from('OFF'),controls.get(10001),'bosch'),{1:0});
  assert.equal(command(cfg.devices[1].source,{type:1,instance:0},0,sample()).body.switchState,'OFF');
});

test('Bosch · lokale Kopplung mit Zertifikatsprüfung, mTLS, Speicherung und Heizbefehl',async t=>{
  const serverId=await api.identity();
  const ports={},calls=[];
  for(const port of [8443,8444]){
    const server=https.createServer({...serverId,requestCert:port===8444,rejectUnauthorized:false},async(req,res)=>{
      let raw='';
      for await(const part of req)raw+=part;
      calls.push({url:req.url,headers:req.headers,body:raw&&JSON.parse(raw),peer:req.socket.getPeerCertificate()?.subject?.CN});
      if(req.method==='GET')res.end(JSON.stringify(sample()[req.url.split('/').pop()]));
      else {res.statusCode=204;res.end()}
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>server.close());
    ports[port]=server.address().port;
  }
  const real=tls.connect;
  t.mock.method(tls,'connect',opts=>real({...opts,host:'127.0.0.1',port:ports[opts.port]}));
  const setup=boschSetup();
  await assert.rejects(setup.inspect({host:'example.org'}));
  const {pins,challenge}=await setup.inspect({host});
  assert.deepEqual(Object.keys(pins),['8443']);
  await assert.rejects(api.request(host,{pins:{}},'clients',{},'secret'),/Zertifikat/);
  assert.equal(calls.length,0);
  await assert.rejects(setup.search({host,challenge:'wrong',password:'secret'},{}));
  await assert.rejects(setup.search({host,challenge,password:'secret'},{}));
  const fresh=await setup.inspect({host});
  const result=await setup.search({host,challenge:fresh.challenge,password:'secret'},{});
  assert.equal(result.devices.length,5);
  assert.equal(calls[0].headers.systempassword,Buffer.from('secret').toString('base64'));
  assert.equal(calls[0].peer,undefined);
  assert.equal(calls[0].body.primaryRole,'ROLE_RESTRICTED_CLIENT');
  assert.ok(calls[0].body.certificate.includes('\r'));
  assert.equal(calls[1].peer,calls[0].body.id);
  assert.equal(calls[1].headers.systempassword,undefined);
  assert.equal(fs.statSync(path.join(dir,'bosch-'+host+'.json')).mode&0o777,0o600);
  assert.ok(!JSON.stringify(api.credentials(host)).includes('secret'));
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE KEY|secret|hidden/);
  assert.deepEqual(await setup.inspect({host}),{paired:true});
  await assert.rejects(api.request(host,{...api.credentials(host),pins:{...pins,8444:'other'}},'devices'),/Zertifikat/);
  const cfg=setup.prepare({},{scan:result.token,devices:[result.devices[0]]});
  const runtime=combine(null,cfg,()=>{},{record(){}});
  const stops=runtime.start();
  t.after(()=>stops.forEach(stop=>stop()));
  const node=runtime.model.entries[0].node;
  for(let i=0;i<100&&node.state===2;i++)await new Promise(r=>setTimeout(r,20));
  assert.equal(node.state,1);
  const a=node.attributes.find(a=>a.type===6);
  assert.equal(a.current_value,20.5);
  assert.equal(node.attributes.find(a=>a.type===45).data,'Manuell');
  await runtime.command(a.id,node.id,'21.500000');
  assert.equal(calls.at(-1).body.setpointTemperature,'21.5');
  await assert.rejects(runtime.command(a.id,node.id,21.25));
});

test('Bosch · Zertifikat trotz abgelehntem TLS-Handshake ohne Client auslesen',async t=>{
  const id=await api.identity();
  const server=tls.createServer({...id,maxVersion:'TLSv1.2',requestCert:true,rejectUnauthorized:true});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const port=server.address().port;
  const client=tls.connect({host:'127.0.0.1',port,rejectUnauthorized:false});
  await assert.rejects(once(client,'secureConnect'));
  const {X509Certificate}=await import('node:crypto');
  assert.equal(await api.observeCertificate('127.0.0.1',port),new X509Certificate(id.cert).fingerprint256);
});

test('Bosch · Netzwerkfehler getrennt je Port, keine ungekürzten Fehlermeldungen',async t=>{
  t.mock.method(tls,'connect',({port})=>{
    throw Object.assign(Error('intern'),{code:port===8443?'ECONNREFUSED':'EHOSTUNREACH'});
  });
  await assert.rejects(api.inspect(host,8443),e=>/8443.*ECONNREFUSED.*Kopplungsmodus/.test(e.message)&&!e.message.includes('intern'));
  await assert.rejects(api.inspect(host,8444),/8444.*EHOSTUNREACH/);
});

test('Bosch · 8444 erst nach Registrierung, anderes Zertifikat separat bestätigen und nach Ausfall fortsetzen',async()=>{
  let saved,reads=0,attempt=0;
  const setup=boschSetup({
    credentials:()=>saved,
    inspect:async(_,port,client)=>{
      if(port===8443)return 'first';
      assert.equal(client.id,'new');
      if(!attempt++)throw Error('offline');
      return 'second';
    },
    pair:async(_,pins)=>{saved={id:'new',pins}},
    approveApi:(_,id,pin)=>{assert.equal(id,saved.id);saved.pins[8444]=pin},
    snapshot:async()=>{reads++;return sample()}
  });
  const first=await setup.inspect({host});
  assert.equal(attempt,0);
  await assert.rejects(setup.search({host,challenge:first.challenge,password:'test'},{}),/offline/);
  const api=await setup.inspect({host});
  assert.equal(api.apiOnly,true);
  assert.deepEqual(api.pins,{8444:'second'});
  assert.equal(reads,0);
  await setup.search({host,challenge:api.challenge},{});
  assert.equal(saved.pins[8444],'second');
  assert.equal(reads,1);
});

test('Bosch · 35 lokale Werte, stabile HiH-IDs, Auswahl, Live-Filter und unveränderte MQTT-Ausgabe',async()=>{
  const {default:HomeeAPI}=await import('../src/homeeAPI.mjs');
  const {publicModules}=await import('../src/catalog.mjs');
  const {createMonitor}=await import('../src/monitor.mjs');
  const data=sample();
  data.services=data.services.filter(s=>s.id!=='ValveTappet');
  data.devices[1].deviceModel='RTH2_BAT';
  data.services.push({deviceId:'climate',id:'TemperatureLevel',state:{temperature:23}});
  for(let i=0;i<30;i++)data.services[0].state['technical'+i]=false;
  const {source}=inventory(host,data)[0];
  const device={module:'bosch',id:10017,name:'Klima',enabled:true,source};
  const cfg={devices:[device]};
  const model=c=>combine(null,c,()=>{},{record(){}}).model;
  const full=model(cfg);
  const {node,hihFields}=full.entries[0];
  assert.equal(node.attributes.length,35);
  const expected=[30017001,30017003,30017004,30017005];
  assert.deepEqual([...hihFields],expected);
  assert.deepEqual(publicModules(cfg).modules.find(m=>m.id==='bosch').devices[0].recommended,[0,2,3,4]);
  const monitor=createMonitor();
  monitor.ready(full);
  const attrs=monitor.snapshot('devices').devices[0].attrs;
  assert.equal(attrs.length,35);
  assert.deepEqual(attrs.filter(a=>a.hih).map(a=>a.id),expected);
  const sent=[];
  const app=Object.create(HomeeAPI.prototype);
  app.wss={clients:[{readyState:1,send:s=>sent.push(JSON.parse(s))}]};
  app.setNodes([node],new Map(),new Map([[node.id,hihFields]]));
  assert.deepEqual(app.nodesFor({})[0].attributes.map(a=>a.id),expected);
  assert.deepEqual(app.nodesFor({isHomeeTool:true})[1].attributes.map(a=>a.id),expected);
  for(const a of node.attributes)app.send({attribute:a});
  assert.deepEqual(sent.map(e=>e.attribute.id),expected);
  app.send({node});
  assert.deepEqual(sent.at(-1).node.attributes.map(a=>a.id),expected);
  assert.equal(Object.keys(discovery(full.entries[0],full.controls.get(node.id),'test',false).config.components).length,35);
  const edit=hihSlots=>changeDevice(cfg,{action:'edit',module:'bosch',name:device.name,id:device.id,hihSlots});
  for(const invalid of [[],[-1],[35],[2,2],['2']])assert.throws(()=>edit(invalid));
  const custom=JSON.parse(JSON.stringify(edit([1,2])));
  const row=model(custom).entries[0];
  assert.deepEqual([...row.hihFields],[30017002,30017003]);
  assert.equal(row.node.attributes[1].instance,1);
  assert.deepEqual(row.node.attributes,node.attributes);
  assert.equal(row.node.attributes[2].editable,1);
  assert.deepEqual([...model(changeDevice(custom,{action:'edit',module:'bosch',name:device.name,id:device.id,hihSlots:null})).entries[0].hihFields],expected);
});

test('Bosch · passende Node-Profile je Gerät, erneute Prüfung beim Bearbeiten und stabile IDs',async()=>{
  const {matchingProfiles}=await import('../web/bosch-profiles.js');
  const ids=types=>matchingProfiles(types).map(p=>p.id);
  assert.deepEqual(ids([5,6,7]),[3003,3006]);
  assert.deepEqual(ids([5,6,7,18]),[3006,3003]);
  assert.deepEqual(ids([5,7]),[3001,3009,3010]);
  assert.deepEqual(ids([14]),[2000]);
  const setup=boschSetup({snapshot:async()=>sample()});
  const result=await setup.search({host},{});
  const add=profile=>setup.prepare({},{scan:result.token,devices:[
    {...result.devices[0],hihProfile:profile},{...result.devices[1],hihProfile:10}]});
  for(const id of [3004,16,'3003',-1])assert.throws(()=>add(id),/Node-Profil/);
  const cfg=JSON.parse(JSON.stringify(add(3003)));
  const nodes=c=>combine(null,c,()=>{},{record(){}}).model.entries.map(r=>r.node);
  const [before,plug]=nodes(cfg);
  assert.equal(plug.profile,10);
  assert.equal(before.profile,3003);
  const edit=fields=>changeDevice(cfg,{action:'edit',module:'bosch',id:before.id,name:before.name,...fields});
  assert.throws(()=>edit({hihSlots:[0],hihProfile:3006}),/Node-Profil/);
  const [after]=nodes(edit({hihProfile:3006}));
  assert.equal(after.id,before.id);
  assert.equal(after.profile,3006);
  assert.deepEqual(after.attributes,before.attributes);
  const old=edit({hihProfile:null});
  old.devices[0].source.profile=3004;
  for(const p of old.devices[0].source.points)if(p.type===18)p.type=17;
  assert.equal(nodes(old)[0].profile,3006);
  assert.deepEqual(nodes(old)[0].attributes,before.attributes);
  assert.equal(nodes(edit({hihSlots:[0,1,2],hihProfile:null}))[0].profile,3003);
});

test('Bosch · Profil 3006 sendet numerische Schreibflags und bestätigte Werte an beide Clients',async t=>{
  const {default:HomeeAPI}=await import('../src/homeeAPI.mjs');
  const {default:bosch}=await import('../src/modules/bosch.mjs');
  const data=sample();
  data.devices[1].deviceModel='RTH2_BAT';
  data.services=data.services.filter(s=>s.id!=='ValveTappet');
  const room={deviceId:'climate',id:'TemperatureLevel',state:{temperature:22.55}};
  data.services.push(room);
  data.services[0].state.setpointTemperature=23.5;
  data.services[1].state.humidity=51.35;
  const {source}=inventory(host,data)[0];
  const device={module:'bosch',id:10016,name:'Raumklima',enabled:true,source,hihProfile:3006};
  const app=Object.create(HomeeAPI.prototype);
  const clients=[false,true].map(isHomeeTool=>({isHomeeTool,readyState:1,events:[],
    send(json){this.events.push(JSON.parse(json))}}));
  app.wss={clients};
  let ctx;
  t.mock.method(bosch,'start',c=>{ctx=c});
  const runtime=combine(null,{devices:[device]},event=>app.send(event),{record(){}});
  const {node,hihFields}=runtime.model.entries[0];
  app.setNodes([node],new Map(),new Map([[node.id,hihFields]]));
  runtime.start();
  assert.deepEqual(node.attributes.map(a=>a.editable),[0,0,1,0,0]);
  for(const client of clients){
    const first=JSON.parse(JSON.stringify(app.nodesFor(client))).find(n=>n.id===10016);
    assert.deepEqual(first.attributes.map(a=>a.last_value),[0,0,0,0]);
    assert.deepEqual(first.attributes.map(a=>a.editable),[0,1,0,0]);
  }
  refresh(ctx,data);
  const expected=[
    [30016001,5,0,22.55,'%C2%B0C'],[30016003,6,1,23.5,'%C2%B0C'],
    [30016004,7,0,51.35,'%25'],[30016005,45,0,0,'text']
  ];
  function check(attrs){
    assert.deepEqual(attrs.map(a=>[a.id,a.type,a.editable,a.current_value,a.unit]),expected);
    for(const a of attrs){
      assert.equal(a.target_value,a.current_value);
      assert.equal(a.last_value,0);
    }
    assert.equal(attrs[3].data,'Manuell');
  }
  for(const client of clients){
    const inventory=JSON.parse(JSON.stringify(app.nodesFor(client))).find(n=>n.id===10016);
    assert.equal(inventory.profile,3006);
    check(inventory.attributes);
    check(client.events.filter(e=>e.attribute).map(e=>e.attribute));
    check(client.events.find(e=>e.node).node.attributes);
  }
  assert.equal(node.attributes[0].unit,'°C');
  assert.equal(node.attributes[3].unit,'%');
  room.state.temperature=22.75;
  refresh(ctx,data);
  for(const client of clients){
    const change=client.events.at(-1).attribute;
    assert.equal(change.last_value,22.55);
    assert.equal(change.current_value,22.75);
    assert.equal(change.editable,0);
  }
});
