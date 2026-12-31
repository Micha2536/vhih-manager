import http from 'node:http';
import {SaxesParser} from 'saxes';
import dgram from 'node:dgram';
import {randomBytes} from 'node:crypto';
import {localIp} from './storage.mjs';

const paths={
  AVTransport:'/MediaRenderer/AVTransport/Event',
  RenderingControl:'/MediaRenderer/RenderingControl/Event',
  ZoneGroupTopology:'/ZoneGroupTopology/Event'
};

function localAddress(host){
  return new Promise((resolve,reject)=>{
    const socket=dgram.createSocket('udp4');
    socket.once('error',err=>{socket.close();reject(err)});
    socket.connect(1400,host,()=>{
      const address=socket.address().address;
      socket.close();
      if(localIp(address))resolve(address);else reject(Error('Kein LAN'));
    });
  });
}
export function eventRequest(host,service,method,headers){
  if(!localIp(host)||!Object.hasOwn(paths,service))throw Error('Sonos-Adresse');
  return new Promise((resolve,reject)=>{
    const req=http.request({host,port:1400,path:paths[service],method,headers:{...headers,'Content-Length':'0'},
      signal:AbortSignal.timeout(3500)},res=>{
      res.on('error',reject);
      res.resume();
      if(res.statusCode!==200)return reject(Error('HTTP '+res.statusCode));
      resolve(res.headers);
    });
    req.on('error',reject);
    req.end();
  });
}

const validSid=s=>typeof s==='string'&&/^uuid:[a-z0-9._:-]{1,180}$/i.test(s);

