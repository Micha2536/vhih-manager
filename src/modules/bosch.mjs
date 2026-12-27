import {boschType} from '../../web/bosch-profiles.js';
import {profilesFor} from './bosch-fields.mjs';
import {poll} from './sources.mjs';
import {snapshot,request,BoschError} from './bosch-client.mjs';

const descriptors=new Map(Object.entries({
  'TemperatureLevel.temperature':['Temperatur',5,'°C',-100,150],
  'AirQualityLevel.temperature':['Temperatur',5,'°C',-100,150],
  'HumidityLevel.humidity':['Luftfeuchte',7,'%',0,100],
  'AirQualityLevel.humidity':['Luftfeuchte',7,'%',0,100],
  'AirQualityLevel.purity':['Luftreinheit',65,'%',0,100],
  'ValveTappet.position':['Ventilöffnung',18,'%',0,100],
  'RoomClimateControl.setpointTemperature':['Solltemperatur',6,'°C',5,30,'setpoint'],
  'PowerSwitch.switchState':['Schalter',1,'',0,1,'switch'],
  'BinarySwitch.on':['Schalter',1,'',0,1,'bool'],
  'PowerMeter.powerConsumption':['Leistung',3,'W',-1000000,1000000],
  'PowerMeter.energyConsumption':['Energie',4,'kWh',0,1e10],
  'ShutterContact.value':['Tür / Fenster',14,'',0,1,'contact'],
  'MultiLevelSwitch.level':['Helligkeit',2,'%',0,100],
  'ShutterControl.level':['Position',15,'%',0,100,'fraction']
}));
const titles=new Map(Object.entries({operationMode:'Betriebsmodus',boostMode:'Boost',summerMode:'Sommermodus',
  latestMotionDetected:'Letzte Bewegung',quality:'Signalqualität',batteryLevel:'Batteriestand'}));
const text=new Map(Object.entries({AUTOMATIC:'Automatisch',MANUAL:'Manuell',GOOD:'Gut',BAD:'Schlecht',
  MEDIUM:'Mittel',ON:'Ein',OFF:'Aus',AVAILABLE:'Erreichbar',UNAVAILABLE:'Nicht erreichbar'}));
const available=d=>!!d&&['AVAILABLE','ONLINE','ENABLED'].includes(d.status??'AVAILABLE');
const climate=d=>d.services.some(s=>s.id==='RoomClimateControl')||d.id.startsWith('roomClimateControl_');
const heating=d=>d.services.some(s=>['ValveTappet','Thermostat','TemperatureOffset','SilentMode'].includes(s.id))||
  /^(TRV(_GEN2(_DUAL)?)?|THB|BWTH(24)?|RTH2_(BAT|230))$/.test(d.deviceModel);

function reading(point,value){
  if(!safe(value))return;
  switch(point.format){
    case 'switch':return ['OFF','ON'].includes(value)?Number(value==='ON'):undefined;
    case 'contact':return ['OPEN','CLOSED'].includes(value)?Number(value==='OPEN'):undefined;
    case 'bool':return typeof value==='boolean'?Number(value):undefined;
    case 'text':return typeof value==='boolean'?(value?'Ja':'Nein'):text.get(value)??String(value).slice(0,120);
    default:{
      if(typeof value!=='number'&&!(typeof value==='string'&&value.trim()))return;
      const n=Number(value)*(point.format==='fraction'?100:1);
      if(Number.isFinite(n)&&n>=point.min&&n<=point.max)return n;
    }
  }
}

function safe(value){
  return typeof value==='number'||typeof value==='boolean'||
    typeof value==='string'&&value.length<=120&&!/https?:|@|[\r\n]|PRIVATE KEY/i.test(value);
}
function fields(device,grouped){
  const points=[];
  for(const s of device.services){
    if(!s.state||typeof s.state!=='object'||!/^[\w-]+$/.test(s.id))continue;
    for(const [key,value] of Object.entries(s.state)){
      if(!/^[a-zA-Z][\w-]*$/.test(key)||!safe(value))continue;
      const code=s.id+'.'+key;
      if(/token|password|credential|secret|certificat|pin|auth|access|key|address|url|serial|user|email|identifier|location|latitude|longitude|code|id$/i.test(code))continue;
      const [title,type,unit,min,max,format]=descriptors.get(code)||
        [titles.get(key)||code,45,'text',0,1,'text'];
      const point={device:device.id,service:s.id,key,type,unit,min,max,format,
        name:(title+(grouped?' · '+device.name:'')).slice(0,80),step:type===6?0.5:[1,14,45].includes(type)?1:0.01};
      if(['setpoint','switch','bool'].includes(format)&&reading(point,value)!==undefined&&
        /^[\w-]+$/.test(s.state['@type']||'')&&/^[\w:-][\w:.-]*$/.test(device.id)){
        point.writable=true;
        point.stateType=s.state['@type'];
      }
      points.push(point);
    }
  }
  return points;
}

