import test from 'node:test';
import assert from 'node:assert/strict';
import sonos,{playerClient,refresh,searchSonos,request} from '../src/modules/sonos.mjs';
import {sonosSetup} from '../src/sonos-setup.mjs';
import {changeDevice} from '../src/catalog.mjs';
import {combine} from '../src/modules/index.mjs';
import {discovery,decode} from '../src/outputs/discovery.mjs';
import {createMonitor} from '../src/monitor.mjs';
import HomeeAPI from '../src/homeeAPI.mjs';

const ip='192.168.1.40',leader='192.168.1.41';
const uid='RINCON_00000000000101400',other='RINCON_00000000000201400';
const source={host:ip,uid};
const escape=x=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function fake({radio,station='',states=[]}={}){
  const calls=[];
  const group='<ZoneGroups><ZoneGroup Coordinator="'+other+'">'+
    '<ZoneGroupMember UUID="'+uid+'" ZoneName="Büro" Location="http://'+ip+':1400/xml/device_description.xml"/>'+
    '<ZoneGroupMember UUID="'+other+'" ZoneName="Wohnzimmer" Location="http://'+leader+':1400/xml/device_description.xml"/>'+
    '<ZoneGroupMember UUID="RINCON_00000000000301400" ZoneName="Sub" Invisible="1" Location="http://192.168.1.42:1400/xml/device_description.xml"/>'+
    '</ZoneGroup></ZoneGroups>';
  const track=radio??'<DIDL-Lite><item><dc:title>Test &amp; Titel</dc:title><dc:creator>Beispiel</dc:creator></item></DIDL-Lite>';
  const client=playerClient(async(host,path,headers,body)=>{
    if(!body){
      assert.equal(path,'/xml/device_description.xml');
      return '<root><device><deviceType>urn:schemas-upnp-org:device:ZonePlayer:1</deviceType>'+
        '<manufacturer>Sonos, Inc.</manufacturer><UDN>uuid:'+(host===ip?uid:other)+'</UDN><modelName>One</modelName></device></root>';
    }
    const action=headers.SOAPAction.split('#')[1].slice(0,-1);
    calls.push({host,path,action,body});
    const result={GetZoneGroupState:'<ZoneGroupState>'+escape(group)+'</ZoneGroupState>',
      GetMediaInfo:'<CurrentURIMetaData>'+escape(station)+'</CurrentURIMetaData>',
      GetPositionInfo:'<TrackMetaData>'+escape(track)+'</TrackMetaData>',
      GetTransportInfo:'<CurrentTransportState>'+(action==='GetTransportInfo'?states.shift()||'PLAYING':'')+'</CurrentTransportState>',
      GetMute:'<CurrentMute>0</CurrentMute>',GetVolume:'<CurrentVolume>23</CurrentVolume>'};
    return '<s:Envelope><s:Body><u:'+action+'Response>'+(result[action]||'')+'</u:'+action+'Response></s:Body></s:Envelope>';
  });
  return {client,calls};
}

test('Sonos · Suche per IP oder SSDP, keine Satelliten, stabile Raumkennung',async()=>{
  const {client}=fake();
  const found=await searchSonos(ip,client);
  assert.deepEqual(found.map(p=>p.name),['Büro','Wohnzimmer']);
  assert.deepEqual(await searchSonos('',client,async()=>[ip,leader]),found);
  await assert.rejects(searchSonos('example.org',client));
  assert.throws(()=>request('127.0.0.1','/'));
  const setup=sonosSetup(()=>Promise.resolve(found));
  const result=await setup.search(ip);
  const input={scan:result.token,devices:result.devices.map(d=>({...d,host:'invalid'})),route:'hih'};
  const cfg=setup.prepare({},input);
  assert.equal(cfg.revision,1);
  assert.equal(cfg.devices[0].source.host,ip);
  assert.throws(()=>setup.prepare(cfg,input),/bereits/);
  assert.throws(()=>setup.prepare({},{...input,scan:'fake'}));
  const next=changeDevice(cfg,{action:'edit',module:'sonos',id:10000,name:'Raum',source:{host:'192.168.1.44',uid:other}});
  assert.equal(next.devices[0].source.uid,uid);
  assert.equal(next.devices[0].id,10000);
});

