import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {atomic,dir,read,localIp} from './storage.mjs';
import {changeDevice} from './catalog.mjs';

export function gatewaySettings(folder=dir){
  const file=path.join(folder,'modules.json');
  function load(){
    let data;
    try{data=read(file)}catch(e){if(e.code==='ENOENT')return {};throw Error('data/modules.json prüfen.')}
    if(!data||typeof data!=='object'||Array.isArray(data))throw Error('data/modules.json prüfen.');
    return data;
  }
  function keyFor(host){return load()['motion:'+host]?.key}
  function modeFor(host){return load()['motion:'+host]?.mode||'secret'}
  function store(host,key,mode='secret'){
    const data=load(),id='motion:'+host;
    if(data[id]?.key===key&&(data[id].mode||'secret')===mode)return;
    const before=JSON.stringify(data,null,2);
    data[id]={...data[id],key,mode};
    atomic(file,JSON.stringify(data,null,2));
    return ()=>atomic(file,before);
  }
  return {keyFor,modeFor,store};
}

// A short-lived selection keeps the secret out of URLs, responses and device records.
export function motionSetup(settings=gatewaySettings()){
  const modeFor=host=>settings.modeFor?.(host)||'secret';
  const scans=new Map();
  async function search({host,key,mode='auto'},probe){
    if(!localIp(host))throw Error('Lokale IPv4-Adresse des Gateways eingeben.');
    const saved=settings.keyFor(host);
    const previous=modeFor(host),reuse=key===''||key==null;
    if(mode==='auto')mode=reuse?previous:'secret';
    if(!['secret','node-red'].includes(mode))throw Error('Zugangsart prüfen.');
    if(reuse&&mode===previous)key=saved;
    if(mode==='node-red'){
      if(typeof key!=='string'||!/^[a-fA-F0-9]{32}$/.test(key))throw Error('Access Token mit 32 Hex-Zeichen eingeben.');
    }else if(!reuse&&typeof key==='string'&&/^[a-fA-F0-9]{32}$/.test(key)){
      throw Error('Für einen fertigen Access Token bitte Node-RED auswählen.');
    }
    if(typeof key!=='string'||!key.trim())throw Error('Secretcode des Gateways eingeben.');
    const result=await probe({host,key,mode});
    if(!result)throw Error('Keine Antwort vom Bridge-Dienst. Dienststatus prüfen.');
    if(result.error)throw Error(result.error);
    if(!result.verified)return {devices:result.devices};
    const token=randomUUID();
    const timer=setTimeout(()=>scans.delete(token),600000);
    timer.unref();
    if(scans.size>=16)scans.delete(scans.keys().next().value);
    scans.set(token,{host,key,saved,mode,previous,macs:new Set(result.devices.map(d=>d.mac))});
    return {devices:result.devices,token,replace:!!saved&&(saved!==key||previous!==mode)};
  }
  function prepare(config,input){
    const scan=scans.get(input.scan);
    if(!scan||settings.keyFor(scan.host)!==scan.saved||modeFor(scan.host)!==scan.previous)throw Error('Bitte das Gateway erneut abfragen.');
    if(!Array.isArray(input.motors)||!input.motors.length||input.motors.length>scan.macs.size)
      throw Error('Bitte mindestens einen Motor auswählen.');
    const edit=input.action==='edit';
    if(edit&&input.motors.length!==1)throw Error('Bitte genau einen Motor auswählen.');
    let updated=config;
    for(const motor of input.motors){
      if(!scan.macs.has(motor.mac))throw Error('Motor gehört nicht zu diesem Gateway.');
      updated=changeDevice(updated,{action:edit?'edit':'add',module:'motionblinds',id:input.id,
        name:motor.name,source:{host:scan.host,mac:motor.mac,voltageType:input.voltageType},route:input.route,write:input.write});
    }
    updated.revision=(config.revision||0)+1;
    return {updated,commit(save){
      const restore=settings.store(scan.host,scan.key,scan.mode);
      try{save?.(updated)}catch(e){restore?.();throw e}
      scans.delete(input.scan);
    }};
  }
  return {search,prepare};
}
