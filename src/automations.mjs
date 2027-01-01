import {calendarIndex} from './calendar.mjs';
import {calendarStep} from './calendar-time.mjs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {atomic,read} from './storage.mjs';

const names={1:'Ein/Aus',2:'Dimmen',5:'Temperatur',6:'Solltemperatur',7:'Luftfeuchte',8:'Batterie',11:'Helligkeit',14:'Kontakt',15:'Position',23:'Farbe',25:'Bewegung',40:'Taste',42:'Farbtemperatur',135:'Fahrbefehl',177:'Identifikationsmodus',304:'Impuls'};
const compare={eq:(a,b)=>a===b,ne:(a,b)=>a!==b,gt:(a,b)=>a>b,lt:(a,b)=>a<b,ge:(a,b)=>a>=b,le:(a,b)=>a<=b};
const valid=(ok,message='Ungültiger Ablauf.')=>{if(!ok)throw Error(message)};
const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

const crossing=op=>op==='rise'||op==='fall';
function measurement(value){
  if(Number.isFinite(value))return {number:value,unit:''};
  if(typeof value!=='string')return null;
  const match=value.trim().replace(/°\s+([CF])$/, '°$1').match(/^([+-]?\d+(?:[.,]\d+)?)\s*(°[CF]|%|[a-zA-ZµΩ]+[²³]?)?$/);
  if(!match)return null;
  const number=Number(match[1].replace(',','.'));
  return Number.isFinite(number)?{number,unit:match[2]||''}:null;
}
function channels(model){
  const map=new Map();
  for(const row of model.entries){
    const {node,rid,kind}=row;
    const hue=['light','room','zone'].includes(kind);
    const controls=model.controls.get(node.id);
    // Hue may report extra controls after pairing. Keep the paired node unchanged.
    const extra=hue?Object.keys(controls||{}).map(Number)
      .filter(type=>Number.isInteger(type)&&!node.attributes.some(a=>a.type===type&&!a.instance))
      .map(type=>({type,editable:1,unit:type===42?'ct':type===2?'%':'',actionOnly:true})):[];
    for(const a of [...node.attributes,...extra]){
      // Type 40 mirrors the same press for homee. Keep one key for cycle detection.
      if(kind==='virtual_button'&&a.type===40)continue;
      const impulse=a.type===304&&['virtual_button','echo','audio','roborock'].includes(kind);
      const type=impulse?1:a.type;
      const instance=a.instance||0;
      const target=controls?.[instance?type+':'+instance:type];
      const key=JSON.stringify([rid??row.pins?.[a.id],node.id,a.id,a.type,instance]);
      const text=a.unit==='text';
      const writable=!!(rid&&a.editable&&target&&!text);
      const identify=hue&&type===177&&!instance;
      const momentary=a.type===304||identify||(kind==='sonos'&&type===1&&instance>1);
      const info={key,device:node.name,nodeId:node.id,kind,name:identify?names[177]:a.name||names[a.type]||'Typ '+a.type,
        canToggle:writable&&!momentary&&!a.actionOnly&&(a.type===1||(hue&&type===177&&instance>0))&&target.min===0&&target.max===1,
        canCopy:writable&&!momentary,canSource:!text&&!momentary&&!a.actionOnly,
        actionOnly:!!a.actionOnly,identify,effect:hue&&type===177&&instance>0,
        instance,type:a.type,text,writable,unit:a.unit==='%25'?'%':a.unit==='%C2%B0C'?'°C':a.unit,
        min:impulse?1:target?.min??a.minimum,max:target?.max??a.maximum,step:type===6?0.5:1};
      const online=()=>!row.missing&&node.state===1;
      const value=()=>!online()||row.stale?.has(a.id)||a.current_value==null?null:text?a.data:a.current_value;
      map.set(key,{info,online,value,a:a.actionOnly?node:a,command:{nodeId:node.id,rid,type,instance}});
    }
  }
  return map;
}
function checkValue(info,value){
  valid(info.writable&&Number.isFinite(value)&&value>=info.min&&value<=info.max&&Number.isInteger(value/info.step),
    'Wert für „'+info.device+' · '+info.name+'“ muss zwischen '+info.min+' und '+info.max+' liegen (Schritt '+info.step+').');
  return value;
}
const events=['started','played','triggered'];
const commands={play:'Abspielen',stop:'Stoppen',enable:'Aktivieren',disable:'Deaktivieren'};
function links(rule){
  return [...rule.triggers,...references(rule,true)].filter(s=>s.automation);
}
function normalize(input,map,rules,id,allowRepair=false){
  function link(item,ops){
    valid(ops.includes(item.op),'Automation und Funktion prüfen.');
    if(!rules.some(r=>r.id===item.automation)){
      const saved=rules.find(r=>r.id===id);
      const missingName=saved&&links(saved).find(s=>s.automation===item.automation)?.missingName;
      valid(missingName,'Bitte eine andere vorhandene Automation auswählen.');
      valid(allowRepair&&!input.enabled,'Verknüpfung zu „'+missingName+'“ fehlt. Bitte ersetzen oder entfernen.');
      return {automation:item.automation,op:item.op,missingName};
    }
    valid(item.automation!==id,'Bitte eine andere vorhandene Automation auswählen.');
    return {automation:item.automation,op:item.op};
  }
  valid(input&&typeof input.name==='string'&&input.name.trim()&&input.name.length<=70,'Bitte einen Namen eingeben.');
  valid(typeof input.enabled==='boolean'&&['all','any'].includes(input.match));
  function list(key,min,parse,owner=input){
    const entries=owner[key];
    valid(Array.isArray(entries)&&entries.length>=min&&entries.length<=24,'Auslöser und Aktion sind erforderlich. Maximal 24 Schritte je Bereich.');
    return entries.map(item=>{
      valid(item&&typeof item==='object');
      return parse(item);
    });
  }
  function field(item){
    const info=map.get(item.key)?.info;
    valid(info,'Gerät oder Attribut fehlt. Bitte neu auswählen.');
    return info;
  }
  function check(item,trigger=false){
    if(item.calendar!==undefined){
      valid(typeof item.calendar==='string'&&item.calendar,'Kalenderfilter auswählen.');
      return calendarStep(item,trigger);
    }
    if(item.automation!==undefined)return link(item,trigger?events:['running','idle','enabled','disabled']);
    const {key,op,value}=item,info=field(item);
    valid(!info.actionOnly,'Dieser Kanal kann nur als Aktion verwendet werden.');
    if(trigger&&info.kind==='virtual_button'){
      valid(op==='eq'&&value===1,'Ein virtueller Taster löst beim Drücken aus.');
      return {key,op,value};
    }
    if(trigger&&crossing(op)){
      const holdSeconds=item.holdSeconds===undefined?0:item.holdSeconds;
      valid(Number.isFinite(value),'Numerischen Grenzwert eingeben.');
      valid(Number.isInteger(holdSeconds)&&holdSeconds>=0&&holdSeconds<=86400,'Mindestdauer von 0 bis 86400 Sekunden eingeben.');
      const unit=info.text?item.measureUnit??measurement(map.get(key).value())?.unit:undefined;
      valid(unit===undefined||typeof unit==='string'&&unit.length<=20,'Einheit prüfen.');
      return {key,op,value,holdSeconds,...(unit===undefined?{}:{measureUnit:unit})};
    }
    if(trigger&&op==='changed')return {key,op};
    valid(Object.hasOwn(compare,op)&&(!info.text||['eq','ne'].includes(op)));
    valid(info.text?typeof value==='string'&&value.length<=120&&value.length>0:Number.isFinite(value),'Vergleichswert prüfen.');
    return {key,op,value};
  }
  function trigger(item){
    if(item.manual===true)return {manual:true};
    if(item.time===undefined)return check(item,true);
    valid(typeof item.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(item.time)&&Array.isArray(item.days)&&item.days.length&&
      item.days.every(n=>Number.isInteger(n)&&n>=0&&n<=6),'Uhrzeit und Wochentage prüfen.');
    return {time:item.time,days:[...new Set(item.days)]};
  }
  function action(item,depth){
    if(item.conditions!==undefined)return decision(item,depth+1);

    const {key,value,delay}=item;
    if(delay!==undefined){
      valid(Number.isInteger(delay)&&delay>=1&&delay<=86400,'Wartezeit von 1 bis 86400 Sekunden eingeben.');
      return {delay};
    }
    const seconds=item.delaySeconds===undefined?0:item.delaySeconds;
    valid(Number.isInteger(seconds)&&seconds>=0&&seconds<=86400,'Verzögerung je Aktion von 0 bis 86400 Sekunden eingeben.');
    if(item.automation!==undefined){
      const command=link(item,Object.keys(commands));
      return seconds?{...command,delaySeconds:seconds}:command;
    }
    const info=field(item);
    const result={key};
    if(item.skipOffline===true)result.skipOffline=true;
    if(seconds)result.delaySeconds=seconds;
    if(item.mode==='toggle'){
      valid(info.canToggle,'Umschalten ist nur bei Ein/Aus-Schaltern mit Rückmeldung möglich.');
      return {...result,mode:'toggle'};
    }
    if(item.mode==='copy'){
      const source=map.get(item.sourceKey)?.info;
      valid(info.canCopy&&source?.canSource&&source.key!==key,'Bitte eine andere numerische Wertquelle wählen.');
      return {...result,mode:'copy',sourceKey:source.key};
    }
    valid(item.mode===undefined||item.mode==='fixed');
    return {...result,value:checkValue(info,value)};
  }
  function decision(owner,depth){
    valid(depth<=6,'Maximal sechs weitere Bedingungsebenen möglich.');
    valid(['all','any'].includes(owner.match));
    const conditions=list('conditions',depth?1:0,c=>check(c),owner);
    const steps=key=>list(key,0,item=>action(item,depth),owner).map((step,i)=>{
      const after=owner[key][i].after;
      if(after===undefined)return step;
      valid(Number.isInteger(after)&&after>=1&&after<=i,'Start nur nach einer vorherigen Aktion desselben Zweigs möglich.');
      return {...step,after};
    });
    const yes=steps('then'),no=steps('otherwise');
    valid(conditions.length||!no.length,'„Sonst“ benötigt eine Bedingung.');
    valid(yes.length||no.length,'Mindestens einen Zweig mit einer Aktion oder Bedingung füllen.');
    for(const items of [yes,no])valid(!items.length||items.some(s=>s.key||s.automation||s.conditions),
      'Ein Zweig darf nicht nur Wartezeiten enthalten.');
    return {match:owner.match,conditions,then:yes,otherwise:no};
  }
  const rule={schedule:'parallel',name:input.name.trim(),enabled:input.enabled,triggers:list('triggers',1,trigger),...decision(input,0)};
  if(!input.schedule&&[...rule.then,...rule.otherwise].some(s=>s.delay))migrateSequence(rule);
  return rule;
}

