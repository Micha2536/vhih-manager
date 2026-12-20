import {connect} from 'mqtt';
import {credentials,describe} from './sources.mjs';

export function decodeInput(bytes,p){
  if(bytes.length>65536)throw Error('Nachricht zu groß');
  let value=bytes.toString().trim();
  if(p.path){
    value=JSON.parse(value);
    for(const key of p.path.split('.')){
      if(value==null||!Object.hasOwn(value,key))throw Error('JSON-Pfad');
      value=value[key];
    }
  }
  if([1,25].includes(p.type)){
    const v=String(value).toUpperCase();
    if(['TRUE','ON','1'].includes(v))return 1;
    if(['FALSE','OFF','0'].includes(v))return 0;
    throw Error('Binärwert');
  }
  if(typeof value==='number'||(typeof value==='string'&&value.trim()&&Number.isFinite(Number(value))))return Number(value);
  throw Error('Messwert');
}

export function startInput(ctx,factory=connect){
  const {host,port,points}=ctx.device.source;
  const {username,password}=credentials('mqtt:'+host+':'+port);
  const client=factory({protocol:'mqtt',host,port,username,password,queueQoSZero:false,resubscribe:false,
    reconnectPeriod:5000,connectTimeout:5000,clean:true});
  ctx.client=client;
  const seen=new Set();
  client.on('connect',()=>{
    seen.clear();
    ctx.issue?.('MQTT · Warte auf Statusthemen.');
    client.subscribe([...new Set(points.map(p=>p.topic))],(err,list)=>{
      if(err||list?.some(item=>item.qos===128))ctx.online(false);
    });
  });
  for(const event of ['close','error'])client.on(event,()=>{
    ctx.issue?.('MQTT · Eingangsbroker oder Zugangsdaten prüfen.');
    ctx.online(false);
  });
  client.on('message',(topic,bytes)=>{
    for(const p of points){
      if(p.topic!==topic)continue;
      try{
        const value=decodeInput(bytes,p);
        if(ctx.emit(p.type,value,p.instance))seen.add(p.slot);
        else seen.delete(p.slot);
      }catch{seen.delete(p.slot)}
    }
    ctx.online(seen.size===points.length);
  });
  return ()=>client.end(true);
}
export default {
  id:'mqtt',discover:devices=>devices.map(describe),start:startInput,
  async handleCommand({client,device,attribute,value}){
    const p=device.source.points.find(r=>r.type===1&&r.instance===attribute.instance);
    if(!client?.connected||!p?.command)throw Error('MQTT getrennt');
    await client.publishAsync(p.command,value?'ON':'OFF',{retain:false,qos:0});
  }
};
