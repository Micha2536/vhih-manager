import path from 'node:path';
import {atomic,dir,read} from '../storage.mjs';
import {connect} from 'mqtt';
import {credentials,describe} from './sources.mjs';

function extract(bytes,p){
  if(bytes.length>65536)throw Error('Nachricht zu groß');
  let value=bytes.toString().trim();
  if(p.path){
    value=JSON.parse(value);
    for(const key of p.path.split('.')){
      if(value==null||!Object.hasOwn(value,key))throw Error('JSON-Pfad');
      value=value[key];
    }
  }
  return value;
}

function availabilityValue(bytes,rule){
  try{
    const raw=extract(bytes,rule);
    if(raw==null||typeof raw==='object')return null;
    const value=String(raw).trim().toLowerCase();
    if(value===rule.online.toLowerCase())return true;
    if(value===rule.offline.toLowerCase())return false;
  }catch{}
  return null;
}

export function decodeInput(bytes,p){
  const value=extract(bytes,p);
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
function topics({points,availability}){
  const names=new Set(points.map(p=>p.topic));
  if(availability)names.add(availability.topic);
  return [...names];
}

// Short-lived subscriber. Never publish or expose raw messages in the panel.
export function previewInput(source,timeout=8000){
  const {points,availability}=source;
  return new Promise((resolve,reject)=>{
    const client=connection(source,connect,0);
    const values=points.map(()=>null),errors=points.map(()=>'Keine Nachricht');
    let done=false,received=false,available=availability?null:true;
    const finish=error=>{
      if(done)return;
      done=true;
      clearTimeout(timer);
      client.end(true);
      if(error)reject(Error(error));
      else resolve({values,errors,available,received});
    };
    const timer=setTimeout(()=>finish(client.connected?null:'Broker nicht erreichbar.'),timeout);
    client.on('error',()=>finish('Broker-IP, Port und Zugangsdaten prüfen.'));
    client.on('close',()=>finish('Verbindung zum Broker getrennt.'));
    client.on('connect',()=>client.subscribe(topics(source),(err,list)=>{
      if(err||list?.some(item=>item.qos===128))finish('Leserechte für die Statusthemen prüfen.');
    }));
    client.on('message',(topic,bytes)=>{
      if(topic===availability?.topic){
        received=true;
        available=availabilityValue(bytes,availability);
      }
      points.forEach((p,i)=>{
        if(p.topic!==topic)return;
        try{values[i]=decodeInput(bytes,p);errors[i]=null}
        catch(e){
          values[i]=null;
          errors[i]=e instanceof SyntaxError?'JSON ungültig':
            ['JSON-Pfad','Messbereich','Binärwert','Messwert'].includes(e.message)?e.message+' prüfen':'Nachricht ungültig';
        }
      });
      if((!availability||received)&&!errors.includes('Keine Nachricht'))finish();
    });
  });
}

// Keep confirmed feedback separate from commands. A reused ID must never
// inherit the state of a different broker, topic or attribute.
function switchMemory({id,source},p,folder=dir){
  const suffix=p.instance?'-'+p.slot:'';
  const file=path.join(folder,'mqtt-switch-'+id+suffix+'.json');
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
  const {device}=ctx;
  const {points,availability}=device.source;
  const memories=new Map(points.filter(p=>p.type===1).map(p=>[p,switchMemory(device,p,ctx.mqttStateDir)]));
  const client=connection(device.source,factory,5000);
  ctx.client=client;
  const seen=new Set(),invalid=new Set(),unsaved=new Set();
  let timer,generation=0,subscribed=false,stopped=false,ready=false,available;
  function refresh(){
    if(!subscribed||!client.connected||stopped)return;
    if(available!==true){
      ctx.online(false,available===false?'MQTT · Gerät meldet offline.':'MQTT · Warte auf gültige Erreichbarkeitsmeldung.');
      return;
    }
    if(!ready)return;
    const issue=unsaved.size?'MQTT · Schaltzustand konnte nicht gespeichert werden.':
      invalid.size?'MQTT · Ungültige Werte für '+[...invalid].map(p=>p.name).join(', '):null;
    ctx.online(true,issue);
  }
  function initialize(){
    clearTimeout(timer);
    // Missing sensor samples never block availability. Only switches have
    // a defined fallback, and no command is sent to the device.
    for(const [p,memory] of memories)if(!seen.has(p))ctx.emit(p.type,memory.value(),p.instance);
    ready=true;
    refresh();
  }
  client.on('connect',()=>{
    const ticket=++generation;
    clearTimeout(timer);
    seen.clear();invalid.clear();
    ready=subscribed=false;
    available=availability?null:true;
    ctx.trace?.('toBackend','MQTT · Themen abonnieren');
    client.subscribe(topics(device.source),(err,list)=>{
      if(stopped||ticket!==generation||!client.connected)return;
      if(err||!list?.length||list.some(item=>item.qos===128)){
        ctx.online(false,'MQTT · Leserechte für die Statusthemen prüfen.');
        return;
      }
      subscribed=true;
      if(seen.size===points.length)initialize();
      else timer=setTimeout(()=>{
        if(!stopped&&ticket===generation&&client.connected)initialize();
      },300);
    });
  });
  for(const event of ['close','error'])client.on(event,()=>{
    generation++;
    ready=subscribed=false;
    clearTimeout(timer);
    if(!stopped)ctx.online(false,'MQTT · Eingangsbroker oder Zugangsdaten prüfen.');
  });
  client.on('message',(topic,bytes)=>{
    if(stopped||!client.connected)return;
    ctx.trace?.('fromBackend',topic===availability?.topic?'MQTT · Verfügbarkeit':'MQTT · Status');
    if(topic===availability?.topic){
      available=availabilityValue(bytes,availability);
      if(available!==true)refresh();
    }
    for(const p of points){
      if(p.topic!==topic)continue;
      try{
        const value=decodeInput(bytes,p);
        if(!ctx.emit(p.type,value,p.instance))throw Error('Messbereich');
        seen.add(p);invalid.delete(p);
        if(memories.has(p)){
          try{memories.get(p).confirm(value);unsaved.delete(p)}
          catch{unsaved.add(p)}
        }
      }catch{invalid.add(p)}
    }
    if(subscribed&&!ready&&seen.size===points.length)initialize();
    else refresh();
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