function* references(node,includeChecks){
  if(includeChecks)yield* node.conditions;
  for(const steps of [node.then,node.otherwise])for(const step of steps){
    if(step.conditions)yield* references(step,includeChecks);
    else if(step.key||step.automation){
      yield step;
      if(includeChecks&&step.sourceKey)yield {key:step.sourceKey};
    }
  }
}

// Only fold legacy waits immediately preceding an action. A delay before a
// decision must stay before the measurement, including in nested branches.
function migrateSequence(node){
  for(const steps of [node.then,node.otherwise]){
    for(let i=steps.length-1;i>=0;i--){
      const step=steps[i];
      if(step.conditions)migrateSequence(step);
      while((step.key||step.automation)&&i>0&&steps[i-1].delay&&steps[i-1].delay+(step.delaySeconds||0)<=86400){
        step.delaySeconds=(step.delaySeconds||0)+steps[i-1].delay;
        steps.splice(--i,1);
      }
    }
    steps.forEach((s,i)=>{if(i)s.after=i});
  }
}

export function automations({runtime,monitor,file,now=Date.now}){
  const calendar=calendarIndex(dirname(file)+'/calendar.json');
  const firedFile=file+'.calendar';
  const fired=existsSync(firedFile)?read(firedFile):{};
  calendar.refresh();
  function validate(...args){
    const rule=normalize(...args);
    for(const s of [...rule.triggers,...references(rule,true)])if(s.calendar!==undefined)calendar.get(s);
    return rule;
  }
  let state={revision:0,rules:[]},map=new Map(),index=new Map();
  const previous=new Map(),jobs=new Map(),results=new Map(),last=new Map(),minutes=new Map();
  if(existsSync(file)){
    state=read(file);
    valid(Array.isArray(state.rules)&&Number.isSafeInteger(state.revision));
    for(const rule of state.rules)valid(rule&&Array.isArray(rule.triggers)&&Array.isArray(rule.conditions)&&
      Array.isArray(rule.then)&&Array.isArray(rule.otherwise)&&rule.triggers.every(t=>t&&(t.manual===true||t.calendar||t.automation&&events.includes(t.op)||t.op==='changed'||crossing(t.op)||Object.hasOwn(compare,t.op)||Array.isArray(t.days))));
  }
  for(const rule of state.rules)if(!rule.schedule){
    migrateSequence(rule);
    rule.schedule='parallel';
  }
  function log(rule,message,error=false){
    results.set(rule.id,{time:now(),message,error});
    monitor.record(error?'error':'automation',rule.name+' · '+message);
  }
  // Pending thresholds are not running automations. Each trigger owns its timer.
  const holds=new Map();
  function clearHold(trigger){
    clearTimeout(holds.get(trigger)?.timer);
    holds.delete(trigger);
  }
  function cancel(id){
    for(const [t,h] of holds)if(h.id===id)clearHold(t);
    jobs.get(id)?.abort();
    jobs.delete(id);
  }
  function problem(rule){
    const missing=[...new Set(links(rule).map(s=>s.missingName).filter(Boolean))];
    if(missing.length)return 'Verknüpfung fehlt · „'+missing.join('“, „')+'“ gelöscht. Bitte ersetzen oder entfernen.';
    try{validate(rule,map,state.rules,rule.id);return null}catch(e){return e.message}
  }
  function rebuild(){
    const old=map;
    map=channels(runtime.model);
    index=new Map();
    for(const [key,c] of map){
      if(c.info.actionOnly)continue;
      index.set(c.a.id,key);
      if(old.get(key)?.a!==c.a)previous.set(key,c.value());
    }
    for(const t of holds.keys())if(old.get(t.key)?.a!==map.get(t.key)?.a)clearHold(t);
    for(const k of previous.keys())if(!map.has(k))previous.delete(k);
    for(const rule of state.rules){
      if(jobs.has(rule.id)&&[...references(rule,true),...rule.triggers].some(x=>x.key&&old.get(x.key)?.a!==map.get(x.key)?.a)){
        cancel(rule.id);
        log(rule,'Abgebrochen nach Geräteänderung',true);
      }
    }
  }
  const find=id=>state.rules.find(r=>r.id===id);
  function branch(rule){
    const tests=rule.conditions.map(c=>{
      if(c.calendar)return calendar.check(c,now());
      if(c.automation){
        const target=find(c.automation);
        valid(target,'Verknüpfte Automation fehlt.');
        const running=jobs.has(target.id);
        return {running,idle:!running,enabled:target.enabled,disabled:!target.enabled}[c.op];
      }
      const current=map.get(c.key)?.value();
      valid(current!=null,'Bedingung ohne aktuellen Messwert. Ablauf gestoppt.');
      return compare[c.op](current,c.value);
    });
    return !tests.length||(rule.match==='all'?tests.every(Boolean):tests.some(Boolean))?'then':'otherwise';
  }
  // Preview only. Runtime conditions are evaluated when the step starts.
  function* walk(node,depth=0){
    const path=branch(node);
    if(node.conditions.length){
      yield {decision:'Bedingung '+(depth+1)+' · '+(path==='then'?'Wahr (Dann)':'Falsch (Sonst)')};
    }
    for(const [index,step] of node[path].entries()){
      yield {decision:'Schritt '+(index+1)+(step.after?' nach Schritt '+step.after:' ab Zweigstart')};
      if(step.conditions)yield* walk(step,depth+1);
      else yield step;
    }
  }
  function wait(seconds,signal){
    return new Promise(resolve=>{
      const done=()=>{
        clearTimeout(timer);
        signal.removeEventListener('abort',done);
        resolve();
      };
      const timer=setTimeout(done,seconds*1000);
      signal.addEventListener('abort',done,{once:true});
    });
  }
  // Read only once, after any delay and predecessor, just before sending.
  function actionValue(step,target){
    if(step.mode==='toggle'){
      const current=target.value();
      valid(current===0||current===1,'Umschalten nicht möglich. Aktueller Schaltzustand fehlt.');
      return checkValue(target.info,1-current);
    }
    if(step.mode==='copy'){
      const source=map.get(step.sourceKey);
      const current=source?.value();
      valid(Number.isFinite(current),'Kein aktueller Zahlenwert von „'+(source?.info.device||'Wertquelle')+'“. Ablauf gestoppt.');
      return checkValue(target.info,current);
    }
    return step.value;
  }
  function controlFlow(action,source,chain){
    const target=find(action.automation);
    valid(target,'Verknüpfte Automation fehlt.');
    const reason=commands[action.op]+' durch '+source.name;
    monitor.record('automation',source.name+' → '+target.name+' · '+commands[action.op]);
    if(action.op==='play'){
      valid(!chain.has(target.id),'Rückkopplung beim Abspielen.');
      valid(run(target,reason,'played',chain),target.name+' konnte nicht gestartet werden.');
    }else if(action.op==='stop'){
      if(jobs.has(target.id)){cancel(target.id);log(target,reason)}
    }else if(target.enabled!==(action.op==='enable')){
      request({op:'toggle',id:target.id,revision:state.revision});
    }
  }
  function run(rule,reason,event='triggered',chain=new Set()){
    rule=find(rule.id);
    if(!rule?.enabled||jobs.has(rule.id)||chain.has(rule.id))return false;
    const issue=problem(rule);
    if(issue){log(rule,issue,true);return false}
    const time=now();
    const recent=(last.get(rule.id)||[]).filter(ts=>time-ts<30000);
    if(recent.length>=10)return log(rule,'Zu viele Auslösungen in 30 Sekunden. Ablauf übersprungen.',true);
    chain=new Set(chain).add(rule.id);
    const job=new AbortController();
    job.runId=randomUUID();
    job.tasks=new Set();
    jobs.set(rule.id,job);
    last.set(rule.id,[...recent,time]);
    execute(rule,reason,event,chain,job);
    return true;
  }
  async function execute(rule,reason,event,chain,job){
    try{
      log(rule,reason);
      for(const listener of state.rules){
        if(listener.triggers.some(t=>t.automation===rule.id&&(t.op==='started'||t.op===event)))
          run(listener,'Start von '+rule.name,'triggered',chain);
      }
      if(job.signal.aborted)return;
      let count=0,skipped=0;
      const omitted=Symbol('omitted');
      function skip(label){
        skipped++;
        monitor.record('automation',rule.name+' · '+label+' · übersprungen');
        return omitted;
      }
      function schedule(node,depth,parent=''){
        const path=branch(node);
        if(node.conditions.length)log(rule,'Bedingung '+depth+' · '+(path==='then'?'Wahr (Dann)':'Falsch (Sonst)'));
        const tasks=[];
        for(const [index,action] of node[path].entries()){
          const step=parent+(path==='then'?'Dann':'Sonst')+' '+(index+1);
          if(job.signal.aborted)break;
          const prior=tasks[action.after-1];
          const start=()=>{
            if(job.signal.aborted)return;
            if(action.conditions)return schedule(action,depth+1,step+' → ');
            if(action.automation&&!action.delaySeconds){
              controlFlow(action,rule,chain);
              count++;
              return;
            }
            return perform(action,step);
          };
          // Attach each continuation only to its chosen predecessor.
          try{tasks.push(prior?prior.then(result=>result===omitted?skip(step+' · Vorgänger übersprungen'):start()):start())}
          catch(error){tasks.push(Promise.reject(error));break}
        }
        if(tasks.some(Boolean))return Promise.all(tasks).then(results=>results.includes(omitted)?omitted:undefined);
      }
      async function perform(action,step){
        const seconds=action.delaySeconds||action.delay;
        const task={action:action.automation?{automation:action.automation,op:action.op}:action.key?{key:action.key,value:action.value,mode:action.mode,sourceKey:action.sourceKey}:null};
        job.tasks.add(task);
        try{
          if(seconds){
            task.duration=seconds;
            task.until=now()+seconds*1000;
            task.label=step+' · '+(find(action.automation)?.name||map.get(action.key)?.info.device||'Ablauf');
            log(rule,task.label+' · Wartet '+seconds+' s');
            await wait(seconds,job.signal);
            if(job.signal.aborted||action.delay)return;
            task.until=null;
          }
          if(action.automation)controlFlow(action,rule,chain);
          else{
            const c=map.get(action.key);
            valid(c,step+' · Ziel fehlt. Ablauf gestoppt.');
            const target=step+' · '+c.info.device+' #'+c.info.nodeId+' · '+c.info.name;
            const online=c.online();
            if(!online&&action.skipOffline)return skip(target+' · Ziel nicht erreichbar');
            valid(online,target+' · Ziel nicht erreichbar. Ablauf gestoppt.');
            const value=actionValue(action,c);
            monitor.record('automation',rule.name+' → '+c.info.name,c.info.nodeId,c.info.actionOnly?undefined:c.a.id,value,c.info.type);
            const result=await runtime.control({...c.command,value,sender:'Automation · '+rule.name});
            if(job.signal.aborted)return;
            valid(result?.ok&&result.confirmed!==false,target+' · '+(c.info.kind==='zwave'&&result?.error?
              result.error+' Ablauf gestoppt.':'Befehl fehlgeschlagen oder unbestätigt. Ablauf gestoppt.'));
          }
          count++;
        }finally{job.tasks.delete(task)}
      }
      const pending=schedule(rule,1);
      if(pending)await pending;
      if(!job.signal.aborted){
        const summary=count?'Ausgeführt · '+count+(count===1?' Befehl':' Befehle'):skipped?'Kein Befehl ausgeführt':'Keine Aktion im gewählten Zweig';
        log(rule,summary+(skipped?' · '+skipped+(skipped===1?' Schritt':' Schritte')+' übersprungen':''));
      }
    }catch(e){
      if(!job.signal.aborted){
        const waiting=[...job.tasks].filter(t=>t.until!=null).map(t=>t.label);
        job.abort();
        log(rule,e.message+(waiting.length?' Abgebrochene Timer · '+waiting.join(', '):''),true);
      }
    }
    finally{if(jobs.get(rule.id)===job)jobs.delete(rule.id)}
  }
  // A text channel may be offline when configured. Bind its first actual
  // measurement unit for this trigger without treating it as a crossing.
  const detectedUnits=new WeakMap();
  function beyond(trigger,raw){
    const sample=measurement(raw);
    if(!sample)return null;
    if(trigger.measureUnit===undefined&&!detectedUnits.has(trigger))detectedUnits.set(trigger,sample.unit);
    if(sample.unit!==(trigger.measureUnit??detectedUnits.get(trigger)))return null;
    return trigger.op==='rise'?sample.number>trigger.value:sample.number<trigger.value;
  }
  function threshold(rule,t,before,after){
    const wasBeyond=beyond(t,before);
    if(!beyond(t,after)){
      clearHold(t);
      return false;
    }
    if(wasBeyond!==false||holds.has(t))return false;
    if(!t.holdSeconds)return true;
    const h={id:rule.id,until:now()+t.holdSeconds*1000};
    h.timer=setTimeout(()=>{
      if(holds.get(t)!==h)return;
      holds.delete(t);
      if(find(rule.id)===rule&&beyond(t,map.get(t.key)?.value()))
        run(rule,'Grenzwert seit '+t.holdSeconds+' s '+(t.op==='rise'?'überschritten':'unterschritten'));
    },t.holdSeconds*1000);
    h.timer.unref();
    holds.set(t,h);
    return false;
  }
  function update({node,attribute}){
    if(node){
      for(const [key,c] of map)if(c.info.nodeId===node.id)previous.set(key,c.value());
      for(const t of holds.keys())if(!beyond(t,map.get(t.key)?.value()))clearHold(t);
    }
    if(!attribute)return;
    const key=index.get(attribute.id),c=map.get(key);
    if(!c)return;
    const before=previous.get(key),after=c.value();
    previous.set(key,after);
    if(before===after)return;
    for(const r of state.rules){
      if(!r.enabled||find(r.id)!==r)continue;
      let fire=false;
      for(const t of r.triggers)if(t.key===key){
        if(crossing(t.op)){
          if(threshold(r,t,before,after))fire=true;
        }else if(before!=null&&after!=null&&(t.op==='changed'||
          (compare[t.op](after,t.value)&&!compare[t.op](before,t.value))))fire=true;
      }
      if(fire)run(r,'Geräteänderung');
    }
  }
  function tick(){
    const instant=now(),minute=Math.floor(instant/60000)*60000;
    const stamp=clock.format(instant),[date,time]=stamp.split(' ');
    const day=new Date(date+'T12:00:00Z').getUTCDay();
    try{calendar.refresh()}catch{monitor.record('error','Kalenderdaten nicht lesbar.')}
    for(const r of state.rules){
      if(!r.enabled||minutes.get(r.id)===stamp)continue;
      let reason=r.triggers.some(t=>t.time===time&&t.days.includes(day))?'Zeitplan':null;
      for(const s of r.triggers){
        if(!s.calendar||fired[r.id]===minute)continue;
        try{
          const next=calendar.next(s,minute);
          if(!next||next.ms>instant)continue;
          // Commit before dispatch, including on the first tick after a restart.
          fired[r.id]=minute;
          atomic(firedFile,JSON.stringify(fired));
          reason='Kalender · '+calendar.get(s).name;
          break;
        }catch(e){if(e.code)log(r,'Kalenderstart konnte nicht gespeichert werden.',true)}
      }
      if(!reason)continue;
      minutes.set(r.id,stamp);
      run(r,reason);
    }
  }
  function request(input={}){
    if(['list','save','toggle','check','calendarPreview'].includes(input.op))calendar.refresh();
    if(input.op==='calendarPreview')return {next:calendar.preview(input.step,now())};
    const {op,id,revision}=input;
    if(op==='stop'){
      const job=jobs.get(id);
      valid(job&&job.runId===input.runId,'Dieser Durchgang läuft nicht mehr.');
      cancel(id);
      log(state.rules.find(r=>r.id===id),'Manuell gestoppt');
      return {ok:true};
    }
    if(op==='runs')return {revision:state.revision,rules:state.rules.map(({id,triggers})=>{
      const waiting=triggers.filter(t=>holds.has(t)).map(t=>({trigger:t,remaining:Math.max(0,holds.get(t).until-now())}));
      const job=jobs.get(id);
      const tasks=job?[...job.tasks].map(t=>({action:t.action,duration:t.duration,
        remaining:t.until==null?null:Math.max(0,t.until-now())})):[];
      return {id,waiting,result:results.get(id),run:job?{runId:job.runId,...tasks[0],tasks}:null};
    })};
    if(op==='list')return {...state,calendars:calendar.list(),rules:state.rules.map(r=>({...r,problem:problem(r),running:jobs.has(r.id),result:results.get(r.id)})),
      channels:[...map.values()].map(c=>({...c.info,current:c.value(),measurement:measurement(c.value()),online:c.online()}))};
    valid(revision===state.revision,'Automationen wurden geändert. Bitte neu laden.');
    if(op==='check'){
      const rule=validate(input.rule,map,state.rules,id??input.rule?.id);
      const steps=[...walk(rule)];
      return {message:'Test ohne Ausführung · Momentaufnahme · '+steps.map(s=>{
        if(s.decision)return s.decision;
        if(s.delay)return s.delay+' s warten';
        if(s.automation)return (s.delaySeconds?'Nach '+s.delaySeconds+' s · ':'')+find(s.automation).name+' · '+commands[s.op];
        const c=map.get(s.key);
        const resolved=actionValue(s,c);
        const origin=s.mode==='copy'?map.get(s.sourceKey).info:null;
        const mode=origin?' · Wert von '+origin.device+' · '+origin.name:s.mode==='toggle'?' · Umschalten':'';
        const value=c.info.identify?'Lampe blinken lassen':c.info.type===1||c.info.effect?(resolved?'Ein':'Aus'):c.info.type===304?'Impuls':resolved;
        return (s.delaySeconds?'Nach '+s.delaySeconds+' s · ':'')+c.info.device+' · '+c.info.name+mode+' → '+value+(c.online()?'':s.skipOffline?' (offline · wird übersprungen)':' (offline · stoppt den Ablauf)');
      }).join(' · ')+(steps.some(s=>s.key||s.automation)?'':' → keine Aktion')};
    }
    const rules=state.rules.slice(),i=rules.findIndex(r=>r.id===id);
    valid(i>=0||op==='save'&&id==null&&rules.length<100,'Ablauf fehlt oder Limit erreicht.');
    if(op==='play'){
      valid(rules[i].enabled,'Bitte zuerst aktivieren.');
      valid(run(rules[i],'Manuell abgespielt','played'),'Start nicht möglich. Lauf und Live-Log prüfen.');
      return {ok:true};
    }
    const affected=[];
    const deletedName=rules[i]?.name;
    if(op==='delete'){
      rules.splice(i,1);
      // Persist deletion and disabled dependants together before stopping any jobs.
      for(const [index,rule] of rules.entries()){
        if(!links(rule).some(s=>s.automation===id))continue;
        const copy=structuredClone(rule);
        copy.enabled=false;
        for(const step of links(copy))if(step.automation===id)step.missingName=deletedName;
        rules[index]=copy;
        affected.push(copy);
      }
    }
    else if(op==='toggle'){
      if(!rules[i].enabled)validate(rules[i],map,rules,id);
      rules[i]={...rules[i],enabled:!rules[i].enabled};
    }else{
      valid(op==='save');
      const rule={...validate(input.rule,map,state.rules,id,true),id:id??randomUUID()};
      if(i<0)rules.push(rule);else rules[i]=rule;
    }
    // Device keys are JSON arrays, automation IDs are UUIDs.
    const graph=new Map();
    function edge(from,to){
      if(!graph.has(from))graph.set(from,new Set());
      graph.get(from).add(to);
    }
    for(const r of rules)if(r.enabled){
      for(const t of r.triggers)if(t.key||t.automation)edge(t.key||t.automation,r.id);
      for(const a of references(r,false))if(a.key||a.op==='play')edge(r.id,a.key||a.automation);
    }
    const done=new Set(),pending=new Set();
    function visit(k){
      if(done.has(k))return;
      valid(!pending.has(k),'Rückkopplung zwischen Auslöser und Aktion. Bitte Ablauf ändern.');
      pending.add(k);
      for(const edge of graph.get(k)||[])visit(edge);
      pending.delete(k);done.add(k);
    }
    if(op!=='delete'&&(op!=='toggle'||rules[i].enabled))for(const k of graph.keys())visit(k);
    const next={revision:state.revision+1,rules};
    atomic(file,JSON.stringify(next,null,2));
    state=next;
    cancel(id);results.delete(id);if(op==='delete')last.delete(id);
    for(const rule of affected){
      cancel(rule.id);
      log(rule,'Deaktiviert · Verknüpfung zu „'+deletedName+'“ fehlt',true);
    }
    monitor.record('automation',(i<0?rules.at(-1).name:op==='delete'?deletedName:rules[i].name)+' · '+({save:'Gespeichert',toggle:rules[i]?.enabled?'Aktiviert':'Pausiert',delete:'Gelöscht'})[op]);
    return {ok:true};
  }
  function deviceUsage(){
    const usage=new Map();
    for(const rule of state.rules){
      const roles=new Map();
      function add(item,role){
        const id=map.get(item.key)?.info.nodeId;
        if(id==null)return;
        if(!roles.has(id))roles.set(id,new Set());
        roles.get(id).add(role);
      }
      function visit(node){
        for(const c of node.conditions)add(c,'Bedingung');
        for(const [side,title] of [['then','Dann'],['otherwise','Sonst']]){
          for(const step of node[side]){
            if(step.conditions)visit(step);
            else{
              add(step,'Aktion ('+title+')');
              if(step.sourceKey)add({key:step.sourceKey},'Wertquelle ('+title+')');
            }
          }
        }
      }
      for(const trigger of rule.triggers)add(trigger,'Auslöser');
      visit(rule);
      for(const [id,set] of roles){
        if(!usage.has(id))usage.set(id,[]);
        usage.get(id).push({id:rule.id,name:rule.name,enabled:rule.enabled,roles:[...set]});
      }
    }
    return usage;
  }
  return {request,update,rebuild,tick,deviceUsage};
}
