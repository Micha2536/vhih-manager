import {boschType} from '../../web/bosch-profiles.js';
import {profilesFor,addBatteryFields,isBatteryStatus} from './bosch-fields.mjs';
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

const contact=p=>p.service==='ShutterContact'&&p.key==='value';
function reading(point,value){
  if(!safe(value))return;
  switch(contact(point)?'contact':point.format){
    case 'switch':return ['OFF','ON'].includes(value)?Number(value==='ON'):undefined;
    case 'contact':{
      const state=String(value).trim().toUpperCase();
      return ['OPEN','CLOSED'].includes(state)?Number(state==='OPEN'):undefined;
    }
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
    addBatteryFields(source,batteryIds(services));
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
function batteryIds(services){
  return new Set(services.filter(s=>s.id==='BatteryLevel').map(s=>s.deviceId));
}
export function batteryStatus(service){
  if(!service)return 'Unbekannt';
  const entries=service.faults?.entries;
  if(entries==null)return 'In Ordnung';
  if(!Array.isArray(entries))return 'Unbekannt';
  const types=entries.map(e=>e?.type);
  if(types.some(t=>t==='CRITICAL_LOW'||t==='CRITICALLY_LOW_BATTERY'))return 'Kritisch';
  if(types.includes('LOW_BATTERY'))return 'Schwach';
  return types.every(t=>t==='OK')?'In Ordnung':'Unbekannt';
}
function lookup(source,point,data){
  const device=data.devices.find(d=>d.id===point.device);
  if(!available(device)||(!contact(point)&&device.roomId!==source.roomId))return {};
  const service=data.services.find(s=>s.deviceId===point.device&&s.id===point.service);
  if(isBatteryStatus(point))return {value:batteryStatus(service)};
  const state=service?.state;
  return {state,value:reading(point,point.service?state?.[point.key]:device.status||'AVAILABLE')};
}
export function refresh(ctx,data){
  const {source}=ctx.device;
  const values=source.points.map(p=>lookup(source,p,data).value);
  const missing=values.flatMap((v,i)=>v===undefined?[i]:[]);
  ctx.markStale(missing);
  source.points.forEach((p,i)=>{
    const value=values[i];
    if(isBatteryStatus(p)){
      ctx.batteries??=new Map();
      if(ctx.batteries.get(i)!==value)ctx.trace?.('fromBackend','Bosch · '+p.name+' · '+(value??'Unbekannt'));
      ctx.batteries.set(i,value);
    }
    if(contact(p)){
      const message=value===undefined?'Kein aktueller Wert':value?'OPEN → Offen (1)':'CLOSED → Geschlossen (0)';
      if(ctx.contactMessage!==message)ctx.trace?.('fromBackend','Bosch · Fensterkontakt · '+message);
      ctx.contactMessage=message;
    }
    if(value===undefined)return;
    if(!contact(p)&&p.format==='text')ctx.emit(boschType(p),0,p.instance,0,value);
    else ctx.emit(boschType(p),value,p.instance);
  });
  const primary=data.devices.find(d=>d.id===source.id);
  const ok=available(primary)&&(primary.roomId===source.roomId||source.points.some((p,i)=>contact(p)&&values[i]!==undefined))&&missing.length<source.points.length;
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
    attributes:device.source.points.map((p,i)=>({...p,...(contact(p)?{unit:'',min:0,max:1,step:1,writable:false}:{}),type:boschType(p),aid:20000000+device.id*1000+i+1}))})),
  start:watchBosch,
  async handleCommand(ctx){
    const {source}=ctx.device;
    const data=await load(source.host);
    const {resource,body}=command(source,ctx.attribute,ctx.value,data);
    const watcher=watchers.get(source.host);
    await request(source.host,data.client,resource,body);
    cache.delete(source.host);
    watcher?.confirm(ctx.device,ctx.attribute);
  }
};

