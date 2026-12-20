import {buildNodes} from './definitions.mjs';
import {localIp} from '../../storage.mjs';

const types={CAAttributeTypeOnOff:1,CAAttributeTypePowerLoad:267,CAAttributeTypeAccumulatedEnergyUse:4};
async function rpc({ip,channel},method,params={}){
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
  online(true);
  emit(1,Number(state.output));
  if(!device.meters)return;
  if(Number.isFinite(state.apower)){
    emit(267,Math.max(0,state.apower),0);
    emit(267,Math.max(0,-state.apower),1);
  }
  emit(4,state.aenergy?.total,0);
  emit(4,state.ret_aenergy?.total,1);
}
export default {
  id:'shelly',
  discover(devices){
    return devices.map(device=>{
      const dev={...device,switchIds:[device.channel],includePower:device.meters,includeEnergy:device.meters};
      const [node]=buildNodes({shelly:{devices:[dev]}});
      const names=['Ein/Aus','Leistungsaufnahme','Einspeisung','Verbrauch','Erzeugung'];
      return {device,profile:13,attributes:node.attributes.map((a,i)=>({...a,type:types[a.attrTypeKey],name:names[i]}))};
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
