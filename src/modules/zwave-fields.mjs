import {addIndicators,addScenes,isHeatit,sceneNumber} from './zwave-scenes.mjs';
// Persist the value ID, never the order or the current value from the interview.
export function valueId(v){
  const {commandClass,property,propertyKey}=v;
  return {commandClass,endpoint:v.endpoint??0,property,...(propertyKey!=null?{propertyKey}:{})};
}
export const key=v=>JSON.stringify(valueId(v));
const unique=values=>values.filter(v=>v.endpoint||!values.some(x=>x.endpoint&&x.commandClass===v.commandClass&&
  x.property===v.property&&x.propertyKey===v.propertyKey));
export function describe(node,homeId){
  const values=(node.values||[]).filter(v=>!v.metadata?.secret&&(sceneNumber(v)||v.metadata?.readable!==false))
    .sort((a,b)=>(a.endpoint??0)-(b.endpoint??0)||key(a).localeCompare(key(b)));
  const points=[];
  function add(v,type,name,max,unit='',more={}){
    const id=valueId(v);
    const instance=points.filter(p=>p.type===type).length;
    points.push({id,type,name:name+(id.endpoint?' · Kanal '+id.endpoint:''),max,unit,instance,...more});
  }
  const relays=unique(values.filter(v=>[37,38].includes(v.commandClass)&&v.property==='currentValue'));
  const targets=(node.values||[]).filter(v=>!v.metadata?.secret&&v.property==='targetValue'&&v.metadata?.writeable===true);
  const actuators=relays.filter(v=>{
    const cls=node.endpoints?.find(e=>e.index===(v.endpoint??0))?.deviceClass||node.deviceClass;
    // Some motors, valves and sirens also expose switch commands.
    if(cls?.generic?.key&&!(cls.generic?.key===16&&[0,1,2,3,4].includes(cls.specific?.key))&&
      !(cls.generic?.key===17&&[0,1,2,4].includes(cls.specific?.key)))return false;
    return targets.some(t=>t.commandClass===v.commandClass&&(t.endpoint??0)===(v.endpoint??0));
  });
  for(const v of actuators){
    const dim=v.commandClass===38;
    if(!dim&&actuators.some(x=>x.commandClass===38&&(x.endpoint??0)===(v.endpoint??0)))continue;
    const target={...valueId(v),property:'targetValue'};
    add(v,1,'Schalter',1,'',{writable:true,target});
    if(dim)add(v,2,'Dimmstufe',100,'%',{writable:true,target});
  }
  for(const v of unique(values)){
    const {commandClass:cc,property:p,metadata:m={}}=v;
    const unit=m.unit||'';
    const label=[p,v.propertyKey,v.propertyName,v.propertyKeyName,m.label].join(' ');
    if(cc===128&&p==='level')add(v,8,'Batterie',100,'%');
    if(cc===49){
      if(['°C','°F'].includes(unit)&&/temperature/i.test(label))add(v,5,'Temperatur',150,'°C',{min:-100,step:0.01,fahr:unit==='°F'});
      if(unit==='%'&&/humidity/i.test(label))add(v,7,'Luftfeuchte',100,'%',{step:0.01});
      if(/^(lx|lux)$/i.test(unit))add(v,11,'Beleuchtungsstärke',1000000,'lx');
    }
    if(cc===50&&p==='value'){
      if(unit==='W')add(v,267,'Leistung',1000000,'W',{step:0.01});
      if(['Wh','kWh'].includes(unit))add(v,4,'Energie',1e12,'Wh',{step:0.01,factor:unit==='kWh'?1000:1});
    }
    if(cc===48||cc===113){
      if(/motion|bewegung/i.test(label))add(v,25,'Bewegung',1);
      else if(/door.window|window.door|door state|fenster/i.test(label))add(v,14,'Kontakt',1);
    }
  }
  addScenes(points,values,isHeatit(node));
  if(isHeatit(node))addIndicators(points);
  const has=t=>points.some(p=>p.type===t);
  const profile=has(40)?24:has(2)?15:points.filter(p=>p.type===1).length>1?18:has(1)?(has(267)||has(4)?13:16):
    has(14)?2000:has(25)?4011:has(5)?(has(7)?3001:3009):has(7)?3010:has(4)||has(267)?32:0;
  const name=String(node.name||'').trim().slice(0,60)||String(node.label||'Z-Wave').slice(0,46)+' #'+node.nodeId;
  const fingerprint=['manufacturerId','productType','productId'].map(k=>node[k]??null);
  return {nodeId:node.nodeId,homeId,name,model:String(node.label||'').slice(0,80),fingerprint,profile,points};
}
export function reading(p,value){
  if(typeof value==='boolean')value=Number(value);
  if(!Number.isFinite(value))return;
  if(p.type===1)return p.id.commandClass===38?(value>=0&&value<=99?Number(value>0):undefined):value;
  if(p.type===2)return value<=99?Math.round(value*100/99):undefined;
  if(p.type===14&&p.id.commandClass===113)return [0,23].includes(value)?0:value===22?1:undefined;
  if(p.type===25&&p.id.commandClass===113)return value===0?0:[7,8].includes(value)?1:undefined;
  if(p.fahr)return Math.round((value-32)*500/9)/100;
  return value*(p.factor||1);
}
