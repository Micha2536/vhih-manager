const allowed=['pwr_in','pwr_out','eng_in','eng_out'];

// The first channel owns the original Alpha 1–3 attribute IDs.
export function channelsOf(device){
  const list=device.channels??[device];
  if(!Array.isArray(list)||!list.length||list.length>16)throw Error('Bitte Schaltkanäle angeben.');
  const used=new Set();
  return list.map(({channel,fields,meters})=>{
    if(!Number.isInteger(channel)||channel<0||channel>15||used.has(channel))
      throw Error('Jeden Kanal von 0 bis 15 nur einmal angeben.');
    used.add(channel);
    fields??=meters?allowed:[];
    if(!Array.isArray(fields)||fields.some(k=>!allowed.includes(k)))throw Error('Unbekannter Messwert.');
    return {channel,fields:[...new Set(fields)]};
  });
}
export function instanceOf(primary,channel){
  return channel===primary?0:channel===0?primary:channel;
}

// Assign consecutive instances per homee type on creation. Keep previous
// allocations (including deselected fields) when the configuration changes.
export function meterInstances(channels,previous){
  const map=structuredClone(previous?.meterInstances||{});
  if(previous&&!previous.meterInstances){
    const first=channelsOf(previous)[0];
    for(const key of first.fields)map[first.channel+':'+key]=key.endsWith('_out')?1:0;
  }
  for(const prefix of ['pwr_','eng_']){
    const used=new Set(Object.entries(map).filter(([k])=>k.includes(':'+prefix)).map(([,v])=>v));
    for(const c of channels){
      for(const field of allowed){
        if(!field.startsWith(prefix)||!c.fields.includes(field))continue;
        const key=c.channel+':'+field;
        if(key in map)continue;
        let instance=0;
        while(used.has(instance))instance++;
        map[key]=instance;
        used.add(instance);
      }
    }
  }
  return map;
}
