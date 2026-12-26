import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import dgram from 'node:dgram';
import {transport} from '../src/modules/motion-udp.mjs';

const host='192.168.1.31';
function fake(t,nodeRed=false,timeout=50){
  const sockets={},sent=[];
  const client=transport(()=>{
    const socket=new EventEmitter();
    socket.bind=(port,...args)=>{socket.port=port;sockets[port]=socket;args.at(-1)()};
    socket.addMembership=()=>{};
    socket.close=()=>{};
    socket.send=(data,port,address,done)=>{sent.push({data:JSON.parse(data),port,address,from:socket.port});done()};
    return socket;
  },timeout,nodeRed);
  t.after(client.close);
  return {...client,sent,reply(port,payload,address=host){
    sockets[port].emit('message',Buffer.from(JSON.stringify({payload})),{address,port:32100});
  }};
}
test('Antwort ohne ID auf dem Multicast-Port, nur vom richtigen Gateway',async t=>{
  const {exchange,sent,reply}=fake(t);
  const task=exchange(host,{msgType:'GetDeviceList'});
  await Promise.resolve();
  assert.equal(sent[0].port,32100);
  reply(32101,{msgType:'GetDeviceListAck',data:[1]},'192.168.1.32');
  reply(32101,{msgType:'GetDeviceListAck',data:[2]});
  assert.deepEqual((await task).data,[2]);
});
test('Keine fremde ID und keine unbestätigten Fahrbefehle akzeptieren',async t=>{
  const {exchange,reply}=fake(t);
  const list=exchange(host,{msgType:'GetDeviceList'});
  const write=exchange(host,{msgType:'WriteDevice',mac:'AABBCCDDEEFF'});
  await Promise.resolve();
  reply(32200,{msgType:'GetDeviceListAck',msgID:'other'});
  reply(32200,{msgType:'WriteDeviceAck',mac:'AABBCCDDEEFF'});
  await Promise.all([assert.rejects(list,/Nachrichten-ID/),assert.rejects(write,/Nachrichten-ID/)]);
});
test('Belegter UDP-Port wird erkannt und nach Freigabe wieder verwendet',async t=>{
  const blocker=dgram.createSocket('udp4');
  blocker.bind(0,'127.0.0.1');await once(blocker,'listening');
  const port=blocker.address().port;
  const gateway=dgram.createSocket('udp4');
  gateway.bind(0,'127.0.0.1');await once(gateway,'listening');
  t.after(()=>gateway.close());
  gateway.on('message',(bytes,peer)=>{
    const {msgID}=JSON.parse(bytes);
    gateway.send(JSON.stringify({msgType:'GetDeviceListAck',msgID,data:[]}),peer.port,peer.address);
  });
  const client=transport(options=>{
    const udp=dgram.createSocket(options);
    const bind=udp.bind.bind(udp),send=udp.send.bind(udp);
    udp.bind=(p,...args)=>bind(p===32200?port:0,'127.0.0.1',args.at(-1));
    udp.addMembership=()=>{};
    udp.send=(bytes,p,ip,done)=>send(bytes,gateway.address().port,ip,done);
    return udp;
  },700);
  t.after(client.close);
  try{await assert.rejects(client.exchange('127.0.0.1',{msgType:'GetDeviceList'}),/32200 ist bereits belegt/)}
  finally{blocker.close();await once(blocker,'close')}
  assert.deepEqual((await client.exchange('127.0.0.1',{msgType:'GetDeviceList'})).data,[]);
});

test('Unicast ohne msgID bei parallelen Listenabfragen: eine Anfrage pro Gateway, kein Cache',async t=>{
  const {exchange,sent,reply}=fake(t);
  const list=ip=>exchange(ip,{msgType:'GetDeviceList'});
  const other='192.168.1.32';
  const results=Promise.all([list(host),list(host),list(other)]);
  await Promise.resolve();
  assert.deepEqual(sent.map(r=>r.address),[host,other]);
  reply(32200,{msgType:'GetDeviceListAck',data:[2]},other);
  reply(32200,{msgType:'GetDeviceListAck',data:[1]});
  assert.deepEqual((await results).map(r=>r.data),[[1],[1],[2]]);
  const next=list(host);
  await Promise.resolve();
  assert.equal(sent.length,3);
  reply(32200,{msgType:'GetDeviceListAck',data:[3]});
  assert.deepEqual((await next).data,[3]);
});
test('Positionsantworten ohne msgID bleiben auch bei umgekehrter Reihenfolge getrennt',async t=>{
  const {exchange,reply}=fake(t);
  const macs=['112233445501','112233445502'];
  const tasks=macs.map(mac=>exchange(host,{msgType:'ReadDevice',mac}));
  await Promise.resolve();
  for(const i of [1,0])reply(32200,{msgType:'ReadDeviceAck',mac:macs[i],data:{currentPosition:i*80}});
  assert.deepEqual((await Promise.all(tasks)).map(r=>r.data.currentPosition),[0,80]);
});
test('Statusabfrage von 32200 an 32100, Rückmeldung auf beiden Empfangsports mit 17-stelliger ID',async t=>{
  const {exchange,sent,reply}=fake(t);
  const mac='1122334455660001';
  for(const port of [32200,32101]){
    const task=exchange(host,{msgType:'ReadDevice',mac});
    await Promise.resolve();
    const message=sent.at(-1);
    assert.equal(message.from,32200);
    assert.equal(message.port,32100);
    const msgID=message.data.msgID;
    assert.match(msgID,/^\d{17}$/);
    reply(port,{msgType:'ReadDeviceAck',mac,msgID,data:{currentPosition:50}});
    assert.equal((await task).receivedPort,port);
  }
  assert.notEqual(sent[0].data.msgID,sent[1].data.msgID);
});

