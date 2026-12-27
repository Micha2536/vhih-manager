import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createPublicKey,diffieHellman,createCipheriv,createDecipheriv,createHash,createHmac,randomBytes} from 'node:crypto';
import {Duplex} from 'node:stream';
import {mkdtempSync,statSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {account} from '../src/modules/velux.mjs';
import {veluxSetup} from '../src/velux-setup.mjs';
import {handshake,windowStore} from '../src/modules/velux-window.mjs';

function testGateway(reject=false){
  const secret=randomBytes(32),nonce=randomBytes(16);
  let id,key,count=0;
  const digest=b=>createHash('sha512').update(b).digest();
  function frame(type,payload){
    const header=Buffer.alloc(4);
    header.writeUInt16LE(type);
    header.writeUInt16LE(payload.length,2);
    return Buffer.concat([header,payload]);
  }
  const socket=new Duplex({read(){},write(bytes,_,done){
    function reply(packet){
      socket.push(packet.subarray(0,2));socket.push(packet.subarray(2));done();
    }
    const type=bytes.readUInt16LE(),payload=bytes.subarray(4);
    if(type===0)return reply(frame(1,Buffer.alloc(0)));
    if(type===513){
      const remote=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'X25519',x:payload.subarray(1).toString('base64url')}});
      const local=generateKeyPairSync('x25519');
      key=digest(diffieHellman({privateKey:local.privateKey,publicKey:remote})).subarray(0,32);
      return reply(frame(514,Buffer.from(local.publicKey.export({format:'jwk'}).x,'base64url')));
    }
    assert.equal(type,512);
    const iv=Buffer.alloc(12);iv[11]=count++;
    const reader=createDecipheriv('chacha20-poly1305',key,iv,{authTagLength:16});
    reader.setAuthTag(payload.subarray(-16));
    const msg=Buffer.concat([reader.update(payload.subarray(0,-16)),reader.final()]);
    const op=msg.readUInt16LE();
    let data;
    if(op===526){id=msg.subarray(5);data=Buffer.concat([Buffer.of(0),secret])}
    else if(op===522)data=nonce;
    else if(op===524){
      assert.deepEqual(msg.subarray(4,20),id);
      assert.deepEqual(msg.subarray(20),digest(Buffer.concat([id,secret,nonce])));
      data=Buffer.of(Number(reject));
    }else{assert.equal(op,8);return done()}
    const writer=createCipheriv('chacha20-poly1305',key,iv,{authTagLength:16});
    reply(frame(512,Buffer.concat([writer.update(frame(op+1,data)),writer.final(),writer.getAuthTag()])));
  }});
  return {socket,secret};
}

test('Lokale Kopplung mit geteilten TCP-Paketen, Ablehnung und privater Speicherung',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'velux-pair-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const keys=windowStore(folder);
  const {socket,secret}=testGateway();
  const result=await handshake(socket);
  assert.deepEqual(Buffer.from(result.secret,'base64url'),secret);
  keys.save('h','g',result);
  assert.equal(statSync(join(folder,'velux-windows.json')).mode&0o777,0o600);
  assert.equal(keys.find('h','g').id,result.id);
  assert.equal(keys.find('h','other'),undefined);
  await assert.rejects(handshake(testGateway(true).socket));
});

test('Fenster nur nach Paarung, mit Signatur, ohne Regenschutz-Override und mit stabiler ID',async()=>{
  const setup=veluxSetup(),secret=randomBytes(32),commands=[];
  let key;
  const client=account(()=>({client_id:'app',client_secret:'app-key',refresh_token:'stored'}),()=>{},async(endpoint,options)=>{
    if(endpoint==='oauth2/token')return {access_token:'access'};
    if(endpoint==='api/homesdata')return {homes:[{id:'home',timezone:'Europe/Berlin',modules:[
      {type:'NXG',id:'bridge'},{type:'NXO',id:'motor',velux_type:'window'}]}]};
    if(endpoint==='api/homestatus')return {body:{home:{id:'home',modules:[{id:'motor',current_position:0}]}}};
    const payload=JSON.parse(options.body),mod=payload.home.modules[0];
    if(endpoint==='api/setstate'){assert.deepEqual(mod,{id:'bridge',retrieve_key:true});return {}}
    assert.equal(payload.home.timezone,'Europe/Berlin');
    assert.equal(mod.force,undefined);
    assert.equal(mod.sign_key_id,'pair-id');
    const message='target_position'+mod.target_position+mod.timestamp+mod.nonce+'motor';
    assert.deepEqual(Buffer.from(mod.hash_target_position,'base64url'),createHmac('sha512',secret).update(message).digest());
    commands.push(mod);
    return commands.length===3?{body:{errors:[{}]}}:{};
  },{find:()=>key});
  const found=setup.found(await client.discover()),d=found.devices[0];
  assert.ok(d.window);
  assert.equal(d.paired,false);
  const input={scan:found.token,home:d.home,bridge:d.bridge,ip:'192.168.1.31',motors:[d],route:'hih'};
  assert.throws(()=>setup.prepare({},input),/koppeln/);
  await assert.rejects(client.move(d,15,20),/koppeln/);
  await assert.rejects(setup.pair({...input,step:'finish'}));
  await assert.rejects(setup.pair({...input,step:'begin',ip:'8.8.8.8'}));
  await setup.pair({...input,step:'begin'},async args=>{await client.begin(args.home,args.bridge);return {ok:true}});
  await assert.rejects(setup.pair({...input,step:'finish',ip:'192.168.1.32'}));
  await setup.pair({...input,step:'finish'},null,async()=>{key={id:'pair-id',secret:secret.toString('base64')};return {ok:true}});
  assert.equal(commands.length,0);
  const previous={module:'velux',id:10012,enabled:true,name:'Dach',source:{home:'home',motor:'motor'}};
  const config=setup.prepare({devices:[previous]},input);
  assert.equal(config.devices[0].id,10012);
  assert.equal(config.devices[0].name,'Dach');
  assert.equal(JSON.stringify(config).includes(key.secret),false);
  const source=config.devices[0].source;
  await client.move(source,15,80);
  await client.move(source,135,1);
  assert.deepEqual(commands.map(m=>m.target_position),[20,0]);
  assert.notDeepEqual([commands[0].nonce,commands[0].timestamp],[commands[1].nonce,commands[1].timestamp]);
  await assert.rejects(client.move(source,15,50),/abgelehnt/);
});

test('Panel unterscheidet VELUX-Fenster und Rollläden ohne Umbenennung der HiH-Geräte',async()=>{
  const {combine}=await import('../src/modules/index.mjs');
  const {createMonitor}=await import('../src/monitor.mjs');
  const devices=[true,false].map((window,i)=>({module:'velux',id:10020+i,name:'Dach '+i,
    enabled:true,source:{home:'home',motor:'motor'+i,bridge:'gateway',window}}));
  const monitor=createMonitor();
  const {model}=combine(null,{devices},()=>{},monitor);
  monitor.ready(model);
  const rows=monitor.snapshot('devices').devices;
  assert.equal(rows[0].window,true);
  assert.equal(rows[1].window,undefined);
  assert.deepEqual(model.entries.map(r=>[r.node.id,r.node.name]),[[10020,'Dach 0'],[10021,'Dach 1']]);
});
