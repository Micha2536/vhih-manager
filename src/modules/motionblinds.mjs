import {transport,macOf,MotionError} from './motion-udp.mjs';
import {createCipheriv} from 'node:crypto';
import {credentials,describe,poll} from './sources.mjs';

const {exchange,close}=transport();
export async function scanMotion(args){
  try{return await discoverMotion(args)}
  catch(e){return {error:e instanceof MotionError?e.message:'Antwort des Gateways konnte nicht verarbeitet werden.'}}
  finally{close()}
}
function access(list,key){
  if(typeof list?.token!=='string'||Buffer.byteLength(list.token)!==16)throw Error('Gateway-Token fehlt');
  const cipher=createCipheriv('aes-128-ecb',Buffer.from(key),null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(list.token),cipher.final()]).toString('hex').toUpperCase();
}
export async function discoverMotion({host,key},send=exchange){
  if(typeof key!=='string'||Buffer.byteLength(key)!==16)throw Error('Secretcode prüfen');
  const list=await send(host,{msgType:'GetDeviceList'});
  if(!Array.isArray(list?.data))throw Error('Geräteliste fehlt');
  const motors=new Map();
  for(const item of list.data){
    const mac=macOf(item?.mac);
    if(String(item?.deviceType)!=='10000000'||!/^[A-F0-9]{12}$/.test(mac)||motors.has(mac))continue;
    const name=typeof item.name==='string'?item.name.replace(/[\x00-\x1f]/g,'').trim().slice(0,60):'';
    motors.set(mac,{mac,name:name||'Rollo '+mac.slice(-6)});
  }
  const devices=[...motors.values()];
  if(!devices.length)return {devices,verified:false};
  // GetDeviceList alone does not authenticate. Check by reading, never moving a motor.
  const accessToken=access(list,key);
  let verified=false;
  for(let i=0;i<Math.min(devices.length,6)&&!verified;i+=3){
    await Promise.allSettled(devices.slice(i,i+3).map(async motor=>{
      const reply=await send(host,{msgType:'ReadDevice',deviceType:'10000000',mac:motor.mac,accessToken});
      const pos=reply?.data?.currentPosition;
      if(Number.isFinite(pos)&&pos>=0&&pos<=100){motor.position=pos;verified=true}
    }));
  }
  return {devices,verified};
}
export async function motionRequest({host,mac},key,data,send=exchange){
  if(typeof key!=='string'||Buffer.byteLength(key)!==16)throw Error('Bridge-Schlüssel fehlt');
  const list=await send(host,{msgType:'GetDeviceList'});
  if(typeof list.token!=='string'||Buffer.byteLength(list.token)!==16||
    !list.data?.some(d=>macOf(d.mac)===mac&&String(d.deviceType)==='10000000'))
    throw Error('Motor fehlt');
  const accessToken=access(list,key);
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
