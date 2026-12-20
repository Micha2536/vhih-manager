import dgram from 'node:dgram';
import {createCipheriv} from 'node:crypto';
import {credentials,describe,poll} from './sources.mjs';

// One reply socket for all motors. Replies must match the sender and request.
let socket,serial=0;
const pending=new Map();
function open(){
  if(socket)return socket;
  const udp=dgram.createSocket({type:'udp4',reuseAddr:true});
  socket=udp;
  udp.on('error',()=>{
    for(const entry of pending.values())entry.finish(Error('MotionBlinds UDP'));
    socket=null;
    udp.close();
  });
  udp.on('message',(bytes,peer)=>{
    let reply;
    try{reply=JSON.parse(bytes)}catch{return}
    const request=pending.get(String(reply?.msgID));
    if(!request||request.host!==peer.address||reply.msgType!==request.msgType+'Ack'||
      (request.mac&&String(reply.mac).toUpperCase()!==request.mac))return;
    request.finish(reply.actionResult&&reply.actionResult!=='success'?Error('Bridge meldet Fehler'):null,reply);
  });
  udp.bind(32200,()=>{try{udp.addMembership('238.0.0.18')}catch{/* unicast */}});
  return udp;
}
function exchange(host,request){
  return new Promise((resolve,reject)=>{
    const udp=open();
    const msgID=String(serial=Math.max(Date.now(),serial+1));
    const timer=setTimeout(()=>finish(Error('MotionBlinds Timeout')),3500);
    function finish(err,reply){
      clearTimeout(timer);
      pending.delete(msgID);
      if(err)reject(err);else resolve(reply);
    }
    pending.set(msgID,{...request,host,finish});
    udp.send(JSON.stringify({...request,msgID}),32100,host,err=>{if(err)finish(err)});
  });
}
export async function motionRequest({host,mac},key,data,send=exchange){
  if(typeof key!=='string'||Buffer.byteLength(key)!==16)throw Error('Bridge-Schlüssel fehlt');
  const list=await send(host,{msgType:'GetDeviceList'});
  if(typeof list.token!=='string'||Buffer.byteLength(list.token)!==16||
    !list.data?.some(d=>String(d.mac).toUpperCase()===mac&&String(d.deviceType)==='10000000'))
    throw Error('Motor fehlt');
  const cipher=createCipheriv('aes-128-ecb',Buffer.from(key),null);
  cipher.setAutoPadding(false);
  const accessToken=Buffer.concat([cipher.update(list.token),cipher.final()]).toString('hex').toUpperCase();
  return send(host,{msgType:data?'WriteDevice':'ReadDevice',deviceType:'10000000',mac,accessToken,data});
}
export function motionCommand(type,value){
  return type===15?{targetPosition:value}:{operation:[1,0,2][value]};
}
export default {
  id:'motionblinds',discover:devices=>devices.map(describe),
  start(ctx){
    const s=ctx.device.source;
    return poll(ctx,15,async()=>{
      const {data}=await motionRequest(s,credentials('motion:'+s.host).key);
      if(!Number.isFinite(data?.currentPosition)||data.currentPosition<0||data.currentPosition>100)throw Error('Position fehlt');
      ctx.emit(15,data.currentPosition);
      if(Number.isFinite(data.batteryLevel))ctx.emit(195,data.batteryLevel/100);
      ctx.online(true);
    });
  },
  async handleCommand({device,attribute,value}){
    const s=device.source;
    await motionRequest(s,credentials('motion:'+s.host).key,motionCommand(attribute.type,value));
  }
};
