'use strict';
(()=>{
const root=document.getElementById('automations');
const titles={triggers:'Wenn',conditions:'Bedingungen',then:'Dann',otherwise:'Sonst'};
const modules={virtual_button:'Virtueller Taster',echo:'Amazon Echo',enocean:'EnOcean',demo_default:'Testlicht',light:'Hue',room:'Hue-Raum',device:'Hue-Sensor',zone:'Hue-Zone',bosch:'Bosch',audio:'Audio',zwave:'Z-Wave',mqtt:'MQTT',homeconnect:'Home Connect'};
const days=['Mo','Di','Mi','Do','Fr','Sa','So'];
const labels={171:['Inaktiv','Doppelklick'],310:['Losgelassen','Gehalten'],33:['Schwach','Mäßig','Gut','Sehr gut'],10:['Geschlossen','Offen','Gekippt'],40:[,'Gedrückt','Losgelassen'],1:['Aus','Ein'],14:['Geschlossen','Offen'],25:['Keine Bewegung','Bewegung'],135:['Öffnen','Schließen','Stopp','Öffnet','Schließt']};
const crossing=op=>op==='rise'||op==='fall';
const operators={changed:'ändert sich',rise:'steigt über',fall:'fällt unter',eq:'ist gleich',ne:'ist ungleich',gt:'größer als',ge:'mindestens',lt:'kleiner als',le:'höchstens'};
let data,draft,fields,busy=false,sequence=0;
function el(tag,text,cls){
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
function box(cls,...children){const n=el('div',null,cls);n.append(...children);return n}
function button(title,fn,cls){
  const b=el('button',title,cls);
  b.type='button';b.onclick=fn;
  return b;
}
function label(title,input){
  const l=el('label',title);l.append(input);return l;
}
function select(items,current,change){
  const s=el('select');
  for(const [id,title] of items)s.add(new Option(title,id));
  s.value=String(current);
  s.onchange=()=>change(s.value);
  return s;
}
function input(type,value,change){
  const i=el('input');i.type=type;i.value=value??'';
  i.oninput=()=>change(type==='number'?(i.value===''?null:i.valueAsNumber):i.value);
  return i;
}
async function api(body){
  const res=await fetch('/api/automations',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'});
  const json=await res.json();
  if(!res.ok)throw Error(json.error||'Anfrage fehlgeschlagen');
  return json;
}
function message(text,error=false){
  const n=root.querySelector('.flowMessage');
  if(n){n.textContent=text;n.classList.toggle('bad',error)}
}
function notice(){
  const n=el('div','','flowMessage');n.setAttribute('role','status');return n;
}
function suggestedName(){
  const names=new Set(data.rules.map(r=>r.name.trim().toLowerCase()));
  let name='Neue Automation';
  for(let n=2;names.has(name.toLowerCase());n++)name='Neue Automation '+n;
  return name;
}
let requestedId,requestedScene;
async function load(){
  const token=++sequence;
  if(!data)root.replaceChildren(box('card','Geräte und Abläufe laden …'));
  try{
    const result=await api({op:'list'});
    if(token!==sequence||draft)return;
    data=result;fields=new Map(data.channels.map(c=>[c.key,c]));
    if(requestedScene){
      const {nodeId,type,instance}=requestedScene;
      requestedScene=null;
      const channel=data.channels.find(c=>c.kind==='zwave'&&c.nodeId===nodeId&&c.type===type&&c.instance===instance);
      if(!channel){list();message('Diese Szene ist nicht mehr verfügbar.',true);return}
      edit(null,{key:channel.key,op:'eq',value:1});
      root.scrollIntoView({block:'start'});
      return;
    }
    const id=requestedId;
    requestedId=null;
    const target=id&&data.rules.find(r=>r.id===id);
    if(target){
      edit(target);
      root.scrollIntoView({block:'start'});
    }else{
      list();
      if(id)message('Die ausgewählte Automation ist nicht mehr vorhanden.',true);
    }
  }catch(e){
    if(token===sequence)root.replaceChildren(box('card flowBar',e.message,button('Erneut versuchen',load)));
  }
}
async function commit(op,id,rule){
  if(busy)return;
  busy=true;
  const panel=root.querySelector('fieldset');
  if(panel)panel.disabled=true;
  try{
    if(rule&&!rule.name.trim())rule={...rule,name:suggestedName()};
    const result=await api({op,id,rule,revision:data.revision});
    if(op==='check')message(result.message);
    else{draft=null;await load()}
  }catch(e){message(e.message,true)}
  finally{busy=false;if(panel)panel.disabled=false}
}
function display(c,n){
  if(n==null)return 'Kein aktueller Wert';
  if(c.kind==='virtual_button')return n?'Gedrückt':'Losgelassen';
  if(c.effect)return n?'Ein':'Aus';
  return labels[c.type]?.[n]??(String(n)+(c.unit&&c.unit!=='text'?' '+c.unit:''));
}
function duration(seconds){
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function delayEditor(step,hold=false){
  const property=hold?'holdSeconds':'delaySeconds';
  const seconds=step[property]??0;
  let unit=seconds&&seconds%3600===0?3600:seconds&&seconds%60===0?60:1;
  const amount=input('number',seconds/unit,v=>{step[property]=v===null?null:v*unit});
  amount.min=0;amount.max=86400/unit;amount.step=1;
  const units=select([[1,'Sekunden'],[60,'Minuten'],[3600,'Stunden']],unit,v=>{
    unit=Number(v);
    amount.max=86400/unit;
    step[property]=amount.value===''?null:amount.valueAsNumber*unit;
  });
  const hint=el('small');
  const explain=()=>{
    hint.textContent=!amount.value||!amount.validity.valid?'Bitte 0 bis '+amount.max+' eingeben':
      hold?(step[property]?'Der Wert muss durchgehend '+duration(step[property])+' jenseits der Grenze bleiben.':'Sofort beim Grenzübertritt auslösen.'):
      step[property]?'Wartet '+duration(step[property])+' vor diesem Befehl':step.after?'Direkt nach Schritt '+step.after:'Sofort bei Zweigstart';
  };
  amount.addEventListener('input',explain);
  units.addEventListener('change',explain);
  explain();
  return box('flowDelay',label(hold?'Für mindestens':'Verzögerung',amount),label('Einheit',units),hint);
}
let pollToken=0,pollTimer;
const monitors=new Map();
function watchRun(r,badge,note,play){
  const timers=box('flowTimers'),pending=box('flowPending');
  const stop=button('Stopp',async()=>{
    const runId=stop.dataset.run;
    stop.disabled=true;
    try{
      await api({op:'stop',id:r.id,runId});
      refreshRuns();
    }catch(e){message(e.message,true)}
    finally{stop.disabled=false}
  },'danger');
  stop.title='Nur diesen Durchgang beenden';
  const panel=box('flowRun',timers,stop);
  panel.hidden=true;
  monitors.set(r.id,({run,result,waiting=[]})=>{
    pending.replaceChildren(...waiting.map(w=>el('div',summary(w.trigger)+' · Noch '+duration(Math.ceil(w.remaining/1000)))));
    panel.hidden=!run;
    if(play)play.disabled=!!run||!r.enabled||!!r.problem;
    if(badge)badge.textContent=r.problem?(broken(r)?'Deaktiviert':'Prüfen'):run?'Läuft':r.enabled?'Aktiv':'Pausiert';
    if(note&&result&&!r.problem){
      note.textContent=new Date(result.time).toLocaleString('de-DE')+' · '+result.message;
      note.classList.toggle('bad',!!result.error);
    }
    if(!run)return;
    stop.dataset.run=run.runId;
    timers.replaceChildren();
    for(const task of run.tasks||[run]){
      const target=el('span',task.action?summary(task.action):'Wartezeit');
      const timer=el('strong',task.remaining==null?'In Ausführung':'Noch '+duration(Math.ceil(task.remaining/1000)),'flowClock');
      const info=box('flowRunInfo',target,timer);
      if(task.remaining!=null){
        const bar=el('progress');
        bar.max=task.duration*1000;bar.value=task.remaining;
        info.append(bar);
      }
      timers.append(info);
    }
  });
  return box('flowWatch',pending,panel);
}
async function refreshRuns(){
  clearTimeout(pollTimer);
  const token=++pollToken;
  if(!monitors.size||root.hidden||document.hidden)return;
  try{
    const reply=await api({op:'runs'});
    if(token!==pollToken)return;
    if(reply.revision!==data.revision&&!draft&&!busy)return load();
    for(const row of reply.rules)monitors.get(row.id)?.(row);
  }catch{
    if(token===pollToken)for(const timer of root.querySelectorAll('.flowClock'))timer.textContent='Verbindung prüfen';
  }finally{
    if(token===pollToken)pollTimer=setTimeout(refreshRuns,1000);
  }
}
document.addEventListener('visibilitychange',refreshRuns);
const flowOps={
  triggers:{started:'Wird gestartet',played:'Wird abgespielt',triggered:'Wird automatisch ausgelöst'},
  conditions:{running:'Läuft gerade',idle:'Läuft nicht',enabled:'Ist aktiviert',disabled:'Ist deaktiviert'},
  actions:{play:'Abspielen',stop:'Stoppen',enable:'Aktivieren',disable:'Deaktivieren'}
};
function flowLinks(node){
  const steps=[...(node.triggers||[]),...node.conditions];
  for(const s of [...node.then,...node.otherwise]){
    if(s.conditions)steps.push(...flowLinks(s));
    else steps.push(s);
  }
  return steps.filter(s=>s.automation);
}
const broken=node=>flowLinks(node).some(s=>s.missingName);
function removeRule(rule){
  const names=data.rules.filter(r=>flowLinks(r).some(s=>s.automation===rule.id)).map(r=>'• '+r.name);
  let question='„'+rule.name+'“ dauerhaft löschen?';
  if(names.length)question+='\n\nDiese Automationen werden gestoppt und deaktiviert. Die fehlenden Verknüpfungen bleiben markiert.\n\n'+names.join('\n');
  if(confirm(question))commit('delete',rule.id);
}
const calendarChecks={active:'Ist gerade aktiv',today:'Findet heute statt',tomorrow:'Findet morgen statt',yesterday:'Fand gestern statt',starts:'Beginnt innerhalb von',ends:'Endet innerhalb von'};
const dateLabels=['Am Vortag','Am Termintag','Am Folgetag'];
function calendarLabel(s){
  const name=data.calendars.find(f=>f.id===s.calendar)?.name||'Filter fehlt';
  const timing=s.op==='day'?dateLabels[s.day+1]+' um '+s.at:
    calendarChecks[s.op]?(s.negate?'Nicht · ':'')+calendarChecks[s.op]+(s.window?' '+s.window+' Min.':''):
    (s.offset?Math.abs(s.offset)+' Min. '+(s.offset<0?'vor ':'nach '):'Bei ')+(s.op==='start'?'Terminbeginn':'Terminende');
  return name+' · '+timing;
}
function initialCalendar(f,trigger){
  if(!trigger)return {calendar:f.id,op:'today',negate:false};
  return f.allDay?{calendar:f.id,op:'day',day:0,at:'08:00'}:{calendar:f.id,op:'start',offset:0};
}
function calendarEditor(row,s,trigger){
  const options=data.calendars.map(f=>[f.id,f.name+' · '+f.feed]);
  if(!options.some(([id])=>id===s.calendar))options.unshift([s.calendar,'Filter fehlt · ersetzen']);
  const reset=step=>{for(const key of Object.keys(s))delete s[key];Object.assign(s,step);render()};
  row.append(label('Ereignisfilter',select(options,s.calendar,id=>{
    const f=data.calendars.find(x=>x.id===id);
    if(f)reset(initialCalendar(f,trigger));
  })));
  const note=el('small');
  let timer,token=0;
  function preview(){
    if(!trigger)return;
    const seq=++token;
    clearTimeout(timer);
    note.textContent='Nächste Auslösung wird berechnet …';
    timer=setTimeout(async()=>{
      if(!note.isConnected)return;
      try{
        const {next}=await api({op:'calendarPreview',step:s});
        if(seq===token)note.textContent=next?'Nächste Auslösung · '+new Date(next.ms).toLocaleString('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'})+' Uhr · '+next.title:'Kein weiterer Treffer im Kalenderzeitraum.';
      }catch(e){if(seq===token)note.textContent=e.message}
    },180);
  }
  function offset(key,sign){
    const value=Math.abs(s[key]||0);
    let factor=value&&value%1440===0?1440:value&&value%60===0?60:1;
    const set=()=>{s[key]=Number.isFinite(amount.valueAsNumber)?sign*amount.valueAsNumber*factor:null;preview()};
    const amount=input('number',value/factor,set);
    amount.min=1;amount.step=1;
    const unit=select([[1,'Minuten'],[60,'Stunden'],[1440,'Tage']],factor,v=>{factor=Number(v);set()});
    row.append(label('Abstand',amount),label('Einheit',unit));
  }
  if(trigger){
    const choice=s.op==='day'?'day':s.op+Math.sign(s.offset);
    const times=[['start0','Bei Terminbeginn'],['start-1','Vor Terminbeginn'],['start1','Nach Terminbeginn'],['end0','Bei Terminende'],['end-1','Vor Terminende'],['end1','Nach Terminende'],['day','Feste Uhrzeit · Berlin']];
    row.append(label('Zeitpunkt',select(times,choice,v=>{
      if(v==='day')return reset({calendar:s.calendar,op:'day',day:0,at:'08:00'});
      const op=v.startsWith('start')?'start':'end';
      reset({calendar:s.calendar,op,offset:Number(v.slice(op.length))*(Math.abs(s.offset)||30)});
    })));
    if(s.op==='day')row.append(label('Tag',select(dateLabels.map((t,i)=>[i-1,t]),s.day,v=>{s.day=Number(v);preview()})),
      label('Uhrzeit',input('time',s.at,v=>{s.at=v;preview()})));
    else if(s.offset)offset('offset',Math.sign(s.offset));
    row.append(note);preview();
  }else{
    row.append(label('Bedingung',select(Object.entries(calendarChecks),s.op,v=>reset({calendar:s.calendar,op:v,negate:s.negate,...(['starts','ends'].includes(v)?{window:60}:{})}))),
      label('Prüfung',select([['false','Trifft zu'],['true','Trifft nicht zu']],s.negate,v=>s.negate=v==='true')));
    if(['starts','ends'].includes(s.op))offset('window',1);
  }
}
function summary(step){
  if(step.calendar)return calendarLabel(step);
  if(step.manual)return '▶ Abspielbutton';
  if(step.automation!==undefined){
    const target=data.rules.find(r=>r.id===step.automation);
    const op=flowOps.triggers[step.op]||flowOps.conditions[step.op]||flowOps.actions[step.op];
    return (step.delaySeconds?'Nach '+duration(step.delaySeconds)+' · ':'')+(target?.name||(step.missingName?'Fehlt · '+step.missingName:'Automation wählen'))+' · '+op;
  }
  if(step.conditions)return 'Wenn '+step.conditions.map(summary).join(step.match==='all'?' und ':' oder ')+
    ' (wahr · '+step.then.length+' / falsch · '+step.otherwise.length+')';
  if(step.time)return step.time+' Uhr';
  if(step.delay)return step.delay+' s warten';
  const c=fields.get(step.key);
  if(c?.identify&&step.op===undefined)return (step.delaySeconds?'Nach '+duration(step.delaySeconds)+' · ':'')+c.device+' · Lampe blinken lassen';
  if(c?.kind==='virtual_button'&&(!step.op||step.op==='eq'))return (step.delaySeconds?'Nach '+duration(step.delaySeconds)+' · ':'')+c.device+(step.op===undefined?' · Taster drücken':step.value?' · gedrückt':' · losgelassen');
  if(!c)return step.key?'Gerät fehlt':'Gerät wählen';
  if(crossing(step.op)){
    const unit=c.text?step.measureUnit??c.measurement?.unit:c.unit;
    return c.device+' · '+c.name+' '+operators[step.op]+' '+step.value+(unit?' '+unit:'')+
      (step.holdSeconds?' · mindestens '+duration(step.holdSeconds):'');
  }
  if(step.mode==='toggle'||step.mode==='copy'){
    const source=fields.get(step.sourceKey);
    const operation=step.mode==='toggle'?'Umschalten':source?'Wert von '+source.device+' · '+source.name:'Wertquelle fehlt';
    return (step.delaySeconds?'Nach '+duration(step.delaySeconds)+' · ':'')+c.device+' · '+c.name+' → '+operation;
  }
  return (step.delaySeconds?'Nach '+duration(step.delaySeconds)+' · ':'')+c.device+' · '+c.name+' '+(operators[step.op]||'→')+(step.op==='changed'?'':' '+display(c,step.value));
}
function timing(step,i){
  return (i+1)+' · '+(step.after?'Nach Schritt '+step.after:'Ab Zweigstart')+' · '+summary(step)+(step.skipOffline?' · Offline überspringen':'');
}
function startEditor(items,s,i){
  const options=[['','Gleichzeitig ab Zweigstart']];
  items.slice(0,i).forEach((prev,j)=>options.push([j+1,'Nach Abschluss von '+(j+1)+' · '+summary(prev)]));
  const picker=select(options,s.after||'',value=>{
    if(value)s.after=Number(value);else delete s.after;
    render();
  });
  const control=label('Startzeitpunkt',picker);
  control.className='flowStart';
  return control;
}
function list(){
  monitors.clear();
  const active=data.rules.filter(r=>r.enabled&&!r.problem).length;
  root.replaceChildren(box('card flowBar',box('',el('h2','Meine Abläufe'),el('small',active+' aktiv · '+data.rules.length+' insgesamt · lokal auf dem Manager')),
    box('flowTools',button('Aktualisieren',load),button('＋ Automation',()=>edit(),'primary'))),notice());
  if(!data.rules.length){
    const sample=box('flowExample');
    for(const [name,value] of [['Wenn','Fenster öffnet'],['Und','Heizung über 18 °C'],['Dann','Sollwert auf 16 °C']])
      sample.append(box('flowChip',el('b',name),value));
    root.append(box('card flowEmpty',el('h3','Dein erster Ablauf'),el('p','Verbinde Geräte aus verschiedenen Modulen. Beispiel für eine Heizungsregelung'),sample,
      button('Ablauf erstellen',()=>edit(),'primary')));
  }
  for(const r of data.rules){
    const status=r.problem?(broken(r)?'Deaktiviert':'Prüfen'):r.running?'Läuft':r.enabled?'Aktiv':'Pausiert';
    const play=button('▶ Abspielen',()=>commit('play',r.id),'primary');
    play.disabled=r.running||!r.enabled||!!r.problem;
    play.title='Ablauf jetzt mit seinen Bedingungen starten';
    const toggle=button(r.enabled?'Pausieren':'Aktivieren',()=>commit('toggle',r.id));
    toggle.disabled=broken(r);
    const line=box('flowBar',box('flowTools',el('span',status,'flowBadge '+(r.enabled&&!r.problem?'on':'')),el('h3',r.name)),
      box('flowTools',play,toggle,button('Bearbeiten',()=>edit(r)),
        button('Löschen',()=>removeRule(r),'danger')));
    const path=box('flowSummary');
    for(const [key,name] of Object.entries(titles))if(r[key].length)
      path.append(box('flowChip',el('b',name),r[key].map(['then','otherwise'].includes(key)?timing:summary).join(key==='triggers'||key==='conditions'&&r.match==='any'?' oder ':' · ')));
    const note=r.problem||(r.result?new Date(r.result.time).toLocaleString('de-DE')+' · '+r.result.message:'Noch kein Lauf seit dem letzten Start');
    const detail=el('small',note,r.problem||r.result?.error?'bad':'');
    const more=el('details',null,'flowMore');
    more.append(el('summary','Ablauf anzeigen'),path);
    root.append(box('card flowRule'+(broken(r)?' flowBroken':''),line,watchRun(r,line.querySelector('.flowBadge'),detail,play),detail,more));
  }
  refreshRuns();
}
let trail=[];
function navigate(path){
  trail=path;render();
  root.scrollIntoView({block:'start'});
}
function edit(rule,trigger={}){
  trail=[];
  ++sequence;
  draft=rule?structuredClone(rule):{schedule:'parallel',name:'',enabled:false,match:'all',triggers:[trigger],conditions:[],then:[{}],otherwise:[]};
  render();
}
function render(){
  monitors.clear();
  const form=el('fieldset');
  form.oninput=()=>message('');
  const name=input('text',draft.name,v=>draft.name=v);
  name.maxLength=70;name.placeholder=suggestedName();
  const enabled=select([['false','Pausiert'],['true','Aktiv']],draft.enabled,v=>draft.enabled=v==='true');
  form.append(box('card flowHeader',label('Name der Automation',name),label('Betrieb',enabled)));
  if(broken(draft)){
    enabled.disabled=true;
    form.append(el('p','Deaktiviert · Markierte Verknüpfungen ersetzen oder entfernen. Danach kannst du die Automation wieder aktivieren.','flowWarning'));
  }
  if(draft.id)form.append(watchRun(draft));
  const current=trail.at(-1)?.step??draft;
  const canvas=box('flowCanvas');
  if(!trail.length)canvas.append(block('triggers',current));
  else{
    const crumbs=box('flowTools flowCrumbs',button('Gesamtablauf',()=>navigate([])));
    trail.forEach(({title},i)=>crumbs.append(el('span','→'),i===trail.length-1?el('b',title):
      button(title,()=>navigate(trail.slice(0,i+1)))));
    form.append(crumbs);
  }
  canvas.append(block('conditions',current));
  const branches=box('flowBranches',block('then',current));
  if(current.conditions.length)branches.append(block('otherwise',current));
  canvas.append(branches);
  const back=trail.length?button('← Eine Ebene zurück',()=>navigate(trail.slice(0,-1))):
    button('Zurück',()=>{if(confirm('Editor schließen und ungespeicherte Änderungen verwerfen?')){draft=null;load()}});
  const save=button(trail.length?'Gesamten Ablauf speichern':'Speichern',()=>commit('save',draft.id,draft),'primary');
  form.append(canvas,box('card flowFooter',notice(),box('flowBar',back,box('flowTools',button('Test ohne Schalten',()=>commit('check',draft.id,draft)),save))));
  root.replaceChildren(form);
  refreshRuns();
}
function virtualPicker(actions,appendStep){
  const panel=box('flowStep flowButtonSetup');
  const existing=data.channels.filter(c=>c.kind==='virtual_button'&&c.writable&&c.online);
  const title=el('strong',actions?'Virtuellen Taster drücken':'Bei Tastendruck starten');
  const chooser=select([['','Neuen Taster anlegen'],...existing.map(c=>[c.key,c.device+' · #'+c.nodeId])],'',sync);
  const prefix=actions?'Impuls · ':'Start · ';
  const name=input('text',(prefix+(draft.name.trim()||suggestedName())).slice(0,60),()=>{});
  name.maxLength=60;
  const mode=config.output.mode;
  const routes=mode==='parallel'?[['hih','homee in homee'],['local','Nur lokal']]:
    mode==='hih'?[['hih','homee in homee']]:[['local','Nur lokal']];
  const route=select(routes,routes[0][0],()=>{});
  const create=box('flowValues',label('Gerätename',name),label('Übertragungsweg',route));
  const note=el('small','Der Taster wird sofort als eigenes Gerät gespeichert und bleibt beim Verwerfen der Automation erhalten.'+
    (routes[0][0]==='local'?' Für homee zuerst unter „Anbindung“ vHiH aktivieren.':''));
  const error=el('small','','bad');
  error.setAttribute('role','alert');
  const apply=button('',async()=>{
    if(busy)return;
    const use=c=>appendStep(actions?{key:c.key,value:1}:{key:c.key,op:'eq',value:1});
    if(chooser.value)return use(fields.get(chooser.value));
    if(!name.value.trim()){error.textContent='Bitte einen Gerätenamen eingeben.';name.focus();return}
    const form=root.querySelector('fieldset');
    busy=true;form.disabled=true;
    let id;
    try{
      id=await window.createAutomationButton(name.value.trim(),route.value);
      const result=await api({op:'list'});
      const channel=result.channels.find(c=>c.kind==='virtual_button'&&c.nodeId===id);
      if(!channel)throw Error('Gerät noch nicht verfügbar.');
      // Preserve the draft revision so concurrent edits still cause a conflict.
      data.channels=result.channels;
      fields=new Map(data.channels.map(c=>[c.key,c]));
      use(channel);
    }catch(e){
      error.textContent=id?'Taster #'+id+' ist angelegt. Bitte die Automationen neu öffnen und den vorhandenen Taster wählen.':e.message;
    }finally{busy=false;form.disabled=false}
  },'primary');
  function sync(){
    create.hidden=note.hidden=!!chooser.value;
    apply.textContent=chooser.value?'Taster übernehmen':'Anlegen und übernehmen';
    error.textContent='';
  }
  panel.append(title,el('small',actions?'Sendet einen Impuls und meldet „Gedrückt“ an homee.':'Ein Druck in homee oder im Manager startet die aktive Automation.'));
  if(existing.length)panel.append(label('Virtueller Taster',chooser));
  panel.append(create,note,error,box('flowTools',apply,button('Abbrechen',()=>panel.remove())));
  sync();
  return panel;
}
function block(key,owner){
  const items=owner[key],actions=key==='then'||key==='otherwise';
  const chapter=box('flowBlock '+key);
  const title=actions&&owner.conditions.length?(key==='then'?'Wahr · Dann':'Falsch · Sonst'):titles[key];
  const head=box('flowBar',el('h3',title));
  if(key==='conditions'&&items.length)head.append(select([['all','Alle erfüllen'],['any','Mindestens eine']],owner.match,v=>owner.match=v));
  else head.append(el('small',({triggers:'Ein Auslöser genügt',conditions:'Optional',then:'Standard · gleichzeitig',otherwise:'Standard · gleichzeitig'})[key]));
  chapter.append(head);
  function move(i,j){
    if(i===j||j<0||j>=items.length)return;
    const order=items.slice();
    order.splice(j,0,order.splice(i,1)[0]);
    const links=order.map(step=>step.after?order.indexOf(items[step.after-1])+1:0);
    if(links.some((n,k)=>n>k))return message('Bitte zuerst den Startzeitpunkt ändern. Der gewählte Vorgänger muss davor stehen.',true);
    items.splice(0,items.length,...order);
    items.forEach((step,k)=>{if(links[k])step.after=links[k]});
    render();
  }
  items.forEach((s,i)=>{
    const row=box('flowStep');
    const tools=box('flowTools');
    if(actions&&items.length>1){
      for(const [icon,offset] of [['↑',-1],['↓',1]]){
        const b=button(icon,()=>move(i,i+offset));b.disabled=!items[i+offset];b.title='Schritt verschieben';tools.append(b);
      }
      row.draggable=true;
      row.ondragstart=e=>e.dataTransfer.setData('text/plain',key+'-'+i);
      row.ondragover=e=>e.preventDefault();
      row.ondrop=e=>{
        e.preventDefault();
        const [from,index]=e.dataTransfer.getData('text/plain').split('-');
        if(from===key&&items[+index])move(+index,i);
      };
    }
    tools.append(button('Entfernen',()=>{
      if(s.conditions&&!confirm('Diese Bedingung mit beiden Zweigen entfernen?'))return;
      if(key==='conditions'&&items.length===1&&owner.otherwise.length){
        if(!confirm('Auch den Sonst-Zweig entfernen?'))return;
        owner.otherwise=[];
      }
      if(actions){
        if(items.some(step=>step.after===i+1))return message('Bitte zuerst den Startzeitpunkt der abhängigen Schritte ändern.',true);
        for(const step of items)if(step.after>i+1)step.after--;
      }
      items.splice(i,1);render();
    },'danger'));
    if(key==='conditions'&&trail.length&&items.length===1)tools.lastChild.remove();
    if(s.conditions){
      const stepTitle=(key==='then'?'Dann':'Sonst')+' · Schritt '+(i+1);
      row.classList.add('flowDecision');
      row.append(box('flowBar',el('strong',(i+1)+' · Wenn'),tools),
        startEditor(items,s,i),el('b',s.conditions.map(summary).join(s.match==='all'?' und ':' oder ')));
      for(const [side,name] of [['then','Wahr'],['otherwise','Falsch']]){
        row.append(box('flowRoute '+side,el('b',name),el('span',s[side].map(timing).join(' · ')||'Keine Aktion')));
      }
      if(broken(s))row.append(el('strong','Fehlende Verknüpfung in dieser Bedingung oder einem ihrer Zweige','flowWarning'));
      row.append(button('Bedingung bearbeiten →',()=>navigate([...trail,{title:stepTitle,step:s}])));
      chapter.append(row);
      return;
    }
    const title=fields.get(s.key)?.kind==='virtual_button'?'Virtueller Taster':s.calendar?'Kalender · Berlin':s.manual?'▶ Abspielbutton':s.automation!==undefined?'Automation':s.time!==undefined?'Zeitplan · Berlin':s.delay!==undefined?'Warten':actions?'Gerät steuern':'Gerätewert';
    row.append(box('flowBar',el('strong',(i+1)+' · '+title),tools));
    if(actions)row.append(startEditor(items,s,i));
    if(s.calendar){
      calendarEditor(row,s,key==='triggers');
    }else if(s.manual){
      row.append(el('small','Über ▶ Abspielen in der Übersicht oder aus einer anderen Automation starten.'));
    }else if(s.automation!==undefined){
      if(s.missingName){
        row.classList.add('flowBroken');
        row.append(el('strong','„'+s.missingName+'“ wurde gelöscht. Andere Automation wählen oder Verknüpfung entfernen.','flowWarning'));
      }
      const targets=new Map(data.rules.filter(r=>r.id!==draft.id).map(r=>[r.id,r.name]));
      const ops=flowOps[actions?'actions':key];
      row.append(devicePicker('Automation',targets,s.automation,id=>{s.automation=id;delete s.missingName;render()}),
        label(actions?'Aktion':key==='triggers'?'Auslöser':'Zustand',select(Object.entries(ops),s.op,v=>{s.op=v;render()})));
      if(actions)row.append(delayEditor(s));
      if(key==='triggers')row.append(el('small',({
        started:'Bei jedem Start dieses Ablaufs.',
        played:'Bei Start über ▶ Abspielen oder die Aktion „Abspielen“.',
        triggered:'Bei Start durch ein Gerät, einen Zeitplan oder einen anderen Auslöser.'
      })[s.op]));
    }else if(s.time!==undefined){
      const picks=box('flowDays');
      days.forEach((name,j)=>{
        const day=(j+1)%7;
        const b=button(name,()=>{
          s.days=s.days.includes(day)?s.days.filter(n=>n!==day):[...s.days,day];
          b.setAttribute('aria-pressed',String(s.days.includes(day)));
        });
        b.setAttribute('aria-pressed',String(s.days.includes(day)));picks.append(b);
      });
      row.append(label('Uhrzeit',input('time',s.time,v=>s.time=v)),picks);
    }else if(s.delay!==undefined){
      const wait=input('number',s.delay,v=>s.delay=v);wait.min=1;wait.max=86400;
      row.append(label('Sekunden',wait));
    }else{
      channelEditor(row,s,actions,key==='triggers');
      if(actions&&fields.has(s.key)){
        row.append(label('Wenn das Ziel nicht erreichbar ist',select([
          ['stop','Ablauf stoppen'],['skip','Aktion überspringen']
        ],s.skipOffline?'skip':'stop',v=>{
          if(v==='skip')s.skipOffline=true;else delete s.skipOffline;
          render();
        })));
        if(s.skipOffline)row.append(el('small','Abhängige Schritte entfallen ebenfalls. Unabhängige Aktionen laufen weiter.'));
      }
      if(actions)row.append(delayEditor(s));
    }
    chapter.append(row);
  });
  const add=box('flowTools',button(actions?'＋ Aktion':key==='triggers'?'＋ Gerät':'＋ Bedingung',()=>{items.push({});render()}));
  function appendStep(step){
    if(items.length===1&&!Object.keys(items[0]).length)items.pop();
    items.push(step);render();
  }
  if(actions||key==='triggers'){
    let picker;
    add.append(button('＋ Virtueller Taster',()=>{
      if(picker?.isConnected){picker.remove();return}
      picker=virtualPicker(actions,appendStep);
      chapter.append(picker);
      picker.scrollIntoView({block:'nearest'});
      picker.querySelector('select,input')?.focus({preventScroll:true});
    }));
  }
  if(!actions)add.append(button('＋ Kalender',()=>{
    if(!data.calendars?.length)return message('Unter Module → iCal zuerst einen Kalender und einen Ereignisfilter anlegen.',true);
    appendStep(initialCalendar(data.calendars[0],key==='triggers'));
  }));
  if(key==='triggers'&&!items.some(s=>s.manual))add.append(button('＋ Abspielbutton',()=>appendStep({manual:true})));
  const link=button('＋ Automation',()=>appendStep({automation:null,op:actions?'play':key==='triggers'?'started':'running'}));
  link.disabled=!data.rules.some(r=>r.id!==draft.id);
  if(link.disabled)link.title='Zuerst eine weitere Automation speichern';
  add.append(link);
  if(actions&&trail.length<6)add.append(button('＋ Wenn / Sonst',()=>{
    if(items.length===1&&!Object.keys(items[0]).length)items.pop();
    const step={match:'all',conditions:[{}],then:[],otherwise:[]};
    items.push(step);
    navigate([...trail,{title:(key==='then'?'Dann':'Sonst')+' · Schritt '+items.length,step}]);
  }));
  if(key==='triggers')add.append(button('＋ Zeitplan',()=>{
    if(items.length===1&&!Object.keys(items[0]).length)items.pop();
    items.push({time:'08:00',days:[1,2,3,4,5,6,0]});render();
  }));
  chapter.append(add);
  return chapter;
}
let pickerId=0;
function searchKey(value){
  return value.toLocaleLowerCase('de').replace(/ß/g,'ss').replace(/([aou])e/g,'$1').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
}
function devicePicker(title,devices,current,choose){
  const selected=devices.get(current)||'';
  const options=[...devices].sort((a,b)=>a[1].localeCompare(b[1],'de',{numeric:true}));
  const search=el('input'),list=el('div',null,'flowMatches');
  search.type='search';search.autocomplete='off';search.value=selected;
  const flow=title==='Automation';
  search.placeholder=flow?'Automation suchen …':current==null?'Gerät suchen …':'Gerät fehlt · neu wählen';
  search.setAttribute('role','combobox');
  search.setAttribute('aria-autocomplete','list');
  search.setAttribute('aria-expanded','false');
  list.hidden=true;list.id='deviceMatches'+(++pickerId);
  list.setAttribute('role','listbox');list.setAttribute('aria-label',title);
  search.setAttribute('aria-controls',list.id);
  const wrap=box('flowPicker',label(title,search),list);
  let index=-1,matches=[];
  function close(){
    list.hidden=true;search.value=selected;
    search.setAttribute('aria-expanded','false');
    search.removeAttribute('aria-activedescendant');
  }
  function pick(id){
    close();
    if(id!==current)choose(id);
    else search.blur();
  }
  function highlight(i){
    list.children[index]?.setAttribute('aria-selected','false');
    index=i;
    const active=list.children[i];
    active.setAttribute('aria-selected','true');
    search.setAttribute('aria-activedescendant',active.id);
    active.scrollIntoView({block:'nearest'});
  }
  function show(){
    const words=searchKey(search.value.trim()).split(/\s+/);
    matches=options.filter(([,name])=>words.every(w=>searchKey(name).includes(w)));
    list.replaceChildren();index=-1;list.scrollTop=0;
    search.removeAttribute('aria-activedescendant');
    matches.forEach(([id,name],i)=>{
      const option=el('div',name);
      option.id=list.id+'-'+i;option.setAttribute('role','option');
      option.onmousedown=e=>e.preventDefault();
      option.onclick=()=>pick(id);
      list.append(option);
    });
    if(!matches.length)list.append(el('small',flow?'Keine passenden Automationen':'Keine passenden Geräte'));
    list.hidden=false;search.setAttribute('aria-expanded','true');
  }
  search.onfocus=()=>{search.value='';show()};
  search.oninput=show;
  search.onblur=close;
  search.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();search.blur()}
    if(!matches.length)return;
    if(e.key==='Enter'){
      e.preventDefault();
      if(index>=0||matches.length===1)pick(matches[Math.max(0,index)][0]);
    }
    if(['ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault();
      const last=matches.length-1;
      highlight(e.key==='ArrowDown'?(index===last?0:index+1):(index<=0?last:index-1));
    }
  };
  return wrap;
}
function channelName(c,attrs){
  return c.name+(attrs.some(other=>other!==c&&other.name===c.name)?' · Instanz '+c.instance:'');
}
function sourceEditor(row,s,target){
  const sources=data.channels.filter(c=>c.canSource&&c.key!==target.key);
  const source=sources.find(c=>c.key===s.sourceKey);
  const devices=new Map(sources.map(c=>[c.nodeId,c.device+' · '+(modules[c.kind]||c.kind)+' #'+c.nodeId]));
  const choose=key=>{s.sourceKey=key;render()};
  row.append(devicePicker('Wertquelle',devices,source?.nodeId,id=>choose(sources.find(c=>c.nodeId===id).key)));
  if(!source){
    row.append(el('small',s.sourceKey?'Wertquelle fehlt. Bitte neu auswählen.':'Gerät für die Wertübernahme auswählen.',s.sourceKey?'bad':''));
    return;
  }
  const attrs=sources.filter(c=>c.nodeId===source.nodeId);
  row.append(label('Quellattribut',select(attrs.map(c=>[c.key,channelName(c,attrs)]),source.key,choose)));
  const v=source.current;
  const fits=Number.isFinite(v)&&v>=target.min&&v<=target.max&&Number.isInteger(v/target.step);
  const preview=fits?'Beim Laden · '+v+' → '+display(target,v):'Aktuell kein passender Wert. Zielbereich '+target.min+' bis '+target.max+' · Schritt '+target.step;
  row.append(el('small',preview+'. Der Zahlenwert wird bei Ausführung unverändert übernommen.',fits?'':'bad'));
}
function channelEditor(row,s,action,trigger){
  const options=data.channels.filter(c=>action?c.writable:!c.actionOnly);
  const devices=new Map(options.map(c=>[c.nodeId,c.device+' · '+(modules[c.kind]||c.kind)+' #'+c.nodeId]));
  const c=fields.get(s.key);
  function choose(field){
    if(!field)return;
    s.key=field.key;
    delete s.mode;delete s.sourceKey;delete s.skipOffline;
    if(!action){s.op='eq';delete s.holdSeconds;delete s.measureUnit}
    if(field.kind==='virtual_button'&&(trigger||action))s.value=1;
    else s.value=field.text?(field.current??''):action?field.min:field.current??field.min??0;
    render();
  }
  row.append(devicePicker(action?'Steuerziel':'Quelle',devices,c?.nodeId,
    id=>choose(options.find(x=>x.nodeId===id))));
  if(!c)return;
  if(action&&!c.writable){row.append(el('small','Kanal nicht steuerbar. Ziel neu auswählen.','bad'));return}
  const attrs=options.filter(x=>x.nodeId===c.nodeId);
  row.append(label('Attribut',select(attrs.map(x=>[x.key,channelName(x,attrs)]),c.key,k=>choose(fields.get(k)))));
  if(c.kind==='virtual_button'&&(trigger||action)){
    row.append(el('small',action?'Ein kurzer Impuls · automatische Rückstellung nach 0,5 Sekunden.':'Startet einmal beim Drücken. Loslassen löst keinen zweiten Start aus.'));
    return;
  }
  const values=box('flowValues');
  if(action&&c.canCopy){
    const modes=[['fixed','Fester Wert']];
    if(c.canToggle)modes.push(['toggle','Umschalten']);
    modes.push(['copy','Wert von Gerät übernehmen']);
    values.append(label('Aktion',select(modes,s.mode||'fixed',mode=>{
      delete s.sourceKey;
      if(mode==='fixed'){delete s.mode;s.value=c.min}
      else{s.mode=mode;delete s.value}
      render();
    })));
    if(s.mode==='toggle'){
      row.append(values,el('small','Bei Ausführung wird aus Ein → Aus und aus Aus → Ein.'));
      return;
    }
    if(s.mode==='copy'){
      row.append(values);
      sourceEditor(row,s,c);
      return;
    }
  }
  if(!action){
    const ops=Object.entries(operators).filter(([op])=>crossing(op)||op==='changed'?trigger:!c.text||['eq','ne'].includes(op));
    values.append(label('Vergleich',select(ops,s.op,v=>{
      if(crossing(v)&&!crossing(s.op)){
        s.value=c.measurement?.number??null;
        if(c.text&&c.measurement)s.measureUnit=c.measurement.unit;
      }else if(!crossing(v)&&crossing(s.op)){
        delete s.holdSeconds;delete s.measureUnit;
        if(c.text)s.value=c.current??'';
      }
      s.op=v;render();
    })));
  }
  if(trigger&&crossing(s.op)){
    const field=input('number',s.value,v=>s.value=v);
    field.step='any';
    const unit=c.text?s.measureUnit??c.measurement?.unit:c.unit;
    values.append(label('Grenzwert'+(unit?' · '+unit:''),field));
    const hint=c.measurement?'Beim Laden · '+display(c,c.current):
      'Noch kein Zahlenwert verfügbar. Der erste gültige Messwert dient als Ausgangswert. Reiner Text löst nicht aus.';
    row.append(values,delayEditor(s,true),el('small',hint));
    return;
  }
  if(action||s.op!=='changed'){
    let field;
    if(action&&c.identify)field=select([[1,'Lampe blinken lassen']],1,()=>{});
    else if(c.effect)field=select([[0,'Aus'],[1,'Ein']],s.value,v=>s.value=+v);
    else if(!action&&c.kind==='virtual_button')field=select([[1,'Gedrückt'],[0,'Losgelassen']],s.value,v=>s.value=+v);
    else if(action&&c.type===304)field=select([[1,'Impuls senden']],1,()=>{});
    else if(!c.text&&labels[c.type]){
      const choices=labels[c.type].map((n,i)=>[i,n]).filter(([i])=>!action||i>=c.min&&i<=c.max);
      field=select(choices,s.value,v=>s.value=+v);
      if(field.selectedIndex<0){field.selectedIndex=0;s.value=+field.value}
    }else{
      field=input(c.text?'text':'number',s.value,v=>s.value=v);
      if(!c.text){field.step=action?c.step:'any';if(action){field.min=c.min;field.max=c.max}}
    }
    values.append(label('Wert'+(c.unit&&!c.text?' · '+c.unit:''),field));
  }
  if(action&&c.identify){row.append(values,el('small',c.online?'Einmalige Identifikation über die Hue Bridge':'Offline'));return}
  row.append(values,el('small',(c.online?'Beim Laden · ':'Offline · ')+display(c,c.current)));
}
document.addEventListener('automation-scene',({detail})=>{
  if(busy||draft&&!confirm('Ungespeicherte Änderungen verwerfen und eine neue Automation öffnen?'))return;
  draft=null;
  requestedId=null;
  requestedScene=detail;
  document.querySelector('button[data-view="automations"]').click();
});
document.addEventListener('automation-edit',({detail:id})=>{
  requestedScene=null;
  if(busy)return;
  if(draft?.id!==id){
    if(draft&&!confirm('Ungespeicherte Änderungen verwerfen und die andere Automation öffnen?'))return;
    draft=null;
    requestedId=id;
  }
  document.querySelector('button[data-view="automations"]').click();
  if(draft)root.scrollIntoView({block:'start'});
});
document.addEventListener('automations-open',()=>{if(!draft)load();else refreshRuns()});
})();
