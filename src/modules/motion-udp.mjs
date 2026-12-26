import dgram from 'node:dgram';

const group='238.0.0.18';
export const macOf=value=>String(value).replace(/[:-]/g,'').toUpperCase();
export const validMotorId=value=>/^[A-F0-9]{12}(?:[A-F0-9]{4})?$/.test(value);
export class MotionError extends Error {}

export function transport(create=opts=>dgram.createSocket(opts),timeout=3500){
  let main,extra,serial=0,ready,secondary=false;
  const pending=new Map();
  function receive(bytes,peer){
    let reply;
    try{const raw=JSON.parse(bytes);reply=raw?.payload??raw}catch{return}
    if(!reply?.msgType)return;
    const matches=[...pending.values()].filter(r=>r.host===peer.address&&
      reply.msgType===r.msgType+'Ack'&&(!r.mac||macOf(reply.mac)===r.mac));
    const id=String(reply.msgID??'');
    // Never attribute another application's command acknowledgement to us.
    const request=matches.find(r=>r.id===id)||
      (!id&&matches.length===1&&matches[0].msgType!=='WriteDevice'?matches[0]:null);
    if(!request){
      for(const r of matches)r.mismatch=true;
      return;
    }
    const result=String(reply.actionResult??'').trim().toLowerCase();
    const error=result&&result!=='success'?new MotionError(
      /access.?token|invalid.?key|auth.?fail/.test(result)?
        'Gateway lehnt den accessToken ab. Secretcode prüfen.':'Gateway hat die Anfrage abgelehnt.'):null;
    request.finish(error,reply);
  }
  function close(){
    if(pending.size)return;
    const sockets=[main,extra];
    main=extra=ready=null;secondary=false;
    for(const socket of sockets)if(socket)try{socket.close()}catch{/* already closed */}
  }
  function open(){
    if(ready)return ready;
    const udp=main=create({type:'udp4',reuseAddr:false});
    ready=new Promise((resolve,reject)=>{
      udp.on('error',err=>{
        if(main!==udp)return;
        const error=new MotionError(err.code==='EADDRINUSE'?
          'UDP 32200 ist bereits belegt. Andere MotionBlinds-Dienste auf derselben IP prüfen.':
          'UDP 32200 konnte nicht geöffnet oder verwendet werden.');
        reject(error);
        for(const entry of pending.values())entry.finish(error);
        close();
      });
      udp.on('message',receive);
      udp.bind(32200,()=>{
        if(main!==udp)return;
        try{udp.addMembership(group)}catch{/* unicast is still available */}
        // Only receive multicast here. Leave unicast to other services.
        const listener=extra=create({type:'udp4',reuseAddr:true});
        listener.on('message',receive);
        listener.on('error',()=>{
          if(extra!==listener)return;
          secondary=false;
          resolve(udp);
        });
        listener.bind(32101,group,()=>{
          if(extra!==listener)return;
          try{listener.addMembership(group);secondary=true}catch{/* optional multicast */}
          resolve(udp);
        });
      });
    });
    return ready;
  }
  // Some gateways omit msgID. Polling several motors at once must still
  // leave a single unambiguous list request per gateway. Never cache a
  // completed response or combine authenticated motor commands.
  const lists=new Map();
  function exchange(host,request){
    if(request.msgType!=='GetDeviceList')return send(host,request);
    if(!lists.has(host)){
      lists.set(host,send(host,request).finally(()=>lists.delete(host)));
    }
    return lists.get(host);
  }
  async function send(host,request){
    const udp=await open();
    return new Promise((resolve,reject)=>{
      const id=String(serial=Math.max(Date.now(),serial+1));
      const entry={host,msgType:request.msgType,mac:request.mac?macOf(request.mac):undefined,id,finish};
      const timer=setTimeout(()=>finish(new MotionError(entry.mismatch?
        'Gateway antwortet mit abweichender Nachrichten-ID. Parallele Abfragen prüfen.':
        'Keine passende Gateway-Antwort auf UDP '+(secondary?'32200 oder 32101.':'32200. Multicast 32101 nicht verfügbar.'))),timeout);
      function finish(err,reply){
        clearTimeout(timer);
        pending.delete(id);
        if(err)reject(err);else resolve(reply);
      }
      pending.set(id,entry);
      udp.send(JSON.stringify({...request,msgID:id}),32100,host,err=>{
        if(err)finish(new MotionError('Senden an Gateway auf UDP 32100 fehlgeschlagen.'));
      });
    });
  }
  return {exchange,close};
}
