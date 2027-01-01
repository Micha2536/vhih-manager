import {rockerText,shutterText} from '../enocean.mjs';
const listeners=new Map(),cache=new Map();
let usb={online:false},ticket=0;
const drives=new Map(),commands=new Map();
export class ShutterError extends Error{}
function sendRocker(device,up){
  return new Promise(resolve=>{
    if(!process.connected||!process.send)return resolve(false);
    const key=++ticket;
    const timeout=setTimeout(()=>done(false),5000);
    function done(ok){clearTimeout(timeout);commands.delete(key);resolve(ok)}
    commands.set(key,done);
    const {sender,channel}=device.source;
    process.send({rocker:{nodeId:device.id,sender,channel,up,ticket:key}},err=>{if(err)done(false)});
  });
}
export function enoceanEvent(msg){
  if(msg.ticket)return commands.get(msg.ticket)?.(msg.ok);
  if(msg.usb){
    usb=msg.usb;
    if(!usb.online)cache.clear();
    for(const cb of listeners.values())cb();
  }
  for(const e of msg.events||[])receive(e,true);
  if(msg.event)receive(msg.event,false);
}
function receive(e,snapshot){
  const key=e.sender+':'+e.kind;
  const last=cache.get(key);
  const same=last&&(!e.eep||!last.eep||e.eep===last.eep);
  const value=e.value??e.previous??(same?last.value:null);
  const rssi=e.rssi??(same?last.rssi:null);
  // Retain measurements for late enrollment, never replay a button press.
  const stored={travel:e.travel,tenths:e.tenths,at:e.time??Date.now(),sender:e.sender,kind:e.kind,rssi,value,eep:e.eep??last?.eep};
  cache.delete(key);
  cache.set(key,stored);
  if(cache.size>512)cache.delete(cache.keys().next().value);
  listeners.get(e.sender)?.(snapshot?stored:{...e,eep:stored.eep},snapshot);
}

