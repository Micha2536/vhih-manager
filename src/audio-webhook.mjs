import {localIp,equal,save} from './storage.mjs';

function parseText(req,raw){
  if(req.method==='GET'){
    const params=new URL(req.url,'http://localhost').searchParams;
    return params.getAll('text').length===1?params.get('text'):null;
  }
  if(!raw.trim()){
    const params=new URL(req.url,'http://localhost').searchParams;
    return params.getAll('text').length===1?params.get('text'):null;
  }
  const type=req.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if(type==='application/json')return JSON.parse(raw)?.text;
  if(type==='application/x-www-form-urlencoded')return new URLSearchParams(raw).get('text');
  if(!type||type==='text/plain')return raw;
}

export function audioWebhook(config,control,isBusy,persist=save){
  const active=new Set(),recent=new Map();
  const reports=new Map();
  let rejected;
  function report(key,event){
    if(!key){rejected=event;return}
    reports.delete(key);
    reports.set(key,event);
    if(reports.size>256)reports.delete(reports.keys().next().value);
  }
  async function handle(req,reply){
    let target,chars=0;
    const time=Date.now();
    const method=['GET','POST'].includes(req.method)?req.method:'Andere Methode';
    const json=(data,status=200)=>{
      const message=data.error||(data.accepted?'Wiedergabe bestätigt':'Nur gespeichert');
      report(target,{time,method,status,chars,saved:!!data.saved,message});
      return reply(data,status);
    };
    const fail=(error,status)=>json({ok:false,error},status);
    const ip=req.socket.remoteAddress?.replace(/^::ffff:/,'');
    if(!localIp(ip)&&ip!=='127.0.0.1'&&ip!=='::1')return fail('Nur im lokalen Netz verfügbar.',403);
    if(req.headers['sec-fetch-site']==='cross-site')return fail('Externer Aufruf gesperrt.',403);
    if(!['GET','POST'].includes(req.method))return fail('GET oder POST verwenden.',405);
    const match=/^\/hook\/tts\/([a-z0-9_-]{1,48})\/([a-f0-9]{48})\/?$/.exec(req.url.split('?')[0]);
    const find=()=>{
      if(!match)return;
      for(const device of config.devices||[]){
        if(device.module!=='audio'||!device.enabled)continue;
        const item=device.source.items.find(p=>p.kind==='speech'&&p.hook?.path===match[1]&&equal(p.hook.key,match[2]));
        if(item)return {device,item};
      }
    };
    const initial=find();
    if(!initial)return fail('Webhook nicht aktiv. URL erneut kopieren.',404);
    target=initial.item.hook.key;
    report(target,{time,method,status:0,message:'Anfrage empfangen'});
    let text;
    try{
      const data=[];let size=0;
      for await(const part of req){
        size+=part.length;
        if(size>4096)return fail('Anfrage zu groß.',413);
        data.push(part);
      }
      if(!size&&!req.url.includes('text='))return fail('Kein Text empfangen. Body im Homeegramm eintragen.',400);
      text=parseText(req,new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(data)));
    }catch{return fail('Text oder JSON prüfen.',400)}
    if(typeof text!=='string'||!text.trim()||text.length>400||/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]/.test(text))
      return fail('1 bis 400 Zeichen als Text senden.',400);
    const found=find();
    if(!found)return fail('Webhook nicht aktiv.',404);
    const {device,item}=found,key=device.id+':'+item.slot;
    if(isBusy()||active.has(key))return fail('Aktion läuft bereits.',409);
    if(Date.now()<(recent.get(key)||0))return fail('Bitte kurz warten.',429);
    active.add(key);
    recent.set(key,Date.now()+1000);
    setTimeout(()=>recent.delete(key),1000).unref();
    try{
      text=text.trim();
      chars=text.length;
      if(item.text!==text){
        const next=structuredClone(config);
        next.devices.find(d=>d.id===device.id).source.items.find(i=>i.slot===item.slot).text=text;
        next.revision=(config.revision||0)+1;
        try{persist(next)}catch{return fail('Text konnte nicht gespeichert werden.',500)}
        Object.assign(config,next);
      }
      if(!item.hook.play)return json({ok:true,saved:true,accepted:false});
      report(target,{time,method,status:0,chars,saved:true,message:'Gespeichert · Wiedergabe angefordert'});
      const result=await control('control',{nodeId:device.id,rid:'audio-'+device.id,type:1,
        instance:item.slot,value:1,sender:'Webhook'}).catch(()=>null);
      if(!result?.ok)return json({ok:false,saved:true,accepted:false,
        error:result?.error||'Keine Bestätigung vom Dienst.'},result?.status||503);
      return json({ok:true,saved:true,accepted:true});
    }finally{active.delete(key)}
  }
  handle.status=()=>{
    const entries=[];
    for(const device of config.devices||[]){
      if(device.module!=='audio'||!device.enabled)continue;
      for(const item of device.source.items){
        const last=reports.get(item.hook?.key);
        if(last)entries.push({id:device.id,slot:item.slot,...last});
      }
    }
    return {entries,rejected};
  };
  return handle;
}