export function inventory(host,{devices,services,rooms=[]},registered=new Map()){
  const all=devices.filter(d=>typeof d.id==='string'&&d.id).map(d=>({...d,name:d.name||d.deviceModel||d.id,
    services:services.filter(s=>s.deviceId===d.id)}));
  const members=new Map();
  for(const d of all){
    if(!d.roomId||climate(d)||!heating(d))continue;
    const masters=all.filter(m=>m.roomId===d.roomId&&climate(m));
    // A new valve must remain selectable even if the room was imported earlier.
    if(masters.length===1&&registered.get(d.id)===registered.get(masters[0].id))members.set(d,masters[0]);
  }
  return all.filter(d=>!members.has(d)).map(d=>{
    const room=rooms.find(r=>r.id===d.roomId)?.name||'';
    const group=[d,...all.filter(m=>members.get(m)===d).sort((a,b)=>a.id.localeCompare(b.id))];
    const points=group.flatMap(m=>fields(m,m!==d));
    const rank=p=>[5,6,7,18,1,14].indexOf(p.type)>>>0;
    points.sort((a,b)=>rank(a)-rank(b));
    if(!points.length)points.push({device:d.id,type:45,format:'text',name:'Gerätestatus',unit:'text',min:0,max:1});
    const counts=new Map();
    for(const p of points){
      p.instance=counts.get(p.type)||0;
      counts.set(p.type,p.instance+1);
    }
    const source={host,id:d.id,roomId:d.roomId,room,points,
      members:group.map(m=>({id:m.id,name:m.name,model:m.deviceModel})),
      services:[...new Set(group.flatMap(m=>m.services.map(s=>s.id)))]};
    source.profile=profilesFor({source})[0].id;
    return {name:(room&&climate(d)?'Raumklima '+room:d.name).slice(0,60),online:available(d),source};
  });
}

const cache=new Map();
function load(host){
  const last=cache.get(host);
  if(last&&Date.now()<last.until)return last.promise;
  const entry={until:Infinity};
  entry.promise=snapshot(host).finally(()=>{entry.until=Date.now()+2500});
  cache.set(host,entry);
  return entry.promise;
}
function lookup(source,point,data){
  const device=data.devices.find(d=>d.id===point.device);
  if(!available(device)||device.roomId!==source.roomId)return {};
  const service=data.services.find(s=>s.deviceId===point.device&&s.id===point.service);
  const state=service?.state;
  return {state,value:reading(point,point.service?state?.[point.key]:device.status||'AVAILABLE')};
}
export function refresh(ctx,data){
  const {source}=ctx.device;
  const missing=[];
  source.points.forEach((p,i)=>{
    const {value}=lookup(source,p,data);
    if(value===undefined)missing.push(i);
    else if(p.format==='text')ctx.emit(boschType(p),0,p.instance,0,value);
    else ctx.emit(boschType(p),value,p.instance);
  });
  ctx.markStale(missing);
  const primary=data.devices.find(d=>d.id===source.id);
  const ok=available(primary)&&primary.roomId===source.roomId&&missing.length<source.points.length;
  ctx.online(ok,!ok?'Bosch · Gerät offline oder Raumzuordnung geändert.':missing.length?'Bosch · Einzelne Werte fehlen.':null);
}
export function command(source,attribute,value,data){
  const p=source.points.find(p=>p.type===attribute.type&&p.instance===attribute.instance);
  if(!p?.writable||!Number.isFinite(value)||value<p.min||value>p.max||!Number.isInteger(value/p.step))
    throw new BoschError('Ungültiger Bosch-Befehl.');
  const current=lookup(source,p,data);
  if(current.value===undefined||current.state?.['@type']!==p.stateType)
    throw new BoschError('Bosch-Ziel nicht mehr verfügbar.');
  const next=p.format==='switch'?(value?'ON':'OFF'):p.format==='bool'?!!value:
    typeof current.state[p.key]==='string'?value.toFixed(1):value;
  return {resource:'devices/'+encodeURIComponent(p.device)+'/services/'+p.service+'/state',
    body:{'@type':p.stateType,[p.key]:next}};
}
export default {
  id:'bosch',
  discover:devices=>devices.map(device=>({device,profile:device.hihProfile??profilesFor(device)[0].id,
    attributes:device.source.points.map((p,i)=>({...p,type:boschType(p),aid:20000000+device.id*1000+i+1}))})),
  start:ctx=>poll(ctx,30,async()=>refresh(ctx,await load(ctx.device.source.host))),
  async handleCommand(ctx){
    const {source}=ctx.device;
    const data=await load(source.host);
    const {resource,body}=command(source,ctx.attribute,ctx.value,data);
    await request(source.host,data.client,resource,body);
    cache.delete(source.host);
    setTimeout(()=>ctx.enqueue(async()=>refresh(ctx,await load(source.host))).catch(()=>ctx.online(false)),1000).unref();
  }
};
