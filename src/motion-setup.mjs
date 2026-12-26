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
  function store(host,key){
    const data=load(),id='motion:'+host;
    if(data[id]?.key===key)return;
    const before=JSON.stringify(data,null,2);
    data[id]={...data[id],key};
    atomic(file,JSON.stringify(data,null,2));
    return ()=>atomic(file,before);
  }
  return {keyFor,store};
}

// A short-lived selection keeps the secret out of URLs, responses and device records.
export function motionSetup(settings=gatewaySettings()){
  const scans=new Map();
  async function search({host,key},probe){
    if(!localIp(host))throw Error('Lokale IPv4-Adresse des Gateways eingeben.');
    const saved=settings.keyFor(host);
    if(key===''||key==null)key=saved;
    if(typeof key!=='string'||Buffer.byteLength(key)!==16)throw Error('Secretcode mit 16 Byte eingeben.');
    const result=await probe({host,key});
    if(!result)throw Error('Keine Antwort vom Bridge-Dienst. Dienststatus prüfen.');
    if(result.error)throw Error(result.error);
    if(!result.verified)return {devices:result.devices};
    const token=randomUUID();
    const timer=setTimeout(()=>scans.delete(token),600000);
    timer.unref();
    if(scans.size>=16)scans.delete(scans.keys().next().value);
    scans.set(token,{host,key,saved,macs:new Set(result.devices.map(d=>d.mac))});
    return {devices:result.devices,token,replace:!!saved&&saved!==key};
  }
  function prepare(config,input){
    const scan=scans.get(input.scan);
    if(!scan||settings.keyFor(scan.host)!==scan.saved)throw Error('Bitte das Gateway erneut abfragen.');
    if(!Array.isArray(input.motors)||!input.motors.length||input.motors.length>scan.macs.size)
      throw Error('Bitte mindestens einen Motor auswählen.');
    const edit=input.action==='edit';
    if(edit&&input.motors.length!==1)throw Error('Bitte genau einen Motor auswählen.');
    let updated=config;
    for(const motor of input.motors){
      if(!scan.macs.has(motor.mac))throw Error('Motor gehört nicht zu diesem Gateway.');
      updated=changeDevice(updated,{action:edit?'edit':'add',module:'motionblinds',id:input.id,
        name:motor.name,source:{host:scan.host,mac:motor.mac},route:input.route,write:input.write});
    }
    updated.revision=(config.revision||0)+1;
    return {updated,commit(save){
      const restore=settings.store(scan.host,scan.key);
      try{save?.(updated)}catch(e){restore?.();throw e}
      scans.delete(input.scan);
    }};
  }
  return {search,prepare};
}
