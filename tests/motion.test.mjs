import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {discoverMotion} from '../src/modules/motionblinds.mjs';
import {gatewaySettings,motionSetup} from '../src/motion-setup.mjs';

const host='192.168.1.31',key='test'.repeat(4);
const motors=['112233445501','112233445502'].map((mac,i)=>({name:'Rollo '+i,mac}));
const list={token:'a'.repeat(16),data:[
  ...motors.map(d=>({...d,deviceType:'10000000'})),
  {deviceType:'10000000',mac:'11:22:33:44:55:01'},
  {deviceType:'02000001',mac:'112233445503'},null
]};
test('MotionBlinds sucht nur Motoren und sendet keine Fahrbefehle',async()=>{
  const requests=[];
  const result=await discoverMotion({host,key},async(ip,request)=>{
    assert.equal(ip,host);
    requests.push(request.msgType);
    if(request.msgType==='GetDeviceList')return list;
    if(request.mac===motors[0].mac)throw Error('offline');
    return {data:{currentPosition:0}};
  });
  assert.deepEqual(requests,['GetDeviceList','ReadDevice','ReadDevice']);
  assert.deepEqual(result.devices,[{...motors[0],issue:'Statusabfrage fehlgeschlagen.'},{...motors[1],position:0}]);
  assert.equal(result.verified,true);
  assert.ok(!JSON.stringify(result).includes(list.token));
});
test('Ohne Statusantwort kein Speichern und kein Überschreiben des bisherigen Codes',async()=>{
  const setup=motionSetup({keyFor:()=>key,store:()=>assert.fail()});
  const result=await setup.search({host,key:'y'.repeat(16)},args=>discoverMotion(args,async(_,q)=>{
    if(q.msgType==='GetDeviceList')return list;
    throw Error('Read failed');
  }));
  assert.deepEqual(result.devices.map(d=>d.mac),motors.map(d=>d.mac));
  assert.ok(result.devices.every(d=>d.issue==='Statusabfrage fehlgeschlagen.'));
  assert.equal(result.token,undefined);
  assert.throws(()=>setup.prepare({},{motors}));
  await assert.rejects(setup.search({host,key:'   '},()=>assert.fail()),/Secretcode/);
  await assert.rejects(setup.search({host:'example.org',key},()=>assert.fail()),/IPv4/);
});
test('Eine Übernahme für mehrere Motoren, bestehende Daten und Zuordnungen bleiben erhalten',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'motion-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'modules.json');
  writeFileSync(file,JSON.stringify({mqtt:{username:'test'}}));
  const setup=motionSetup(gatewaySettings(dir));
  const probe=async args=>{
    assert.equal(args.key,key);
    return {verified:true,devices:motors};
  };
  const response=await setup.search({host,key},probe);
  assert.ok(!JSON.stringify(response).includes(key));
  const input={action:'add',scan:response.token,motors,route:'mqtt',write:true};
  const config={revision:3,output:{mode:'parallel',ids:[],write:[],hihIds:[10000]},
    devices:[{id:10000,name:'Licht',module:'demo_default',enabled:true}]};
  assert.throws(()=>setup.prepare(config,{...input,motors:[motors[0],{...motors[1],name:'Licht'}]}));
  assert.throws(()=>setup.prepare(config,{...input,motors:[{mac:'000000000000',name:'X'}]}));
  assert.equal(config.devices.length,1);
  assert.deepEqual(JSON.parse(readFileSync(file)),{mqtt:{username:'test'}});
  const {updated,commit}=setup.prepare(config,input);
  assert.equal(updated.revision,4);
  assert.deepEqual(updated.output.ids,[10001,10002]);
  assert.deepEqual(updated.output.write,[10001,10002]);
  assert.deepEqual(updated.output.hihIds,[10000]);
  assert.ok(!JSON.stringify(updated).includes(key));
  assert.throws(()=>commit(()=>{throw Error('Schreibfehler')}));
  assert.deepEqual(JSON.parse(readFileSync(file)),{mqtt:{username:'test'}});
  commit();
  assert.throws(()=>setup.prepare(config,input));
  assert.equal(statSync(file).mode&0o777,0o600);
  assert.equal(JSON.parse(readFileSync(file)).mqtt.username,'test');
  const next=await setup.search({host,key:''},probe);
  assert.throws(()=>setup.prepare(updated,{...input,scan:next.token,motors:[{...motors[0],name:'Neu'}]}),/Antrieb/);
});

