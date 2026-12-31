import {boschType,matchingProfiles} from '../../web/bosch-profiles.js';

export function profilesFor(device){
  return matchingProfiles(selectedSlots(device).map(i=>boschType(device.source.points[i])));
}
// Slots refer to the original, persisted point order. Never compact this array:
// the slot determines the attribute ID and the original instance is kept.
export function recommendedSlots(source){
  const points=source.points;
  const climate=points.some(p=>p.service==='RoomClimateControl'||p.type===6);
  const primary=new Map();
  if(climate){
    for(const type of [5,7]){
      const matches=p=>p.type===type;
      primary.set(type,points.find(p=>matches(p)&&p.device===source.id)||points.find(matches));
    }
  }
  const slots=[];
  points.forEach((p,i)=>{
    if(primary.has(p.type)&&primary.get(p.type)!==p)return;
    if(isBatteryStatus(p))return;
    if(boschType(p)!==45||p.writable||!p.service||
      (p.service==='RoomClimateControl'&&p.key==='operationMode')||
      ['batteryLevel','latestMotionDetected'].includes(p.key)||
      (p.service==='WaterLeakageSensor'&&p.key==='state'))slots.push(i);
  });
  // Preserve the existing representation for devices with only unknown fields.
  if(!slots.length)return points.map((_,i)=>i);
  points.forEach((p,i)=>{if(isBatteryStatus(p))slots.push(i)});
  return slots;
}
export function selectedSlots(device){
  return device.hihSlots??recommendedSlots(device.source);
}

export const isBatteryStatus=p=>p.service==='BatteryLevel'&&p.key==='faults.entries';

// Append only. Existing HiH slots, expert mappings and MQTT IDs are positional.
export function addBatteryFields(source,ids){
  let instance=source.points.reduce((n,p)=>p.type===45?Math.max(n,(p.instance??0)+1):n,0);
  let added=0;
  for(const member of source.members){
    if(!ids.has(member.id)||source.points.length>=999||
      source.points.some(p=>p.device===member.id&&isBatteryStatus(p)))continue;
    const suffix=member.id===source.id?'':' · '+(member.name||member.model||member.id);
    source.points.push({device:member.id,service:'BatteryLevel',key:'faults.entries',
      type:45,instance:instance++,unit:'text',min:0,max:1,step:1,format:'text',
      name:('Batteriestatus'+suffix).slice(0,80)});
    added++;
  }
  return added;
}

export function batteryUpdate(config,host,ids){
  const next=structuredClone(config);
  const detected=new Set(ids);
  let added=0;
  for(const d of next.devices||[]){
    if(d.module==='bosch'&&d.source.host===host)added+=addBatteryFields(d.source,detected);
  }
  if(!added)return;
  next.revision=(config.revision||0)+1;
  return {next,added};
}
