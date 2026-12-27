import path from 'node:path';
import {atomic,dir,read} from '../storage.mjs';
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

// Keep confirmed feedback separate from commands. A reused ID must never
// inherit the state of a different broker, topic or attribute.
function switchMemory({id,source}){
  const [p]=source.points;
  const file=path.join(dir,'mqtt-switch-'+id+'.json');
  const key=JSON.stringify([source.host,source.port,p.slot,p.topic,p.path||'',p.command]);
  let last;
  try{
    const saved=read(file);
    if(saved.key===key&&[0,1].includes(saved.value))last=saved.value;
  }catch(e){
    if(e.code!=='ENOENT')throw Error('Gespeicherten MQTT-Schaltzustand prüfen.');
  }
  let saved=last;
  return {
    value:()=>last??0,
    confirm(value){
      last=value;
      if(saved===value)return;
      atomic(file,JSON.stringify({key,value}));
      saved=value;
    }
  };
}

export function startInput(ctx,factory=connect){
  const {points}=ctx.device.source;
  const single=points.length===1&&points[0].type===1;
  const memory=single?switchMemory(ctx.device):null;
  const client=connection(ctx.device.source,factory,5000);
  ctx.client=client;
  const seen=new Set();
  let saveIssue=null;
  let timer,generation=0,subscribed=false,stopped=false;
  client.on('connect',()=>{
    const ticket=++generation;
    clearTimeout(timer);
    seen.clear();
    subscribed=false;
    if(!single)ctx.issue?.('MQTT · Warte auf Statusthemen.');
    client.subscribe(topics(points),(err,list)=>{
      if(stopped||ticket!==generation||!client.connected)return;
      if(err||!list?.length||list.some(item=>item.qos===128)){
        ctx.online(false,'MQTT · Leserechte für die Statusthemen prüfen.');
        return;
      }
      subscribed=true;
      if(seen.size===points.length){ctx.online(true,saveIssue);return}
      if(!single)return;
      // Allow retained feedback to arrive before reporting the startup value.
      timer=setTimeout(()=>{
        if(stopped||ticket!==generation||!client.connected||seen.size)return;
        const [p]=points;
        if(ctx.emit(p.type,memory.value(),p.instance))ctx.online(true);
      },300);
    });
  });
  for(const event of ['close','error'])client.on(event,()=>{
    generation++;
    subscribed=false;
    clearTimeout(timer);
    if(!stopped)ctx.online(false,'MQTT · Eingangsbroker oder Zugangsdaten prüfen.');
  });
  client.on('message',(topic,bytes)=>{
    if(stopped||!client.connected)return;
    for(const p of points){
      if(p.topic!==topic)continue;
      clearTimeout(timer);
      try{
        const value=decodeInput(bytes,p);
        if(ctx.emit(p.type,value,p.instance)){
          seen.add(p.slot);
          if(memory){
            try{memory.confirm(value);saveIssue=null}
            catch{saveIssue='MQTT · Schaltzustand konnte nicht gespeichert werden.'}
          }
        }else seen.delete(p.slot);
      }catch{seen.delete(p.slot)}
    }
    if(!subscribed)return;
    const missing=points.filter(p=>!seen.has(p.slot));
    const issue=missing.length?'MQTT · Warte auf gültige Werte für '+missing.map(p=>p.name).join(', '):null;
    ctx.online(!missing.length,issue||saveIssue);
  });
  return ()=>{stopped=true;clearTimeout(timer);client.end(true)};
}
export default {
  id:'mqtt',discover:devices=>devices.map(describe),start:startInput,
  async handleCommand({client,device,attribute,value}){
    const p=device.source.points.find(r=>r.type===1&&r.instance===attribute.instance);
    if(!client?.connected||!p?.command)throw Error('MQTT getrennt');
    await client.publishAsync(p.command,value?(p.on??'ON'):(p.off??'OFF'),{retain:false,qos:0});
  }
};
