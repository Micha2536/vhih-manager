import {setTimeout as delay} from 'node:timers/promises';
import http from 'node:http';
import dgram from 'node:dgram';
import {SaxesParser} from 'saxes';
import {localIp} from '../storage.mjs';
import {poll} from './sources.mjs';

export class SonosError extends Error {}
const zone='urn:schemas-upnp-org:device:ZonePlayer:1';
const description='/xml/device_description.xml';
const uidPattern=/^RINCON_[A-Z0-9_-]{6,60}$/i;
const clean=value=>String(value||'').replace(/\s+/g,' ').trim().slice(0,120);

function xml(raw){
  const parser=new SaxesParser(),stack=[],items=[];
  parser.on('doctype',()=>{throw Error('DOCTYPE')});
  parser.on('opentag',tag=>{
    if(stack.length>48||items.length>=10000)throw Error('XML limit');
    const item={key:tag.name.split(':').pop(),props:tag.attributes,value:'',parent:stack.at(-1)};
    items.push(item);stack.push(item);
  });
  const append=text=>{if(stack.length)stack.at(-1).value+=text};
  parser.on('text',append);parser.on('cdata',append);
  parser.on('closetag',()=>stack.pop());
  parser.write(raw).close();
  return {items,get:key=>items.find(n=>n.key===key)?.value.trim()||''};
}

function metadata(raw){
  try{return xml(raw)}catch{return null}
}

