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
async function refresh({device,emit,online}){
  const state=await rpc(device,'Switch.GetStatus');
  if(typeof state.output!=='boolean')throw Error('Kein Schalter');
  emit(1,Number(state.output));
  if(!device.meters&&!device.fields?.length)return online(true);
  if(Number.isFinite(state.apower)){
    emit(267,Math.max(0,state.apower),0);
    emit(267,Math.max(0,-state.apower),1);
  }
  emit(4,state.aenergy?.total,0);
  emit(4,state.ret_aenergy?.total,1);
  online(true);
}
export default {
  id:'shelly',
  discover(devices){
    return devices.map(device=>{
      // Alpha 1/2 assigned IDs in this fixed order. Filter only after
      // assigning the slots and instances so later fields never move.
      const dev={...device,switchIds:[device.channel],includePower:true,includeEnergy:true};
      const [node]=buildNodes({shelly:{devices:[dev]}});
      const names=['Ein/Aus','Leistungsaufnahme','Einspeisung','Verbrauch','Erzeugung'];
      const attributes=node.attributes.map((a,i)=>({...a,type:types[a.attrTypeKey],name:names[i],
        slot:i+1,instance:i>0?(i-1)%2:0
      })).filter(a=>a.slot===1||(device.fields?device.fields.includes(a.deviceRef.type):device.meters));
      return {device,profile:13,attributes};
    });
  },
  start(ctx){
    const poll=async()=>{
      if(!ctx.busy){
        ctx.busy=true;
        try{await refresh(ctx)}catch{ctx.online(false)}finally{ctx.busy=false}
      }
      setTimeout(poll,10000);
    };
    poll();
  },
  async handleCommand(ctx){
    await rpc(ctx.device,'Switch.Set',{on:Boolean(ctx.value)});
    await refresh(ctx);
  }
};
