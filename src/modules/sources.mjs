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
    if(bus){out.unit=integer(s.unit,0,255);out.interval=integer(s.interval,2,3600)}
    check(Array.isArray(s.points)&&s.points.length&&s.points.length<=9,'Ein bis neun Attribute angeben.');
    const saved=previous?.points||[];
    let last=previous?.last||0;
    const instances={...previous?.instances};
    const used=new Set();
    out.points=s.points.map(p=>{
      check(Number.isInteger(p.type)&&Object.hasOwn(measurements,p.type)&&(!bus||p.type!==1),'Ungültiger Attributtyp.');
      const old=saved.find(r=>r.slot===p.slot);
      check(!p.slot||old?.type===p.type,'Attributtyp bleibt fest. Neues Attribut anlegen.');
      const slot=old?.slot??++last;
      check(!used.has(slot)&&slot<=999,'Ungültige Attributnummer.');
      used.add(slot);
      const instance=old?.instance??(instances[p.type]??0);
      instances[p.type]=Math.max(instances[p.type]||0,instance+1);
      const row={slot,instance,type:p.type,name:text(p.name,50)};
      if(bus){
        check(['holding','input'].includes(p.bank)&&['u16','i16','u32','i32','float'].includes(p.format),'Registerformat prüfen.');
        row.address=integer(p.address,0,p.format.endsWith('16')?65535:65534);
        check(Number.isFinite(p.factor)&&p.factor!==0&&Math.abs(p.factor)<=1e9,'Faktor prüfen.');
        Object.assign(row,{bank:p.bank,format:p.format,swap:p.swap===true,factor:p.factor});
      }else{
        row.topic=topic(p.topic);
        row.path=text(p.path||'',150,true);
        if(p.type===1)row.command=topic(p.command);
      }
      return row;
    });
    check(!out.points.some(p=>p.type===1)||out.points.some(p=>p.type===1&&p.instance===0),
      'Den ersten Schalter als Basis beibehalten.');
    const commands=out.points.filter(p=>p.command).map(p=>p.command);
    check(new Set(commands).size===commands.length&&!out.points.some(p=>commands.includes(p.topic)),'Schalt- und Statusthemen müssen getrennt sein.');
    out.last=last;out.instances=instances;
  }
  return out;
}

export function describe(device){
  const {source:s,module,id}=device;
  if(s.points){
    const attributes=s.points.map(p=>{
      const [,unit,min,max]=measurements[p.type];
      return {...p,unit,min,max,step:[1,25].includes(p.type)?1:0.01,writable:!!p.command,
        aid:20000000+id*1000+p.slot};
    });
    const types=attributes.map(a=>a.type);
    const profile=types.includes(1)?16:types.includes(5)&&types.includes(7)?3001:measurements[types[0]][4];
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
    try{await ctx.enqueue(()=>refresh(ctx))}
    catch(error){
      const hints={modbus:'Modbus TCP · Verbindung, Register und Wertebereich prüfen.',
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