test('Sonos · Lautstärke und Stumm lokal, Wiedergabe beim Koordinator, keine Befehle nach IP-Tausch',async()=>{
  const {client,calls}=fake();
  assert.deepEqual(await client.read(source),{playing:1,volume:23,mute:0,title:'Test & Titel',artist:'Beispiel',station:'',group:'Büro + Wohnzimmer'});
  for(const [type,instance,value,action,target] of [[1,0,1,'Play',leader],[1,0,0,'Pause',leader],
    [1,2,1,'Previous',leader],[1,3,1,'Stop',leader],[1,4,1,'Next',leader],[1,1,1,'SetMute',ip],[2,0,35,'SetVolume',ip]]){
    await client.write(source,{type,instance},value);
    const last=calls.at(-1);
    assert.equal(last.host,target);
    assert.equal(last.action,action);
    assert.equal(last.path,'/MediaRenderer/'+(target===leader?'AVTransport':'RenderingControl')+'/Control');
  }
  assert.match(calls.at(-1).body,/<DesiredVolume>35<\/DesiredVolume>/);
  const count=calls.length;
  await assert.rejects(client.write({...source,uid:other},{type:2,instance:0},20),/Kennung/);
  await assert.rejects(client.write(source,{type:2,instance:0},101));
  assert.equal(calls.length,count);
});

test('Sonos · Panel, HiH-Felder, MQTT Discovery, Schreibfreigabe und Rückmeldungen',async t=>{
  const {client}=fake();
  const device={id:10000,name:'Büro',module:'sonos',enabled:true,source};
  const monitor=createMonitor();
  let context;
  t.mock.method(sonos,'start',ctx=>{context=ctx});
  const runtime=combine(null,{devices:[device]},()=>{},monitor);
  monitor.ready(runtime.model);
  runtime.start();
  await refresh(context,client);
  const row=runtime.model.entries[0],controls=runtime.model.controls.get(10000);
  const app=Object.create(HomeeAPI.prototype);
  app.setNodes([row.node],new Map(),new Map([[10000,row.hihFields]]));
  const node=app.nodesFor({})[0];
  assert.equal(node.profile,15);
  assert.equal(node.image,'nodeicon_speaker');
  assert.deepEqual(node.attributes.map(a=>[a.type,a.current_value,a.editable,a.last_value]),[[1,1,1,0],[2,23,1,0],[2,0,0,0]]);
  assert.equal(node.attributes[1].unit,'%25');
  assert.equal(monitor.snapshot('devices').devices[0].attrs[6].display,'Test & Titel');
  const mqtt=discovery(row,controls,'test',true);
  assert.deepEqual(mqtt.state,{play:'ON',volume:23,mute:'OFF'});
  assert.equal(mqtt.commands.length,3);
  assert.deepEqual(discovery(row,controls,'test',false).commands,[]);
  assert.deepEqual(decode(Buffer.from('24'),controls,'sonos',false,true),{2:24});
  assert.deepEqual(decode(Buffer.from('ON'),controls,'sonos'),{1:1});
  assert.throws(()=>decode(Buffer.from('101'),controls,'sonos',false,true));
  assert.throws(()=>decode(Buffer.from('OFF'),controls,'sonos',false,true));
});

test('Sonos · MQTT routet Stumm und Lautstärke getrennt und ignoriert retained Befehle',async t=>{
  const {EventEmitter}=await import('node:events');
  const {startMqtt}=await import('../src/outputs/mqtt.mjs');
  const broker=Object.assign(new EventEmitter(),{connected:true,publish(){},publishAsync:async()=>{},subscribe(){},end(){}});
  const device={id:10000,name:'Raum',module:'sonos',enabled:true,source};
  const monitor=createMonitor('mqtt',()=> 'mqtt');
  const runtime=combine(null,{devices:[device]},()=>{},monitor);
  const calls=[];
  runtime.control=async({type,value,instance})=>{calls.push([type,value,instance]);return {ok:true}};
  const mqtt=startMqtt({settings:{ids:[10000],write:[10000]},uid:'demo',runtime,monitor,client:broker});
  t.after(()=>mqtt.stop());
  runtime.model.entries[0].node.state=1;
  broker.emit('connect');
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  const send=(name,value,retain=false)=>broker.emit('message','vhih/demo/10000/'+name+'/set',Buffer.from(value),{retain});
  send('play','ON',true);send('volume','150');send('mute','ON');send('volume','15');send('play','OFF');
  await flush();
  assert.deepEqual(calls,[[1,1,1],[2,15,0],[1,0,0]]);
});

