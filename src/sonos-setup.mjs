import {randomUUID} from 'node:crypto';
import {searchSonos,SonosError} from './modules/sonos.mjs';
import {changeDevice} from './catalog.mjs';

export function sonosSetup(find=searchSonos){
  let scan,busy=false;
  return {
    async search(host){
      if(busy)throw new SonosError('Sonos-Suche läuft bereits.');
      busy=true;
      try{
        const devices=await find(host);
        scan={token:randomUUID(),until:Date.now()+600000,devices};
        return {token:scan.token,devices};
      }finally{busy=false}
    },
    prepare(config,input){
      if(!scan||input.scan!==scan.token||scan.until<Date.now()||!Array.isArray(input.devices)||
        !input.devices.length||input.devices.length>scan.devices.length)throw Error('Sonos-Räume erneut suchen und auswählen.');
      let next=config;
      for(const item of input.devices){
        const player=scan.devices.find(p=>p.uid===item.uid);
        if(!player)throw Error('Unbekannter Sonos-Raum.');
        const {uid,host,model}=player;
        next=changeDevice(next,{module:'sonos',action:'add',name:item.name,source:{uid,host,model},
          route:input.route,write:input.write});
      }
      return {...next,revision:(config.revision||0)+1};
    }
  };
}
