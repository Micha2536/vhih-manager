import {combine} from './modules/index.mjs';
import {matchingProfiles} from '../web/bosch-profiles.js';

const clean=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\x00-\x1f]/.test(value);
const fail=()=>{throw Error('Ungültige vHiH-Zuordnung. Bitte Attribute und Kanäle erneut prüfen.')};
function channel(device,a,i){
  const p=device?.source?.points?.[i];
  switch(device?.module){
    case 'homeconnect':return [device.source.extraKeys?.[i-4]||a.name];
    case 'mqtt':return [p.topic+(p.path?' · '+p.path:''),p.command];
    case 'modbus':return [p.bank+' · Register '+p.address];
    case 'bosch':return [a.name+' · '+p.service+'.'+p.key];
    case 'zwave':{
      const k=p.id,base='Endpoint '+k.endpoint+' · CC '+k.commandClass+' · ';
      const read=base+k.property+(k.propertyKey!=null?' / '+k.propertyKey:'');
      return [read,p.led?'LED '+p.led+' · '+read:base+'targetValue'];
    }
    default:{
      const label={1:'Ein/Aus',2:'Dimmen',5:'Temperatur',8:'Batterie',11:'Helligkeit',23:'Farbe',25:'Bewegung',40:'Taste',42:'Farbtemperatur'};
      return [a.name||(label[a.type]||'Typ '+a.type)+' · Instanz '+a.instance];
    }
  }
}

// Home Connect supplies the appliance type as the last word of the model.
function kitchen(device){
  return device?.module==='homeconnect'&&/(?:^|\s)(Oven|Dishwasher)$/i.test(device.source.model?.trim()||'');
}

function robotStatus(a,device){
  return device?.module==='roborock'&&a.type===45&&a.instance===0;
}

function output(a,device){
  if(robotStatus(a,device))return {type:2,unit:'text'};
  if(kitchen(device)&&a.type===2)return {type:3,unit:'%'};
  if(device?.module==='motionblinds'&&a.type===195){
    const type=device.source.voltageType??45;
    return {type,unit:type===45?'text':'V'};
  }
  return {type:a.type,unit:a.unit==='%25'?'%':a.unit==='%C2%B0C'?'°C':a.unit??''};
}

function heatitTest(device,node){
  if(device?.module!=='zwave'||device.source.fingerprint?.join('/')!=='564/3/268')return;
  const points=device.source.points,fields=[];
  for(const led of [false,true]){
    for(let n=1;n<=4;n++){
      const i=points.findIndex(p=>led?p.led===n:p.scene&&p.type===40&&p.id.endpoint===0&&Number(p.id.propertyKey)===n);
      const a=node.attributes[i];
      if(!a||led&&!a.editable)return;
      fields.push({id:a.id,name:(led?'LED ':'Taste ')+n,read:a.id,write:led?a.id:null,
        editable:led?1:0,type:led?9:40,unit:''});
    }
  }
  return {profile:26,name:node.name,image:'nodeicon_remote',fields};
}

export function preview({node,hihFields,rid},device){
  const fields=node.attributes.map((a,i)=>{
    const [read,write]=channel(device,a,i);
    return {output:output(a,device),id:a.id,name:a.name||read,type:a.type,instance:a.instance,unit:a.unit,min:a.minimum,max:a.maximum,
      read,write:a.editable?write||read:null,selected:!hihFields||hihFields.has(a.id)};
  });
  const suggested=matchingProfiles(fields.map(f=>f.type)).map(p=>p.id);
  if(device?.module==='homeconnect'){
    const model=device.source.model?.split(' ').pop();
    const profile=kitchen(device)?2000:new Map([['Washer',6000],['Dryer',6001]]).get(model);
    if(profile)suggested.unshift(profile);
  }
  return {heatitTest:heatitTest(device,node),id:node.id,rid,name:node.name,profile:kitchen(device)?2000:node.profile,image:node.image||'default',fields,suggested};
}

