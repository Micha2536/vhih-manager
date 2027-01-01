import {createHash} from 'node:crypto';

export function echoDevices(remote){
  const found=new Map();
  for(const d of Object.values(remote.serialNumbers||{})){
    if(!d.serialNumber||!d.accountName||!['ECHO','KNIGHT','ROOK','WHA','ECHO_SHOW','ECHO_DOT'].includes(d.deviceFamily))continue;
    const uid=createHash('sha256').update(d.deviceType+':'+d.serialNumber).digest('hex');
    found.set(uid,{uid,name:d.accountName,model:d.deviceFamily==='WHA'?'Echo-Gruppe':'Amazon Echo',online:d.online!==false,serial:d.serialNumber});
  }
  return found;
}
function call(client,method,...args){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('timeout')),9000);
    client[method](...args,(err,data)=>{
      clearTimeout(timer);
      if(err)reject(err);else resolve(data);
    });
  });
}
export function echoClient(remote){
  let levels;
  async function level(serial){
    // Share only concurrent reads across speakers, never a completed pre-command value.
    if(!levels){
      const read=call(remote,'getAllDeviceVolumes').catch(()=>null);
      levels=read;
      read.then(()=>{if(levels===read)levels=null});
    }
    const result=await levels;
    const item=result?.volumes?.find(v=>v.dsn===serial&&!v.error);
    return item?.speakerVolume;
  }
  return async({uid,op,value,volume,text,announcement})=>{
    if(op==='refresh'){
      await call(remote,'initDeviceState');
      levels=null;
    }
    const devices=echoDevices(remote);
    if(op==='refresh'||op==='list')return {devices:[...devices.values()].map(({serial,...entry})=>entry)};
    const target=devices.get(uid);
    if(!target)throw Error('missing');
    const {serial}=target;
    if(op==='speech'){
      if(!text?.trim()||text.length>400||!Number.isInteger(volume)||volume<1||volume>100)throw Error('input');
      const command=announcement?'announcement':'speak';
      // A stale device list should not prevent speech after the Echo comes back online.
      levels=null;
      const original=await level(serial)??(await call(remote,'getPlayerInfo',serial).catch(()=>null))?.playerInfo?.volume?.volume;
      if(!Number.isInteger(original)||original<0||original>100)throw Error('volume');
      if(volume===original)await call(remote,'sendSequenceCommand',serial,command,text);
      else await call(remote,'sendMultiSequenceCommand',serial,[
        {command:'volume',value:volume},{command,value:text},{command:'volume',value:original}
      ]);
      levels=null;
      return {accepted:true};
    }
    if(op==='station'){
      if(!value?.name)throw Error('missing');
      if(value.guide)await call(remote,'setTunein',serial,value.guide);
      else await call(remote,'sendSequenceCommand',serial,'textCommand','Spiele '+value.name+' auf TuneIn');
      return {accepted:true};
    }
    if(op==='stop'||op==='pause'){
      if(op==='stop')await call(remote,'sendSequenceCommand',serial,'deviceStop',null);
      else await call(remote,'sendCommand',serial,'pause',null);
      return {accepted:true};
    }
    if(op==='volume'||op==='play'){
      if(!Number.isInteger(value)||value<0||value>(op==='volume'?100:1))throw Error('input');
      await call(remote,'sendCommand',serial,op==='volume'?'volume':'play',value);
      levels=null;
      return {accepted:true};
    }
    if(op!=='state')throw Error('input');
    const [v,info]=await Promise.all([level(serial),call(remote,'getPlayerInfo',serial).catch(()=>null)]);
    const player=info?.playerInfo;
    if(!player&&!Number.isInteger(v))throw Error('offline');
    const playing=player?.state==='PLAYING'?1:
      ['PAUSED','STOPPED','IDLE','FINISHED'].includes(player?.state)?0:undefined;
    const deviceVolume=Number.isInteger(v)&&v>=0&&v<=100?v:undefined;
    const raw=player?.volume?.volume;
    const playerVolume=Number.isInteger(raw)&&raw>=0&&raw<=100?raw:undefined;
    // A stopped player can still report the volume of an earlier stream.
    return {volume:deviceVolume??(playing===1?playerVolume:undefined),deviceVolume,playerVolume,playing,
      title:player?.infoText?.title?.slice(0,200)};
  };
}
