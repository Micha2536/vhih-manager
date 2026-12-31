import {transport,measuredPosition,macOf,validMotorId,MotionError,UnconfirmedMove} from './motion-udp.mjs';
import {createCipheriv} from 'node:crypto';
import {credentials,describe,poll} from './sources.mjs';

const standard=transport(),nodeRed=transport(undefined,3500,true);
function client(mode){return mode==='node-red'?nodeRed:standard}
function auth(mode,key,list,write=false){
  if(mode!=='node-red')return {accessToken:accessTokenFor(list.token,key)};
  if(!/^[a-fA-F0-9]{32}$/.test(key))throw new MotionError('Access Token prüfen.');
  return write?{accessToken:key}:{AccessToken:key};
}
function requestSaved(source,data,onSent){
  const {key,mode}=credentials('motion:'+source.host);
  return motionRequest({...source,mode},key,data,undefined,onSent);
}
export async function scanMotion(args){
  try{return await discoverMotion(args)}
  catch(e){return {error:e instanceof MotionError?e.message:'Antwort des Gateways konnte nicht verarbeitet werden.'}}
  finally{client(args.mode).close()}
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
export {measuredPosition};
// Compare normalized IDs but preserve the exact hex case used by the gateway.
function motorAddress(list,mac){
  const entry=list.data.find(d=>String(d?.deviceType)==='10000000'&&macOf(d.mac)===mac);
  if(!entry)throw Error('Motor fehlt');
  return entry.mac.replace(/[:-]/g,'');
}
export async function discoverMotion({host,key,mode},send=client(mode).exchange){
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
  const fields=auth(mode,key,list);
  let verified=false;
  // Serialize reads like SHB. Bound the total time to the panel's IPC timeout.
  const deadline=Date.now()+6700;
  for(const motor of devices.slice(0,6)){
    if(Date.now()>deadline)break;
    try{
      const reply=await send(host,{msgType:'ReadDevice',deviceType:'10000000',mac:motorAddress(list,motor.mac),...fields});
      if(reply?.receivedPort)motor.port=reply.receivedPort;
      if(reply?.statusOnly)motor.issue='Positionsmeldung mit eigener Gateway-ID.';
      const pos=measuredPosition(reply?.data);
      if(pos===null)motor.issue='ReadDeviceAck ohne gültige Position.';
      else{motor.position=pos;verified=true}
    }catch(error){
      motor.issue=error instanceof MotionError?error.message:'Statusabfrage fehlgeschlagen.';
    }
  }
  return {devices,verified};
}
export async function motionRequest({host,mac,mode},key,data,send=client(mode).exchange,onSent){
  if(typeof key!=='string'||!key.trim())throw Error('Bridge-Schlüssel fehlt');
  const list=await send(host,{msgType:'GetDeviceList'});
  if(!Array.isArray(list?.data))throw Error('Geräteliste fehlt');
  return send(host,{msgType:data?'WriteDevice':'ReadDevice',deviceType:'10000000',mac:motorAddress(list,mac),...auth(mode,key,list,!!data),data},onSent);
}
export function motionCommand(type,value){
  return type===15?{targetPosition:value}:{operation:[1,0,2][value]};
}
// homee UpDown uses 0/1/2 for commands and 3/4 only for movement.
export function motionState(emit,now=Date.now){
  let position=null,move=null,revision=0;
  function publish(){
    const idle=position===0?0:position===100?1:2;
    const state=move?.state??idle;
    emit(135,state,0,state===3?0:state===4?1:state);
  }
  function update(data,kind){
    const value=measuredPosition(data);
    if(value===null)throw Error('Position fehlt');
    // A poll can return the previous position while the motor is travelling.
    if(move){
      if(kind==='Report'||move.state===2||value===move.goal)move=null;
      else if(value!==position)move.changed=now();
      else if(now()-move.changed>=30000)move=null;
    }
    position=value;
    if(!move)revision++;
    emit(15,value);
    publish();
    if(Number.isFinite(data.batteryLevel))emit(195,data.batteryLevel/100);
  }
  async function command(type,value,write){
    let previous;
    let sentAt;
    try{
      await write(motionCommand(type,value),()=>{
        previous=move;
        sentAt=revision;
        const goal=type===15?value:[0,100,null][value];
        if(goal===null)move={state:2,goal};
        else if(goal===position&&move&&move.state!==2&&goal!==move.goal){
          move={state:move.state===3?4:3,goal,changed:now()};
        }else if(goal===position)move=null;
        else move={state:goal<position?3:4,goal,changed:now()};
        publish();
      });
    }catch(error){
      if(sentAt===revision&&!(error instanceof UnconfirmedMove)){
        move=previous;
        publish();
      }
      throw error;
    }
  }
  return {update,command};
}
export default {
  id:'motionblinds',discover:devices=>devices.map(describe),
  start(ctx){
    const s=ctx.device.source;
    ctx.motion=motionState(ctx.emit);
    function update(data,kind){
      if(kind)ctx.trace?.('fromBackend','MotionBlinds · Rückmeldung');
      ctx.motion.update(data,kind);
      ctx.online(true);
    }
    const {mode}=credentials('motion:'+s.host);
    const unwatch=client(mode).watch(s.host,s.mac,update);
    const stop=poll(ctx,15,async()=>update((await requestSaved(s)).data));
    return ()=>{stop();unwatch()};
  },
  async handleCommand({device,attribute,value,motion}){
    const s=device.source;
    await motion.command(attribute.type,value,(data,onSent)=>requestSaved(s,data,onSent));
  }
};
