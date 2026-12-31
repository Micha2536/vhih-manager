import {channelsOf,instanceOf,meterInstances} from './channels.mjs';
import {buildNodes} from './definitions.mjs';
import {localIp} from '../../storage.mjs';

const types={CAAttributeTypeOnOff:1,CAAttributeTypePowerLoad:267,CAAttributeTypeAccumulatedEnergyUse:4};
export async function rpc({ip,channel},method,params={}){
  if(!localIp(ip))throw Error('Ungültige Shelly-IP');
  const response=await fetch('http://'+ip+'/rpc',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:1,src:'vhih',method,params:{id:channel,...params}})
  });
  if(!response.ok)throw Error('Shelly HTTP '+response.status);
  const data=await response.json();
  if(data.error||!data.result)throw Error('Shelly RPC fehlgeschlagen');
  return data.result;
}
async function refresh({device,emit,online,trace}){
  trace?.('toBackend','Shelly.GetStatus');
  const states=await rpc({ip:device.ip},'Shelly.GetStatus');
  trace?.('fromBackend','Shelly.GetStatus');
  const channels=channelsOf(device);
  if(channels.some(c=>typeof states['switch:'+c.channel]?.output!=='boolean'))throw Error('Schaltkanal fehlt');
  const meters=device.meterInstances||meterInstances(channels,device);
  for(const {channel,fields} of channels){
    const state=states['switch:'+channel];
    const instance=instanceOf(channels[0].channel,channel);
    emit(1,Number(state.output),instance);
    const readings={pwr_in:Math.max(0,state.apower),pwr_out:Math.max(0,-state.apower),
      eng_in:state.aenergy?.total,eng_out:state.ret_aenergy?.total};
    for(const key of fields)emit(key.startsWith('pwr_')?267:4,readings[key],meters[channel+':'+key]);
  }
  online(true);
}
export default {
  id:'shelly',
  discover(devices){
    return devices.map(device=>{
      const channels=channelsOf(device);
      const meters=device.meterInstances||meterInstances(channels,device);
      const dev={...device,switchIds:channels.map(c=>c.channel),includePower:true,includeEnergy:true};
      const [node]=buildNodes({shelly:{devices:[dev]}});
      const names=['Ein/Aus','Leistungsaufnahme','Einspeisung','Verbrauch','Erzeugung'];
      const attributes=node.attributes.map((a,i)=>{
        const channel=a.deviceRef.id,slot=i%5;
        const index=instanceOf(channels[0].channel,channel);
        // Keep the original block of ten IDs. Additional channels use a
        // separate range, independent of order and selected measurements.
        const aid=(index===0?device.id*10:1000000+device.id*100+index*5)+slot+1;
        const name=(channels.length>1?'Kanal '+channel+' · ':'')+names[slot];
        return {...a,type:types[a.attrTypeKey],name,aid,channel,
          instance:slot===0?index:meters[channel+':'+a.deviceRef.type]};
      }).filter(a=>a.type===1||channels.find(c=>c.channel===a.channel).fields.includes(a.deviceRef.type));
      return {device,profile:13,attributes};
    });
  },
  start(ctx){
    let stopped=false,timer;
    const poll=async()=>{
      await ctx.enqueue(async()=>{
        ctx.busy=true;
        try{await refresh(ctx)}catch{ctx.online(false)}finally{ctx.busy=false}
      }).catch(()=>{});
      if(!stopped)timer=setTimeout(poll,10000);
    };
    poll();
    return ()=>{stopped=true;clearTimeout(timer)};
  },
  async handleCommand(ctx){
    await rpc({ip:ctx.device.ip,channel:ctx.channel},'Switch.Set',{on:Boolean(ctx.value)});
    await refresh(ctx);
  }
};
