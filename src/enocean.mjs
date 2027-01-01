import fs from 'node:fs';
import {spawnSync} from 'node:child_process';

function crc(bytes){
  let n=0;
  for(const b of bytes){
    n^=b;
    for(let i=0;i<8;i++)n=((n<<1)^((n&128)?7:0))&255;
  }
  return n;
}

// ESP3 header and payload have separate checksums. Retain partial serial reads.
export function parser(packet){
  let pending=Buffer.alloc(0);
  return chunk=>{
    pending=Buffer.concat([pending,chunk]);
    while(pending.length>=6){
      const offset=pending.indexOf(85);
      if(offset<0){pending=Buffer.alloc(0);break}
      pending=pending.subarray(offset);
      if(pending.length<6)break;
      const len=pending.readUInt16BE(1),end=6+len+pending[3];
      if(end>4096||crc(pending.subarray(1,5))!==pending[5]){pending=pending.subarray(1);continue}
      if(pending.length<=end)break;
      if(crc(pending.subarray(6,end))===pending[end])
        packet(pending[4],pending.subarray(6,6+len),pending.subarray(6+len,end));
      pending=pending.subarray(end+1);
    }
  };
}
const hex=b=>b.toString('hex').toUpperCase();
export function decode(data,opt=[]){
  if(data.length===10&&data[0]===0xa5){
    const sender=hex(data.subarray(5,9));
    if(['00000000','FFFFFFFF'].includes(sender))return;
    const teach=!(data[4]&8);
    // Only a 4BS teach-in with LRNTYPE set actually identifies the EEP.
    const eep=teach&&(data[4]&128)?'A5-'+hex(Buffer.from([data[1]>>2]))+'-'+hex(Buffer.from([((data[1]&3)<<5)|(data[2]>>3)])):null;
    return {sender,kind:'fourbs',eep,teach,value:teach?null:hex(data.subarray(1,5)),
      rssi:opt.length===7&&opt[5]<255?-opt[5]:null};
  }
  if(data.length!==7)return;
  const [org,b,,,,,status]=data;
  const base={sender:hex(data.subarray(2,6)),rssi:opt.length===7&&opt[5]<255?-opt[5]:null};
  if(['00000000','FFFFFFFF'].includes(base.sender))return;
  if(org===0xd5)return {...base,kind:'contact',value:b&8?1-(b&1):null};
  if(org!==0xf6)return;
  if([0xc0,0xd0,0xe0,0xf0].includes(b))
    return {...base,kind:'handle',value:[1,2,1,0][(b>>4)&3]};
  if(b===0&&(status&48)===32)return {...base,kind:'ft55',keys:[]};
  if((status&48)!==48||!(b&16)||b>=128)return;
  const keys=[b>>5];
  if(b&1)keys.push((b>>1)&7);
  if(keys.every(k=>k<4))return {...base,kind:'ft55',keys:[...new Set(keys)]};
}

