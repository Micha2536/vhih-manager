// Central Scene notifications are transient. Never derive presses from interview values.
export const isHeatit=node=>node.manufacturerId===564&&node.productType===3&&node.productId===268;
export function sceneNumber(v){
  if(v.commandClass!==91||v.property!=='scene'||!/^\d{1,3}$/.test(String(v.propertyKey)))return;
  const n=Number(v.propertyKey);
  if(n>=1&&n<=255)return n;
}
export function addScenes(points,values,heatit){
  const scenes=values.filter(sceneNumber).sort((a,b)=>(a.endpoint??0)-(b.endpoint??0)||sceneNumber(a)-sceneNumber(b));
  const seen=new Set();
  for(const v of scenes){
    const number=sceneNumber(v),endpoint=v.endpoint??0;
    const tag=endpoint+':'+number;
    if(seen.has(tag))continue;
    seen.add(tag);
    const instance=seen.size-1;
    const scene='Szene '+String(number).padStart(3,'0')+(endpoint?' · Kanal '+endpoint:'');
    const id={commandClass:91,endpoint,property:'scene',propertyKey:v.propertyKey};
    function add(type,label,min,max,initial){
      points.push({id,scene,instance,type,name:scene+' · '+label,min,max,initial,unit:''});
    }
    const supports=n=>heatit||v.metadata?.states?.[n]!=null||v.states?.some?.(s=>s.value===n);
    add(40,'Tastendruck',1,2,2);
    if(supports(3))add(171,'Doppelklick',0,1,0);
    if(supports(2))add(310,'Gehalten',0,1,0);
  }
}

export function addIndicators(points){
  if(points.some(p=>p.led))return;
  for(let led=1;led<=6;led++){
    const id={commandClass:135,endpoint:0,property:66+led,propertyKey:2};
    points.push({id,target:id,led,name:'LED '+led+' · Statusanzeige',type:1,
      instance:points.filter(p=>p.type===1).length,max:1,unit:'',writable:true});
  }
}

// Existing Heatit imports stored only the switch/dimmer slots. Append so their IDs stay stable.
export function upgradeScenes(config){
  for(const d of config.devices||[]){
    if(d.module!=='zwave'||d.source?.fingerprint?.join('/')!=='564/3/268')continue;
    const s=d.source;
    if(s.points.some(p=>p.scene)){addIndicators(s.points);continue}
    addScenes(s.points,Array.from({length:6},(_,i)=>({commandClass:91,property:'scene',propertyKey:String(i+1).padStart(3,'0')})),true);
    addIndicators(s.points);
    s.profile=24;
  }
}

const active=new WeakMap();
export function clearScenes(ctx){
  const timers=active.get(ctx);
  if(!timers)return;
  for(const {timer,field} of timers.values()){
    clearTimeout(timer);
    ctx.emit(field.type,field.initial,field.instance);
  }
  active.delete(ctx);
}
export function notifyScene(ctx,args){
  const number=sceneNumber(args);
  if(!number)return;
  const code=args.newValueRaw??args.valueRaw??args.newValue??args.value;
  const action=['KeyPressed','KeyReleased','KeyHeldDown','KeyPressed2x'];
  const n=Number.isInteger(code)?code:action.indexOf(code);
  if(n<0||n>3)return;
  const type=[40,310,310,171][n];
  const field=ctx.device.source.points.find(p=>p.scene&&p.type===type&&
    p.id.endpoint===(args.endpoint??0)&&sceneNumber(p.id)===number);
  if(!field)return;
  const {instance,scene}=field;
  const timers=active.get(ctx)??new Map();
  active.set(ctx,timers);
  const old=timers.get(instance);
  if(n===1&&old?.field.type!==310)return;
  if(old)clearTimeout(old.timer);
  function release(){
    timers.delete(instance);
    ctx.emit(type,field.initial,instance);
  }
  if(n===1)release();
  else{
    // A held key repeats while down. Only a fresh press should start another automation.
    const refresh=n===2&&old?.field.type===310;
    if(old&&!refresh)ctx.emit(old.field.type,old.field.initial,instance);
    const timer=setTimeout(release,n===2?65000:300);
    timer.unref();
    timers.set(instance,{field,timer});
    if(refresh)return;
    ctx.emit(type,1,instance);
  }
  const label=['Kurz gedrückt','Losgelassen','Gehalten','Doppelt gedrückt'][n];
  ctx.scene?.(instance,label);
  ctx.trace?.('fromBackend',scene+' · '+label);
  return true;
}