// One subscription per controller. Serialize events with reconciliation so a
// delayed snapshot cannot overwrite a more recent device event.
const watchers=new Map();
function watchBosch(ctx){
  const {host}=ctx.device.source;
  let watcher=watchers.get(host);
  if(!watcher){
    watcher=controllerWatcher(host);
    watchers.set(host,watcher);
  }
  watcher.add(ctx);
  return ()=>{
    if(watcher.remove(ctx)&&watchers.get(host)===watcher)watchers.delete(host);
  };
}
export function controllerWatcher(host,read=snapshot,send=request){
  const listeners=new Set(),controller=new AbortController();
  const {signal}=controller;
  const confirmations=new Map();
  let data,subscription,timer,retry=0,nextSync=0,mode='connecting';
  function setMode(value){
    mode=value;
    for(const ctx of listeners)ctx.watchMode?.(value);
  }
  function trace(direction,message){
    listeners.values().next().value?.trace?.(direction,'Bosch · Controller · '+message);
  }
  async function rpc(method,params,abort=signal){
    const reply=await send(host,data.client,null,[{jsonrpc:'2.0',method:'RE/'+method,params}],undefined,abort);
    const item=Array.isArray(reply)?reply[0]:reply;
    if(!item||item.error||item.result==null)throw Error('Bosch RPC');
    return item.result;
  }
  function release(){
    if(subscription)rpc('unsubscribe',[subscription],null).catch(()=>{});
    subscription=null;
  }
  function apply(ctx){
    if(listeners.has(ctx))refresh(ctx,data);
  }
  function belongs(ctx,id){
    const {source}=ctx.device;
    return source.id===id||source.points.some(p=>p.device===id);
  }
  function event(e){
    if(!e||typeof e!=='object')return;
    if(e.deviceServiceDataModel)event(e.deviceServiceDataModel);
    if(e.deviceDataModel)event(e.deviceDataModel);
    if(e['@type']==='DeviceData'||e['@type']==='device'){
      const device=data.devices.find(d=>d.id===e.id);
      if(!device)return;
      if(typeof e.status==='string')device.status=e.status;
      if(Object.hasOwn(e,'roomId'))device.roomId=e.roomId;
      for(const ctx of listeners)if(belongs(ctx,e.id))apply(ctx);
      return;
    }
    const id=e.id??e.serviceId;
    if(!id||!e.deviceId)return;
    const battery=id==='BatteryLevel';
    if(!battery&&(!e.state||typeof e.state!=='object'))return;
    const matches=[...listeners].filter(ctx=>ctx.device.source.points.some(p=>
      p.device===e.deviceId&&p.service===id));
    if(!matches.length)return;
    let service=data.services.find(s=>s.id===id&&s.deviceId===e.deviceId);
    if(!service){
      service={id,deviceId:e.deviceId};
      data.services.push(service);
    }
    if(battery)service.faults=e.faults;
    // Partial notifications only update the supplied fields (e.g. boost mode).
    if(e.state)service.state={...service.state,...e.state};
    cache.delete(host);
    for(const ctx of matches){
      if(id!=='ShutterContact')ctx.trace?.('fromBackend','Bosch · Ereignis · '+id);
      apply(ctx);
    }
  }
  // Confirm only the commanded field. Never overwrite an event that arrived
  // while the read was in flight, or restore a stale value on another device.
  function confirm(device,attribute){
    if(signal.aborted)return;
    const p=device.source.points.find(p=>p.type===attribute.type&&p.instance===attribute.instance);
    if(!p?.writable)return;
    clearTimeout(confirmations.get(p));
    const timer=setTimeout(async()=>{
      confirmations.delete(p);
      const ctx=[...listeners].find(c=>c.device===device);
      const service=data?.services.find(s=>s.deviceId===p.device&&s.id===p.service);
      if(!ctx||!service)return;
      const before=service.state;
      try{
        ctx.trace?.('toBackend','Bosch · Befehl prüfen');
        const result=await load(host);
        if(!listeners.has(ctx)||before!==service.state||!data.services.includes(service)||confirmations.has(p))return;
        const {state,value}=lookup(device.source,p,result);
        if(value===undefined)throw Error('Missing confirmation');
        service.state={...before,[p.key]:state[p.key]};
        ctx.trace?.('fromBackend','Bosch · Zustand abgerufen');
        apply(ctx);
      }catch{
        if(listeners.has(ctx))ctx.trace?.('error','Bosch · Rückmeldung zum Befehl fehlt');
      }
    },1000);
    confirmations.set(p,timer);
  }
  async function step(){
    let delay=4000;
    try{
      if(!data||Date.now()>=nextSync){
        trace('toBackend','Zustand abfragen');
        const result=await read(host);
        if(signal.aborted)return;
        data={...result,devices:result.devices.map(d=>({...d})),services:result.services.map(s=>({...s}))};
        // The parent owns config.json and can reload just the changed devices.
        if(process.connected&&process.env.VHIH_LOG_IPC==='1'){
          const ids=batteryIds(data.services);
          const missing=[...listeners].some(({device:{source}})=>source.points.length<999&&
            source.members.some(m=>ids.has(m.id)&&!source.points.some(p=>p.device===m.id&&isBatteryStatus(p))));
          if(missing)process.send({boschBatteries:{host,ids:[...ids]}},()=>{});
        }
        nextSync=Date.now()+(mode==='fallback'?30000:300000);
        listeners.forEach(apply);
      }else if(!subscription){
        trace('toBackend','Dienste abfragen');
        const services=await send(host,data.client,'services',undefined,undefined,signal);
        if(!Array.isArray(services))throw Error('Bosch services');
        data.services=services;
        listeners.forEach(apply);
      }
      if(signal.aborted||Date.now()<retry)return;
      try{
        if(!subscription){
          const id=await rpc('subscribe',['com/bosch/sh/remote/*',null]);
          if(typeof id!=='string'||!id)throw Error('Bosch subscription');
          subscription=id;
          if(signal.aborted){release();return}
          setMode('live');
          trace('fromBackend','Ereignisverbindung angemeldet');
          // Close the gap between the initial read and subscription.
          nextSync=0;
          delay=0;
          return;
        }
        const wait=Math.min(30,Math.max(1,Math.ceil((nextSync-Date.now())/1000)));
        const events=await rpc('longPoll',[subscription,wait]);
        if(!Array.isArray(events))throw Error('Bosch events');
        if(signal.aborted)return;
        if(mode!=='live')setMode('live');
        events.forEach(event);
        delay=events.length?10:250;
      }catch{
        release();
        retry=Date.now()+30000;
        if(mode!=='fallback')trace('error','Ereignisverbindung unterbrochen · Abfrage alle 4 Sekunden');
        nextSync=Math.min(nextSync,retry);
        setMode('fallback');
      }
    }catch{
      nextSync=0;
      release();
      setMode('offline');
      for(const ctx of listeners){
        ctx.markStale(ctx.device.source.points.map((_,i)=>i));
        ctx.online(false,'Bosch · Controller nicht erreichbar. Kopplung prüfen.');
        ctx.contactMessage=null;
      }
    }finally{
      if(!signal.aborted)timer=setTimeout(step,delay);
    }
  }
  return {
    confirm,
    add(ctx){
      listeners.add(ctx);
      ctx.watchMode?.(mode);
      if(listeners.size===1)step();
      else if(data)apply(ctx);
    },
    remove(ctx){
      listeners.delete(ctx);
      for(const p of ctx.device.source.points){
        clearTimeout(confirmations.get(p));
        confirmations.delete(p);
      }
      if(listeners.size)return false;
      clearTimeout(timer);
      controller.abort();
      release();
      return true;
    }
  };
}
