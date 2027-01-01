import fs from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import dgram from 'node:dgram';
import {fileURLToPath} from 'node:url';
import {dir,atomic,read,localIp} from './storage.mjs';
import {playerClient,SonosError} from './modules/sonos.mjs';
import {voices,normalizeAudio,AudioError} from './modules/audio.mjs';

const python='/opt/roborock/bin/python',script=fileURLToPath(new URL('./audio_bridge.py',import.meta.url));
const uid=()=>randomBytes(16).toString('hex');
const ensure=(ok,msg)=>{if(!ok)throw new AudioError(msg)};
const max=10*1024*1024;
function run(job){
  return new Promise(resolve=>{
    const child=execFile(python,['-B',script],{
      timeout:job.op==='install'?180000:['clip','probe'].includes(job.op)?19000:35000,
      killSignal:'SIGKILL',maxBuffer:65536,env:{PATH:process.env.PATH,DATA_DIR:dir,HOME:dir,TMPDIR:dir}
    },(err,out)=>resolve(err?.killed?'deadline':err?'failed':out.trim()));
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(job));
  });
}
function address(host){
  return new Promise((resolve,reject)=>{
    const socket=dgram.createSocket('udp4');
    socket.once('error',reject);
    socket.connect(1443,host,()=>{resolve(socket.address().address);socket.close()});
  });
}
export function audioService(config,port,{trace=()=>{},base=dir+'/audio',execute=run,sonos=playerClient(),echo,route=address,available=fs.existsSync(python)}={}){
  const index=base+'/library.json',links=new Map(),installing=new Set();
  const files=()=>fs.existsSync(index)?read(index):[];
  const ready=v=>voices.includes(v)&&['.onnx','.onnx.json'].every(ext=>fs.existsSync(base+'/'+v+ext));
  const status=()=>({available,files:files(),voices:voices.map(id=>({id,ready:ready(id)}))});
  let playing=false;
  function validate(source){
    for(const item of source.items){
      if(item.kind==='file')ensure(files().some(f=>f.id===item.file),'Datei fehlt in der Audiothek.');
      else if(!item.targets?.length||item.targets.some(id=>config.devices.some(d=>d.id===id&&d.module==='sonos')))ensure(ready(item.voice),'Stimme zuerst herunterladen.');
    }
  }
  async function upload(req,name){
    ensure(typeof name==='string'&&name.length<=100&&!/[\x00-\x1f/\\]/.test(name)&&/\.(mp3|wav)$/i.test(name),'MP3 oder WAV auswählen.');
    const chunks=[];let size=0;
    for await(const part of req){size+=part.length;ensure(size<=max,'Maximal 10 MB je Datei.');chunks.push(part)}
    const data=Buffer.concat(chunks),ext=name.split('.').pop().toLowerCase();
    const tag=i=>data.toString('latin1',i,i+4);
    ensure(size>44&&(ext==='wav'?tag(0)==='RIFF'&&tag(8)==='WAVE':
      tag(0).startsWith('ID3')||(data[0]===255&&(data[1]&224)===224)),'Unbekanntes Audioformat.');
    const rows=files();
    ensure(!rows.some(f=>f.name===name),'Dateiname bereits vergeben.');
    ensure(rows.reduce((n,f)=>n+f.size,size)<=200*1024*1024&&rows.length<100,'Audiothek voll.');
    fs.mkdirSync(base,{recursive:true});
    const id=uid()+'.'+ext;
    atomic(base+'/'+id,data);
    atomic(index,JSON.stringify([...rows,{id,name,size}]));
    return status();
  }
  function remove(id){
    const rows=files();
    ensure(rows.some(f=>f.id===id),'Datei nicht gefunden.');
    ensure(!playing&&!config.devices?.some(d=>d.module==='audio'&&d.source.items.some(p=>p.file===id)),'Datei wird noch verwendet.');
    atomic(index,JSON.stringify(rows.filter(f=>f.id!==id)));
    fs.rmSync(base+'/'+id,{force:true});
    return status();
  }
  async function install(voice,force=false){
    ensure(available&&voices.includes(voice),'Piper benötigt das 64-Bit-Image.');
    ensure(!installing.size,'Es läuft bereits ein Download.');
    fs.mkdirSync(base,{recursive:true});
    installing.add(voice);
    try{
      ensure(await execute({op:'install',voice,force:force===true})==='ok'&&ready(voice),'Download fehlgeschlagen. Internet und Speicher prüfen.');
      return status();
    }finally{installing.delete(voice)}
  }
  async function media(item){
    if(item.kind==='file')return item.file;
    const hash=createHash('sha256').update(JSON.stringify(['pcm44100-v1',item.voice,item.text])).digest('hex');
    const file='speech-'+hash+'.wav';
    if(!fs.existsSync(base+'/'+file)){
      const tmp=uid()+'.tmp';
      try{
        const result=await execute({op:'speak',text:item.text,voice:item.voice,file:tmp});
        ensure(result!=='model','Sprachmodell konnte nicht geladen werden. Stimme erneut herunterladen.');
        ensure(result!=='silent','Keine Sprache erzeugt. Bitte einen anderen Text testen.');
        ensure(result==='ok'&&fs.existsSync(base+'/'+tmp)&&fs.statSync(base+'/'+tmp).size>44,'Spracherzeugung fehlgeschlagen.');
        fs.renameSync(base+'/'+tmp,base+'/'+file);
      }finally{fs.rmSync(base+'/'+tmp,{force:true})}
      const cache=fs.readdirSync(base).filter(f=>/^speech-\w+\.wav$/.test(f)).map(f=>({f,time:fs.statSync(base+'/'+f).mtimeMs}));
      for(const entry of cache.sort((a,b)=>b.time-a.time).slice(32)){
        fs.rmSync(base+'/'+entry.f);
        fs.rmSync(base+'/'+entry.f.replace(/\.wav$/,'.mp3'),{force:true});
      }
    }
    return file;
  }
  async function speechMp3(wav){
    // Only Piper's own mono 44.1 kHz PCM, never user uploads.
    const mp3=wav.replace(/\.wav$/,'.mp3');
    if(fs.existsSync(base+'/'+mp3))return mp3;
    const pcm=fs.readFileSync(base+'/'+wav);
    ensure(pcm.toString('ascii',36,40)==='data'&&pcm.readUInt32LE(24)===44100&&
      pcm.readUInt16LE(22)===1&&pcm.readUInt16LE(34)===16,'S1 · Sprachformat prüfen.');
    const temp=base+'/'+uid()+'.tmp';
    try{
      await new Promise((resolve,reject)=>{
        const child=execFile('lame',['--silent','-r','--little-endian','-s','44.1','-m','m','--cbr','-b','128','-',temp],
          {timeout:15000,killSignal:'SIGKILL'},err=>err?reject(new AudioError('S1 · MP3-Erzeugung fehlgeschlagen. Docker-Image prüfen.')):resolve());
        child.stdin.on('error',()=>{});
        // Leave time for the speaker to wake up before the first syllable.
        child.stdin.end(Buffer.concat([Buffer.alloc(44100),pcm.subarray(44),Buffer.alloc(44100)]));
      });
      ensure(fs.statSync(temp).size>1000,'S1 · Leere MP3-Datei.');
      fs.renameSync(temp,base+'/'+mp3);
    }finally{fs.rmSync(temp,{force:true})}
    return mp3;
  }
  function checkSonos(result){
    if(result==='ok')return;
    const info=/^([^|]+)\|(http[1-5][0-9]{2}|invalid|timeout|failed)$/.exec(result);
    if(info){
      const reason=info[2].startsWith('http')?'HTTP '+info[2].slice(4):
        ({invalid:'ungültige Antwort',timeout:'Zeitüberschreitung',failed:'Abruf fehlgeschlagen'})[info[2]];
      try{return checkSonos(info[1])}
      catch(e){throw new AudioError('Player-Info · '+reason+' · '+e.message)}
    }
    if(result==='groups:ERROR_INVALID_OBJECT_ID')throw new AudioError('Sonos lehnt die Haushalts-ID für die Gruppenabfrage ab (ERROR_INVALID_OBJECT_ID).');
    const missing=/^(groups|rejected):ERROR_MISSING_PARAMETERS:([a-zA-Z]{1,32})$/.exec(result);
    if(missing)throw new AudioError((missing[1]==='groups'?'Gruppenabfrage':'AudioClip')+' · Sonos vermisst „'+missing[2]+'“ (ERROR_MISSING_PARAMETERS).');
    const match=/^(groups|rejected):(ERROR_[A-Z0-9_]{1,60})$/.exec(result);
    const detail=match?' ('+match[2]+')':'';
    if(match)result=match[1];
    if(/^http[1-5][0-9]{2}$/.test(result))throw new AudioError('Sonos verweigert WebSocket auf Port 1443 (HTTP '+result.slice(4)+').');
    throw new AudioError((({
      refused:'Verbindung auf Port 1443 abgelehnt.',
      timeout:'Keine Antwort auf Port 1443 innerhalb von 4 Sekunden.',
      tls:'TLS-Verbindung auf Port 1443 fehlgeschlagen.',
      connect:'WebSocket-Verbindung auf Port 1443 fehlgeschlagen.',
      household:'WebSocket verbunden, Haushalts-ID weder über Geräteabfrage noch WebSocket erhalten.',
      groups:'Haushalts-ID erhalten, Gruppenabfrage fehlgeschlagen.',
      identity:'Sonos-Kennung stimmt nicht mit dem ausgewählten Player überein.',
      unsupported:'Keine AudioClips. Für diesen Taster „Sonos S1“ auswählen.',
      unknown_caps:'Sonos liefert keine Angaben zur AudioClip-Unterstützung.',
      clip:'Keine gültige Antwort auf den AudioClip-Befehl.',
      rejected:'Sonos hat den AudioClip abgelehnt.',
      library:'Sonos-Bibliothek im Container fehlt.',
      deadline:'Zeitlimit des Sonos-Hilfsprozesses überschritten.'
    })[result]||'Sonos-Hilfsprozess fehlgeschlagen.')+detail);
  }
  async function connection(target){
    const {host,uid:expected}=target.source;
    ensure(localIp(host),'Sonos-Adresse prüfen.');
    await sonos.identify(host,expected);
    const ip=await route(host);
    ensure(localIp(ip),'Keine lokale Adresse zum Lautsprecher.');
    return {host,expected,ip};
  }
  async function probe(targets,classic=false,interruptRadio=false){
    ensure(Array.isArray(targets)&&targets.length>0&&targets.length<=12&&new Set(targets).size===targets.length,'1 bis 12 Räume auswählen.');
    const rooms=targets.map(id=>config.devices.find(d=>d.id===id&&d.enabled&&['sonos','echo'].includes(d.module)));
    ensure(rooms.every(Boolean),'Aktiven Lautsprecher auswählen.');
    ensure(available||rooms.every(d=>d.module==='echo'),'Sonos benötigt das 64-Bit-Image.');
    const results=await Promise.all(rooms.map(async target=>{
      const label=[target.name,target.source.model].filter(Boolean).join(' · ');
      try{
        if(target.module==='echo'){
          const info=await echo.request({op:'state',uid:target.source.uid});
          return label+' · Amazon verbunden'+(info.volume==null?'':' · '+info.volume+' %');
        }
        const {host,expected}=await connection(target);
        if(classic===true){
          const level=await sonos.classic(target.source,undefined,undefined,interruptRadio);
          return label+' · S1 bereit · Boxlautstärke '+level+' %.';
        }
        const household=await sonos.household?.(host).catch(()=>undefined);
        const result=await execute({op:'probe',host,household,uid:expected});
        try{checkSonos(result)}
        catch(e){
          if(!['groups','household','unknown_caps'].includes(result.split(':')[0]))throw e;
          return label+' · '+e.message+' Direkter Test über „Test abspielen“ möglich.';
        }
        return label+' · AudioClip unterstützt. Jetzt „Test abspielen“ wählen.';
      }catch(e){return label+' · '+(e instanceof AudioError||e instanceof SonosError?e.message:'Sonos-Geräteprüfung fehlgeschlagen. IP und Port 1400 prüfen.')}
    }));
    return {results};
  }
  async function sendSonos(target,file,volume,verify,classic,interruptRadio){
    const {host,expected,ip}=await connection(target);
    const path='/clip/'+uid()+'.'+file.split('.').pop();
    const transfer={file,host};
    const fetched=new Promise(resolve=>{transfer.done=resolve});
    links.set(path,transfer);
    setTimeout(()=>links.delete(path),120000).unref();
    if(classic){
      try{await sonos.classic(target.source,'http://'+ip+':'+port+path,volume,interruptRadio)}
      catch(e){links.delete(path);throw e}
    }else{
      const household=await sonos.household?.(host).catch(()=>undefined);
      const result=await execute({op:'clip',host,household,uid:expected,url:'http://'+ip+':'+port+path,volume});
      if(result!=='ok')links.delete(path);
      checkSonos(result);
    }
    if(verify||classic){
      let timer;
      const received=await Promise.race([fetched,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),8000)})]);
      clearTimeout(timer);
      ensure(received,'Start angenommen, aber nach 8 Sekunden kein Audioabruf. Erreichbarkeit von '+ip+':'+port+' aus dem Sonos-Netz prüfen.');
    }
  }
  async function preview({voice,text}){
    ensure(available,'Audio benötigt das 64-Bit-Image.');
    ensure(ready(voice),'Stimme zuerst herunterladen.');
    ensure(typeof text==='string'&&text.trim()&&text.length<=400,'1 bis 400 Zeichen eingeben.');
    ensure(!playing,'Eine andere Durchsage wird vorbereitet.');
    playing=true;
    try{
      const file=await media({kind:'speech',voice,text:text.trim()});
      return fs.readFileSync(base+'/'+file);
    }finally{playing=false}
  }
  const adapters={sonos:sendSonos};
  async function play(item,volume,verify=false){
    ensure(!playing,'Eine andere Durchsage wird vorbereitet.');
    const source=normalizeAudio({volume,items:[{...item,slot:null}]},config.devices||[]);
    const local=item.targets.some(id=>config.devices.some(d=>d.id===id&&d.module==='sonos'));
    ensure(!local||available,'Audio benötigt das 64-Bit-Image.');
    validate(source);
    playing=true;
    try{
      // Both the preview test and worker triggers pass through here.
      const level=source.items[0].volume??volume;
      const raw=local?await media(source.items[0]):null;
      const file=local&&source.items[0].classic&&item.kind==='speech'?await speechMp3(raw):raw;
      const results=await Promise.all(item.targets.map(async id=>{
        const target=config.devices.find(d=>d.id===id);
        try{
          trace('toBackend','Audioausgabe · '+level+' %',id);
          if(target.module==='echo')await echo.request({op:'speech',uid:target.source.uid,text:source.items[0].text,announcement:!!source.items[0].announcement,volume:level});
          else await adapters[target.module](target,file,level,verify,source.items[0].classic,source.items[0].interruptRadio);
          trace('fromBackend','Audioauftrag verarbeitet',id);
          return null;
        }
        catch(e){return target.name+' · '+(e instanceof AudioError||e instanceof SonosError?e.message:'Lautsprecher nicht erreichbar.')}
      }));
      ensure(!results.some(Boolean),results.filter(Boolean).join(' · '));
    }finally{playing=false}
  }
  function serve(req,res){
    const link=links.get(req.url);
    if(!link||!['GET','HEAD'].includes(req.method)||link.host!==req.socket.remoteAddress?.replace(/^::ffff:/,''))return false;
    const path=base+'/'+link.file;
    if(!fs.existsSync(path))return false;
    const size=fs.statSync(path).size;
    const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start=range?Number(range[1]):0,end=range?.[2]?Math.min(size-1,Number(range[2])):size-1;
    if(end<start){res.writeHead(416);res.end();return true}
    res.writeHead(range?206:200,{'Content-Type':path.endsWith('.wav')?'audio/wav':'audio/mpeg',
      'Content-Length':end-start+1,'Accept-Ranges':'bytes',...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{})});
    if(req.method==='HEAD')res.end();
    else {
      if(end>=(path.endsWith('.wav')?44:0))res.once('finish',()=>link.done(true));
      fs.createReadStream(path,{start,end}).on('error',()=>res.destroy()).pipe(res);
    }
    return true;
  }
  return {probe,preview,status,upload,remove,install,serve,validate,play,
    async trigger({nodeId,slot,volume}){
      const item=config.devices.find(d=>d.module==='audio'&&d.enabled&&d.id===nodeId)?.source.items.find(i=>i.slot===slot);
      ensure(item,'Durchsage nicht verfügbar.');
      await play(item,volume);
    }};
}