test('Sonos · TuneIn zeigt Lied oder Sender, keine Streamparameter',async()=>{
  const url='rtlb-live-mp3-192-123?sABC=example#0#test&amp;aw_0_1st.playerid=tunein';
  const radio=content=>'<item><dc:title>'+url+'</dc:title><r:streamContent>'+content+'</r:streamContent></item>';
  for(const text of ['Band - Lied','TYPE=SNG|TITLE Lied|ARTIST Band|ALBUM Test']){
    const {client,calls}=fake({radio:radio(text)});
    const result=await client.read(source);
    assert.equal(result.title,'Lied');
    assert.equal(result.artist,'Band');
    assert.equal(calls.find(c=>c.action==='GetMediaInfo').host,leader);
  }
  const {client,calls}=fake({radio:radio(''),station:'<item><dc:title>104.6 RTL</dc:title></item>'});
  assert.equal((await client.read(source)).title,'104.6 RTL');
  assert.equal(calls.at(-1).host,leader);
  for(const content of [url,'ZPSTR_BUFFERING','']){
    const result=await fake({radio:radio(content),station:radio('')}).client.read(source);
    assert.equal(result.title,'');
    assert.equal(result.artist,'');
  }
});

test('Sonos · Sender als zweiter HiH-Dimmer, Textwechsel ohne Lautstärkebefehl',async t=>{
  const device={id:10000,name:'Büro',module:'sonos',enabled:true,source};
  const app=Object.create(HomeeAPI.prototype),events=[];
  app.wss={clients:[{readyState:1,send:raw=>events.push(JSON.parse(raw))}]};
  let ctx;
  t.mock.method(sonos,'start',c=>{ctx=c});
  const runtime=combine(null,{devices:[device]},event=>app.send(event),createMonitor());
  const row=runtime.model.entries[0];
  app.setNodes([row.node],new Map(),new Map([[10000,row.hihFields]]));
  runtime.start();
  const tune=(name,kind='audioBroadcast')=>fake({
    radio:'<item><r:streamContent>Band - Lied</r:streamContent></item>',
    station:'<item><dc:title>'+name+'</dc:title><upnp:class>object.item.audioItem.'+kind+'</upnp:class></item>'
  }).client;
  await refresh(ctx,tune('104.6 RTL'));
  const [play,volume,sender]=app.nodesFor({})[0].attributes;
  assert.deepEqual([play.id,volume.id,sender.id],[30000001,30000002,30000010]);
  assert.deepEqual([sender.name,sender.type,sender.instance,sender.editable,sender.unit,sender.data],
    ['Sender',2,1,0,'text','104.6 RTL']);
  assert.equal(row.node.attributes[6].data,'Lied');
  assert.equal(runtime.model.controls.get(device.id)['2:1'],undefined);
  await assert.rejects(runtime.command(sender.id,device.id,15),/Unbekannt/);
  const api=tune('Rock &amp; Pop');
  await assert.rejects(api.write(source,sender,30),/schreibgeschützt/);
  events.length=0;
  await refresh(ctx,api);
  await refresh(ctx,api);
  assert.deepEqual(events.map(({attribute:a})=>[a.id,a.data,a.current_value,a.target_value]),
    [[sender.id,'Rock & Pop',0,0],[play.id,'',1,1]]);
  await refresh(ctx,tune('Song','musicTrack'));
  assert.equal(events.at(-2).attribute.data,'–');
  assert.equal(events.at(-1).attribute.id,play.id);
});

