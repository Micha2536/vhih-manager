import {randomUUID} from 'node:crypto';
import {changeDevice} from './catalog.mjs';

export function veluxSetup(){
  let scan;
  function found(result){
    if(!result)throw Error('Keine Antwort vom VELUX-Dienst.');
    if(result.error)throw Error(result.error);
    const token=randomUUID();
    scan={token,devices:result.devices,until:Date.now()+600000};
    return {...result,token};
  }
  function prepare(config,input){
    if(!scan||scan.token!==input.scan||Date.now()>scan.until)throw Error('Bitte VELUX erneut abfragen.');
    if(!Array.isArray(input.motors)||!input.motors.length||input.motors.length>scan.devices.length)
      throw Error('Bitte Antriebe auswählen.');
    let next=config;
    for(const choice of input.motors){
      const d=scan.devices.find(x=>x.home===choice.home&&x.motor===choice.motor);
      if(!d)throw Error('Motor gehört nicht zur Abfrage.');
      next=changeDevice(next,{action:'add',module:'velux',name:choice.name,
        source:{home:d.home,motor:d.motor,bridge:d.bridge},route:input.route,write:input.write});
    }
    return {...next,revision:(config.revision||0)+1};
  }
  return {found,prepare};
}