test('Protokoll 0.9: Gateway ignorieren, beide 16-stelligen Motor-IDs behalten und getrennt ansprechen',async()=>{
  const {motionRequest}=await import('../src/modules/motionblinds.mjs');
  const gateway='aabbccddeeff';
  const ids=['0001','0002'].map(n=>gateway+n);
  const ack={msgType:'GetDeviceListAck',mac:gateway,deviceType:'02000001',ProtocolVersion:'0.9',
    token:'a'.repeat(16),data:[{mac:gateway,deviceType:'02000001'},
      ...ids.map(mac=>({mac,deviceType:'10000000'}))]};
  const reads=[];
  const send=async(_,r)=>{
    if(r.msgType==='GetDeviceList')return ack;
    reads.push(r.mac);
    return {data:{currentPosition:r.mac===ids[0]?0:95}};
  };
  const setup=motionSetup({keyFor:()=>key});
  const found=await setup.search({host,key},args=>discoverMotion(args,send));
  assert.deepEqual(found.devices.map(d=>d.position),[0,95]);
  const {updated}=setup.prepare({},{action:'add',scan:found.token,motors:found.devices,route:'hih'});
  assert.deepEqual(updated.devices.map(d=>d.source.mac),ids.map(id=>id.toUpperCase()));
  await motionRequest(updated.devices[1].source,key,{targetPosition:75},send);
  assert.deepEqual(reads,[...ids,ids[1]]);
});

test('SHB Server 0.20.31 Referenzwert und bestätigte Positionsformate',async()=>{
  const {accessTokenFor,measuredPosition}=await import('../src/modules/motionblinds.mjs');
  assert.equal(accessTokenFor('12345678','1234567890abcdef'),'B9774B99120FC886DCF8D72D906E925D');
  assert.equal(accessTokenFor('1234567890abcdef','short'),accessTokenFor('1234567890abcdef','short'+'\0'.repeat(11)));
  assert.equal(measuredPosition({position:'0'}),0);
  assert.equal(measuredPosition({currentPosition:'84',position:30}),84);
  for(const raw of ['',null,false,'unknown',-1,101])assert.equal(measuredPosition({currentPosition:raw}),null);
  assert.equal(measuredPosition({targetPosition:5}),null);
});

test('Node-RED sendet den fertigen Token je nach Befehl mit passender Schreibweise',async()=>{
  const {motionRequest}=await import('../src/modules/motionblinds.mjs');
  const mode='node-red',token='AB'.repeat(16);
  const setup=motionSetup({keyFor:()=>token,modeFor:()=>mode});
  await assert.rejects(setup.search({host,key,mode},()=>assert.fail()),/32 Hex/);
  const send=async(ip,q)=>{
    assert.equal(ip,host);
    if(q.msgType==='GetDeviceList')return {data:list.data};
    const write=q.msgType==='WriteDevice';
    assert.equal(q.AccessToken,write?undefined:token);
    assert.equal(q.accessToken,write?token:undefined);
    return {data:{position:55}};
  };
  const found=await setup.search({host,key:''},args=>discoverMotion(args,send));
  assert.ok(found.token);
  assert.ok(!JSON.stringify(found).includes(token));
  await motionRequest({host,mode,mac:motors[0].mac},token,{targetPosition:75},send);
});

test('UpDown folgt der Fahrt und den Endlagen, Positionsziel bleibt vom Messwert getrennt',async()=>{
  const {motionState}=await import('../src/modules/motionblinds.mjs');
  const values={},state=motionState((type,value,instance,target)=>{values[type]=[value,target]});
  const send=async(data,sent)=>sent();
  const report=currentPosition=>state.update({currentPosition},'Report');
  report(0);
  assert.deepEqual(values[135],[0,0]);
  await state.command(135,1,send);
  assert.deepEqual(values[135],[4,1]);
  state.update({currentPosition:0});
  assert.deepEqual(values[135],[4,1]);
  report(100);
  assert.deepEqual(values[135],[1,1]);
  await state.command(15,35,send);
  assert.deepEqual(values[135],[3,0]);
  assert.equal(values[15][0],100);
  report(35);
  assert.deepEqual(values[135],[2,2]);
  await state.command(15,80,send);
  assert.deepEqual(values[135],[4,1]);
  await state.command(135,2,send);
  assert.deepEqual(values[135],[2,2]);
  report(56);
  await state.command(135,0,send);
  assert.deepEqual(values[135],[3,0]);
  report(0);
  assert.deepEqual(values[135],[0,0]);
});

test('Ablehnung, fehlende Bestätigung, früher Report und ausbleibender Report',async()=>{
  const {motionState}=await import('../src/modules/motionblinds.mjs');
  const {UnconfirmedMove}=await import('../src/modules/motion-udp.mjs');
  let time=0,current;
  const state=motionState((type,value)=>{if(type===135)current=value},()=>time);
  state.update({position:100});
  await assert.rejects(state.command(135,0,async(_,sent)=>{sent();throw Error('rejected')}));
  assert.equal(current,1);
  await assert.rejects(state.command(135,0,async(_,sent)=>{sent();throw new UnconfirmedMove()}));
  assert.equal(current,3);
  time=15000;state.update({position:66});
  time=30000;state.update({position:55});
  assert.equal(current,3);
  time=60000;state.update({position:55});
  assert.equal(current,2);
  await state.command(135,1,async(_,sent)=>{sent();state.update({position:100},'Report')});
  assert.equal(current,1);
});