test('Sonos · Pause bestätigt Ist und Soll auch nach verzögerter Rückmeldung',async t=>{
  const device={id:10000,name:'Raum',module:'sonos',enabled:true,source};
  const monitor=createMonitor(),events=[];
  const app=Object.create(HomeeAPI.prototype);
  app.wss={clients:[{readyState:1,send:raw=>events.push(JSON.parse(raw))}]};
  const {client}=fake({states:['PLAYING','PLAYING','TRANSITIONING','PAUSED_PLAYBACK',
    'TRANSITIONING','STOPPED','PAUSED_PLAYBACK','PLAYING']});
  let ctx;
  t.mock.method(sonos,'start',c=>{ctx=c});
  const handle=sonos.handleCommand;
  t.mock.method(sonos,'handleCommand',c=>handle(c,client));
  const runtime=combine(null,{devices:[device]},(event,origin)=>{
    app.send(event);monitor.update(event,origin);
  },monitor);
  const row=runtime.model.entries[0];
  app.setNodes([row.node],new Map(),new Map([[10000,row.hihFields]]));
  monitor.ready(runtime.model);
  runtime.start();
  await refresh(ctx,client);
  events.length=0;
  const play=row.node.attributes[0];
  await runtime.command(play.id,0,'0.000000');
  const values=()=>events.map(({attribute:a})=>[a.id,a.current_value,a.target_value]);
  assert.deepEqual(values(),[[play.id,0,0]]);
  assert.ok(monitor.snapshot('events').events.some(e=>e.text.includes('current_value=0 · target_value=0')));
  await refresh(ctx,client);
  await refresh(ctx,client);
  assert.deepEqual(values(),[[play.id,0,0],[play.id,0,0]]);
  events.length=0;
  await runtime.command(play.id,10000,'0');
  assert.deepEqual(values(),[[play.id,0,0]]);
  assert.equal(play.last_value,1);
  await refresh(ctx,client);
  assert.deepEqual(values().at(-1),[play.id,1,1]);
});

test('Sonos · externer Start und Pause über HiH-WebSocket samt Senderwechsel',{timeout:5000},async t=>{
  const {WebSocket}=await import('ws');
  const {once}=await import('node:events');
  const token='a'.repeat(64);
  const app=new HomeeAPI('demo',{identity:{uid:'demo',token},creds:{homee:'demo'}});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(()=>app.server.close());
  const device={id:10000,name:'Raum',module:'sonos',enabled:true,source};
  let ctx;
  t.mock.method(sonos,'start',c=>{ctx=c});
  const runtime=combine(null,{devices:[device]},event=>app.send(event),createMonitor());
  const row=runtime.model.entries[0];
  app.setNodes([row.node],new Map(),new Map([[10000,row.hihFields]]));
  runtime.start();
  const read=(state,name)=>refresh(ctx,fake({states:[state],station:'<item><dc:title>'+name+'</dc:title></item>'}).client);
  await read('STOPPED','');
  const ws=new WebSocket('ws://127.0.0.1:'+app.server.address().port+'/connection?access_token='+token);
  t.after(()=>ws.terminate());
  await once(ws,'open');
  const frames=[];
  ws.on('message',buf=>frames.push(JSON.parse(buf)));
  async function check(state,name,value){
    frames.length=0;
    await read(state,name);
    ws.send('GET:nodes/10000');
    while(!frames.at(-1)?.node)await once(ws,'message');
    const play=frames.pop().node.attributes[0];
    const event=frames.find(f=>f.attribute?.id===play.id)?.attribute;
    assert.deepEqual([play.current_value,play.target_value],[value,value]);
    assert.deepEqual([event?.current_value,event?.target_value],[value,value]);
    assert.equal(frames.at(-1).attribute.id,play.id);
  }
  await check('PLAYING','Radio A',1);
  await check('PAUSED_PLAYBACK','',0);
  await check('PLAYING','Radio B',1);
  await check('PLAYING','Radio B',1); // one confirmation after rapid off/on
  await check('PLAYING','Radio C',1);
  frames.length=0;
  await read('PLAYING','Radio C');
  ws.send('GET:nodes/10000');
  await once(ws,'message');
  assert.equal(frames[0].node.id,10000);
});