// TuneIn can send just the last part of the stream URL as dc:title.
function displayText(value,uri=''){
  if(!value)return '';
  let decoded=value;
  try{decoded=decodeURIComponent(value)}catch{/* Literal percent signs are valid. */}
  if(/(?:https?:\/\/|x-[\w-]+:|[?&][^\s&=]+=|^NOT_IMPLEMENTED$|^ZPSTR_|^x-rincon|^rtsp:)/i.test(decoded))return '';
  if(uri && uri.split('/').at(-1).split(/[?#]/)[0]===value)return '';
  return clean(value);
}

function nowPlaying(track){
  const meta=metadata(track?.get('TrackMetaData'));
  const uri=track?.get('TrackURI');
  const stream=meta?.get('streamContent')||'';
  if(stream.includes('TYPE=SNG|')){
    const parts=stream.split('|');
    const field=key=>displayText(parts.find(v=>v.startsWith(key+' '))?.slice(key.length+1));
    if(field('TITLE'))return {title:field('TITLE'),artist:field('ARTIST')};
  }else if(displayText(stream,uri)){
    const parts=stream.split(/\s+[-–—]\s+/);
    if(parts.length>1)return {artist:clean(parts.shift()),title:clean(parts.join(' - '))};
    return {title:clean(stream),artist:''};
  }
  const title=displayText(meta?.get('title'),uri);
  return {title,artist:title?displayText(meta.get('creator')):''};
}

// Only fixed paths on the local player. Never follow SSDP URLs or redirects.
export function request(host,path,headers,body){
  if(!localIp(host))throw new SonosError('Private IPv4-Adresse eines Lautsprechers eingeben.');
  return new Promise((resolve,reject)=>{
    const req=http.request({host,port:1400,path,headers,method:body?'POST':'GET',signal:AbortSignal.timeout(3000)},res=>{
      const chunks=[];let size=0;
      res.on('error',reject);
      res.on('data',chunk=>{
        if((size+=chunk.length)>1024*1024)res.destroy(Error('Sonos response limit'));
        else chunks.push(chunk);
      });
      res.on('end',()=>{
        if(res.statusCode!==200)return reject(new SonosError('Sonos · HTTP '+res.statusCode+' · Quelle oder Steuerungsfreigabe prüfen.'));
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });
    req.on('error',reject);
    req.end(body);
  });
}
export function playerClient(call=request){
  async function identify(host,expected){
    const doc=xml(await call(host,description));
    const uid=doc.get('UDN').replace(/^uuid:/i,'');
    if(doc.get('deviceType')!==zone||!uidPattern.test(uid)||!/^Sonos\b/i.test(doc.get('manufacturer')))
      throw new SonosError('Kein Sonos-Lautsprecher erkannt.');
    if(expected&&uid!==expected)throw new SonosError('Andere Sonos-Kennung an dieser IP. Adresse unter Bearbeiten prüfen.');
    return {host,uid,model:clean(doc.get('modelName')),name:clean(doc.get('roomName'))||'Sonos '+host};
  }
  async function soap(host,service,action,params={}){
    const topology=service==='ZoneGroupTopology';
    const urn='urn:schemas-upnp-org:service:'+service+':1';
    const path=(topology?'/':'/MediaRenderer/')+service+'/Control';
    const args=topology?{}:{InstanceID:0,...params};
    const fields=Object.entries(args).map(([k,v])=>'<'+k+'>'+v+'</'+k+'>').join('');
    const body='<?xml version="1.0" encoding="utf-8"?>'+
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'+
      '<s:Body><u:'+action+' xmlns:u="'+urn+'">'+fields+'</u:'+action+'></s:Body></s:Envelope>';
    const doc=xml(await call(host,path,{'Content-Type':'text/xml; charset="utf-8"',
      SOAPAction:'"'+urn+'#'+action+'"','Content-Length':Buffer.byteLength(body)},body));
    if(!doc.items.some(n=>n.key===action+'Response'))throw new SonosError('Sonos hat den Befehl nicht bestätigt.');
    return doc;
  }
  async function topology(host){
    const doc=await soap(host,'ZoneGroupTopology','GetZoneGroupState');
    const groups=xml(doc.get('ZoneGroupState'));
    const players=[];
    for(const {key,props,parent} of groups.items){
      if(key!=='ZoneGroupMember'||parent?.key!=='ZoneGroup'||!uidPattern.test(props.UUID))continue;
      const ip=/^http:\/\/([\d.]+):1400\//i.exec(props.Location)?.[1];
      if(!localIp(ip))continue;
      players.push({host:ip,uid:props.UUID,name:clean(props.ZoneName),hidden:props.Invisible==='1',
        coordinator:parent.props.Coordinator});
    }
    return players;
  }
  async function resolve(source){
    const me=await identify(source.host,source.uid);
    const all=await topology(me.host);
    const member=all.find(p=>p.uid===me.uid&&!p.hidden);
    const leader=all.find(p=>p.uid===member?.coordinator);
    if(!member||!leader)throw new SonosError('Sonos-Gruppe nicht eindeutig. Gerätesuche wiederholen.');
    if(leader.uid!==me.uid)await identify(leader.host,leader.uid);
    return {host:leader.uid===me.uid?me.host:leader.host,group:all.filter(p=>!p.hidden&&p.coordinator===leader.uid)
      .map(p=>p.name).join(' + ')};
  }
  async function playback(host,expected){
    // A Play/Pause acknowledgement can precede the actual transport change.
    const waits=expected===undefined?[0]:[0,150,350,650];
    const deadline=Date.now()+1500;
    let value=null;
    for(const wait of waits){
      if(wait)await delay(wait);
      const transport=await soap(host,'AVTransport','GetTransportInfo');
      const state=transport.get('CurrentTransportState');
      if(!state)throw Error('Sonos state');
      value=state==='PLAYING'?1:['PAUSED_PLAYBACK','STOPPED','NO_MEDIA_PRESENT'].includes(state)?0:null;
      if(expected===undefined||value===expected||Date.now()>=deadline)break;
    }
    return value;
  }
  async function read(source,expected){
    const leader=await resolve(source);
    const [playState,volume,mute,track,media]=await Promise.all([
      playback(leader.host,expected),
      soap(source.host,'RenderingControl','GetVolume',{Channel:'Master'}),
      soap(source.host,'RenderingControl','GetMute',{Channel:'Master'}),
      soap(leader.host,'AVTransport','GetPositionInfo').catch(()=>null),
      soap(leader.host,'AVTransport','GetMediaInfo').catch(()=>null)
    ]);
    const level=volume.get('CurrentVolume'),silent=mute.get('CurrentMute');
    if(!/^\d{1,3}$/.test(level)||+level>100||!/^(0|1|true|false)$/i.test(silent))throw Error('Sonos state');
    const playing=nowPlaying(track);
    // CurrentURIMetaData describes the station independently of the song.
    const mediaInfo=metadata(media?.get('CurrentURIMetaData'));
    const uri=media?.get('CurrentURI');
    const kind=mediaInfo?.get('class');
    const radio=/audioBroadcast/i.test(kind)||/^(?:x-rincon-mp3radio|x-sonosapi-(?:stream|radio|hls)):/i.test(uri)
      ||(!kind&&(!uri||/^https?:/i.test(uri))&&!/[1-9]/.test(track?.get('TrackDuration')));
    const station=radio?displayText(mediaInfo?.get('title'),uri):'';
    if(!playing.title)playing.title=station;
    return {playing:playState,volume:+level,
      mute:Number(/^(1|true)$/i.test(silent)),...playing,station,group:leader.group};
  }
  async function write(source,attribute,value){
    const {type,instance}=attribute;
    if(!Number.isInteger(value)||value<0||value>(type===2?100:1))throw Error('Sonos value');
    if(type===2&&instance!==0)throw Error('Sonos · Sender ist schreibgeschützt');
    if(type===2||type===1&&instance===1){
      await identify(source.host,source.uid);
      const what=type===2?'Volume':'Mute';
      return soap(source.host,'RenderingControl','Set'+what,{Channel:'Master',['Desired'+what]:value});
    }
    if(type!==1||![0,2,3,4].includes(instance))throw Error('Sonos command');
    if(instance&&!value)return;
    const leader=await resolve(source);
    const action=[value?'Play':'Pause',null,'Previous','Stop','Next'][instance];
    await soap(leader.host,'AVTransport',action,action==='Play'?{Speed:1}:{});
  }
  return {identify,topology,read,write};
}

export function discoverHosts(ms=2500){
  return new Promise(resolve=>{
    const socket=dgram.createSocket('udp4'),hosts=new Set();
    const message=Buffer.from(['M-SEARCH * HTTP/1.1','HOST: 239.255.255.250:1900','MAN: "ssdp:discover"',
      'MX: 1','ST: '+zone,'',''].join('\r\n'));
    const send=()=>socket.send(message,1900,'239.255.255.250');
    const retry=setTimeout(send,900),timer=setTimeout(finish,ms);
    let done=false;
    function finish(){
      if(done)return;
      done=true;clearTimeout(timer);clearTimeout(retry);
      try{socket.close()}catch{}
      resolve([...hosts]);
    }
    socket.on('error',finish);
    socket.on('message',(buf,peer)=>{
      if(hosts.size<48&&localIp(peer.address)&&buf.length<8192&&
        /^HTTP\/1\.1 200/i.test(buf.toString())&&buf.toString().includes(zone))hosts.add(peer.address);
    });
    send();
  });
}

const client=playerClient();
export async function searchSonos(ip,api=client,discover=discoverHosts){
  if(ip&&!localIp(ip))throw new SonosError('Private IPv4-Adresse angeben.');
  const hosts=ip?[ip]:await discover();
  const found=new Map();
  // One reachable room can list its entire household, including other groups.
  await Promise.allSettled(hosts.map(async host=>{
    const player=await api.identify(host);
    const members=await api.topology(host);
    if(!members.some(m=>m.uid===player.uid))return;
    for(const m of members)if(!m.hidden&&found.size<64)found.set(m.uid,m);
  }));
  const rows=await Promise.allSettled([...found.values()].map(async m=>{
    const player=await api.identify(m.host,m.uid);
    return {...player,name:(m.name||player.name).slice(0,60),leader:found.get(m.coordinator)?.name||''};
  }));
  const devices=rows.filter(r=>r.status==='fulfilled').map(r=>r.value);
  if(!devices.length)throw new SonosError(ip?'Keine Sonos-Antwort. IP und lokalen Zugriff auf TCP 1400 prüfen.':
    'Keine Räume gefunden. Gib die IP eines Sonos-Lautsprechers ein.');
  return devices.sort((a,b)=>a.name.localeCompare(b.name,'de'));
}

const pendingPlayback=new WeakSet();
const lastDimmers=new WeakMap();
const lastPlaybackChange=new WeakMap();
export async function refresh(ctx,api=client,expected){
  if(expected!==undefined)pendingPlayback.add(ctx.device);
  const s=await api.read(ctx.device.source,expected);
  // The text dimmer has a numeric value of zero. Finish a dimmer update
  // with the actual playback state, even when only the station changed.
  const station=s.station||'–';
  const previous=lastDimmers.get(ctx.device);
  if(previous?.station!==station||previous?.volume!==s.volume){
    lastDimmers.set(ctx.device,{station,volume:s.volume});
    pendingPlayback.add(ctx.device);
  }
  ctx.emit(2,s.volume);ctx.emit(1,s.mute,1);
  [s.title,s.artist,s.group].forEach((v,i)=>ctx.emit(45,0,i,0,v||'–'));
  ctx.emit(2,0,1,0,station);
  if(s.playing===0||s.playing===1){
    const confirm=pendingPlayback.delete(ctx.device);
    ctx.emit(1,s.playing,0,s.playing,undefined,confirm);
    // Recheck rapid reversals once on the next stable read. Never replay a
    // cached value or repeat a command to the speaker.
    const last=lastPlaybackChange.get(ctx.device);
    if(last?.value!==s.playing){
      const now=performance.now();
      if(last&&now-last.time<2000)pendingPlayback.add(ctx.device);
      lastPlaybackChange.set(ctx.device,{value:s.playing,time:now});
    }
  }
  ctx.online(true);
}
export default {
  id:'sonos',
  discover:devices=>devices.map(device=>({device,profile:15,image:'nodeicon_speaker',attributes:[
    {type:1,name:'Wiedergabe',hih:true,max:1,writable:true},
    {type:2,name:'Lautstärke',hih:true,max:100,unit:'%',writable:true},
    ...['Stumm','Vorheriger Titel','Stopp','Nächster Titel'].map(name=>({type:1,name,max:1,writable:true})),
    ...['Titel','Interpret','Gruppe'].map(name=>({type:45,name,unit:'text',max:1,writable:false})),
    {type:2,name:'Sender',hih:true,instance:1,max:100,unit:'text',writable:false}
  ].map((p,i)=>({...p,aid:20000000+device.id*1000+i+1}))})),
  start:ctx=>poll(ctx,5,refresh),
  async handleCommand(ctx,api=client){
    const {type,instance}=ctx.attribute;
    await api.write(ctx.device.source,ctx.attribute,ctx.value);
    const expected=type===1&&instance===0?ctx.value:type===1&&instance===3&&ctx.value?0:undefined;
    try{await refresh(ctx,api,expected)}catch{ctx.online(false,'Sonos · Befehl angenommen, Rückmeldung fehlt.')}
  }
};