// FSB61NP feedback shares some codes with rockers. Only the configured
// receiver ID and device kind may consume these as shutter states.
export function shutterFrame(data,opt=[]){
  let value,tenths;
  if(data.length===7&&data[0]===0xf6&&(data[6]&48)===48)
    value=({1:3,2:4,112:0,80:1})[data[1]];
  if(data.length===10&&data[0]===0xa5&&[1,2].includes(data[3])&&[10,14].includes(data[4])){
    value=2;
    tenths=data.readUInt16BE(1);
  }
  if(value==null)return;
  const sender=hex(data.subarray(-5,-1));
  if(['00000000','FFFFFFFF'].includes(sender))return;
  return {sender,kind:'fsb',value,tenths,travelDirection:value===2?data[3]+2:undefined,rssi:opt.length===7&&opt[5]<255?-opt[5]:null};
}
// A rocker transmits the key, not its learned function in the receiving actuator.
export function rockerText(keys){
  return keys.length?'FT55 · '+keys.map(k=>['AI','AO','BI','BO'][k]).join(' + ')+' gedrückt':'FT55 · Losgelassen';
}
export function shutterText(event){
  const label=['Endlage oben','Endlage unten','Stopp','Start auf','Start ab'][event.value];
  return 'FSB61NP · '+label+(event.tenths==null?'':' · '+(event.tenths/10).toFixed(1)+' s');
}
export function traceHint(data,kind){
  const button=decode(data);
  const drive=shutterFrame(data);
  if(kind==='ft55')return button?.kind==='ft55'?rockerText(button.keys):'FT55 · Unbekanntes Telegramm';
  if(kind==='fsb')return drive?shutterText(drive):'FSB61NP · Unbekanntes Telegramm';
  if(button?.kind==='fourbs'){
    if(button.teach)return 'Lerntelegramm'+(button.eep?' · '+button.eep:'');
    if(kind==='motion')return 'A5-07-03 · '+(data[4]&128?'Bewegung':'Keine Bewegung');
    if(!drive)return '4BS · Daten';
  }
  if(button?.kind==='handle')return 'Fenstergriff';
  if(button?.kind==='contact')return button.value==null?'Lerntelegramm':button.value?'Kontakt offen':'Kontakt geschlossen';
  if(data[0]!==0xf6&&!drive)return 'Rohtelegramm';
  if(kind)return 'Anderes Sensorprofil';
  if(drive&&button?.kind==='ft55')return 'Sender unbekannt · RPS mehrdeutig';
  if(drive)return 'Mögliche Rückmeldung · '+shutterText(drive);
  return button?.kind==='ft55'?'Taster? · '+rockerText(button.keys):'RPS · Sender unbekannt';
}
function espFrame(type,data,opt=[]){
  const header=Buffer.from([0,data.length,opt.length,type]);
  const body=Buffer.from([...data,...opt]);
  return Buffer.from([85,...header,crc(header),...body,crc(body)]);
}
// A virtual rocker has its own ID. Only a fresh reply from a different
// sender can identify the actuator. Never issue a blind second press.
export async function probeShutter(channel,up,press,listen,delay=ms=>new Promise(r=>setTimeout(r,ms))){
  const events=[];
  let own,stopIndex=-1;
  const unsubscribe=listen(e=>{
    if(own&&e.sender!==own&&events.length<128)events.push(e);
  });
  const direction=up?3:4;
  const starts=()=>new Set(events.filter(e=>e.value>=3).map(e=>e.sender));
  const latest=id=>events.findLast(e=>e.sender===id);
  try{
    const sent=await press(channel,up,address=>{own=address;return true});
    if(!sent)return {sent:false};
    for(let i=0;i<60&&!starts().size;i++)await delay(50);
    if(!starts().size){
      const stops=new Set(events.filter(e=>e.value===2&&e.travelDirection===direction).map(e=>e.sender));
      if(stops.size>1)return {sent,ambiguous:true};
      if(stops.size===1)return {sent,sender:[...stops][0],stationary:true};
      return {sent};
    }
    await delay(450);
    const [sender]=starts();
    const stillMoving=()=>starts().size===1&&events.length<128&&latest(sender)?.value===direction;
    let stopSent=false;
    if(stillMoving()){
      stopSent=await press(channel,up,address=>{
        if(address!==own||!stillMoving())return false;
        stopIndex=events.length;
        return true;
      });
      if(stopSent)await delay(1000);
    }
    if(starts().size!==1||events.length>=128)return {sent,stopSent,ambiguous:true};
    if(!events.some(e=>e.sender===sender&&e.value===direction))return {sent,stopSent,unexpected:true};
    const last=latest(sender);
    const stopped=stopIndex>=0&&events.indexOf(last)>=stopIndex&&last.value===2&&last.travelDirection===direction;
    return {sent,stopSent,sender,stopped,tenths:stopped?last.tenths:undefined,ended:last.value===(up?0:1)};
  }finally{unsubscribe()}
}
// Reconstruct travel since the last confirmed end position. Only uninterrupted
// end-to-end runs qualify for calibration. A5 stop durations are in tenths.
export function shutterTravel(last,e,now){
  const prev=last?.travel||{};
  const t={upRun:prev.upRun,downRun:prev.downRun};
  if(e.value<2){
    if(last?.value===e.value+3&&prev.base===1-e.value&&prev.full){
      const seconds=Math.round((now-prev.start)/100)/10;
      if(seconds>=1&&seconds<=205)t[e.value?'downRun':'upRun']={seconds,start:prev.start};
    }
    return {...t,base:e.value,up:0,down:0};
  }
  if(e.value>=3){
    if(last?.value===e.value&&now-prev.start<205000)return prev;
    if(last?.value>=3)return t;
    return {...prev,start:now,full:last?.value<2};
  }
  if(last?.value===2)return prev;
  if(last?.value!==e.travelDirection||prev.base==null||e.tenths>2050)return t;
  return {...t,base:prev.base,up:prev.up+(e.travelDirection===3?e.tenths:0),
    down:prev.down+(e.travelDirection===4?e.tenths:0)};
}