// Local thresholds for homee LinkQuality, from weak (0) to strong (3).
function quality(dbm){
  return dbm>=-65?3:dbm>=-75?2:dbm>=-85?1:0;
}
export default {
  id:'enocean',
  discover(devices){
    return devices.map(device=>{
      const kind=device.source.kind;
      const link={type:33,name:'Verbindungsqualität',max:3};
      const climate=[
        {type:5,name:'Temperatur',min:-20,max:60,step:0.01,unit:'°C'},
        {type:7,name:'Luftfeuchte',max:100,step:0.01,unit:'%'}];
      if(kind==='fsb')return {device,profile:2004,image:'nodeicon_shutter',attributes:[
        {type:135,name:'Auf / Ab / Stopp',max:4,commandMax:2,writable:!!device.source.channel},link,
        ...(device.source.travel?[{type:15,name:'Position (geschätzt)',max:100,unit:'%25'}]:[])]};
      if(kind==='motion')return {device,profile:4029,attributes:[
        {type:25,name:'Bewegung',max:1,initial:0},
        {type:11,name:'Helligkeit',max:1000,unit:'lx'},
        {type:195,name:'Versorgungsspannung',max:5,step:0.02,unit:'V'},link]};
      if(kind==='climate')return {device,profile:3001,attributes:[...climate,link]};
      if(kind==='ft55'){
        const single=device.source.rocker==='single';
        const buttons=single?['I','O']:['AI','AO','BI','BO'];
        const attributes=buttons.map((key,i)=>({
          name:'Taste '+(i+1)+' · '+key,type:40,min:1,max:2,initial:2
        }));
        // Quality always occupies slot 5, even when slots 3 and 4 are unused.
        attributes.push({...link,aid:device.id*10+5});
        return {device,profile:24,attributes};
      }
      return kind==='handle'?{device,profile:2001,attributes:[{type:10,name:'Fensterposition',max:2},link]}:
        {device,profile:2000,attributes:[{type:14,name:'Kontakt',max:1},link,...(device.source.climate?climate:[])]};
    });
  },
  async handleCommand({device,value}){
    const drive=drives.get(device.source.sender);
    if(!drive||!device.source.channel||![0,1,2].includes(value))throw new ShutterError('Funksteuerung nicht verfügbar.');
    const moving=drive.value>=3&&Date.now()-drive.at<205000;
    if(value===2&&!moving)throw new ShutterError('Stopp braucht eine aktuelle Fahrtrichtung.');
    if(moving&&value===drive.value-3)throw new ShutterError('Antrieb fährt bereits in diese Richtung.');
    const up=value===2?drive.value===3:value===0;
    const before=drive.seq;
    if(!await sendRocker(device,up))throw new ShutterError('USB-Stick hat den Tastimpuls nicht bestätigt.');
    const expected=value===2?2:value+3;
    for(let i=0;i<=40;i++){
      if(drive.seq>before&&(drive.value===expected||drive.value===value))return;
      if(i<40)await new Promise(resolve=>setTimeout(resolve,75));
    }
    const id=device.source.sender;
    const state=['Endlage oben','Endlage unten','Stopp','Fahrt auf','Fahrt ab'][drive.value];
    if(drive.seq>before&&state)throw new ShutterError('Aktor '+id+' meldet „'+state+'“. Erwartet wurde „'+['Auf','Ab','Stopp'][value]+'“. Fahrt prüfen.');
    throw new ShutterError('Funkimpuls gesendet. Keine Rückmeldung von '+id+' innerhalb von 3 s. Fahrt prüfen und unter Bearbeiten die Aktorantworten vergleichen.');
  },
  start(ctx){
    const {sender,kind}=ctx.device.source;
    const drive={seq:0};
    if(kind==='fsb')drives.set(sender,drive);
    let pressed=[],timer,positionTimer;
    function position(e){
      clearInterval(positionTimer);
      const times=ctx.device.source.travel,t=e.travel;
      if(!times)return;
      if(e.value<2)return ctx.emit(15,e.value*100);
      if(t?.base==null)return;
      const base=t.base*100+10*(t.down/times.down-t.up/times.up);
      const moving=e.value>=3;
      const rate=e.value===3?-100/times.up:100/times.down;
      function tick(){
        const elapsed=moving?Math.max(0,Date.now()-t.start)/1000:0;
        const estimate=base+rate*elapsed;
        // Only a confirmed end telegram reports exactly 0 or 100.
        ctx.emit(15,Math.max(1,Math.min(99,Math.round(estimate))));
        if(elapsed>=205||(rate>0?estimate>=99:estimate<=1))clearInterval(positionTimer);
      }
      if(moving)positionTimer=setInterval(tick,1000);
      tick();
    }
    function motion(db,snapshot){
      const lux=db.readUInt16BE(1)>>>6;
      if(lux<=1000)ctx.emit(11,lux);
      else if(!snapshot)ctx.trace('fromBackend',lux===1001?'Helligkeit über 1000 lx':'Ungültiger Helligkeitswert');
      if(db[0]<=250)ctx.emit(195,db[0]/50);
      else if(!snapshot)ctx.trace('error','EnOcean · Spannungsfehler '+db[0]);
      // Never replay cached motion as a fresh automation trigger.
      if(snapshot)return;
      const active=db[3]>>>7;
      clearTimeout(timer);
      ctx.emit(25,active);
      const seconds=ctx.device.source.resetSeconds??120;
      if(active&&seconds)timer=setTimeout(()=>{
        ctx.trace('module','EnOcean · Bewegung nach '+seconds+' s zurückgesetzt');
        ctx.emit(25,0);
      },seconds*1000);
    }
    function keys(next){
      if(ctx.device.source.rocker==='single')next=[...new Set(next.map(key=>key%2))];
      clearTimeout(timer);
      for(const i of pressed)if(!next.includes(i))ctx.emit(40,2,i);
      for(const i of next)if(!pressed.includes(i))ctx.emit(40,1,i);
      pressed=next;
      // Recover from a lost wireless release.
      if(next.length)timer=setTimeout(()=>keys([]),30000);
    }
    function update(e,snapshot=false){
      if(!e){
        if(!usb.online&&pressed.length)keys([]);
        if(!usb.online){drive.value=null;clearInterval(positionTimer)}
        ctx.online(usb.online,usb.message);
        return;
      }
      if(!usb.online)return;
      if(kind==='fsb'){
        if(e.kind!=='fsb'||!Number.isInteger(e.value)||e.value<0||e.value>4)return;
        if(snapshot&&e.value>=3&&Date.now()-e.at>=205000)return;
        drive.value=e.value;
        drive.at=e.at??Date.now();
        drive.seq++;
        if(!snapshot)ctx.trace('fromBackend',sender+' · '+shutterText(e)+(e.rssi==null?'':' · '+e.rssi+' dBm'));
        ctx.emit(135,e.value,0,e.value>=3?e.value-3:e.value);
        position(e);
        if(Number.isInteger(e.rssi)){ctx.signal(e.rssi);ctx.emit(33,quality(e.rssi))}
        return;
      }
      if(e.kind==='fsb')return;
      const combined=kind==='contact'&&ctx.device.source.climate===true;
      const climate=kind==='climate'||(combined&&e.kind==='fourbs');
      const expected=kind==='motion'?'A5-07-03':climate?'A5-04-03':null;
      if(expected){
        if(e.kind!=='fourbs'||(e.eep&&e.eep!==expected)){
          if(combined){
            if(!snapshot)ctx.trace('error','EnOcean · '+sender+' · '+e.eep+' passt nicht zu A5-04-03');
            return;
          }
          ctx.online(false,'EnOcean · Empfang passt nicht zu '+expected+'. Sender-ID und Profil prüfen.');
          return;
        }
        ctx.online(true);
      }else if(e.kind!==kind){
        if(!snapshot&&kind==='contact'&&e.kind==='fourbs')
          ctx.trace('fromBackend','EnOcean · '+sender+' · '+(e.eep||'A5 ohne Profilkennung')+' · Klimaprofil unter Bearbeiten prüfen');
        return;
      }
      if(!snapshot){
        const detail=kind==='ft55'?rockerText(e.keys):expected||(kind==='contact'?'D5-00-01':'');
        ctx.trace('fromBackend','EnOcean · '+sender+(detail?' · '+detail:'')+(e.rssi==null?'':' · '+e.rssi+' dBm'));
      }
      if(Number.isInteger(e.rssi)&&e.rssi<0&&e.rssi>-255){
        ctx.signal(e.rssi);
        ctx.emit(33,quality(e.rssi));
      }
      if(expected){
        if(!/^[A-F0-9]{8}$/.test(e.value))return;
        const db=Buffer.from(e.value,'hex');
        if(!(db[3]&8))return;
        if(kind==='motion')return motion(db,snapshot);
        ctx.emit(5,(Math.round((db.readUInt16BE(1)&1023)*8000/1023)-2000)/100);
        ctx.emit(7,Math.round(db[0]*10000/255)/100);
      }else if(kind==='ft55'){if(!snapshot)keys(e.keys)}
      else if(e.value!=null)ctx.emit(kind==='handle'?10:14,e.value);
    }
    listeners.set(sender,update);
    update();
    for(const entry of cache.values())if(entry.sender===sender)update(entry,true);
    return ()=>{clearTimeout(timer);clearInterval(positionTimer);if(drives.get(sender)===drive)drives.delete(sender);if(listeners.get(sender)===update)listeners.delete(sender)};
  }
};