// IDs and instances belong to the virtual slot. Only its values come from the selected input.
export function validateExpert(node,input){
  if(!clean(input?.name,60)||!Number.isInteger(input.profile)||input.profile<0||input.profile>65535||
    typeof input.image!=='string'||!/^(default|nodeicon_[a-zA-Z0-9_]{1,60})$/.test(input.image)||
    !Array.isArray(input.fields)||!input.fields.length||input.fields.length>node.attributes.length)fail();
  const byId=new Map(node.attributes.map(a=>[a.id,a])),used=new Set();
  const fields=input.fields.map(f=>{
    const slot=byId.get(f?.id);
    const matches=a=>a&&a.type===slot.type&&a.unit===slot.unit&&a.minimum===slot.minimum&&a.maximum===slot.maximum;
    if(!slot||used.has(f.id)||!clean(f.name,100)||!byId.has(f.read))fail();
    const target=byId.get(f.write);
    if(f.write!==null&&(!matches(target)||!target.editable))fail();
    used.add(f.id);
    const value={id:f.id,name:f.name.trim(),read:f.read,write:f.write};
    if(f.type!==undefined){
      if(!Number.isInteger(f.type)||f.type<1||f.type>65535)fail();
      value.type=f.type;
    }
    if(f.unit!==undefined){
      if(typeof f.unit!=='string'||f.unit.length>24||/[\x00-\x1f\x7f]/.test(f.unit))fail();
      value.unit=f.unit.trim();
    }
    if(f.editable!==undefined){
      if(f.editable!==(f.write===null?0:1))fail();
      value.editable=f.editable;
    }
    return value;
  });
  return {name:input.name.trim(),image:input.image,profile:input.profile,fields};
}

// Share the same defaults between the editor and the HiH projection.
// The original numeric channels remain unchanged for the panel and MQTT.
function robotPlan(device,node){
  const fields=node.attributes.map(a=>({
    id:a.id,name:a.name,read:a.id,write:a.editable?a.id:null,editable:a.editable,...output(a,device)
  }));
  return {name:node.name,profile:node.profile,image:node.image,fields};
}

function kitchenPlan(device,node){
  const fields=node.attributes.slice(0,4).map(a=>({
    id:a.id,name:a.name,read:a.id,write:null,editable:0,...output(a,device)
  }));
  return {name:node.name,profile:2000,image:'default',fields};
}

// Up to 7.23 all four appliance channels were text. Upgrade only old defaults.
// Previously interchangeable text sources can no longer cross numeric boundaries.
function restoredPlan(device,node){
  const plan=device?.expert;
  if(!plan||device.module!=='homeconnect'||plan.kitchenVersion===1)return plan;
  if(kitchen(device)&&plan.profile===6002){
    const defaults=kitchenPlan(device,node);
    const ids=new Set(defaults.fields.map(f=>f.id));
    return {...defaults,name:plan.name,fields:[...defaults.fields,...plan.fields.filter(f=>!ids.has(f.id))]};
  }
  if(plan.numericTimers&&(!kitchen(device)||![0,2000].includes(plan.profile)))return plan;
  const attributes=new Map(node.attributes.map(a=>[a.id,a]));
  return {...plan,profile:kitchen(device)&&plan.profile===0?2000:plan.profile,fields:plan.fields.map(field=>{
    const a=attributes.get(field.id),source=attributes.get(field.read);
    if(!a||!source)return field;
    const f={...field};
    if(a.type!==source.type)f.read=f.id;
    if(a.type!==45){
      if(f.type===45)f.type=a.type;
      if(f.unit==='text')f.unit=a.unit;
      if(kitchen(device)&&a.type===2&&f.type===2&&[0,2000].includes(plan.profile))f.type=3;
      if(a.type===214&&f.name==='Restzeit')f.name=a.name;
    }
    return f;
  })};
}

export function configureExperts(config,next,input,hue){
  const direct=input.action==='expert';
  const devices=next.devices||[];
  const previous=new Map(config.devices?.map(d=>[d.id,d]));
  const changed=devices.filter(d=>{
    if(direct||input.action==='edit')return d.id===input.id;
    // A VELUX scan can also promote a previously registered motor to a window.
    const old=previous.get(d.id);
    return !old||(d.module==='velux'&&!old.source.window&&d.source.window);
  });
  const entries=hue?[{rid:hue.rid,node:{...hue,attributes:hue.attrs.map(a=>({...a,minimum:a.min,maximum:a.max}))}}]:
    combine(null,{devices:changed},()=>{},{}).model.entries;
  if(!entries.length)fail();
  const plans=input.experts;
  if(plans!==undefined&&(!Array.isArray(plans)||plans.length!==entries.length))fail();
  const cards=[];
  for(const entry of entries){
    const {node,rid}=entry;
    const d=hue?null:changed.find(x=>x.id===node.id);
    const saved=hue?next.hueExperts?.[node.id]:restoredPlan(d,node);
    const existing=hue?(saved?.rid===rid?saved.plan:null):saved;
    if(input.preview===true){
      cards.push({...preview(entry,d),existing,extraKeys:d?.source?.extraKeys});
      continue;
    }
    if(!plans){
      if(direct)fail();
      if(existing)validateExpert(node,existing);
      continue;
    }
    const item=plans.find(p=>p?.id===node.id&&p.rid===rid);
    if(!item)fail();
    if(d?.module==='homeconnect'&&item.plan){
      const keys=d.source.extraKeys||[];
      if(!Array.isArray(item.extraKeys)||item.extraKeys.some((key,i)=>keys[i]!==key))
        throw Error('Hausgerätequellen haben sich geändert. Vorschau erneut öffnen.');
    }
    const plan=item.plan===null?null:validateExpert(node,item.plan);
    if(plan?.profile===26&&d?.module==='enocean'&&d.source.kind==='ft55')plan.ft55ProfileExplicit=true;
    if(plan&&d?.module==='homeconnect'){
      plan.numericTimers=true;
      if(kitchen(d))plan.kitchenVersion=1;
    }
    if(hue){
      next.hueExperts={...next.hueExperts};
      if(plan)next.hueExperts[node.id]={rid,plan};else delete next.hueExperts[node.id];
    }else if(plan)d.expert=plan;
    else delete d.expert;
  }
  return cards;
}