test('Eigener Gateway-Zeitstempel liefert nur eindeutige Positionswerte am Antwortport',async t=>{
  const {exchange,reply,sent}=fake(t,false,600);
  const mac='AABBCCDDEEFF0001';
  const ask=()=>exchange(host,{msgType:'ReadDevice',mac});
  const ack=(n,msgID='20261224120000123')=>({msgType:'ReadDeviceAck',mac,msgID,data:{position:n}});
  const first=ask();
  await Promise.resolve();
  reply(32101,ack(77));
  reply(32200,ack(150));
  reply(32200,ack(23));
  assert.deepEqual(await first,{statusOnly:true,receivedPort:32200,data:{position:23}});
  const second=ask();
  await Promise.resolve();
  reply(32200,ack(23));
  reply(32200,ack(28,'20261224120000125'));
  reply(32200,ack(29,sent.at(-1).data.msgID));
  assert.equal((await second).data.position,29);
});

test('Node-RED nutzt 33465 und 13 Stellen, fremde Fahrbestätigung wird abgewiesen',async t=>{
  const {exchange,reply,sent}=fake(t,true);
  const mac='AABBCCDDEEFF0001';
  const task=exchange(host,{msgType:'WriteDevice',mac});
  await Promise.resolve();
  assert.equal(sent[0].from,33465);
  assert.equal(sent[0].address,host);
  assert.match(sent[0].data.msgID,/^\d{13}$/);
  reply(33465,{msgType:'WriteDeviceAck',mac,msgID:'20261224120000123',data:{position:1}});
  await assert.rejects(task,/Nachrichten-ID/);
});

test('Multicast aktualisiert nur bekannte Motoren, auch nach der Suche, ohne Fahrbestätigung',async t=>{
  const {UnconfirmedMove}=await import('../src/modules/motion-udp.mjs');
  const {watch,exchange,reply,sent,close}=fake(t);
  const mac='AABBCCDDEEFF0001',positions=[];
  const stop=watch(host,mac,data=>positions.push(data.currentPosition));
  const command=exchange(host,{msgType:'WriteDevice',mac,data:{targetPosition:16}});
  await Promise.resolve();
  const report={msgType:'Report',mac:mac.toLowerCase(),deviceType:'10000000',data:{currentPosition:16}};
  reply(32101,report,'192.168.1.99');
  reply(32101,{...report,mac:'AABBCCDDEEFF0002'});
  reply(32101,{...report,data:{currentPosition:110}});
  reply(32101,{...report,actionResult:'invalidAccessToken'});
  reply(32101,report);
  await assert.rejects(command,UnconfirmedMove);
  assert.equal(sent.length,1);
  close();
  reply(32101,{...report,data:{currentPosition:35}});
  stop();
  reply(32101,report);
  assert.deepEqual(positions,[16,35]);
});

test('Passende Fahrantwort per Multicast bleibt bestätigt, Ablehnung bleibt Fehler',async t=>{
  const {exchange,reply,sent}=fake(t);
  const mac='AABBCCDDEEFF0001';
  for(const actionResult of ['success','invalidAccessToken']){
    const command=exchange(host,{msgType:'WriteDevice',mac});
    await Promise.resolve();
    reply(32101,{msgType:'WriteDeviceAck',mac,msgID:sent.at(-1).data.msgID,actionResult});
    if(actionResult==='success')assert.equal((await command).receivedPort,32101);
    else await assert.rejects(command,/lehnt/);
  }
});

test('Fahrbestätigung und späterer Report mit eigener ID sind getrennte Ereignisse',async t=>{
  const {watch,exchange,reply,sent}=fake(t);
  const mac='AABBCCDDEEFF0001',positions=[];
  const stop=watch(host,mac,data=>positions.push(data.currentPosition));
  for(const [port,msgType] of [[32200,'WriteDeviceAck'],[32101,'DeviceWriteAck'],[32101,'WriteDeviceAck']]){
    const task=exchange(host,{msgType:'WriteDevice',mac,data:{targetPosition:16}});
    await Promise.resolve();
    const msgID=sent.at(-1).data.msgID;
    reply(port,{msgType,mac,msgID,actionResult:'success',data:{currentPosition:80}});
    assert.equal((await task).receivedPort,port);
    assert.deepEqual(positions,[]);
    reply(32101,{msgType:'Report',mac,msgID:'20261226150000000',data:{currentPosition:16}});
    assert.deepEqual(positions.splice(0),[16]);
  }
  stop();
});
