import {randomUUID,randomBytes} from 'node:crypto';

export const voices=['de_DE-thorsten-medium','de_DE-kerstin-low'];
export class AudioError extends Error {}
export function normalizeAudio(input,devices,previous){
  const check=(ok,message)=>{if(!ok)throw new AudioError(message)};
  const {volume,items,from='',until=''}=input||{};
  check(Number.isInteger(volume)&&volume>=1&&volume<=100,'Lautstärke von 1 bis 100 wählen.');
  const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
  check((from===''&&until==='')||(time.test(from)&&time.test(until)&&from!==until),'Ruhezeit vollständig eintragen oder beide Felder leeren.');
  check(Array.isArray(items)&&items.length&&items.length<=32,'1 bis 32 Durchsagen anlegen.');
  const names=new Set(),slots=new Set();
  let next=previous?.next||1;
  const rows=items.map(item=>{
    const {name,kind,targets,voice,text,file}=item||{};
    check(typeof name==='string'&&name.trim()&&name.length<=60&&!/[\x00-\x1f]/.test(name)&&!names.has(name.trim().toLowerCase()),'Eindeutigen Namen je Durchsage angeben.');
    names.add(name.trim().toLowerCase());
    check(Array.isArray(targets)&&targets.length&&targets.length<=12&&new Set(targets).size===targets.length&&
      targets.every(id=>devices.some(d=>d.id===id&&(d.module==='sonos'||kind==='speech'&&d.module==='echo')&&d.enabled)),'Aktiven Lautsprecher auswählen. Dateien benötigen Sonos.');
    const slot=item.slot??next++;
    check(Number.isInteger(slot)&&slot>=1&&slot<990&&!slots.has(slot)&&(item.slot==null||previous?.items.some(p=>p.slot===slot)),'Ungültige Taster-ID.');
    slots.add(slot);
    const row={name:name.trim(),kind,targets,slot};
    if(item.volume!=null){
      check(Number.isInteger(item.volume)&&item.volume>=1&&item.volume<=100,'Lautstärke je Taster von 1 bis 100 wählen.');
      row.volume=item.volume;
    }
    if(item.classic===true){
      row.classic=true;
      if(item.interruptRadio===true)row.interruptRadio=true;
    }
    if(kind==='speech'){
      if(item.announcement===true)row.announcement=true;
      check(voices.includes(voice)&&typeof text==='string'&&text.trim()&&text.length<=400,'Stimme und Text mit bis zu 400 Zeichen angeben.');
      if(item.hook){
        const path=item.hook.path;
        check(typeof path==='string'&&/^[a-z0-9_-]{1,48}$/.test(path),'Webhook-Pfad mit 1 bis 48 Kleinbuchstaben, Zahlen, - oder _ angeben.');
        const old=previous?.items.find(i=>i.slot===slot)?.hook;
        const key=old&&old.path===path&&!item.hook.rotate?old.key:randomBytes(24).toString('hex');
        row.hook={path,key,play:item.hook.play===true};
      }
      return {...row,voice,text:text.trim()};
    }
    check(kind==='file'&&typeof file==='string'&&/^[a-f0-9]{32}\.(mp3|wav)$/.test(file),'Audio aus der Audiothek auswählen.');
    return {...row,file};
  });
  return {volume,items:rows,next,from,until};
}

export function quiet({from,until},date=new Date()){
  if(!from||!until)return false;
  const now=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
  return from<until?now>=from&&now<until:now>=from||now<until;
}

const pending=new Map();
export function audioReply({id,error}){
  pending.get(id)?.(error);
}
function request(nodeId,slot,volume){
  return new Promise((resolve,reject)=>{
    if(!process.connected)return reject(new AudioError('Audiodienst nicht verbunden.'));
    const id=randomUUID();
    const timeout=setTimeout(()=>finish('Keine Bestätigung vom Audiodienst.'),60000);
    function finish(error){
      clearTimeout(timeout);pending.delete(id);
      if(error)reject(new AudioError(error));else resolve();
    }
    pending.set(id,finish);
    process.send({audio:{id,nodeId,slot,volume}},err=>{if(err)finish('Audiodienst nicht erreichbar.')});
  });
}
export function audioProvider(play=request){
  const state=new Map();
  return {
    id:'audio',
    discover:devices=>devices.map(device=>{
      const {items,volume}=device.source;
      const base=20000000+device.id*1000;
      state.set(device.id,{enabled:true,volume});
      return {device,profile:43,image:'nodeicon_speaker',attributes:[
        {aid:base+1,name:'Sprachausgabe aktiv',type:1,max:1,writable:true,initial:1},
        {aid:base+2,name:'Lautstärke',type:2,max:100,unit:'%25',initial:volume,writable:true},
        {aid:base+3,name:'Letzte Durchsage',type:45,max:1,unit:'text'},
        ...items.map(p=>({aid:base+3+p.slot,name:p.name,type:304,instance:p.slot,max:1,writable:true}))
      ]};
    }),
    async handleCommand(ctx){
      const {attribute:a,device,value}=ctx,s=state.get(device.id);
      if(a.type===1){s.enabled=!!value;ctx.emit(1,value);return}
      if(a.type===2){s.volume=value;ctx.emit(2,value);return}
      if(!value)return;
      ctx.emit(304,1,a.instance);
      try{
        if(!s.enabled||!s.volume)throw new AudioError('Sprachausgabe ist stummgeschaltet.');
        if(quiet(device.source))throw new AudioError('Ruhezeit aktiv.');
        await play(device.id,a.instance,s.volume);
        ctx.emit(45,0,0,0,a.name,true);
        ctx.issue(null);
      }catch(e){ctx.issue(e.message);throw e}
      finally{ctx.emit(304,0,a.instance,0,undefined,true)}
    }
  };
}
