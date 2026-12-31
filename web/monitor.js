'use strict';
(()=>{
const el=id=>document.getElementById(id);

el('portCheck').href='http://'+location.hostname+':7681/vhih-check';
const moduleKinds=['audio','roborock','homeconnect','zwave','sonos','bosch','mqtt','modbus','velux','motionblinds','shelly','demo_default'];
const names={audio:'Sprachausgabe & Audio',roborock:'Roborock',homeconnect:'Bosch Home Connect',zwave:'Z-Wave JS UI',sonos:'Sonos',bosch:'Bosch Smart Home',modbus:'Modbus TCP',mqtt:'MQTT-Eingang',velux:'VELUX ACTIVE',motionblinds:'MotionBlinds',shelly:'Shelly',demo_default:'Testlicht',light:'Licht',room:'Raum',zone:'Zone',device:'Sensor / Taster',relative_rotary:'Drehregler'};
const labels={6:'Solltemperatur',7:'Luftfeuchte',15:'Position',135:'Auf / Ab / Stopp',195:'Spannung',1:'Ein/Aus',2:'Dimmen',4:'Energie',267:'Leistung',5:'Temperatur',8:'Batterie',11:'Helligkeit',23:'Farbe',25:'Bewegung',40:'Taste',42:'Farbtemperatur',177:'Identifikation'};
const directions={
  automation:'Automationen',homeeIn:'homee → Manager',homeeOut:'Manager → homee',
  toModule:'Manager → Modul',fromModule:'Modul → Manager',
  toBackend:'Modul → Anbindung',fromBackend:'Anbindung → Modul',
  mqttIn:'MQTT → Manager',mqttOut:'Manager → MQTT',
  panel:'Panel / Webhook → Manager',module:'Module',system:'System',error:'Fehler'
};
for(const [id,title] of Object.entries(directions))el('logFilter').add(new Option(title,id));
let cursors=[0],searchTimer,queryDirty=true;
const states={paused:'Pausiert',present:'Im Bestand',missing:'Fehlt im Abruf',offline:'Unerreichbar'};
const time=ts=>new Date(ts).toLocaleTimeString('de-DE',{hour12:false});
const date=ts=>new Date(ts).toLocaleString('de-DE');
let active='settings',paused=false,sequence=0,devices=[],events=[],last=null,timer;
const buttons=Array.from(document.querySelectorAll('[data-view]'));
function field(tag,text,cls){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  node.textContent=text==null?'':text;
  return node;
}
function value(a){
  const v=a.value;
  if(v==null)return a.display||'–';
  if(a.display)return a.display;
  if(a.type===1)return v?'Ein':'Aus';
  if(a.type===135)return ['Geöffnet','Geschlossen','Gestoppt','Öffnet','Schließt'][v]??String(v);
  if(a.type===25)return v?'Bewegung':'Keine Bewegung';
  if(a.type===23)return '#'+Number(v).toString(16).padStart(6,'0').toUpperCase();
  if(a.type===40)return v===1?'Gedrückt':'Losgelassen';
  const unit=a.customUnit??(({15:'%',2:'%',5:'°C',6:'°C',8:'%',11:'Hue-Rohwert',42:'Mirek'})[a.type]||a.unit||'');
  return Number(v).toLocaleString('de-DE',{maximumFractionDigits:2})+(unit?' '+unit:'');
}
function elapsed(sec){
  const n=Math.max(0,Math.floor(sec));
  return (n>=86400?Math.floor(n/86400)+' T ':'')+[Math.floor(n/3600)%24,Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':');
}
function tick(){
  el('uptime').textContent=last?elapsed(last.uptime+(performance.now()-last.received)/1000):'–';
}
function setStatus(id,text,state){
  el(id).textContent=text;
  el(id).dataset.ok=state;
}
function status(s){
  last=s?{...s,received:performance.now()}:null;
  tick();
  setStatus('hueState',!config?.paired?'Nicht gekoppelt':s?({ok:'Verbunden',error:'Gestört',waiting:'Prüfung läuft'})[s.hue]:'Unbekannt',!s||s.hue==='waiting'?'wait':s.hue==='ok'?'yes':'no');
  setStatus('homeeState',s?(s.clients?'Verbunden':s.ready?'Getrennt':'Wartet'):'Unbekannt',!s||!s.ready?'wait':s.clients?'yes':'no');
  const mode=s?.mode||config?.output?.mode;
  el('connectionLabel').textContent=mode==='mqtt'?'MQTT-Broker':'homee';
  el('portCheck').hidden=!['hih','parallel'].includes(mode);
  el('stats').classList.toggle('parallel',mode==='parallel');
  el('brokerStat').hidden=mode!=='parallel';
  if(mode==='parallel'){
    el('connectionLabel').textContent='homee in homee';
    setStatus('brokerState',s?.broker?'Verbunden':s?.broker===false?'Getrennt':'Wartet',s?.broker?'yes':'wait');
  }
  if(mode==='mqtt')setStatus('homeeState',s?.broker?'Verbunden':s?.broker===false?'Getrennt':'Wartet',s?.broker?'yes':'wait');
  if(mode==='local')setStatus('homeeState','Nur lokal','wait');
  el('lastHue').textContent=s?.lastHue?(new Date(s.now).toDateString()===new Date(s.lastHue).toDateString()?time(s.lastHue):date(s.lastHue)):'–';
  el('nodeCount').textContent=s?.ready?s.count:'';
  el('warnCount').textContent=s?.problems.length||'';
  el('unavailable').hidden=!!s || !config?.paired || config.state==='inactive';
  el('download').disabled=!s?.ready||!config?.paired;

  if(active==='events'){
    const count=s?.problems.length||0;
    el('diagBrief').textContent=!s?'Dienst nicht erreichbar':count?count===1?'1 Hinweis':count+' Hinweise':s.ready?'Keine Auffälligkeiten':'Bestand wird geladen …';
    el('diagBrief').dataset.warning=String(!s||count>0);
    el('diagSummary').textContent=!s?'Keine Verbindung zum Dienst.':(s.ready?s.count+' Geräte · '+s.attributes+' Attribute':'Bestand noch nicht geladen')+' · Start '+date(s.started);
    el('issues').replaceChildren(...(s?(s.problems.length?s.problems:[]):[]).map(x=>field('div',x,'issue')));
  }
}
function deviceControls(card,d){
  const c=d.controls||{};
  const sonos=d.kind==='sonos',robot=d.kind==='roborock';
  const types=(robot?[]:sonos?[2]:[1,6,2,42,23,15]).filter(t=>c[t]);
  const switches=['shelly','mqtt','bosch','zwave'].includes(d.kind)?Object.keys(c).filter(k=>k==='1'||k.startsWith('1:')):[];
  const multi=switches.length>1;
  if(d.kind==='zwave')types.push(...Object.keys(c).filter(k=>k.startsWith('2:')));
  const signature=JSON.stringify([d.rid,d.name,d.window,(robot||d.kind==='audio')&&config?.revision,robot&&Object.entries(c).map(([k,v])=>[k,v.name]),switches.map(k=>[k,c[k].channel,c[k].name]),...types.map(t=>[t,c[t].min,c[t].max])]);
  if(card.signature!==signature){
    card.signature=signature;
    const toolbar=field('div','','lamp-controls');
    const note=field('small','','command-note');
    note.setAttribute('role','status');
    const inputs=[];
    const toggle=field('span','','value');
    const now=field('span','','sonosNow'),transport=field('div','','sonosTransport');
    if(sonos&&c[1]){
      toolbar.classList.add('sonosPlayer');
      for(const [instance,title] of [[2,'Zurück'],[0,'Start'],[4,'Weiter'],[3,'Stopp'],[1,'Stumm']]){
        const button=field('button',title);
        button.type='button';
        button.onclick=()=>submit(1,instance>1?1:Number(!card.device.controls[instance?'1:1':1].value),instance);
        transport.append(button);
      }
      toolbar.append(now,transport);
    }
    if(d.kind==='audio'&&c[1]){
      toolbar.classList.add('sonosPlayer');
      for(const [key,control] of Object.entries(c))if(key.startsWith('1:')){
        const button=field('button',control.name);
        button.type='button';button.onclick=()=>submit(1,1,Number(key.slice(2)));
        transport.append(button);
      }
      toolbar.append(transport);
    }
    if(robot&&c[1]){
      toolbar.classList.add('sonosPlayer');
      for(const [title,instance,v] of [['Start / Fortsetzen',0,1],['Pause',3,1],['Stopp',2,1],['Ladestation',1,1]]){
        const button=field('button',title);
        button.type='button';button.onclick=()=>submit(1,v,instance);
        transport.append(button);
      }
      toolbar.append(transport);

    }
    const render=()=>{
      if(robot&&c[1]){
        const attrs=card.device.attrs;
        toggle.textContent=attrs.find(a=>a.type===45)?.display||'–';
        transport.children[0].disabled=!!card.device.controls[1].value;
      }
      if(sonos&&c[1]){
        const state=card.device.controls;
        transport.children[1].textContent=state[1].value?'Pause':'Start';
        transport.children[1].className='playing';
        transport.children[4].setAttribute('aria-pressed',String(!!state['1:1'].value));
        const [title,artist,group]=card.device.attrs.filter(a=>a.type===45).map(a=>a.display==='–'?'':a.display);
        now.textContent=[title,artist,group?'Gruppe · '+group:''].filter(Boolean).join('  ·  ');
        toggle.textContent=state[1].value?'Spielt':'Pausiert / Stopp';
      }
      for(const {input,type,key,display} of inputs){
        if(input.editing)continue;
        const v=card.device.controls[key].value;
        if(type===1)input.checked=!!v;
        else if(type===23)input.value=value({type,value:v??0xffffff});
        else input.value=v??(Number(input.min)+Number(input.max))/2;
        display(v);
      }
    };
    async function submit(type,v,instance){
      if(card.signature!==signature||card.pending)return;
      const nodeId=d.id,rid=d.rid;
      card.pending=true;
      for(const {input} of inputs)input.disabled=true;
      note.textContent='Wird gesendet …';
      note.classList.remove('failed');
      let accepted=false;
      try{
        if(type===23&&!v)throw Error('Für Schwarz bitte ausschalten.');
        const response=await fetch('/api/control',{method:'POST',redirect:'error',
          headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},
          body:JSON.stringify({nodeId,rid,type,value:v,instance})});
        const result=await response.json();
        if(!response.ok||!result.ok)throw Error(result.error||'Befehl fehlgeschlagen');
        accepted=true;
        note.textContent=result.confirmed===false?'Gesendet · Bestätigung fehlt. Position prüfen.':
          moduleKinds.includes(d.kind)?'Befehl gesendet':'Von Hue angenommen';
        setTimeout(()=>{if(!card.pending&&!note.classList.contains('failed'))note.textContent=''},result.confirmed===false?8500:2600);
      }catch(err){
        note.textContent=err.message||'Keine Antwort von der Bridge';
        note.classList.add('failed');
      }finally{
        card.pending=false;
        for(const {input} of inputs)input.disabled=false;
        if(card.signature===signature){
          if(accepted)card.cache=null;
          else render();
        }
        setTimeout(()=>{if(active==='devices')load()},450);
      }
    }
    if(multi)toggle.textContent=switches.length+' Kanäle';
    for(const key of multi?[...switches,...types.filter(t=>t!==1)]:types){
      const [type,instance=0]=String(key).split(':').map(Number);
      const input=field('input');
      const caption=d.kind==='zwave'?c[key].name:sonos?'Lautstärke':d.kind==='audio'?c[key].name:labels[type];
      input.setAttribute('aria-label',d.name+' · '+caption);
      const output=field('b');
      const display=v=>{output.textContent=v==null?'–':type===42?Math.round(1000000/v)+' K':value({type,value:v})};
      inputs.push({type,key,input,display});
      if(type===1){
        input.type='checkbox';
        input.setAttribute('role','switch');
        input.onclick=e=>e.stopPropagation();
        if(multi){
          const name=c[key].name||'Kanal '+c[key].channel;
          const label=field('label',name,'channelToggle');
          input.setAttribute('aria-label',d.name+' · '+name);
          label.append(input);
          toolbar.append(label);
        }else toggle.append(input);
      }else{
        const label=field('label','','lamp-'+type);
        const title=field('span',caption);
        title.append(output);
        input.type=type===23?'color':'range';
        if(type!==23){
          input.min=c[key].min;input.max=c[key].max;input.step=type===6?0.5:1;
        }
        label.append(title,input);toolbar.append(label);
      }
      const read=()=>type===1?Number(input.checked):type===23?parseInt(input.value.slice(1),16):Number(input.value);
      input.oninput=()=>{input.editing=true;display(read())};
      input.onpointerdown=()=>{if(input.type==='range')input.editing=true};
      input.onpointercancel=()=>{input.editing=false};
      input.onpointerup=()=>{input.editing=false};
      input.onchange=()=>{input.editing=false;submit(type,read(),instance)};
      input.onblur=()=>{if(input.editing){input.editing=false;if(!card.pending&&card.signature===signature)render()}};
    }
    if(c[135]){
      const group=field('div','','motorButtons');
      for(const [operation,title] of [d.window?'Öffnen':'Auf',d.window?'Schließen':'Ab',d.kind==='velux'?'Position halten':'Stopp'].entries()){
        const btn=field('button',title);
        btn.onclick=()=>submit(135,operation,0);
        group.append(btn);
      }
      toolbar.append(group);
    }
    card.ui={toolbar,note,toggle,render};
    card.children[1].replaceChildren(toolbar);
    if(d.window&&c[15])card.children[1].append(field('small','0 % offen · 100 % geschlossen. „Position halten“ kann verzögert reagieren. Für einen direkten Stopp den VELUX-Taster verwenden.'));
    else if(c[15])card.children[1].append(field('small','0 % offen · 100 % geschlossen. Die Position aktualisiert sich beim nächsten Abruf.'));
    else if(robot){
      card.ui.planner=robotPlanner(d.id,instance=>submit(1,1,instance),Boolean(c[1]));
      card.children[1].append(card.ui.planner);
    }
    else if(sonos&&c[1])card.children[1].append(field('small','Wiedergabe und Titelwechsel gelten für die Gruppe. Lautstärke und Stumm gelten für diesen Raum.'));
    else if(d.kind!=='bosch'&&!multi&&toolbar.children.length)card.children[1].append(field('small',types.length===2?'Dimmen schaltet das Licht ein.':'Dimmen, Farbe und Farbtemperatur schalten das Licht ein.'));
    card.children[1].hidden=!robot&&!toolbar.children.length;
  }
  card.device=d;
  card.ui.planner?.updateRuns(d.runs);
  if(!card.pending)card.ui.render();
  return card.ui;
}
function drawDevices(){
  const q=el('deviceSearch').value.toLowerCase().trim(), filter=el('deviceFilter').value;
  const list=el('deviceList');
  const results=devices.filter(d=>(!filter||(filter==='hue'?!moduleKinds.includes(d.kind):filter==='problem'?d.status!=='present':d.kind===filter))&&
    [d.name,d.expert?.name,d.id,d.rid,...Object.values(d.pins),...d.attrs.flatMap(a=>[a.id,a.name,labels[a.type]])].join(' ').toLowerCase().includes(q));
  el('deviceCount').textContent=results.length+' von '+devices.length+' Geräten · '+results.reduce((n,d)=>n+d.attrs.length,0)+' Attribute';
  const keep=new Set();
  for(const d of results){
    const key='dev'+d.id;
    let card=el(key);
    keep.add(key);
    if(!card){
      card=field('details','','dev');card.id=key;
      card.append(field('summary'),field('div','','lamp-panel'),field('div','','detail'));list.append(card);
    }
    const hash=JSON.stringify(d.kind==='roborock'?[config?.revision,d]:d);
    if(hash===card.cache)continue;
    card.cache=hash;
    const label=field('div','','label');
    const main=d.attrs.filter(a=>a.hih!==false);
    const extra=d.attrs.length-main.length;
    const count=extra?main.length+' von '+d.attrs.length+' Attributen für HiH':d.attrs.length+' Attribute';
    label.append(field('strong',d.name),field('small',names[d.kind]+' · '+count+' · '+({local:'Lokal',mqtt:'MQTT',hih:'HiH'})[d.output]));
    if(d.automations?.length){
      const n=d.automations.length;
      label.append(field('small',n+(n===1?' Automation':' Automationen'),'flowCount'));
    }
    if(d.window)label.querySelector('strong').append(field('span','Dachfenster · Beta','windowBeta'));
    const ui=deviceControls(card,d);
    label.append(ui.note);
    const summary=card.firstChild;
    const direction=['velux','motionblinds'].includes(d.kind)&&d.attrs.find(a=>a.type===135);
    const summaryValue=d.status==='present'&&d.attrs.length?
      value(main[0]||d.attrs[0])+(direction?' · '+value(direction):''):'–';
    const current=d.controls?.[1]?ui.toggle:field('span',summaryValue,'value');
    if(!summary.childNodes.length)summary.append(field('span','#'+d.id,'num'),label,field('span'),current);
    else summary.children[1].replaceWith(label);
    summary.children[2].replaceWith(field('span',states[d.status],'state '+d.status));
    if(summary.lastChild!==current)summary.lastChild.replaceWith(current);
    const body=card.lastChild;
    const more=field('details','','boschMore');
    more.open=!!body.querySelector('.boschMore[open]');
    more.append(field('summary','Weitere Modulwerte ('+extra+') · ohne HiH'));
    body.replaceChildren(field('small','Profil '+d.profile+(moduleKinds.includes(d.kind)?' · Modul-ID ':' · Hue-ID ')+(d.rid||'offen')));
    const links=field('div','','flowLinks');
    if(d.automations?.length){
      links.append(field('strong','Verwendet in Automationen'));
      for(const rule of d.automations){
        const link=field('button');
        link.type='button';
        link.append(field('strong',rule.name+(rule.enabled?'':' · Pausiert')),field('span',rule.roles.join(' · ')));
        link.onclick=()=>document.dispatchEvent(new CustomEvent('automation-edit',{detail:rule.id}));
        links.append(link);
      }
    }else links.append(field('small',d.automations?'In keiner Automation verwendet':'Automationen nicht verfügbar'));
    body.append(links);
    if(d.kind==='bosch'&&d.watchMode)body.append(field('small',({
      live:'Bosch-Ereignisse aktiv · Abgleich alle 5 Minuten',
      fallback:'Ersatzabfrage alle 4 Sekunden · Warte auf Bosch-Ereignisse',
      offline:'Bosch-Controller nicht erreichbar'
    })[d.watchMode]||'Bosch-Verbindung wird aufgebaut …'));
    if(d.kind==='sonos'&&d.watchMode)body.append(field('small',d.watchMode==='live'?'UPnP-Ereignisse aktiv · Abgleich alle 60 Sekunden':'Statusabfrage alle 5 Sekunden · Warte auf UPnP-Ereignisse'));
    if(d.expert)body.append(field('small','vHiH · '+d.expert.name+' · Profil '+d.expert.profile));
    if(moduleKinds.includes(d.kind)||d.rid){
      const edit=field('button','Bearbeiten');
      edit.onclick=()=>document.dispatchEvent(new CustomEvent('edit-device',{detail:d}));
      body.append(edit);
      if(moduleKinds.includes(d.kind)){
        const remove=field('button','Löschen','deleteDevice');
        remove.onclick=()=>document.dispatchEvent(new CustomEvent('delete-device',{detail:d}));
        body.append(remove);
      }
      if(d.output==='hih'){
        const expert=field('button','vHiH-Expertenmodus','exOpen');
        expert.onclick=()=>document.dispatchEvent(new CustomEvent('expert-device',{detail:d}));
        body.append(expert);
      }
    }
    for(const a of d.attrs){
      if(!d.expert&&d.kind==='sonos'&&a.type===1&&a.instance>1)continue;
      const row=field('div','','attr');
      const info=field('div',a.name||labels[a.type]||'Attribut');
      info.append(field('small','#'+a.id+' · Typ '+a.type+' · Instanz '+a.instance+(a.min!=null?' · Bereich '+a.min+' bis '+a.max:'')+(a.editable?' · steuerbar':'')));
      if(d.pins[a.id])info.append(field('small','Dienst '+d.pins[a.id]));
      if(a.target!==a.value)info.append(field('small','Sollwert '+value({...a,value:a.target})));
      if(d.kind==='homeconnect'&&a.type===2&&!a.editable&&!a.display){
        const bar=field('progress','','applianceProgress');
        bar.max=100;bar.value=a.value;bar.setAttribute('aria-label',a.name);
        info.append(bar);
      }
      row.append(info,field('b',value(a)));
      (a.hih===false?more:body).append(row);
    }
    if(extra)body.append(more);
  }
  for(const child of [...list.children])if(!keep.has(child.id))child.remove();
  results.forEach((d,i)=>{const card=el('dev'+d.id);if(list.children[i]!==card)list.insertBefore(card,list.children[i]||null)});
  if(!results.length)list.append(field('p',!last?.ready?'Bestand nicht verfügbar.':'Keine passenden Geräte.','empty'));
}
function drawLog(page){
  const fragment=document.createDocumentFragment();
  for(const e of events){
    const title=[e.name,e.id?'#'+e.id:'',e.attr?'· '+e.attr:''].filter(Boolean).join(' ');
    const text=[names[e.kind]||e.kind,e.text,e.attribute||labels[e.type]||(e.type?'Typ '+e.type:'')].filter(Boolean).join(' · ');
    const row=field('div','','event');
    const info=field('div',title||text);
    if(title)info.append(field('small',text));
    if(e.sender)info.append(field('small',e.sender));
    const t=field('time',time(e.time)); t.title=date(e.time);
    t.append(field('small',new Date(e.time).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit'})+' · #'+e.seq));
    const display=e.value==null||e.unit==='text'?'':e.type===135&&e.text.startsWith('Befehl')?['Auf','Ab','Stopp'][e.value]??e.value:
      e.type?value(e):e.text==='Erreichbarkeit'||e.text==='Gerät'?(e.value===1?'Erreichbar':'Unerreichbar'):e.value;
    row.append(t,field('b',directions[e.direction]||e.direction,e.direction),info,field('span',display));
    fragment.append(row);
  }
  if(!fragment.childNodes.length)fragment.append(field('p','Keine passenden Meldungen in den letzten 24 Stunden.','empty'));
  el('logList').replaceChildren(fragment);
  el('older').disabled=!page.more;
  el('newer').disabled=cursors.length===1;
  el('logPage').textContent='Seite '+cursors.length;
  el('older').parentElement.hidden=!page.more&&cursors.length===1;
  el('logNotice').hidden=!page.logError;
  el('logNotice').textContent=page.logError?'Speichern fehlgeschlagen. Freien Speicherplatz prüfen.':'';
}
function resetLog(){
  cursors=[0];queryDirty=true;
}
function turnPage(older){
  if(older&&events.length)cursors.push(events.at(-1).seq);
  else if(!older&&cursors.length>1)cursors.pop();
  paused=queryDirty=true;
  el('pause').textContent='Zur Live-Ansicht';
  el('older').disabled=el('newer').disabled=true;
  document.querySelector('#events .toolrow').scrollIntoView({block:'start'});
  load();
}
async function fetchView(view){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),5000);
  try{
    const r=await fetch('/api/monitor?view='+view,{headers:{'X-Hue-Panel':'1'},signal:controller.signal,cache:'no-store',redirect:'error'});
    if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))throw Error('Live-Daten fehlen');
    return await r.json();
  }finally{clearTimeout(timeout)}
}
async function load(){
  clearTimeout(timer);
  const stamp=++sequence;
  if(document.hidden)return;
  try{

    const log=active==='events'&&(!paused||queryDirty);
    const params=new URLSearchParams({before:cursors.at(-1),q:el('logSearch').value,direction:el('logFilter').value});
    const result=await fetchView(log?'events&'+params:active==='modules'?'devices':['settings','output','automations'].includes(active)||paused?'status':active);
    const s=log?result.status:result;
    if(stamp!==sequence)return;
    status(s);
    if(active==='modules')document.dispatchEvent(new CustomEvent('manager-devices',{detail:s.devices}));
    if(active==='devices'){devices=s.devices;drawDevices()}
    if(log){events=result.events;drawLog(result);queryDirty=false}
  }catch{
    if(stamp!==sequence)return;
    status(null);
    if(active==='events'&&(!paused||queryDirty)){
      el('logNotice').hidden=false;
      el('logNotice').textContent='Log konnte nicht geladen werden. Erneuter Versuch läuft.';
    }
    if(active==='modules')document.dispatchEvent(new CustomEvent('manager-devices',{detail:[]}));
    if(active==='devices'){devices=[];drawDevices()}
    if(active==='events'&&!paused){events=[];drawLog()}
  }finally{
    if(stamp===sequence)timer=setTimeout(load,active==='events'&&!paused?2000:['settings','modules','output'].includes(active)?10000:5000);
  }
}
function openView(name){
  active=name;
  document.body.dataset.view=name;
  document.querySelector('h1').textContent=({automations:'Automationen',modules:'Module',output:'Anbindung',settings:'Hue Bridge',devices:'Geräte',events:'Live-Log'})[name];
  el('setup').hidden=name!=='settings'||!!config?.paired;
  el('heroIp').textContent=name==='settings'?config?.ip||'':config?.alias||'';
  for(const button of buttons){
    const selected=button.dataset.view===name;
    el(button.dataset.view).hidden=!selected;
    button.setAttribute('aria-pressed',String(selected));
  }
  el('hint').hidden=name!=='settings';
  if(name==='automations')document.dispatchEvent(new Event('automations-open'));
  if(name==='output')document.dispatchEvent(new Event('output-open'));
  resetLog();paused=false;el('pause').textContent='Pausieren';
  load();
}
buttons.forEach(b=>b.onclick=()=>{
  history.replaceState(null,'',b.dataset.view==='settings'?'/hue':'/#'+b.dataset.view);
  openView(b.dataset.view);
});
el('logSearch').oninput=()=>{clearTimeout(searchTimer);resetLog();searchTimer=setTimeout(load,250)};
el('logFilter').onchange=()=>{resetLog();load()};
el('older').onclick=()=>turnPage(true);
el('newer').onclick=()=>turnPage(false);
el('deviceSearch').oninput=el('deviceFilter').onchange=drawDevices;
el('pause').onclick=()=>{paused=!paused;if(!paused)resetLog();el('pause').textContent=paused?'Fortsetzen':'Pausieren';load()};
el('download').onclick=async()=>{
  try{
    const data=await fetchView('backup');
    if(data.identity!=='HUEBRIDGE'||!Array.isArray(data.entries)||!data.entries.length)throw Error('Leer');
    const a=field('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    a.download='HUEBRIDGE-22-'+new Date().toISOString().slice(0,19).replace(/:/g,'-')+'.json';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    el('downloadNote').textContent='Download gestartet · '+data.entries.length+' Geräte';
  }catch{el('downloadNote').textContent='Download fehlgeschlagen. Bitte Dienst prüfen.'}
};
el('reload').addEventListener('click',load);
document.addEventListener('visibilitychange',load);
document.addEventListener('hue-service-change',load);
setInterval(tick,1000);
function openLocation(){
  const initial=location.hash.slice(1)||(location.pathname==='/hue'?'settings':'modules');
  el('status').open=initial==='status';
  openView(initial==='status'?'events':buttons.some(b=>b.dataset.view===initial)?initial:'modules');
}
window.addEventListener('hashchange',openLocation);
openLocation();
})();
