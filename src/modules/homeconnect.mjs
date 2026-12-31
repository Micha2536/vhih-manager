const base=[
  ['Betriebszustand','BSH.Common.Status.OperationState'],
  ['Tür','BSH.Common.Status.DoorState'],
  ['Programmfortschritt','BSH.Common.Option.ProgramProgress'],
  ['Restlaufzeit','BSH.Common.Option.RemainingProgramTime']
];
const names={
  RemoteControlActive:'Fernsteuerung aktiv',RemoteControlStartAllowed:'Fernstart erlaubt',
  LocalControlActive:'Lokale Bedienung',CurrentCavityTemperature:'Aktuelle Garraumtemperatur',
  SetpointTemperature:'Solltemperatur',PowerState:'Stromversorgung',ChildLock:'Kindersicherung',
  Program:'Programm',ActiveProgram:'Aktives Programm',SelectedProgram:'Gewähltes Programm'
};
export function extraKeys(source,observed){
  const keys=new Set(source.extraKeys||[]);
  for(const key of observed){
    if(keys.size>=995)break;
    if(!base.some(([,k])=>k===key))keys.add(key);
  }
  return [...keys];
}
function attributes(device){
  return base.concat((device.source.extraKeys||[]).map(key=>{
    const tail=key.split('.').pop();
    return [names[tail]||tail.replace(/([a-z])([A-Z])/g,'$1 $2').slice(0,90),key];
  }));
}
const states={Inactive:'Inaktiv',Ready:'Bereit',DelayedStart:'Startvorwahl',Run:'Läuft',Pause:'Pause',
  ActionRequired:'Eingriff erforderlich',Finished:'Fertig',Error:'Fehler',Aborting:'Abbruch',
  Open:'Offen',Closed:'Geschlossen',Locked:'Verriegelt',Unlatched:'Entriegelt'};
function reset(ctx,fields,items=[]){
  // Do not insert an artificial missing reading before a fresh snapshot value.
  const supplied=new Set(items.filter(item=>['number','string','boolean'].includes(typeof item.value)).map(item=>item.key));
  for(let i=0;i<fields.length;i++){
    if(i===2||i===3||supplied.has(fields[i][1]))continue;
    ctx.emit(45,0,i,0,'–');
  }
  ctx.markStale([2,3]);
  ctx.emit(2,0);
  ctx.emit(214,0);
}
const registered=new Map();
export function updateAppliance(id,{items,online,issue,snapshot}){
  const session=registered.get(id);
  if(!session)return;
  const {ctx,missing}=session;
  ctx.trace?.('fromBackend',snapshot?'Status erhalten':'Home Connect · Ereignis');
  function numeric(index,value,available=true){
    if(available)missing.delete(index);else missing.add(index);
    ctx.markStale([...missing]);
    ctx.emit(index===2?2:214,value);
  }
  if(online===false){ctx.online(false,issue);return}
  const fields=attributes(ctx.device);
  if(snapshot){missing.add(2);missing.add(3);reset(ctx,fields,items||[])}
  for(const item of items||[]){
    const i=fields.findIndex(([,key])=>item.key===key);
    if(i<0||item.value==null)continue;
    if(i>=base.length){
      const v=item.value;
      if(!['number','string','boolean'].includes(typeof v))continue;
      const text=typeof v==='boolean'?(v?'Ja':'Nein'):String(v);
      const unit=typeof item.unit==='string'?' '+item.unit:'';
      ctx.emit(45,0,i,0,(text+unit).slice(0,160));
      continue;
    }
    if(i===2||i===3){
      if(!Number.isFinite(item.value)||item.value<0)continue;
      if(i===2&&item.value<=100)numeric(2,item.value);
      if(i===3&&item.value<=2147483647)numeric(3,Math.ceil(item.value/60));
      continue;
    }
    const value=String(item.value).split('.').pop();
    ctx.emit(45,0,i,0,Object.hasOwn(states,value)?states[value]:value.slice(0,60));
    if(i===0&&['Inactive','Ready','Finished'].includes(value)){
      const done=value==='Finished';
      numeric(2,done?100:0,done);
      numeric(3,0,done);
    }
  }
  if(online)ctx.online(true);
}
export default {
  id:'homeconnect',
  discover:devices=>devices.map(device=>({device,profile:0,attributes:attributes(device).map(([name],i)=>({
    name,...(i===2?{type:2,instance:0,max:100,unit:'%'}:
      i===3?{type:214,instance:0,max:35791395,unit:'min'}:
      {type:45,instance:i,max:1,unit:'text'}),aid:20000000+device.id*1000+i+1
  }))})),
  start(ctx){
    const id=ctx.device.source.haId;
    ctx.trace?.('toBackend','Status und Ereignisse anfordern');
    registered.set(id,{ctx,missing:new Set([2,3])});
    reset(ctx,attributes(ctx.device));
    return ()=>registered.delete(id);
  }
};
