import {AudioError} from './audio.mjs';

export function normalizeEcho(source,previous){
  const uid=previous?.uid??source?.uid;
  if(!/^[a-f0-9]{64}$/.test(uid||''))throw Error('Echo auswählen.');
  const rows=source?.stations??previous?.stations??[];
  if(!Array.isArray(rows)||rows.length>25)throw Error('Maximal 25 Radiosender pro Echo.');
  const used=new Set();
  let next=previous?.next??3;
  const stations=rows.map(s=>{
    const name=typeof s?.name==='string'?s.name.trim():'',guide=String(s?.guide||'').trim();
    if(!name||name.length>80||/[<>\x00-\x1f]/.test(name)||guide&&!/^s\d{1,12}$/.test(guide))
      throw Error('Sendername und optionale TuneIn-ID prüfen.');
    const slot=s.slot??next++;
    if(used.has(slot)||slot>990||s.slot!=null&&!previous?.stations.some(x=>x.slot===slot))throw Error('Ungültiger Sendertaster.');
    used.add(slot);
    return {name,guide,slot};
  });
  return {uid,stations,next};
}
let sequence=0;
const pending=new Map();
export function echoReply({id,error,data}){pending.get(id)?.(error,data)}
function request(device,op,value,slot){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timeout=setTimeout(()=>done('Keine Antwort von Amazon.'),12000);
    function done(error,data){
      clearTimeout(timeout);pending.delete(id);
      if(error)reject(new AudioError(error));else resolve(data);
    }
    pending.set(id,done);
    if(!process.connected)return done('Echo-Dienst nicht verbunden.');
    process.send({echo:{id,nodeId:device.id,uid:device.source.uid,op,value,slot}},err=>{if(err)done('Echo nicht erreichbar.')});
  });
}

export function echoProvider(send=request){
  const updates=new Map();
  return {
    id:'echo',
    discover:devices=>devices.map(device=>{
      const base=20000000+device.id*1000;
      const button=(name,instance)=>({aid:base+3+instance,name,type:304,instance,max:1,writable:true});
      return {device,profile:15,image:'nodeicon_speaker',attributes:[
        {aid:base+1,name:'Wiedergabe',type:1,max:1,writable:true},
        {aid:base+2,name:'Lautstärke',type:2,max:100,unit:'%25',writable:true},
        {aid:base+3,name:'Sender / Titel',type:2,instance:1,max:100,unit:'text'},
        button('Pause',1),button('Stopp',2),...device.source.stations.map(s=>button(s.name,s.slot))
      ]};
    }),
    start(ctx){
      let timer,closed=false,generation=0;
      const {device}=ctx;
      // Amazon can acknowledge a command before its player and volume APIs catch up.
      const expected=new Map();
      let volume,previousVolume,stopUntil=0,stoppedLevel;
      function rememberVolume(value){
        if(value!==volume){
          previousVolume=volume;
          volume=value;
        }
      }
      function reconcile(type,value){
        const goal=expected.get(type);
        if(value==null){
          if(goal&&Date.now()>=goal.until)expected.delete(type);
          return false;
        }
        if(goal){
          if(value!==goal.value&&Date.now()<goal.until)return false;
          expected.delete(type);
        }
        if(type===2)rememberVolume(value);
        ctx.emit(type,value,0,value,undefined,!!goal);
        return true;
      }
      function next(){
        const remaining=Math.min(...[...expected.values()].map(g=>g.until-Date.now()));
        schedule(expected.size?Math.max(500,Math.min(4000,remaining)):30000);
      }
      function schedule(ms){
        if(closed)return;
        const token=++generation;
        clearTimeout(timer);
        timer=setTimeout(()=>ctx.enqueue(async()=>{
          if(closed||token!==generation)return;
          try{
            const info=await send(device,'state');
            if(closed||token!==generation)return;
            ctx.online(true);
            const synced=reconcile(1,info.playing);
            // Some Echos switch to a different idle volume on Stop. Remember
            // that specific reading until playback or a new volume change.
            const stopping=Date.now()<stopUntil;
            if(stoppedLevel!=null&&info.playing===1&&synced){
              // The first PLAYING sample can still carry the idle volume.
              if(info.volume===stoppedLevel||info.volume==null)
                expected.set(2,{value:volume,until:Date.now()+15000});
              stoppedLevel=undefined;
            }else if(stoppedLevel!=null&&info.volume!=null&&info.volume!==stoppedLevel){
              stoppedLevel=undefined;
              stopUntil=0;
            }
            if(stopUntil>Date.now()&&synced&&info.playing===0&&volume!=null&&info.volume!=null&&info.volume!==volume){
              stoppedLevel=info.volume;
              stopUntil=0;
              expected.delete(2);
            }
            const rollback=Date.now()<stopUntil&&volume!=null&&info.volume!==volume&&
              (info.playing!==1||info.volume===previousVolume);
            if(stopping||expected.has(2)||stoppedLevel!=null&&expected.has(1)){
              const percent=n=>n==null?'–':n+' %';
              ctx.trace?.('fromBackend','Lautsprecher '+percent(info.deviceVolume)+
                ' · Player '+percent(info.playerVolume)+(stoppedLevel!=null?' · Stoppwert ignoriert, Wiedergabe '+percent(volume):
                  rollback?' · behalte '+percent(volume)+' bis zur Nachprüfung':''));
            }
            if(rollback)expected.set(2,{value:volume,until:stopUntil});
            else if(stoppedLevel==null)reconcile(2,info.volume);
            if(synced&&(info.title!=null||info.playing===0))ctx.emit(2,0,1,0,info.playing?info.title||'':'');
          }catch(e){
            if(closed||token!==generation)return;
            for(const [type,goal] of expected)if(Date.now()>=goal.until)expected.delete(type);
            if(!expected.size)ctx.online(false,e.message);
          }
          next();
        }).catch(()=>{if(token===generation)schedule(4000)}),ms);
        timer.unref();
      }
      updates.set(device,(type,value)=>{
        if(type){
          const until=Date.now()+15000;
          if(type===2)stoppedLevel=undefined;
          if(type===2)rememberVolume(value);
          stopUntil=type===1&&value===0?until:0;
          expected.set(type,{value,until});
        }
        schedule(2000);
      });
      schedule(0);
      return ()=>{closed=true;clearTimeout(timer);updates.delete(device)};
    },
    async handleCommand(ctx){
      const {device,attribute:a,value}=ctx;
      const impulse=a.type===304;
      if(impulse&&!value)return;
      if(impulse)ctx.emit(304,1,a.instance);
      try{
        const slot=impulse?a.instance:null;
        const op=impulse?(slot===1?'pause':slot===2?'stop':'station'):a.type===2?'volume':value?'play':'stop';
        await send(device,op,value,slot);
        const type=op==='volume'?2:1;
        const desired=type===2?value:Number(['station','play'].includes(op));
        updates.get(device)?.(type,desired);
        ctx.emit(type,desired,0,desired,undefined,true);
        ctx.issue(null);
      }catch(e){updates.get(device)?.();ctx.issue(e.message);throw e}
      finally{
        if(impulse)ctx.emit(304,0,a.instance,0,undefined,true);
      }
    }
  };
}
