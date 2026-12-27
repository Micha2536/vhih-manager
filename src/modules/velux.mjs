import path from 'node:path';
import {defaultApp} from './velux-defaults.mjs';
import {dir,read,atomic} from '../storage.mjs';
import {describe,poll} from './sources.mjs';

import {VeluxError,signer,windowStore,pairLocal} from './velux-window.mjs';
const file=path.join(dir,'velux.json');
function checked(result){
  if(!result||result.error||result.body?.errors?.length||result.errors?.length)
    throw new VeluxError('VELUX hat die Anfrage abgelehnt. Gateway und Sperren prüfen.');
  return result;
}
const isWindow=m=>String(m?.velux_type||m?.states?.velux_type||'').toLowerCase()==='window';
function loadOptional(folder,name){
  try{
    const value=read(path.join(folder,name));
    if(value&&typeof value==='object'&&!Array.isArray(value))return value;
  }catch(e){if(e.code==='ENOENT')return null}
  throw new VeluxError('data/'+name+' prüfen.');
}
function validateApp(app,name){
  const valid=v=>typeof v==='string'&&v.trim().length>0;
  if(!valid(app.client_id)||!valid(app.client_secret)||('sign_key_id' in app&&!valid(app.sign_key_id)))
    throw new VeluxError('VELUX App-Zugang in data/'+name+' prüfen.');
  return app;
}
export function settings(fresh=false,folder=dir){
  const stored=loadOptional(folder,'velux.json')||{};
  // Renew only with the client that issued this token. A new login may
  // explicitly switch to the app configured by the operator.
  if(fresh){
    const override=loadOptional(folder,'velux-client.json');
    if(override)return validateApp(override,'velux-client.json');
  }
  if('client_id' in stored||'client_secret' in stored)return validateApp(stored,'velux.json');
  if(stored.app==='default')return {...defaultApp,...stored};
  const custom=loadOptional(folder,'velux-client.json');
  if(custom)return {...validateApp(custom,'velux-client.json'),...stored};
  return {...defaultApp,...stored,app:'default'};
}
function sessionData(auth,refresh_token){
  if(auth.app==='default'&&auth.client_id===defaultApp.client_id&&auth.client_secret===defaultApp.client_secret)
    return {app:'default',refresh_token};
  return {client_id:auth.client_id,client_secret:auth.client_secret,
    sign_key_id:auth.sign_key_id||auth.client_secret,refresh_token};
}
async function request(endpoint,options){
  const res=await fetch('https://app.velux-active.com/'+endpoint,{method:'POST',...options,
    redirect:'error',signal:AbortSignal.timeout(6000)});
  if(!res.ok)throw new VeluxError('VELUX '+(endpoint==='oauth2/token'?'Anmeldung':'Abfrage')+' fehlgeschlagen (HTTP '+res.status+').');
  const result=await res.json();
  return checked(result);
}
const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9:_-]{1,80}$/.test(id);
const label=(s,fallback)=>typeof s==='string'&&s.trim()?s.trim().replace(/[\x00-\x1f]/g,'').slice(0,60)||fallback:fallback;
function position(m){
  if(!m||[m,m.states].some(v=>v?.reachable===false||v?.connected===false||v?.offline===true))return null;
  const raw=m.current_position??m.states?.current_position??m.position??m.states?.position;
  const n=typeof raw==='string'&&raw.trim()?Number(raw):raw;
  return Number.isFinite(n)&&n>=0&&n<=100?100-n:null;
}
export function account(load,save,call=request,keys=windowStore()){
  const signPosition=signer();
  let session,refresh;
  const pending=new Map();
  async function login(auth,grant){
    const {client_id,client_secret}=auth;
    if(!client_id||!client_secret)throw new VeluxError('VELUX App-Zugang fehlt.');
    const result=await call('oauth2/token',{body:new URLSearchParams({...grant,client_id,client_secret})});
    if(!result.access_token)throw new VeluxError('VELUX Anmeldung fehlgeschlagen.');
    const refresh_token=result.refresh_token||grant.refresh_token;
    if(!refresh_token)throw new VeluxError('VELUX hat keinen erneuerbaren Zugang geliefert.');
    return {token:result.access_token,sign:auth.sign_key_id||client_secret,refresh_token,
      until:Date.now()+1000*Math.max(1,(Number(result.expires_in)||300)-60)};
  }
  async function renew(){
    const auth=load();
    if(!auth.refresh_token)throw new VeluxError('Bitte zuerst mit E-Mail und Passwort anmelden.');
    const next=await login(auth,{grant_type:'refresh_token',refresh_token:auth.refresh_token});
    if(next.refresh_token!==auth.refresh_token)save(sessionData(auth,next.refresh_token));
    session=next;
    return session;
  }
  async function access(){
    if(session?.until>Date.now())return session;
    return refresh??=renew().finally(()=>{refresh=null});
  }
  async function modules(home,token){
    const result=await call('api/homestatus',{body:new URLSearchParams({access_token:token,home_id:home})});
    const house=result.body?.home;
    if(house?.id&&house.id!==home)throw new VeluxError('VELUX Haus stimmt nicht überein.');
    const items=house?.modules??result.body?.modules??result.modules;
    if(!Array.isArray(items))throw new VeluxError('VELUX Hausstatus fehlt.');
    const index=new Map();
    for(const m of items){
      const id=m?.id??m?.module_id??m?.device_id;
      if(valid(id))index.set(id,index.has(id)?null:m);
    }
    return index;
  }
  async function discover({email,password}={},existing=[]){
    const fresh=!!(email||password);
    if(fresh&&(typeof email!=='string'||!email.trim()||typeof password!=='string'||!password))
      throw new VeluxError('E-Mail und Passwort zusammen eingeben.');
    const auth=fresh?load(true):null;
    const next=fresh?await login(auth,{grant_type:'password',username:email.trim(),password,user_prefix:'velux'}):await access();
    const result=await call('api/homesdata',{method:'GET',headers:{Authorization:'Bearer '+next.token}});
    const homes=result.body?.homes??result.homes;
    if(!Array.isArray(homes)||!homes.length)throw new VeluxError('Keine VELUX-Häuser gefunden.');
    const devices=[],warnings=[];
    for(const house of homes){
      if(!valid(house?.id)||!Array.isArray(house.modules))continue;
      const motors=house.modules.filter(m=>m?.type?.toUpperCase()==='NXO'&&valid(m.id));
      if(!motors.length)continue;
      const gateways=house.modules.filter(m=>m?.type==='NXG'&&valid(m.id));
      let states;
      try{states=await modules(house.id,next.token)}
      catch{warnings.push('Hausstatus nicht verfügbar.');states=new Map()}
      for(const m of motors){
        if(motors.filter(x=>x.id===m.id).length!==1)continue;
        const live=states.get(m.id);
        const bridge=live?.bridge||m.bridge||house.bridge_id||house.gateway_id||house.bridgeId||house.gatewayId||(gateways.length===1?gateways[0].id:null);
        const window=isWindow(m)||isWindow(live);
        const timezone=label(house.timezone,'UTC');
        devices.push({home:house.id,house:label(house.name,house.id),motor:m.id,
          window,timezone,paired:!!(valid(bridge)&&keys.find(house.id,bridge)),
          veluxType:label(m.velux_type||live?.velux_type,''),
          name:label(m.name,'VELUX '+m.id.slice(-5)),position:position(live),
          ...(valid(bridge)?{bridge}:{})});
      }
    }
    if(fresh&&devices.length){
      if(existing.some(s=>!devices.some(d=>d.home===s.home&&d.motor===s.motor)))
        throw new VeluxError('Das Konto enthält nicht alle eingerichteten Antriebe. Zugang bleibt unverändert.');
      if(refresh)await refresh.catch(()=>{});
      save(sessionData(auth,next.refresh_token));
      session=next;
    }
    return {devices,warnings};
  }
  async function status({home,motor,bridge}){
    const {token}=await access();
    if(!pending.has(home))pending.set(home,modules(home,token).finally(()=>pending.delete(home)));
    const m=(await pending.get(home)).get(motor);
    const pos=position(m);
    if(pos===null)throw new VeluxError('VELUX Position fehlt');
    return {position:pos,bridge:m.bridge||bridge,window:isWindow(m)};
  }
  async function move(source,type,value){
    const {home,motor}=source;
    const {position,bridge,window}=await status(source);
    const {token,sign}=await access();
    if(!sign||!valid(bridge))throw new VeluxError('VELUX Bridge oder sign_key_id fehlt');
    const target=type===15?value:[0,100,position][value];
    if(!Number.isFinite(target)||target<0||target>100)throw Error('Ungültige Position');
    const payload={home:{id:home},app_version:'1.6.1'};
    if(window||source.window){
      if(!source.window)throw new VeluxError('Fenster zuerst im VELUX-Modul freigeben.');
      if(source.bridge!==bridge)throw new VeluxError('Fenster gehört zu einem anderen Gateway.');
      const pair=keys.find(home,bridge);
      if(!pair)throw new VeluxError('Bitte zuerst das VELUX-Gateway koppeln.');
      payload.app_type='app_velux';
      payload.app_version='791304000';
      payload.home.timezone=source.timezone||'UTC';
      payload.home.modules=[signPosition(pair,motor,bridge,Math.round(100-target))];
    }else{
      payload.home.modules=[{bridge,id:motor,target_position:100-target,nonce:0,sign_key_id:sign}];
    }
    checked(await call('syncapi/v1/setstate',{headers:{Authorization:'Bearer '+token,home_id:home,'Content-Type':'application/json'},
      body:JSON.stringify(payload)}));
    return {position,target};
  }
  async function begin(home,bridge){
    const {token}=await access();
    checked(await call('api/setstate',{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({home:{id:home,modules:[{id:bridge,retrieve_key:true}]}})}));
  }
  return {status,move,discover,begin};
}
const client=account(settings,auth=>atomic(file,JSON.stringify(auth,null,2)));
export async function startPair({home,bridge}){
  try{await client.begin(home,bridge);return {ok:true}}
  catch(e){return {error:e instanceof VeluxError?e.message:'Kopplung konnte nicht gestartet werden.'}}
}
export async function finishPair({home,bridge,ip}){
  try{
    const pair=await pairLocal(ip);
    windowStore().save(home,bridge,pair);
    return {ok:true};
  }catch(e){return {error:e instanceof VeluxError?e.message:'Kopplung fehlgeschlagen. Gateway und Tastendruck prüfen.'}}
}
export async function scanVelux(input,config){
  try{return await client.discover(input,(config.devices||[]).filter(d=>d.module==='velux').map(d=>d.source))}
  catch(e){return {error:e instanceof VeluxError?e.message:'VELUX nicht erreichbar. Internet und App-Zugang prüfen.'}}
}
export default {
  id:'velux',discover:devices=>devices.map(describe),
  start(ctx){
    let timer,stopped=false,goal=null,previous,changed;
    const refresh=async()=>{
      const {position}=await client.status(ctx.device.source);
      ctx.emit(15,position);
      if(position!==previous)changed=Date.now();
      previous=position;
      if(goal!==null&&goal!==position&&Date.now()-changed<30000){
        ctx.emit(135,goal<position?3:4,0,goal<position?0:1);
        ctx.follow(goal);
      }else{
        goal=null;
        ctx.emit(135,position===0?0:position===100?1:2);
      }
      ctx.online(true);
    };
    ctx.follow=(target,start)=>{
      if(start!==undefined){previous=start;changed=Date.now()}
      goal=target;
      clearTimeout(timer);
      if(!stopped)timer=setTimeout(()=>ctx.enqueue(refresh).catch(()=>{}),8000);
    };
    const stop=poll(ctx,60,refresh);
    return ()=>{stopped=true;clearTimeout(timer);stop()};
  },
  async handleCommand(ctx){
    const {position,target}=await client.move(ctx.device.source,ctx.attribute.type,ctx.value);
    ctx.emit(15,position);
    const direction=target<position?3:target>position?4:position===0?0:position===100?1:2;
    ctx.emit(135,direction,0,direction===3?0:direction===4?1:direction);
    ctx.follow(target,position);
  }
};
