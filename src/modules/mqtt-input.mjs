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
  if(typeof value!=='number'&&!(typeof value==='string'&&value.trim()))throw Error('Messwert');
  const scaled=Number(value)*(p.factor??1)+(p.offset??0);
  if(!Number.isFinite(scaled))throw Error('Messwert');
  const result=Number.isInteger(scaled)?scaled:Number(scaled.toPrecision(15));
  if(result<p.min||result>p.max)throw Error('Messbereich');
  return result;
}

function connection({host,port},factory,reconnectPeriod){
  const {username,password}=credentials('mqtt:'+host+':'+port);
  return factory({protocol:'mqtt',host,port,username,password,queueQoSZero:false,resubscribe:false,
    reconnectPeriod,connectTimeout:5000,clean:true});
}
const topics=points=>[...new Set(points.map(p=>p.topic))];

// Short-lived subscriber. Never publish or expose raw messages in the panel.
export function previewInput(source,timeout=8000){
  const {points}=source;
  return new Promise((resolve,reject)=>{
    const client=connection(source,connect,0);
    const values=points.map(()=>null),errors=points.map(()=>'Keine Nachricht');
    let done=false;
    const finish=error=>{
      if(done)return;
      done=true;
      clearTimeout(timer);
      client.end(true);
      if(error)reject(Error(error));
      else resolve({values,errors});
    };
    const timer=setTimeout(()=>finish(client.connected?null:'Broker nicht erreichbar.'),timeout);
    client.on('error',()=>finish('Broker-IP, Port und Zugangsdaten prüfen.'));
    client.on('close',()=>finish('Verbindung zum Broker getrennt.'));
    client.on('connect',()=>client.subscribe(topics(points),(err,list)=>{
      if(err||list?.some(item=>item.qos===128))finish('Leserechte für die Statusthemen prüfen.');
    }));
    client.on('message',(topic,bytes)=>{
      points.forEach((p,i)=>{
        if(p.topic!==topic)return;
        try{values[i]=decodeInput(bytes,p);errors[i]=null}
        catch(e){
          values[i]=null;
          errors[i]=e instanceof SyntaxError?'JSON ungültig':
            ['JSON-Pfad','Messbereich','Binärwert','Messwert'].includes(e.message)?e.message+' prüfen':'Nachricht ungültig';
        }
      });
      if(!errors.includes('Keine Nachricht'))finish();
    });
  });
}

export function startInput(ctx,factory=connect){
  const {points}=ctx.device.source;
  const client=connection(ctx.device.source,factory,5000);
  ctx.client=client;
  const seen=new Set();
  client.on('connect',()=>{
    seen.clear();
    ctx.issue?.('MQTT · Warte auf Statusthemen.');
    client.subscribe(topics(points),(err,list)=>{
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
    const missing=points.filter(p=>!seen.has(p.slot));
    const issue=missing.length?'MQTT · Warte auf gültige Werte für '+missing.map(p=>p.name).join(', '):null;
    ctx.online(!missing.length,issue);
  });
  return ()=>client.end(true);
}
export default {
  id:'mqtt',discover:devices=>devices.map(describe),start:startInput,
  async handleCommand({client,device,attribute,value}){
    const p=device.source.points.find(r=>r.type===1&&r.instance===attribute.instance);
    if(!client?.connected||!p?.command)throw Error('MQTT getrennt');
    await client.publishAsync(p.command,value?(p.on??'ON'):(p.off??'OFF'),{retain:false,qos:0});
  }
};
