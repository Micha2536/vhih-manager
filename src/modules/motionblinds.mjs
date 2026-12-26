import {transport,macOf,validMotorId,MotionError} from './motion-udp.mjs';
import {createCipheriv} from 'node:crypto';
import {credentials,describe,poll} from './sources.mjs';

const {exchange,close}=transport();
export async function scanMotion(args){
  try{return await discoverMotion(args)}
  catch(e){return {error:e instanceof MotionError?e.message:'Antwort des Gateways konnte nicht verarbeitet werden.'}}
  finally{close()}
}
// Same wire representation as the SHB Swift adapter and SHB Server.
// The gateway supplies a UTF-8 token, even when it looks like hex.
export function accessTokenFor(token,secret){
  if(typeof secret!=='string'||!secret.trim())throw new MotionError('Secretcode fehlt.');
  if(typeof token!=='string'||!token)throw new MotionError('Gateway-Token fehlt in GetDeviceListAck.');
  const key=Buffer.alloc(16);
  Buffer.from(secret,'utf8').copy(key,0,0,16);
  const cipher=createCipheriv('aes-128-ecb',key,null);
  return Buffer.concat([cipher.update(token,'utf8'),cipher.final()]).subarray(0,16).toString('hex').toUpperCase();
}
export function measuredPosition(data){
  const raw=data?.currentPosition??data?.position;
  const n=typeof raw==='string'&&raw.trim()?Number(raw):raw;
  return Number.isFinite(n)&&n>=0&&n<=100?n:null;
}
// Compare normalized IDs but preserve the exact hex case used by the gateway.
function motorAddress(list,mac){
  const entry=list.data.find(d=>String(d?.deviceType)==='10000000'&&macOf(d.mac)===mac);
  if(!entry)throw Error('Motor fehlt');
  return entry.mac.replace(/[:-]/g,'');
}
export async function discoverMotion({host,key},send=exchange){
  if(typeof key!=='string'||!key.trim())throw Error('Secretcode prüfen');
  const list=await send(host,{msgType:'GetDeviceList'});
  if(!Array.isArray(list?.data))throw Error('Geräteliste fehlt');
  const motors=new Map();
  for(const item of list.data){
    const mac=macOf(item?.mac);
    if(String(item?.deviceType)!=='10000000'||typeof item.mac!=='string'||!validMotorId(mac)||motors.has(mac))continue;
    const name=typeof item.name==='string'?item.name.replace(/[\x00-\x1f]/g,'').trim().slice(0,60):'';
    motors.set(mac,{mac,name:name||'Rollo '+mac.slice(-6)});
  }
  const devices=[...motors.values()];
  if(!devices.length)return {devices,verified:false};
  // GetDeviceList alone does not authenticate. Check by reading, never moving a motor.
  const accessToken=accessTokenFor(list.token,key);
  let verified=false;
  // Serialize reads like SHB. Bound the total time to the panel's IPC timeout.
  const deadline=Date.now()+6700;
  for(const motor of devices.slice(0,6)){
    if(Date.now()>deadline)break;
    try{
      const reply=await send(host,{msgType:'ReadDevice',deviceType:'10000000',mac:motorAddress(list,motor.mac),accessToken});
      if(reply?.receivedPort)motor.port=reply.receivedPort;
      const pos=measuredPosition(reply?.data);
      if(pos===null)motor.issue='ReadDeviceAck ohne gültige Position.';
      else{motor.position=pos;verified=true}
    }catch(error){
      motor.issue=error instanceof MotionError?error.message:'Statusabfrage fehlgeschlagen.';
    }
  }
  return {devices,verified};
}
export async function motionRequest({host,mac},key,data,send=exchange){
  if(typeof key!=='string'||!key.trim())throw Error('Bridge-Schlüssel fehlt');
  const list=await send(host,{msgType:'GetDeviceList'});
  if(!Array.isArray(list?.data))throw Error('Geräteliste fehlt');
  const accessToken=accessTokenFor(list.token,key);
  return send(host,{msgType:data?'WriteDevice':'ReadDevice',deviceType:'10000000',mac:motorAddress(list,mac),accessToken,data});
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
      const position=measuredPosition(data);
      if(position===null)throw Error('Position fehlt');
      ctx.emit(15,position);
      if(Number.isFinite(data.batteryLevel))ctx.emit(195,data.batteryLevel/100);
      ctx.online(true);
    });
  },
  async handleCommand({device,attribute,value}){
    const s=device.source;
    await motionRequest(s,credentials('motion:'+s.host).key,motionCommand(attribute.type,value));
  }
};
