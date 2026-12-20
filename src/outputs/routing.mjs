export const usesMqtt=mode=>mode==='mqtt'||mode==='parallel';
export const usesHih=mode=>mode==='hih'||mode==='parallel';

export function routes(output={mode:'hih'}){
  const mqtt=new Set(usesMqtt(output.mode)?output.ids:[]);
  const hih=new Set(output.mode==='parallel'?output.hihIds:[]);
  // Never publish one node via both protocols, even with hand-edited settings.
  for(const id of hih)if(mqtt.has(id))throw Error('Doppelte Zuordnung für Gerät '+id);
  return id=>mqtt.has(id)?'mqtt':output.mode==='hih'||hih.has(id)?'hih':'local';
}

export function validSelection(input,snapshot,old){
  const {ids,write,mode}=input;
  const hih=mode==='parallel'?input.hihIds:[];
  if(!snapshot?.ready||![ids,write,hih].every(a=>Array.isArray(a)&&a.every(Number.isSafeInteger))||
    !ids.length||new Set([...ids,...hih]).size!==ids.length+hih.length||
    write.some(id=>!ids.includes(id)))return false;
  const devices=new Map(snapshot.devices.map(d=>[d.id,d]));
  if(hih.some(id=>!devices.has(id)&&!old.hihIds?.includes(id)))return false;
  return ids.every(id=>{
    const d=devices.get(id);
    return (d?.mqtt||old.ids?.includes(id))&&(!write.includes(id)||d?.controls?.[1]||d?.controls?.[15]||old.write?.includes(id));
  });
}