export function receiver(send,path='/dev/enocean',io=fs,spawn=spawnSync){
  // Short, opt-in capture before sensor decoding. Never route hypotheses as device events.
  let captureUntil=0,frameId=0;
  const frames=[];
  function capture(data,opt){
    const time=Date.now();
    if(time>=captureUntil)return;
    // ERP1 wraps variable-length payloads in RORG, sender ID and status.
    if(data.length<6)return;
    const sender=hex(data.subarray(-5,-1)),bytes=hex(data.subarray(1,-5));
    const rssi=opt?.length===7&&opt[5]<255?-opt[5]:null;
    frames.push({seq:++frameId,time,sender,org:hex(data.subarray(0,1)),bytes,status:hex(data.subarray(-1)),rssi,data:Buffer.from(data)});
    if(frames.length>256)frames.shift();
  }
  function trace(after,devices=[],sender=''){
    const now=Date.now();
    const expired=now>=captureUntil;
    if(expired)frames.length=0;
    captureUntil=now+6000;
    const kinds=new Map(devices.filter(d=>d.module==='enocean').map(d=>[d.source.sender,d.source.kind]));
    const gap=after!=null&&(expired||after>frameId||after<frameId-frames.length);
    return {cursor:frameId,gap,frames:after==null?[]:frames.filter(f=>f.seq>after&&(!sender||f.sender===sender)).map(({data,...frame})=>({
      ...frame,hint:traceHint(data,kinds.get(frame.sender))
    }))};
  }
  let fd,read,deadline=0,usb,seq=0,next=0;
  const seen=new Map(),buf=Buffer.alloc(4096);
  // Keep the last definite start/stop separately. A later ambiguous 50/70
  // packet must not erase the only usable ID before the browser polls.
  const shutterReplies=new Map();
  function recentShutters(){
    const cutoff=Date.now()-120000;
    for(const [sender,e] of shutterReplies)if(e.time<cutoff)shutterReplies.delete(sender);
    return [...shutterReplies.values()].reverse();
  }
  let pending,transmitting=false;
  function request(frame){
    return new Promise((resolve,reject)=>{
      if(pending||!usb?.online)return reject(Error('ESP3 offline'));
      const timer=setTimeout(()=>close('ESP3-Antwort fehlt'),1200);
      pending=data=>{
        pending=null;
        clearTimeout(timer);
        if(data?.[0]===0)resolve(data);
        else reject(Error('ESP3-Befehl fehlgeschlagen'));
      };
      try{if(io.writeSync(fd,frame)!==frame.length)close('USB-Schreibfehler')}
      catch{close('USB-Schreibfehler')}
    });
  }
  let observing,probing=false;
  async function probe(channel,up){
    if(transmitting||probing)throw Error('EnOcean-Stick beschäftigt.');
    probing=true;
    try{return await probeShutter(channel,up,press,callback=>{
      observing=callback;
      return ()=>{observing=null};
    })}finally{probing=false}
  }
  async function press(channel,up,beforeSend){
    if(probing&&!beforeSend)return false;
    if(transmitting||!Number.isInteger(channel)||channel<1||channel>127||typeof up!=='boolean')return false;
    transmitting=true;
    try{
      const answer=await request(espFrame(5,[8]));
      if(answer.length!==5)return false;
      const base=answer.readUInt32BE(1);
      if(base<0xff800000||base>0xffffff80||base+channel===0xffffffff)return false;
      const address=Buffer.alloc(4);
      address.writeUInt32BE(base+channel);
      const rocker=code=>request(espFrame(1,[0xf6,code,...address,code?0x30:0x20],[3,255,255,255,255,255,0]));
      if(beforeSend&&!beforeSend(hex(address)))return false;
      await rocker(up?0x30:0x10);
      await new Promise(resolve=>setTimeout(resolve,150));
      await rocker(0);
      return true;
    }catch{return false}
    finally{transmitting=false}
  }
  function close(message){
    pending?.();
    read=undefined;
    if(fd!==undefined){try{io.closeSync(fd)}catch{}fd=undefined}
    next=Date.now()+5000;
    if(usb?.message!==message){
      usb={online:false,message};
      seen.clear();shutterReplies.clear();
      send({usb});
    }
  }
  function packet(type,data,opt){
    if(!usb.online){
      if(type!==2||data.length!==33||data[0]!==0)return;
      usb={online:true,chip:hex(data.subarray(9,13)),version:[...data.subarray(1,5)].join('.'),
        model:data.subarray(17).toString('latin1').replace(/[^ -~]/g,'').trim()};
      send({usb});
      return;
    }
    if(type===2)return pending?.(data);
    if(type!==1)return;
    capture(data,opt);
    const feedback=shutterFrame(data,opt);
    if(feedback)observing?.(feedback);
    accept(feedback);
    accept(decode(data,opt));
  }
  function accept(event){
    if(!event)return;
    // A single radio ID may alternate D5 contact and A5 sensor packets.
    const key=event.sender+':'+event.kind;
    const last=seen.get(key),now=Date.now();
    if(event.kind==='fourbs'&&last?.kind===event.kind){
      event.eep??=last.eep;
      if(event.teach&&event.eep===last.eep)event.previous=last.value??last.previous;
    }
    if(last&&last.eep===event.eep&&now-last.time<150&&last.kind===event.kind&&last.value===event.value&&
       String(last.keys)===String(event.keys))return;
    if(!event.keys?.length&&event.kind==='ft55')event.previous=last?.keys;
    if(event.value===null&&last?.kind==='contact')event.previous=last.value??last.previous;
    seen.delete(key);
    if(event.kind==='fsb')event.travel=shutterTravel(last,event,now);
    seen.set(key,{...event,seq:++seq,time:now});
    if(event.kind==='fsb'&&event.value>=2){
      shutterReplies.delete(event.sender);
      shutterReplies.set(event.sender,seen.get(key));
      if(shutterReplies.size>128)shutterReplies.delete(shutterReplies.keys().next().value);
    }
    if(seen.size>256)seen.delete(seen.keys().next().value);
    send({event});
  }
  function tick(){
    if(frames.length&&Date.now()>=captureUntil)frames.length=0;
    if(Date.now()<next)return;
    try{
      if(fd===undefined){
        const c=fs.constants;
        fd=io.openSync(path,c.O_RDWR|c.O_NONBLOCK|c.O_NOCTTY);
        // Keep the nonblocking serial descriptor away from child stdin.
        const run=(cmd,args)=>spawn(cmd,args,{stdio:['ignore','ignore','ignore',fd],timeout:1200}).status===0;
        if(!run('flock',['-n','3']))return close('USB-Port belegt oder nicht sperrbar.');
        if(!run('stty',['-F',path,'raw','57600','cs8','-cstopb','-parenb','-crtscts','-echo','clocal','min','1','time','0']))
          return close('Serieller Port lässt sich nicht konfigurieren.');
        usb={online:false,message:'ESP3-Version wird geprüft …'};
        read=parser(packet);
        deadline=Date.now()+2500;
        // Initialization only reads the ESP3 version.
        if(io.writeSync(fd,Buffer.from('5500010005700309','hex'))!==8)return close('USB-Schreibfehler.');
      }
      if(!usb.online&&Date.now()>deadline)return close('Keine gültige ESP3-Antwort. Stick und Port prüfen.');
      const n=io.readSync(fd,buf,0,buf.length,null);
      if(!n)return close('USB-Verbindung getrennt.');
      read(buf.subarray(0,n));
    }catch(e){
      if(e.code==='EAGAIN'&&read&&fd!==undefined)return;
      close(e.code==='ENOENT'?'Kein USB-Stick zugeordnet.':e.code==='EACCES'?'USB-Zugriff verweigert.':'USB-Verbindung prüfen · '+e.code);
    }
  }
  tick();
  const timer=setInterval(tick,40);
  timer.unref();
  return {trace,press,probe,recentShutters,status:()=>({usb,seq,now:Date.now(),events:[...seen.values()]}),stop(){clearInterval(timer);close('Gestoppt')}};
}
