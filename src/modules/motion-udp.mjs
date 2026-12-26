import dgram from 'node:dgram';

const group='238.0.0.18';
export const macOf=value=>String(value).replace(/[:-]/g,'').toUpperCase();
export const validMotorId=value=>/^[A-F0-9]{12}(?:[A-F0-9]{4})?$/.test(value);
export class MotionError extends Error {}
export class UnconfirmedMove extends MotionError {}

export function measuredPosition(data){
  const raw=data?.currentPosition??data?.position;
  const n=typeof raw==='string'&&raw.trim()?Number(raw):raw;
  return Number.isFinite(n)&&n>=0&&n<=100?n:null;
}

export function transport(create=opts=>dgram.createSocket(opts),timeout=3500,nodeRed=false){
  const localPort=nodeRed?33465:32200;
  let main,extra,serial=0,ready,secondary=false;
  const pending=new Map(),seen=new Set(),watchers=new Map();
  function watch(host,mac,update){
    const key=host+'/'+macOf(mac);
    watchers.set(key,update);
    return ()=>{
      if(watchers.get(key)===update)watchers.delete(key);
      close();
    };
  }
  function remember(key){
    seen.add(key);
    if(seen.size>512)seen.delete(seen.values().next().value);
  }
  function receive(bytes,peer,port){
    let reply;
    try{
      // Numeric 17-digit timestamps can exceed Number.MAX_SAFE_INTEGER.
      const raw=JSON.parse(bytes.toString(),(key,value,context)=>
        key==='msgID'&&typeof value==='number'&&context?.source?context.source:value);
      reply=raw?.payload??raw;
    }catch{return}
    if(!reply?.msgType)return;
    // Both spellings refer to the write acknowledgement only.
    const ack=reply.msgType==='DeviceWriteAck'?'WriteDeviceAck':reply.msgType;
    const matches=[...pending.values()].filter(r=>r.host===peer.address&&
      ack===r.msgType+'Ack'&&(!r.mac||macOf(reply.mac)===r.mac));
    const id=String(reply.msgID??'');
    // Never attribute another application's command acknowledgement to us.
    const request=matches.find(r=>r.id===id)||
      (!id&&matches.length===1&&matches[0].msgType!=='WriteDevice'?matches[0]:null);
    const result=String(reply.actionResult??'').trim().toLowerCase();
    // A multicast status is a measurement, never a command acknowledgement.
    if(port===32101&&peer.port===32100&&validMotorId(macOf(reply.mac))&&
      ['Report','ReadDeviceAck'].includes(reply.msgType)&&
      (!reply.deviceType||String(reply.deviceType)==='10000000')&&
      (!result||result==='success')&&measuredPosition(reply.data)!==null){
      watchers.get(peer.address+'/'+macOf(reply.mac))?.(reply.data,reply.msgType);
    }
    const fingerprint=[peer.address,macOf(reply.mac),id].join('/');
    if(!request){
      // Some gateways supply their own timestamp. Only use this as a status
      // sample on the dedicated return port. Prefer a matching reply.
      const candidate=matches[0];
      if(matches.length===1&&candidate.msgType==='ReadDevice'&&candidate.mac&&
        port===localPort&&peer.port===32100&&/^\d{17}$/.test(id)&&!pending.has(id)&&
        !seen.has(fingerprint)&&(!result||result==='success')&&
        measuredPosition(reply.data)!==null&&(!reply.deviceType||String(reply.deviceType)==='10000000')){
        remember(fingerprint);
        candidate.sample({data:reply.data,receivedPort:port,statusOnly:true});
      }
      for(const r of matches){
        const size=/^\d{1,20}$/.test(id)?id.length+' Stellen':id?'anderes Format':'fehlt';
        r.mismatch='UDP '+port+' · '+r.msgType+'Ack · Nachrichten-ID '+(id?'weicht ab ('+size+')':'fehlt')+'.';
      }
      return;
    }
    if(id&&request.msgType==='ReadDevice')remember(fingerprint);
    const error=result&&result!=='success'?new MotionError(
      /access.?token|invalid.?key|auth.?fail/.test(result)?
        'Gateway lehnt den accessToken ab. Zugang prüfen.':'Gateway hat die Anfrage abgelehnt.'):null;
    if(error)error.message='UDP '+port+' · '+error.message;
    request.finish(error,{...reply,receivedPort:port});
  }
  function close(force=false){
    if(pending.size||(!force&&watchers.size))return;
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
          'UDP '+localPort+' ist bereits belegt. Andere MotionBlinds-Dienste auf derselben IP prüfen.':
          'UDP '+localPort+' konnte nicht geöffnet oder verwendet werden.');
        reject(error);
        for(const entry of pending.values())entry.finish(error);
        close(true);
      });
      udp.on('message',(data,peer)=>receive(data,peer,localPort));
      udp.bind(localPort,()=>{
        if(main!==udp)return;
        try{udp.addMembership(group)}catch{/* unicast is still available */}
        // Keep the main socket as the only source port. Listen for both reply paths
        // on 32101 if free, without taking unicast from another service.
        function listen(multicastOnly){
          const listener=extra=create({type:'udp4',reuseAddr:multicastOnly});
          listener.on('message',(data,peer)=>receive(data,peer,32101));
          listener.on('error',()=>{
            if(extra!==listener)return;
            secondary=false;
            try{listener.close()}catch{/* bind failed */}
            if(!multicastOnly)return listen(true);
            resolve(udp);
          });
          listener.bind(32101,multicastOnly?group:'0.0.0.0',()=>{
            if(extra!==listener)return;
            secondary=multicastOnly?'nur Multicast':'Unicast';
            try{
              listener.addMembership(group);
              if(!multicastOnly)secondary='Unicast und Multicast';
            }catch{if(multicastOnly)secondary=false}
            resolve(udp);
          });
        }
        listen(false);
      });
    });
    return ready;
  }
  // Some gateways omit msgID. Polling several motors at once must still
  // leave a single unambiguous list request per gateway. Never cache a
  // completed response or combine authenticated motor commands.
  const lists=new Map();
  function exchange(host,request,onSent){
    if(request.msgType!=='GetDeviceList')return send(host,request,onSent);
    if(!lists.has(host)){
      lists.set(host,send(host,request).finally(()=>lists.delete(host)));
    }
    return lists.get(host);
  }
  async function send(host,request,onSent){
    const udp=await open();
    return new Promise((resolve,reject)=>{
      serial=Math.max(Date.now(),serial+1);
      const id=nodeRed?String(serial):new Date(serial).toISOString().replace(/\D/g,'');
      let grace;
      function sample(status){
        if(!grace)grace=setTimeout(()=>finish(null,status),250);
      }
      const entry={sample,host,msgType:request.msgType,mac:request.mac?macOf(request.mac):undefined,id,finish};
      let sent=false;
      const timer=setTimeout(()=>{
        const Failure=sent&&request.msgType==='WriteDevice'?UnconfirmedMove:MotionError;
        finish(new Failure(entry.mismatch||
        'Keine passende Antwort auf UDP '+localPort+'. UDP 32101: '+(secondary||'nicht verfügbar')+'.'));
      },timeout);
      function finish(err,reply){
        clearTimeout(grace);
        clearTimeout(timer);
        pending.delete(id);
        if(err)reject(err);else resolve(reply);
      }
      pending.set(id,entry);
      udp.send(JSON.stringify({...request,msgID:id}),32100,host,err=>{
        sent=!err;
        if(sent&&pending.has(id))onSent?.();
        if(err)finish(new MotionError('Senden an Gateway auf UDP 32100 fehlgeschlagen.'));
      });
    });
  }
  return {exchange,close,watch};
}
