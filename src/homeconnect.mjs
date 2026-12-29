import {extraKeys} from './modules/homeconnect.mjs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {atomic,dir,read} from './storage.mjs';
import {changeDevice} from './catalog.mjs';

const origin='https://api.home-connect.com';
const file=path.join(dir,'homeconnect.json');
export class ConnectError extends Error {}
const load=()=>{try{return read(file)}catch{return null}};
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(id);

// Only the panel process owns OAuth credentials. Workers receive status values.
export function homeConnect({request=fetch,get=load,save=v=>atomic(file,JSON.stringify(v)),now=Date.now}={}){
  let pending,scan,refreshing,blocked=0,authorizing=false;
  async function call(url,options){
    if(blocked>now())throw new ConnectError('Home Connect · Abruflimit erreicht. Bitte später erneut versuchen.');
    const res=await request(origin+url,{redirect:'error',signal:AbortSignal.timeout(15000),...options});
    if(res.status===429){
      blocked=now()+Math.max(60,Number(res.headers.get('retry-after'))||600)*1000;
      throw new ConnectError('Home Connect · Abruflimit erreicht.');
    }
    return res;
  }
  async function oauth(endpoint,values){
    const res=await call('/security/oauth/'+endpoint,{method:'POST',body:new URLSearchParams(values)});
    const data=await res.json();
    if(!res.ok&&!['authorization_pending','slow_down'].includes(data.error))
      throw new ConnectError('Home Connect · Freigabe fehlgeschlagen. Client-ID und Device Flow prüfen und erneut verbinden.');
    return data;
  }
  function store(auth,data){
    if(!data.access_token||!(data.refresh_token||auth.refresh_token)||!(data.expires_in>0))
      throw new ConnectError('Home Connect · Unvollständige Freigabe.');
    const value={client_id:auth.client_id,access_token:data.access_token,refresh_token:data.refresh_token||auth.refresh_token,
      expires:now()+Number(data.expires_in)*1000};
    save(value);
    return value;
  }
  async function authorize({clientId,ticket}){
    if(authorizing||refreshing)throw new ConnectError('Home Connect · Anfrage läuft bereits.');
    authorizing=true;
    try{
      if(clientId){
        if(!/^[A-Za-z0-9_-]{12,128}$/.test(clientId))throw new ConnectError('Client-ID prüfen.');
        const d=await oauth('device_authorization',{client_id:clientId,scope:'IdentifyAppliance Monitor'});
        const url=new URL(d.verification_uri);
        if(url.protocol!=='https:'||!/(^|\.)home-connect\.com$/i.test(url.hostname)||!d.user_code||!d.device_code||!(d.expires_in>0))
          throw new ConnectError('Home Connect · Ungültige Bestätigungsseite.');
        const wait=Math.max(5,Number(d.interval)||5);
        pending={client_id:clientId,device_code:d.device_code,wait,next:now()+wait*1000,until:now()+d.expires_in*1000,ticket:randomUUID()};
        return {url:url.href,code:d.user_code,ticket:pending.ticket,wait};
      }
      const p=pending;
      if(!p||ticket!==p.ticket||now()>=p.until)throw new ConnectError('Freigabe abgelaufen. Bitte erneut verbinden.');
      if(now()<p.next)return {wait:Math.ceil((p.next-now())/1000)};
      const data=await oauth('token',{grant_type:'device_code',client_id:p.client_id,device_code:p.device_code});
      if(data.error){
        if(data.error==='slow_down')p.wait+=5;
        p.next=now()+p.wait*1000;
        return {wait:p.wait};
      }
      store(p,data);
      pending=scan=null;
      return {ok:true};
    }finally{authorizing=false}
  }
  async function auth(){
    const a=get();
    if(!a?.refresh_token)throw new ConnectError('Bitte zuerst Home Connect verbinden.');
    if(a.expires>now()+60000)return a;
    refreshing??=oauth('token',{grant_type:'refresh_token',client_id:a.client_id,refresh_token:a.refresh_token})
      .then(d=>get()?.refresh_token===a.refresh_token?store(a,d):get()).finally(()=>refreshing=null);
    return refreshing;
  }
  async function api(endpoint,streamSignal){
    const a=await auth();
    const res=await call('/api/homeappliances'+endpoint,{headers:{Authorization:'Bearer '+a.access_token,
      Accept:streamSignal?'text/event-stream':'application/vnd.bsh.sdk.v1+json'},...(streamSignal?{signal:streamSignal}:{})});
    if(res.status===401&&get()?.access_token===a.access_token)save({...a,expires:0});
    if(!res.ok)throw new ConnectError('Home Connect · HTTP '+res.status+' · Freigabe und Gerätestatus prüfen.');
    return streamSignal?res:(await res.json()).data;
  }
  async function search(){
    const {homeappliances}=await api('');
    const devices=homeappliances.filter(d=>validId(d.haId)).map(d=>({haId:d.haId,name:String(d.name||d.type).slice(0,60),
      model:[d.brand,d.type].filter(Boolean).join(' '),connected:d.connected===true}));
    scan={token:randomUUID(),until:now()+600000,devices};
    return {token:scan.token,devices};
  }
  function prepare(config,input){
    if(!scan||scan.token!==input.scan||now()>=scan.until||!Array.isArray(input.devices)||!input.devices.length||input.devices.length>scan.devices.length)
      throw new ConnectError('Bitte Hausgeräte erneut abrufen.');
    let next=config;
    for(const choice of input.devices){
      const found=scan.devices.find(d=>d.haId===choice.haId);
      if(!found)throw new ConnectError('Unbekanntes Hausgerät.');
      next=changeDevice(next,{action:'add',module:'homeconnect',name:choice.name,route:input.route,
        source:{haId:found.haId,model:found.model}});
    }
    return {...next,revision:(config.revision||0)+1};
  }
  // Discovery order is append-only. A later event must never shift an existing ID.
  const observed=new Map();
  function remember(id,items){
    if(!Array.isArray(items))return;
    if(!observed.has(id))observed.set(id,new Set());
    const set=observed.get(id);
    for(const item of items){
      if(set.size>=999)break;
      if(typeof item?.key==='string'&&/^[A-Za-z0-9_]+(?:[.][A-Za-z0-9_]+){2,12}$/.test(item.key)&&item.key.length<=200&&
        ['number','string','boolean'].includes(typeof item.value))set.add(item.key);
    }
  }
  async function expand(device,preview){
    const id=device.source.haId;
    if(!validId(id))return;
    if(preview&&!observed.has(id)){
      try{remember(id,(await api('/'+id+'/status')).status)}catch{/* offline: keep saved channels */}
    }
    device.source={...device.source,extraKeys:extraKeys(device.source,observed.get(id)||[])};
  }
  async function watch(id,signal,send){
    const notify=state=>{remember(id,state.items);send(state)};
    if(!validId(id))return;
    let retry=60000;
    while(!signal.aborted){
      const stream=new AbortController();
      let timer;
      const arm=ms=>{clearTimeout(timer);timer=setTimeout(()=>stream.abort(),ms)};
      try{
        arm(75000);
        const res=await api('/'+id+'/events',AbortSignal.any([signal,stream.signal]));
        arm(125000);
        const snapshot=await api('/'+id+'/status');
        if(signal.aborted)return;
        if(!Array.isArray(snapshot.status))throw Error('status');
        notify({online:true,snapshot:true,items:snapshot.status});
        if(snapshot.status.some(s=>s.key==='BSH.Common.Status.OperationState'&&/\.(Run|Pause)$/.test(s.value))){
          // Some devices provide no active-program endpoint. Status still works.
          const active=await api('/'+id+'/programs/active').catch(()=>null);
          if(signal.aborted)return;
          if(Array.isArray(active?.options))notify({items:active.options});
        }
        retry=60000;
        await consumeEvents(res.body,(event,items)=>{
          if(event==='DISCONNECTED'||event==='DEPAIRED')notify({online:false});
          if(event==='CONNECTED')throw Error('reconnect');
          if(['STATUS','NOTIFY'].includes(event))notify({items});
        },()=>arm(125000));
        throw Error('stream ended');
      }catch(e){
        if(!signal.aborted)notify({online:false,issue:e instanceof ConnectError?e.message:'Home Connect · Verbindung unterbrochen.'});
      }finally{clearTimeout(timer);stream.abort()}
      await delay(Math.max(retry,blocked-now()),null,{signal}).catch(()=>{});
      retry=Math.min(retry*2,900000);
    }
  }
  return {authorize,search,prepare,watch,expand,paired:()=>!!get()?.refresh_token};
}

export async function consumeEvents(body,onEvent,heartbeat){
  let buffer='';
  for await(const chunk of body.pipeThrough(new TextDecoderStream())){
    heartbeat();
    buffer+=chunk;
    if(buffer.length>262144)throw Error('event size');
    const parts=buffer.split(/\r?\n\r?\n/);
    buffer=parts.pop();
    for(const block of parts){
      const event=block.match(/^event:[ \t]*([\w-]+)/m)?.[1];
      if(!event||event==='KEEP-ALIVE')continue;
      const data=block.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5)).join('\n').trim();
      const items=data&&['STATUS','NOTIFY'].includes(event)?JSON.parse(data).items:[];
      onEvent(event,Array.isArray(items)?items:[]);
    }
  }
}
