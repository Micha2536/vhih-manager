import Attribute from '../../attribute.mjs';

const labels={candle:'Kerzenlicht',fire:'Kaminfeuer',prism:'Prisma',sparkle:'Funkeln',opal:'Opal',glisten:'Glitzern',
  underwater:'Unter Wasser',cosmos:'Kosmos',sunbeam:'Sonnenstrahlen',enchant:'Verzauberung'};
const supported=list=>Array.isArray(list)?list.filter(e=>typeof e==='string'&&/^[a-z][a-z0-9_]{0,63}$/.test(e)&&e!=='unknown'):[];
export function effectId(id,instance){
  // The original Hue numbering leaves four slots after identification.
  return instance<=4?id*10+5+instance:50000000+id*1000+instance;
}
export function attachEffects(row,item){
  const legacy=supported(item.effects?.effect_values);
  const modern=supported(item.effects_v2?.action?.effect_values??item.effects_v2?.status?.effect_values);
  const names=[...new Set([...legacy,...modern])].filter(e=>e!=='no_effect');
  const {node}=row;
  const old=node.attributes.filter(a=>a.type===177&&a.instance>0);
  if(!old.length&&!names.length)return;
  // Keep the reservation even when firmware temporarily drops an effect.
  const slots=row.effectSlots??=[];
  for(const a of old)slots[a.instance-1]=a.data;
  node.attributes=node.attributes.filter(a=>!old.includes(a));
  for(const name of names){
    if(!slots.includes(name)&&slots.length<999)slots.push(name);
  }
  row.effectSlots=slots;
  for(const [i,name] of slots.entries()){
    if(!names.includes(name))continue;
    const instance=i+1;
    const a=old.find(x=>x.instance===instance)??new Attribute(effectId(node.id,instance),node.id,instance,0,1,0,0,0,'',1,1,177,name);
    a.name=Object.hasOwn(labels,name)?labels[name]:name.replaceAll('_',' ');
    node.attributes.push(a);
  }
  row.effectsV2=modern.filter(e=>!legacy.includes(e));
}
export function effectBody(row,a,value){
  if(row.kind!=='light'||!a||a.type!==177||!a.instance||row.effectSlots?.[a.instance-1]!==a.data)
    throw Error('Hue-Effekt nicht verfügbar');
  const effect=value?a.data:'no_effect';
  const modern=row.effectsV2?.includes(a.data);
  return {...(value?{on:{on:true}}:{}),...(modern?{effects_v2:{action:{effect}}}:{effects:{effect}})};
}