export function createProjection(entries,config){
  const plans=new Map(),commands=new Map();
  for(const {node,rid,hihFields} of entries){
    const device=config.devices?.find(d=>d.id===node.id);
    const hue=config.hueExperts?.[node.id];
    const plan=device?(restoredPlan(device,node)??(device.module==='roborock'?robotPlan(device,node):kitchen(device)?kitchenPlan(device,node):null)):
      hue?.rid===rid?hue?.plan:null;
    if(!plan){
      for(const a of node.attributes)if(a.editable&&(!hihFields||hihFields.has(a.id)))commands.set(a.id,a.id);
      continue;
    }
    const fields=validateExpert(node,plan).fields;
    if(device?.module==='roborock'){
      const status=node.attributes.find(a=>robotStatus(a,device));
      fields.sort((a,b)=>Number(b.id===status?.id)-Number(a.id===status?.id));
    }
    const attrs=new Map(node.attributes.map(a=>[a.id,a]));
    // Reserve original instances before assigning collisions to retyped slots.
    const used=new Set(),formats=new Map();
    const slots=fields.map(f=>{
      const a=attrs.get(f.id),base=output(a,device);
      return {f,a,base,type:f.type??base.type,unit:f.unit??base.unit};
    });
    slots.sort((x,y)=>Number(x.type!==x.base.type)-Number(y.type!==y.base.type));
    // Number LED instances independently of the six physical switch channels.
    const test=plan.profile===26&&fields.length===8&&heatitTest(device,node);
    const compact=test&&test.fields.every(t=>fields.some(f=>f.id===t.id&&
      (t.write===null?f.type===40:[1,9].includes(f.type))));
    for(const {f,a,type,unit} of slots){
      let instance=compact?test.fields.findIndex(t=>t.id===f.id)%4:a.instance??0;
      while(used.has(type+':'+instance))instance++;
      used.add(type+':'+instance);
      formats.set(f.id,{type,instance,unit:unit==='%'||unit==='°C'?encodeURIComponent(unit):unit});
    }
    // A measurement must never expand the command range of a writable slot.
    function textOnly(f){
      if(f.write===null)return false;
      const source=attrs.get(f.read),target=attrs.get(f.write);
      return source.minimum!==target.minimum||source.maximum!==target.maximum;
    }
    function project(f,a){
      if(textOnly(f)){
        const target=attrs.get(f.write);
        const unit=a.unit==='%25'?'%':a.unit==='%C2%B0C'?'°C':a.unit;
        const data=a.unit==='text'?a.data:(a.current_value==null?'–':[a.current_value,unit].filter(v=>v!==''&&v!=null).join(' '));
        return {...target,...formats.get(f.id),id:f.id,name:f.name,unit:'text',data:data||'–',
          editable:1,last_value:target.last_value??0,last_changed:a.last_changed};
      }
      const result={...a,...formats.get(f.id),id:f.id,name:f.name,editable:f.write===null?0:1,last_value:a.last_value??0};
      if(robotStatus(a,device)&&result.type===2&&result.unit==='text'){
        result.maximum=100;
        if(!result.data)result.data='–';
      }
      if(device?.module==='motionblinds'&&a.type===195&&result.unit==='text'){
        const v=a.current_value;
        result.data=Number.isFinite(v)&&v>0?v.toFixed(2).replace('.',',')+' V':'–';
      }
      return result;
    }
    for(const f of fields)if(f.write!==null)commands.set(f.id,f.write);
    plans.set(node.id,{
      summary:{name:plan.name,profile:plan.profile,ids:fields.map(f=>f.id)},
      inventory:n=>({...n,name:plan.name,image:plan.image,profile:plan.profile,attributes:fields.map(f=>project(f,attrs.get(f.read)))}),
      events:a=>fields.filter(f=>f.read===a.id||(textOnly(f)&&f.write===a.id))
        .map(f=>project(f,f.read===a.id?a:attrs.get(f.read)))
    });
  }
  return {plans,commands};
}
