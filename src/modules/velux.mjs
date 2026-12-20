import path from 'node:path';
import {dir,read,atomic} from '../storage.mjs';
import {describe,poll} from './sources.mjs';

const file=path.join(dir,'velux.json');
async function request(endpoint,options){
  const res=await fetch('https://app.velux-active.com/'+endpoint,{method:'POST',...options,
    redirect:'error',signal:AbortSignal.timeout(6000)});
  if(!res.ok)throw Error('VELUX HTTP '+res.status);
  const result=await res.json();
  if(!result||result.error)throw Error('VELUX API');
  return result;
}
export function account(load,save,call=request){
  let session,refresh;
  async function login(){
    const auth=load();
    const {client_id,client_secret,refresh_token}=auth;
    if(!client_id||!client_secret||!refresh_token)throw Error('VELUX Zugangsdaten fehlen');
    const result=await call('oauth2/token',{body:new URLSearchParams({grant_type:'refresh_token',client_id,client_secret,refresh_token})});
    if(!result.access_token)throw Error('VELUX Anmeldung');
    if(result.refresh_token&&result.refresh_token!==refresh_token)save({...auth,refresh_token:result.refresh_token});
    session={token:result.access_token,sign:auth.sign_key_id,until:Date.now()+1000*Math.max(1,(Number(result.expires_in)||300)-60)};
    return session;
  }
  async function access(){
    if(session?.until>Date.now())return session;
    return refresh??=login().finally(()=>{refresh=null});
  }
  async function status({home,motor}){
    const {token}=await access();
    const result=await call('api/homestatus',{body:new URLSearchParams({access_token:token,home_id:home})});
    const house=result.body?.home;
    const m=house?.modules?.find(m=>m.id===motor);
    const pos=m?.current_position??m?.position??m?.states?.current_position??m?.states?.position;
    if(house?.id!==home||!m||m.reachable===false||!Number.isFinite(pos)||pos<0||pos>100)
      throw Error('VELUX Position fehlt');
    return {position:100-pos,bridge:m.bridge};
  }
  async function move(source,type,value){
    const {home,motor}=source;
    const {position,bridge}=await status(source);
    const {token,sign}=await access();
    if(!sign||!bridge)throw Error('VELUX Bridge oder sign_key_id fehlt');
    const target=type===15?value:[0,100,position][value];
    const mod={bridge,id:motor,target_position:100-target,nonce:0,sign_key_id:sign};
    await call('syncapi/v1/setstate',{headers:{Authorization:'Bearer '+token,home_id:home,'Content-Type':'application/json'},
      body:JSON.stringify({home:{id:home,modules:[mod]},app_version:'1.6.1'})});
  }
  return {status,move};
}
const client=account(()=>read(file),auth=>atomic(file,JSON.stringify(auth,null,2)));
export default {
  id:'velux',discover:devices=>devices.map(describe),
  start(ctx){
    return poll(ctx,60,async()=>{
      const {position}=await client.status(ctx.device.source);
      ctx.emit(15,position);
      ctx.online(true);
    });
  },
  handleCommand({device,attribute,value}){return client.move(device.source,attribute.type,value)}
};
