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
    if(p.type!==45||p.writable||!p.service||
      (p.service==='RoomClimateControl'&&p.key==='operationMode')||
      ['batteryLevel','latestMotionDetected'].includes(p.key)||
      (p.service==='WaterLeakageSensor'&&p.key==='state'))slots.push(i);
  });
  // Preserve the existing representation for devices with only unknown fields.
  return slots.length?slots:points.map((_,i)=>i);
}
export function selectedSlots(device){
  return device.hihSlots??recommendedSlots(device.source);
}
