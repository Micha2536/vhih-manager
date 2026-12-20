import {usesMqtt} from './outputs/routing.mjs';
import {localIp} from './storage.mjs';

export const catalog=[
  {id:'hue',name:'Philips Hue',description:'Lichter, Räume, Zonen und Sensoren automatisch von der Hue Bridge übernehmen.'},
  {id:'shelly',name:'Shelly',description:'Schalter und Steckdosen mit lokaler RPC-Schnittstelle ab Gen 2 verbinden.'},
  {id:'demo_default',name:'Testlicht',description:'Ein virtuelles Licht anlegen und ohne zusätzliche Hardware schalten und dimmen.'}
];

export const paired=cfg=>Boolean(cfg.key && cfg.pin);
export const useHue=cfg=>paired(cfg)&&cfg.hueEnabled!==false;
export const runnable=cfg=>useHue(cfg)||Boolean(cfg.devices?.some(d=>d.enabled));
export function publicModules(cfg){
  return {
    alias:cfg.alias||'HUEBRIDGE',revision:cfg.revision||0,
    modules:catalog.map(m=>({...m,devices:(cfg.devices||[]).filter(d=>d.module===m.id)})),
    hueEnabled:cfg.hueEnabled!==false
  };
}

// A number is reserved for the entire lifetime of a device, including pauses.
export function changeDevice(cfg,input){
  const devices=structuredClone(cfg.devices||[]);
  const name=typeof input.name==='string'?input.name.trim():'';
  const module=input.module;
  if(input.action==='toggle'){
    const item=devices.find(d=>d.id===input.id);
    if(!item||typeof input.enabled!=='boolean')throw Error('Unbekanntes Gerät');
    item.enabled=input.enabled;
  }else if(['add','edit'].includes(input.action)){
    const edit=input.action==='edit';
    const current=edit?devices.find(d=>d.id===input.id):null;
    if(edit&&(!current||current.module!==module))throw Error('Gerät oder Modul stimmt nicht überein.');
    if(!['shelly','demo_default'].includes(module)||!name||name.length>60||/[\x00-\x1f]/.test(name))
      throw Error('Modul und Gerätenamen prüfen.');
    if(!edit&&devices.length>=500)throw Error('Gerätelimit erreicht.');
    if(devices.some(d=>d!==current&&d.name.toLowerCase()===name.toLowerCase()))throw Error('Dieser Name ist bereits vergeben.');
    const device=current||{module,id:Math.max(9999,...devices.map(d=>d.id))+1,enabled:true};
    device.name=name;
    if(module==='shelly'){
      const {ip,channel}=input;
      if(!localIp(ip)||!Number.isInteger(channel)||channel<0||channel>15)throw Error('Private IPv4-Adresse und Kanal 0 bis 15 angeben.');
      if(devices.some(d=>d!==current&&d.ip===ip&&d.channel===channel))throw Error('Dieser Shelly-Kanal ist schon angelegt.');
      const allowed=['pwr_in','pwr_out','eng_in','eng_out'];
      const fields=input.fields??(input.meters?allowed:[]);
      if(!Array.isArray(fields)||fields.some(k=>!allowed.includes(k)))throw Error('Unbekannter Messwert.');
      Object.assign(device,{ip,channel,fields:[...new Set(fields)]});
      delete device.meters;
    }
    if(!edit)devices.push(device);
    if(input.route!==undefined){
      const output=structuredClone(cfg.output||{mode:'hih'});
      const {mode}=output;
      const routes=mode==='parallel'?['local','mqtt','hih']:mode==='mqtt'?['local','mqtt']:[mode];
      if(!routes.includes(input.route))throw Error('Übertragungsweg zuerst unter Anbindung aktivieren.');
      if(usesMqtt(mode)){
        for(const [key,yes] of [['ids',input.route==='mqtt'],['write',input.route==='mqtt'&&input.write===true],['hihIds',input.route==='hih']]){
          if(key==='hihIds'&&mode!=='parallel')continue;
          output[key]=(output[key]||[]).filter(id=>id!==device.id);
          if(yes)output[key].push(device.id);
        }
        cfg={...cfg,output};
      }
    }
  }else throw Error('Unbekannte Aktion');
  return {...cfg,devices,revision:(cfg.revision||0)+1};
}
