import {randomUUID} from 'node:crypto';
import {localIp} from './storage.mjs';
import {changeDevice} from './catalog.mjs';

export function veluxSetup(){
  let scan,pairing;
  function found(result){
    if(!result)throw Error('Keine Antwort vom VELUX-Dienst.');
    if(result.error)throw Error(result.error);
    const token=randomUUID();
    pairing=null;
    scan={token,devices:result.devices,until:Date.now()+600000};
    return {...result,token};
  }
  async function pair(input,begin,finish){
    if(!scan||scan.token!==input.scan||Date.now()>scan.until)throw Error('Bitte VELUX erneut abfragen.');
    const {home,bridge,ip}=input;
    const matches=scan.devices.filter(d=>d.home===home&&d.bridge===bridge);
    if(!bridge||!matches.length||!localIp(ip))throw Error('Gateway und lokale IPv4-Adresse prüfen.');
    if(input.step==='begin'){
      pairing=null;
      const result=await begin({home,bridge});
      if(!result?.ok)throw Error(result?.error||'Gateway nicht bereit.');
      pairing={home,bridge,ip,until:Date.now()+90000};
      return {ok:true};
    }
    if(input.step!=='finish'||!pairing||pairing.ip!==ip||pairing.home!==home||
      pairing.bridge!==bridge||Date.now()>pairing.until)throw Error('Bitte Kopplung erneut starten.');
    pairing=null;
    const result=await finish({home,bridge,ip});
    if(!result?.ok)throw Error(result?.error||'Gateway nicht erreichbar.');
    for(const d of matches)d.paired=true;
    return {ok:true};
  }
  function prepare(config,input){
    if(!scan||scan.token!==input.scan||Date.now()>scan.until)throw Error('Bitte VELUX erneut abfragen.');
    if(!Array.isArray(input.motors)||!input.motors.length||input.motors.length>scan.devices.length)
      throw Error('Bitte Antriebe auswählen.');
    let next=config;
    for(const choice of input.motors){
      const d=scan.devices.find(x=>x.home===choice.home&&x.motor===choice.motor);
      if(!d)throw Error('Motor gehört nicht zur Abfrage.');
      const window=d.window||choice.window===true;
      if(window&&!d.paired)throw Error('Fenster zuerst mit dem Gateway koppeln.');
      const old=config.devices?.find(x=>x.module==='velux'&&x.source.home===d.home&&x.source.motor===d.motor);
      if(old&&(!window||old.source.window))throw Error('Antrieb bereits vorhanden.');
      next=changeDevice(next,{action:old?'edit':'add',id:old?.id,module:'velux',name:old?.name||choice.name,
        source:{home:d.home,motor:d.motor,bridge:d.bridge,window,timezone:d.timezone},
        route:old?undefined:input.route,write:input.write});
    }
    return {...next,revision:(config.revision||0)+1};
  }
  return {found,prepare,pair};
}
