import {randomUUID} from 'node:crypto';
import {scanWave} from './modules/zwave.mjs';
import {address,WaveError} from './modules/zwave-client.mjs';
import {changeDevice} from './catalog.mjs';

export function waveSetup(find=scanWave){
  let scan,busy=false;
  return {
    invalidate(){scan=null},
    async search({host,port}={}){
      address({host,port});
      if(busy)throw new WaveError('Z-Wave-Abfrage läuft bereits.');
      busy=true;
      try{
        const devices=await find({host,port});
        scan={token:randomUUID(),until:Date.now()+600000,host,port,devices};
        return {token:scan.token,devices:devices.map(({homeId,nodeId,name,model,profile,points,ready,dead})=>({
          homeId,nodeId,name,model,profile,ready,dead,fields:points.map(p=>p.name),writable:points.some(p=>p.writable)
        }))};
      }finally{busy=false}
    },
    prepare(cfg,input){
      if(!scan||scan.token!==input.scan||Date.now()>scan.until||!Array.isArray(input.devices)||
        !input.devices.length||input.devices.length>scan.devices.length)throw Error('Z-Wave-Geräte erneut abrufen.');
      let next=cfg;
      for(const item of input.devices){
        const d=scan.devices.find(n=>n.nodeId===item.nodeId);
        if(!d?.ready||!d.points.length||d.points.length>999)throw Error('Z-Wave-Gerät noch nicht unterstützt oder Interview unvollständig.');
        const {homeId,nodeId,model,profile,points,fingerprint}=d;
        next=changeDevice(next,{action:'add',module:'zwave',name:item.name,route:input.route,write:input.write,
          source:{host:scan.host,port:scan.port,homeId,nodeId,model,profile,points,fingerprint}});
      }
      return {...next,revision:(cfg.revision||0)+1};
    }
  };
}
