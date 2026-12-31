import {mqttTemplates} from './mqtt-profiles.mjs';
import {templates,profiles,formats,words} from './modbus-profiles.mjs';
import {macOf,validMotorId} from './motion-udp.mjs';
import {localIp,dir,read} from '../storage.mjs';
import path from 'node:path';

export const sources=[
  {id:'modbus',name:'Modbus TCP',description:'Messwerte aus Eingangs- und Halteregistern lesen und pro Gerät zusammenfassen.'},
  {id:'mqtt',name:'MQTT-Eingang',description:'Sensordaten empfangen und Schalter über eigene MQTT-Themen bedienen.'},
  {id:'motionblinds',name:'MotionBlinds',description:'Gateway abfragen, Rollos auswählen und einzeln steuern.'},
  {id:'velux',name:'VELUX ACTIVE',description:'Mit VELUX ACTIVE anmelden, Fenster und Rollläden auswählen und ihre Position steuern.'}
];
export const measurements={
  1:['Schalter','',0,1,16],4:['Energie','Wh',0,1e12,32],5:['Temperatur','°C',-273.15,2000,3009],
  7:['Luftfeuchte','%',0,100,3010],8:['Batterie','%',0,100,32],
  25:['Bewegung','',0,1,4011],195:['Spannung','V',0,1e6,32],267:['Leistung','W',-1e9,1e9,32]
};
export const busTypes={
  ...measurements,3:['Momentanverbrauch','W',-1e9,1e9,32],22:['Stufe','',0,65535,32],
  193:['Stromstärke','A',-1e6,1e6,32],194:['Frequenz','Hz',0,1e6,32],
  213:['Gerätestatus','',0,4294967295,32],214:['Restlaufzeit','h',0,1e10,32],
  222:['Mehrstufiger Eingang','',-1e12,1e12,32],239:['Energie aktuell','kWh',0,1e12,38],
  264:['Einspeisung','W',-1e9,1e9,38],265:['Netzbezug','W',-1e9,1e9,38],
  266:['Erzeugung','W',-1e9,1e9,38],268:['Batterieleistung','W',-1e9,1e9,38],
  273:['Batterieladestand','%',0,100,38],276:['Einspeisung gesamt','kWh',0,1e12,32],
  277:['Netzbezug gesamt','kWh',0,1e12,32]
};
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
function integer(n,min,max){
  check(Number.isInteger(n)&&n>=min&&n<=max,'Ganzzahl von '+min+' bis '+max+' angeben.');
  return n;
}
function text(s,max=80,optional=false){
  check(typeof s==='string'&&(optional||s.trim())&&s.length<=max&&!/[\x00-\x1f]/.test(s),'Eingabe fehlt oder ist ungültig.');
  return s.trim();
}
function topic(s){
  const v=text(s,240);
  check(!/[+#]/.test(v)&&!/^\/?(vhih|homeassistant|\$[^/]*)(\/|$)/i.test(v),'Konkretes MQTT-Thema außerhalb von vhih und homeassistant angeben.');
  return v;
}
export function normalize(module,input,previous){
  const s=input||{},out={};
  if(module!=='velux'){
    check(localIp(s.host),'Lokale IPv4-Adresse angeben.');
    out.host=s.host;
  }
  if(module==='motionblinds'){
    const voltageType=s.voltageType??previous?.voltageType??45;
    check([3,45,195].includes(voltageType),'Anzeige der Akkuspannung prüfen.');
    if(voltageType!==45)out.voltageType=voltageType;
    out.mac=macOf(text(s.mac));
    check(validMotorId(out.mac),'Motor-ID mit 12 oder 16 Hexadezimalstellen angeben.');
  }else if(module==='velux'){
    out.home=text(s.home);out.motor=text(s.motor);
    if(s.bridge)out.bridge=text(s.bridge);
    if(s.window){
      check(!!out.bridge,'Gateway fehlt.');
      out.window=true;
      out.timezone=text(s.timezone||'UTC');
    }
    check([out.home,out.motor,...(out.bridge?[out.bridge]:[])].every(v=>/^[a-zA-Z0-9:_-]+$/.test(v)),'Haus- und Modul-ID prüfen.');
  }else{
    out.port=integer(s.port,1,65535);
    const bus=module==='modbus';
    const template=(bus?templates:mqttTemplates).find(t=>t.id===s.template);
    if(s.template){check(template,'Unbekannte Gerätevorlage.');out.template=template.id}
    if(s.profile!=null){
      check(Number.isInteger(s.profile)&&Object.hasOwn(profiles,s.profile),'homee-Profil prüfen.');
      out.profile=s.profile;
    }
    if(!bus&&s.base)out.base=topic(s.base);
    if(!bus&&s.availability!=null){
      const a=s.availability;
      const path=text(a.path??'',150,true);
      check(!path||path.split('.').every(Boolean),'JSON-Pfad der Erreichbarkeit prüfen.');
      const online=text(a.online??'online',80),offline=text(a.offline??'offline',80);
      check(online.toLowerCase()!==offline.toLowerCase(),'Online- und Offline-Wert müssen verschieden sein.');
      out.availability={topic:topic(a.topic),path,online,offline};
    }
    if(bus){
      out.unit=integer(s.unit,0,255);
      out.interval=integer(s.interval,template?.minInterval||2,3600);
    }
    const limit=64;
    check(Array.isArray(s.points)&&s.points.length&&s.points.length<=limit,'1 bis '+limit+' Attribute angeben.');
    const saved=previous?.points||[];
    let last=previous?.last||0;
    const instances={...previous?.instances};
    // A replacement switch needs a new attribute ID, but the first switch
    // must use instance zero for the homee and MQTT controls.
    if(!bus&&!s.points.some(p=>p.type===1&&p.slot&&saved.some(old=>old.type===1&&old.slot===p.slot)))
      delete instances[1];
    const used=new Set();
    out.points=s.points.map(p=>{
      check(Number.isInteger(p.type)&&Object.hasOwn(busTypes,p.type),'Ungültiger Attributtyp.');
      const old=saved.find(r=>r.slot===p.slot);
      check(!p.slot||old?.type===p.type,'Attributtyp bleibt fest. Neues Attribut anlegen.');
      const slot=old?.slot??++last;
      check(!used.has(slot)&&slot<=999,'Ungültige Attributnummer.');
      used.add(slot);
      const instance=old?.instance??(instances[p.type]??0);
      instances[p.type]=Math.max(instances[p.type]||0,instance+1);
      const row={slot,instance,type:p.type,name:text(p.name,50)};
      row.factor=bus?p.factor:p.factor??1;
      check(Number.isFinite(row.factor)&&row.factor!==0&&Math.abs(row.factor)<=1e9,'Faktor prüfen.');
      const [,unit,min,max]=busTypes[p.type];
      if(p.code){
        check(template&&template.points.some(r=>r.code===p.code),'Gerätevorlage prüfen.');
        row.code=p.code;
      }
      row.unit=text(p.unit??unit,16,true);
      row.min=p.min??min;row.max=p.max??max;row.step=p.step??([1,25,213].includes(p.type)?1:0.01);
      row.offset=p.offset??0;
      check([row.min,row.max,row.step,row.offset].every(v=>Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER)
        &&row.min<row.max&&row.step>0&&row.step<=row.max-row.min,'Bereich und Schrittweite prüfen · '+row.name);
      if(bus){
        check(['holding','input'].includes(p.bank)&&typeof p.format==='string'&&Object.hasOwn(formats,p.format),'Registerformat prüfen.');
        row.address=integer(p.address,0,65536-words(p.format));
        Object.assign(row,{bank:p.bank,format:p.format,swap:p.swap===true,sma:p.sma===true});
      }else{
        row.topic=topic(p.topic);
        row.path=text(p.path||'',150,true);
        check(!row.path||row.path.split('.').every(Boolean),'JSON-Pfad prüfen.');
        if([1,25].includes(p.type)){
          check(row.factor===1&&row.offset===0&&row.min===0&&row.max===1&&row.step===1,'Binärwerte benötigen den Bereich 0 bis 1.');
        }
        if(p.type===1){
          row.command=topic(p.command);
          row.on=text(p.on??'ON',512);row.off=text(p.off??'OFF',512);
          check(row.on!==row.off,'Ein- und Ausschaltbefehl müssen verschieden sein.');
        }
      }
      return row;
    });
    check(bus||!out.points.some(p=>p.type===1)||out.points.some(p=>p.type===1&&p.instance===0),
      'Den ersten Schalter als Basis beibehalten.');
    const commands=out.points.filter(p=>p.command).map(p=>p.command);
    check(!out.availability||!commands.includes(out.availability.topic),'Erreichbarkeit und Befehl benötigen getrennte Themen.');
    check(new Set(commands).size===commands.length&&!out.points.some(p=>commands.includes(p.topic)),'Schalt- und Statusthemen müssen getrennt sein.');
    out.last=last;out.instances=instances;
  }
  return out;
}

export function describe(device){
  const {source:s,module,id}=device;
  if(s.points){
    const attributes=s.points.map(p=>{
      const [,unit,min,max]=busTypes[p.type];
      return {unit,min,max,step:[1,25].includes(p.type)?1:0.01,...p,writable:module==='mqtt'&&!!p.command,
        aid:20000000+id*1000+p.slot};
    });
    const types=attributes.map(a=>a.type);
    const profile=s.profile??(types.includes(1)?16:types.includes(5)&&types.includes(7)?3001:busTypes[types[0]][4]);
    return {device,profile,attributes};
  }
  const attributes=[
    {name:'Position',type:15,max:100,unit:'%25',writable:true},
    {name:'Auf / Ab / Stopp',type:135,max:4,commandMax:2,initial:2,writable:true}
  ];
  if(module==='motionblinds')attributes.push({name:'Akkuspannung',type:195,writable:false,max:100,step:0.01,unit:'V'});
  // Match the SHB shutter representation without changing existing attribute IDs.
  return {device,profile:2004,image:'nodeicon_shutter',attributes};
}

// Never include module credentials in the public device configuration.
export function credentials(key){
  try{return read(path.join(dir,'modules.json'))[key]||{}}
  catch(e){if(e.code==='ENOENT')return {};throw Error('modules.json prüfen')}
}
export function poll(ctx,seconds,refresh){
  let timer,stopped=false;
  async function run(){
    try{await ctx.enqueue(async()=>{
      ctx.trace?.('toBackend','Status abfragen');
      await refresh(ctx);
      ctx.trace?.('fromBackend','Status abgerufen');
    })}
    catch(error){
      const hints={sonos:'Sonos · Lautsprecher, IP, Gruppenkoordinator und TCP 1400 prüfen.',bosch:'Bosch · Verbindung und Kopplung prüfen.',modbus:'Modbus TCP · Verbindung, Register und Wertebereich prüfen.',
        motionblinds:'MotionBlinds · Schlüssel, Motor-MAC und UDP-Verbindung prüfen.',
        velux:'VELUX · velux.json, Haus-ID und Modul-ID prüfen.'};
      ctx.issue?.(hints[ctx.device.module]);
      ctx.online(false);
    }
    if(!stopped)timer=setTimeout(run,seconds*1000);
  }
  run();
  return ()=>{stopped=true;clearTimeout(timer)};
}