// One subscription per physical endpoint, even for several rooms in the same group.
export function sonosEvents({port,deliver,trace,request=eventRequest,address=localAddress}){
  const rooms=new Map(),endpoints=new Map(),callbacks=new Map();
  function signal(sub,changed=false){
    for(const id of sub.rooms){
      const room=rooms.get(id);
      const live=room.every(s=>s.ready);
      if(changed||live!==room.live){
        room.live=live;
        deliver({id,live,service:changed?sub.service:null});
      }
    }
  }
  function report(sub,direction,text){
    trace(direction,'Sonos · '+sub.service+' · '+text,sub.rooms.values().next().value,'sonos');
  }
  function cancel(sub,sid){
    if(validSid(sid))request(sub.host,sub.service,'UNSUBSCRIBE',{SID:sid}).catch(()=>{});
  }
  function clear(sub){
    sub.generation++;
    clearTimeout(sub.timer);clearTimeout(sub.initial);
    callbacks.delete(sub.path);
    sub.path=null;sub.ready=false;sub.seq=null;sub.early=null;
    cancel(sub,sub.sid);
    sub.sid=null;
  }
  function retry(sub){
    clear(sub);
    signal(sub);
    report(sub,'system','Abo unterbrochen · erneuter Versuch');
    sub.timer=setTimeout(()=>subscribe(sub),sub.retry);
    sub.retry=Math.min(60000,sub.retry*2);
  }
  function accept(sub,sid,seq){
    if(!sub.sid){sub.early={sid,seq};return}
    if(sub.sid!==sid||sub.seq===seq)return;
    const initial=!sub.ready;
    sub.ready=true;sub.seq=seq;sub.retry=5000;
    clearTimeout(sub.initial);
    report(sub,'fromBackend',initial?'Ereignisempfang bestätigt':'Ereignis');
    signal(sub,true);
  }
  async function subscribe(sub){
    const renewal=!!sub.sid,generation=sub.generation;
    try{
      const headers={TIMEOUT:'Second-300'};
      if(renewal)headers.SID=sub.sid;
      else{
        const ip=await address(sub.host);
        if(!sub.rooms.size)return;
        sub.path='/sonos/events/'+randomBytes(24).toString('hex');
        callbacks.set(sub.path,sub);
        headers.CALLBACK='<http://'+ip+':'+port()+sub.path+'>';
        headers.NT='upnp:event';
      }
      report(sub,'toBackend',renewal?'Abo verlängern':'Abo anfordern');
      const response=await request(sub.host,sub.service,'SUBSCRIBE',headers);
      const sid=response.sid||headers.SID;
      if(generation!==sub.generation){cancel(sub,sid);return}
      if(!validSid(sid)||(renewal&&sid!==sub.sid))throw Error('SID');
      sub.sid=sid;
      const seconds=Number(/^Second-(\d+)$/i.exec(response.timeout)?.[1]||300);
      if(seconds<2)throw Error('Laufzeit');
      if(!renewal){
        sub.initial=setTimeout(()=>retry(sub),8000);
        if(sub.early)accept(sub,sub.early.sid,sub.early.seq);
      }
      sub.timer=setTimeout(()=>subscribe(sub),Math.min(240000,seconds*750));
    }catch{
      if(sub.rooms.size&&generation===sub.generation)retry(sub);
    }
  }
  function remove(id){
    const old=rooms.get(id);
    if(!old)return;
    rooms.delete(id);
    for(const sub of old){
      sub.rooms.delete(id);
      if(!sub.rooms.size){clear(sub);endpoints.delete(sub.key)}
    }
  }
  function watch({id,host,leader}){
    if(!localIp(host)||!localIp(leader))return remove(id);
    const previous=rooms.get(id);
    if(previous?.[0].host===host&&previous[2].host===leader)return;
    const room=[];
    for(const [service,ip] of [['RenderingControl',host],['ZoneGroupTopology',host],['AVTransport',leader]]){
      const key=service+'@'+ip;
      let sub=endpoints.get(key);
      if(!sub){
        sub={key,service,host:ip,generation:0,rooms:new Set(),retry:5000,ready:false};
        endpoints.set(key,sub);
        subscribe(sub);
      }
      sub.rooms.add(id);room.push(sub);
    }
    rooms.set(id,room);
    for(const sub of previous||[])if(!room.includes(sub)){
      sub.rooms.delete(id);
      if(!sub.rooms.size){clear(sub);endpoints.delete(sub.key)}
    }
    signal(room[0]);
  }
  async function notify(req,res){
    const sub=callbacks.get(req.url);
    const {sid,seq,nt,nts}=req.headers;
    const finish=code=>{res.writeHead(code,{'Content-Length':0});res.end()};
    if(req.method!=='NOTIFY'||!sub||req.socket.remoteAddress?.replace(/^::ffff:/,'')!==sub.host||
      !validSid(sid)||(sub.sid&&sid!==sub.sid)||!/^\d{1,10}$/.test(seq)||Number(seq)>4294967295||
      nt?.toLowerCase()!=='upnp:event'||nts?.toLowerCase()!=='upnp:propchange'){
      req.resume();return finish(412);
    }
    // A notification only triggers a verified SOAP read. Never use payload URLs or commands.
    let size=0;
    const chunks=[];
    try{
      for await(const chunk of req){
        size+=chunk.length;
        if(size>1048576)return finish(413);
        chunks.push(chunk);
      }
    }catch{return finish(400)}
    if(!size||callbacks.get(req.url)!==sub)return finish(412);
    const parser=new SaxesParser();
    let depth=0,property=false;
    parser.on('doctype',()=>{throw Error('DOCTYPE')});
    parser.on('opentag',tag=>{
      const key=tag.name.split(':').pop();
      depth++;
      if(depth>32||(depth===1&&key!=='propertyset'))throw Error('UPnP');
      if(depth===2&&key==='property')property=true;
    });
    parser.on('closetag',()=>depth--);
    try{parser.write(Buffer.concat(chunks).toString('utf8')).close()}catch{return finish(400)}
    if(!property)return finish(400);
    finish(200);
    accept(sub,sid,Number(seq));
  }
  return {watch,notify,close(){for(const id of rooms.keys())remove(id)}};
}
