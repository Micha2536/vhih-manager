import {randomUUID} from 'node:crypto';

export class RobotCommandError extends Error {}
const pending=new Map();
export function robotReply({id,result}){
  pending.get(id)?.(result);
}
function request(nodeId,action,programId){
  return new Promise((resolve,reject)=>{
    if(!process.connected)return reject(Error());
    const id=randomUUID();
    const timeout=setTimeout(()=>finish(),['status','program'].includes(action)?48000:12500);
    function finish(value){
      pending.delete(id);clearTimeout(timeout);
      if(value)resolve(value);else reject(Error());
    }
    pending.set(id,finish);
    process.send({robot:{id,nodeId,action,programId}},err=>{if(err)finish()});
  });
}
const labels={
  idle:'Bereit',sleeping:'Ruhezustand',starting:'Startet',cleaning:'Reinigt',sweeping:'Saugt',
  spot_cleaning:'Punktreinigung',segment_cleaning:'Raumreinigung',zoned_cleaning:'Zonenreinigung',
  mopping:'Wischt',sweep_and_mop:'Saugt und wischt',paused:'Pausiert',returning_home:'Fährt zur Ladestation',
  docking:'Dockt an',charging:'Lädt',charging_complete:'Vollständig geladen',waiting_to_charge:'Wartet auf Ladung',
  emptying_the_bin:'Leert Staubbehälter',washing_the_mop:'Wäscht den Mopp',mapping:'Erstellt Karte',error:'Fehler',
  charging_problem:'Ladefehler',charger_disconnected:'Ladestation getrennt',device_offline:'Offline',
  going_to_target:'Fährt zum Ziel',washing_the_mop_2:'Wäscht den Mopp',going_to_wash_the_mop:'Fährt zur Moppwäsche',
  back_to_dock_washing_duster:'Fährt zur Moppwäsche',robot_status_mopping:'Wischt',
  clean_mop_cleaning:'Reinigt',clean_mop_mopping:'Wischt',segment_mopping:'Wischt Raum',
  segment_clean_mop_cleaning:'Raumreinigung',segment_clean_mop_mopping:'Wischt Raum',
  zoned_mopping:'Wischt Zone',zoned_clean_mop_cleaning:'Zonenreinigung',zoned_clean_mop_mopping:'Wischt Zone',
  manual_mode:'Manuelle Steuerung',updating:'Aktualisierung',locked:'Gesperrt',shutting_down:'Schaltet ab'
};
const fields=[
  {name:'Start / Fortsetzen',type:304,writable:true},
  {name:'Zur Ladestation',type:304,writable:true},
  {name:'Akkustand',type:8,max:100,unit:'%'},
  {name:'Status',type:45,unit:'text'},
  {name:'Fehler',type:45,unit:'text'},
  {name:'Reinigungszeit',type:45,unit:'text'},
  {name:'Gereinigte Fläche',type:45,unit:'text'},
  {name:'Stopp',type:304,writable:true},
  {name:'Pause',type:304,writable:true}
];
export function createRobots(call=request){
  const sessions=new Map();
  return {
    id:'roborock',
    refresh:id=>sessions.get(id)?.(),
    discover:devices=>devices.map(device=>({
      device,profile:43,image:'nodeicon_remote',
      attributes:[
        ...fields.map((f,i)=>({max:1,...f,aid:20000000+device.id*1000+i+1})),
        ...(device.programs||[]).flatMap((p,i)=>p.enabled?
          [{name:p.name,aid:p.id,type:304,instance:4+i,max:1,writable:true}]:[])
      ]
    })),
    start(ctx){
      const id=ctx.device.id;
      let timer,closed=false,version=0,failures=0;
      function schedule(ms){
        clearTimeout(timer);
        if(!closed)timer=setTimeout(refresh,ms);
      }
      async function refresh(){
        const seq=++version;
        try{
          ctx.trace?.('toBackend','Status abfragen');
          const s=await call(id,'status');
          ctx.trace?.('fromBackend','Status erhalten');
          if(closed||seq!==version)return;
          if(!s.state||typeof s.cleaning!=='boolean')throw Error();
          const battery=Number.isFinite(s.battery)&&s.battery>=0&&s.battery<=100;
          ctx.markStale(battery?[]:[2]);
          if(battery)ctx.emit(8,s.battery);
          const active=Number(s.cleaning);
          ctx.emit(45,active,0,active,labels[s.state]||s.state.replaceAll('_',' '));
          ctx.emit(45,0,1,0,s.fault?.replaceAll('_',' ')||'Kein Fehler');
          ctx.emit(45,0,2,0,s.minutes==null?'–':Math.ceil(s.minutes)+' min');
          ctx.emit(45,0,3,0,s.area==null?'–':s.area.toLocaleString('de-DE')+' m²');
          ctx.online(true);failures=0;
          schedule(s.cleaning||s.state==='returning_home'?15000:45000);
        }catch{
          if(closed||seq!==version)return;
          ctx.online(false,'Roborock · Keine Antwort. Roboter und Kontoverbindung prüfen.');
          schedule(Math.min(300000,15000*2**Math.min(failures++,5)));
        }
      }
      sessions.set(id,()=>{version++;schedule(1500)});
      refresh();
      return ()=>{closed=true;clearTimeout(timer);sessions.delete(id)};
    },
    async handleCommand(ctx){
      const {instance}=ctx.attribute,id=ctx.device.id;
      if(!ctx.value)return;
      const action=['start','dock','stop','pause'][instance]||'program';
      ctx.emit(304,1,instance);
      try{
        const result=await call(id,action,action==='program'?ctx.attribute.id:undefined);
        if(result?.rejected)throw new RobotCommandError('Roborock · '+ctx.attribute.name+' · '+result.rejected);
        ctx.issue(null);
      }catch(e){
        ctx.issue(e instanceof RobotCommandError?e.message:'Auftrag nicht bestätigt. Roboterstatus, Räume und aktive Karte prüfen.');
        throw e;
      }finally{
        ctx.emit(304,0,instance,0,undefined,true);
        sessions.get(id)?.();
      }
    }
  };
}
export default createRobots();
