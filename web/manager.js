'use strict';
(()=>{
  const form=$('newDevice'), editor=$('deviceEditor');
  const primary=form.querySelector('button[type=submit]');
  new MutationObserver(()=>{$('customDevice').disabled=primary.disabled}).observe(primary,{attributes:true,attributeFilter:['disabled']});
  const input=name=>form.elements.namedItem(name);
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  function button(text,fn,cls){
    const b=el('button',text,cls);
    b.onclick=fn;
    return b;
  }
  const meterNames={pwr_in:'Bezug (W)',pwr_out:'Einspeisung (W)',eng_in:'Verbrauch (Wh)',eng_out:'Erzeugung (Wh)'};
  const parts=d=>d.channels||[{channel:d.channel,fields:d.fields||(d.meters?Object.keys(meterNames):[])}];
  const siblings=d=>config.modules.find(m=>m.id==='shelly').devices.filter(x=>x.id!==d.id&&x.ip===d.ip);
  let selected;
  function channelList(){
    const tokens=channel.value.split(',').map(x=>x.trim());
    if(tokens.some(x=>!/^([0-9]|1[0-5])$/.test(x))||new Set(tokens).size!==tokens.length)return [];
    return tokens.map(Number);
  }
  function drawChannels(){
    const rows=$('channelRows');
    rows.replaceChildren();
    for(const n of channelList()){
      const found=probe?.channels.find(c=>c.channel===n);
      const group=el('div',null,'channelGroup');
      const heading=el('div',null,'moduleTop');
      heading.append(el('strong','Kanal '+n),el('span',found?(found.on?'Ein':'Aus'):'Manuell',found?.on?'badge ready':'badge'));
      const readings=el('div',null,'readings');
      const chosen=selected[n]??=[];
      for(const [key,name] of Object.entries(meterNames)){
        if(found&&!found.fields.includes(key))continue;
        const label=el('label'), box=el('input');
        box.type='checkbox';box.value=key;box.checked=chosen.includes(key);
        box.onchange=()=>{selected[n]=[...readings.querySelectorAll(':checked')].map(b=>b.value)};
        label.append(box,name);
        readings.append(label);
      }
      group.append(heading);
      if(readings.children.length)group.append(readings);
      rows.append(group);
    }
  }
  const choices={local:'Nur lokal',hih:'homee in homee',mqtt:'MQTT Discovery'};
  const routeOf=id=>config.output.ids?.includes(id)?'mqtt':
    config.output.mode==='hih'||config.output.hihIds?.includes(id)?'hih':'local';
  const channel=input('channel'),ip=input('ip'),route=input('route');
  let editing,checking=false,sequence=0,probe,originalRoute,autoName='';
  function resetProbe(){
    sequence++;
    checking=false;
    probe=null;
    channel.disabled=input('module').value!=='shelly';
    channel.readOnly=false;
    drawChannels();
    $('probeInfo').textContent='Eine IP pro Gerät. Mehrere Kanäle mit Komma trennen, z. B. 0, 1.';
  }
  channel.oninput=drawChannels;
  async function lookup(scan){
    resetProbe();
    const ticket=sequence;
    checking=true;
    $('formError').textContent='';
    const note=$('probeInfo');
    note.textContent=scan?'Suche im lokalen Netz …':'Lese Schaltkanäle …';
    if(scan)$('found').hidden=true;
    try{
      const response=await fetch('/api/shelly/'+(scan?'search':'inspect?ip='+encodeURIComponent(ip.value.trim())),
        {headers:{'X-Hue-Panel':'1'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
      const data=await response.json();
      if(ticket!==sequence)return;
      if(!response.ok)throw Error(data.error);
      if(scan){
        const select=$('found');
        select.replaceChildren(new Option('Shelly auswählen …',''));
        for(const d of data.devices)select.add(new Option(d.name+' · '+d.ip,d.ip));
        select.hidden=!data.devices.length;
        note.textContent=select.hidden?'Kein Shelly gefunden. Bitte IP manuell eingeben.':'Wähle ein Gerät, um die Kanäle zu prüfen.';
        return;
      }
      if(!data.channels.length)throw Error('Keine unterstützten Schaltkanäle gefunden.');
      probe=data;
      channel.value=data.channels.map(c=>c.channel).join(', ');
      channel.readOnly=true;
      for(const c of data.channels)selected[c.channel]=(selected[c.channel]||[]).filter(k=>c.fields.includes(k));
      drawChannels();
      note.textContent=data.model+' · Alle Schaltkanäle in einem Gerät';
      if(!input('name').value||input('name').value===autoName){
        autoName=data.name;
        input('name').value=autoName;
      }
    }catch(error){if(ticket===sequence)note.textContent=error.message||'Abfrage fehlgeschlagen.'}
    finally{if(ticket===sequence){checking=false;$('formError').textContent=''}}
  }
  $('found').onchange=e=>{if(e.target.value){ip.value=e.target.value;lookup(false)}};
  $('scan').onclick=()=>lookup(true);
  $('probe').onclick=()=>lookup(false);
  ip.oninput=()=>{$('found').value='';resetProbe()};
  editor.onclose=()=>{sequence++;extra?.dispose?.()};
  let extra;
  route.onchange=()=>{
    $('customDevice').hidden=input('module').value==='hue'||route.value!=='hih';
    $('writeOption').hidden=input('module').value==='hue'||route.value!=='mqtt'||!!(extra&&!extra.writable());
  };
  function fieldsChanged(){
    const module=input('module').value;
    editor.dataset.module=module;
    route.parentElement.hidden=module==='hue';
    extra?.dispose?.();
    const motor=module==='roborock'||module==='homeconnect'||module==='zwave'||module==='sonos'||module==='bosch'||module==='motionblinds'||module==='velux';
    input('name').parentElement.hidden=motor&&!editing;
    input('name').disabled=motor&&!editing;
    const submit=form.querySelector('[type=submit]');
    submit.disabled=false;
    submit.textContent=editing?'Änderungen speichern':'Gerät anlegen';
    extra=sourceEditor(module,editing?.source,route.onchange,editing,(device,channel)=>{
      if(busy||editing||module!=='enocean')return;
      const current=config.modules.find(m=>m.id==='enocean')?.devices.find(d=>d.id===device.id);
      if(!current||current.source.sender!==device.source.sender||Number(editor.dataset.revision)!==config.revision){
        $('formError').textContent='Bestand geändert. Bitte neu laden.';
        return;
      }
      add('enocean',current);
      extra.showExisting(channel);
    });
    route.onchange();
    const shelly=input('module').value==='shelly';
    $('shellyFields').hidden=!shelly;
    ip.disabled=!shelly;
    ip.required=shelly;
    resetProbe();
    $('effect').textContent=module==='virtual_button'?'Drücken sendet einen kurzen Impuls. In homee kannst du den Tastenzustand als Auslöser verwenden.':module==='hue'?'Der Name gilt für den Manager und seine Ausgaben. In der Hue App bleibt er unverändert.':(extra?'':shelly?'Shelly ab Gen 2 ohne Passwort. ':'Virtuelles Licht mit Dimmer. ')+
      'Weitere Wege unter „Anbindung“ aktivieren.';
  }
  function add(id,device){
    if(!config||busy)return;
    editing=device;
    $('deleteDevice').hidden=!device||id==='hue';
    form.reset();
    autoName='';
    $('found').hidden=true;
    editor.dataset.revision=config.revision;
    input('module').value=id;
    input('module').disabled=!!device;
    input('name').value=device?.name||'';
    ip.value=device?.ip||'';
    const existing=device?.ip?[device,...siblings(device)].flatMap(parts):[];
    selected=Object.fromEntries(existing.map(c=>[c.channel,c.fields]));
    channel.value=existing.length?existing.map(c=>c.channel).join(', '):'0';
    const mode=config.output.mode;
    const options=mode==='parallel'?['local','hih','mqtt']:mode==='mqtt'?['local','mqtt']:[mode];
    route.replaceChildren(...options.map(key=>new Option(choices[key],key)));
    originalRoute=route.value=routeOf(device?.id);
    input('allow').checked=!!config.output.write?.includes(device?.id);
    route.onchange();
    $('editorTitle').textContent=device?'Gerät bearbeiten · #'+device.id:'Gerät anlegen';
    fieldsChanged();
    $('formError').textContent='';
    if(!editor.open)editor.showModal();
    editor.scrollTop=0;
    if(extra?.focus)extra.focus();else input('name').focus();
  }
  document.addEventListener('edit-device',({detail:d})=>{
    if(!config)return;
    const mod=config.modules.find(m=>m.id===d.kind);
    const device=mod?mod.devices.find(item=>item.id===d.id):d;
    if(device)add(mod?.id||'hue',device);
  });
  async function removeDevice(module,id,rev=config?.revision){
    if(!config||busy||module==='hue')return;
    const device=config.modules.find(m=>m.id===module)?.devices.find(d=>d.id===id);
    if(!device||rev!==config.revision){
      const msg='Liste wurde geändert. Bitte neu laden.';
      if(editor.open)$('formError').textContent=msg;else notify(msg,true);
      return;
    }
    const route=routeOf(id);
    const notes=['Der Eintrag und seine Einstellungen werden aus dem Manager gelöscht. Die ID bleibt reserviert.'];
    if(module==='zwave')notes.push('Der Z-Wave-Knoten bleibt am Controller angelernt.');
    if(module==='audio')notes.push('Alle zugehörigen Taster und Webhooks entfallen. Die Audiothek bleibt erhalten.');
    if(module==='roborock'&&device.programs?.some(p=>!p.deleted))notes.push('Die gespeicherten Reinigungsprogramme entfallen ebenfalls.');
    if(route==='mqtt')notes.push('Die MQTT-Discovery-Anmeldung wird zurückgezogen.');
    if(route!=='local')notes.push('Bitte anschließend Geräte und Homeegramme in homee prüfen.');
    if(await ask('„'+device.name+'“ (#'+id+') löschen?',notes.join(' '),'Gerät löschen'))
      await change({action:'delete',module,id,revision:rev});
  }
  $('deleteDevice').onclick=()=>removeDevice(input('module').value,editing?.id,Number(editor.dataset.revision));
  document.addEventListener('delete-device',({detail:d})=>removeDevice(d.kind,d.id));
  document.addEventListener('expert-device',({detail:d})=>{
    if(config&&!busy)openExpert({action:'expert',id:d.id,rid:d.rid,revision:config.revision},change);
  });
  window.saveRobotProgram=payload=>change({...payload,action:'robot-program'});
  window.createAutomationButton=async(name,route)=>{
    const data=await change({module:'virtual_button',action:'add',name,route,revision:config.revision},true);
    return data.modules.find(m=>m.id==='virtual_button').devices.find(d=>d.name===name).id;
  };
  async function change(payload,inline=false){
    if(busy){
      if(inline||payload.experts||payload.action==='robot-program')throw Error('Aktion läuft bereits. Bitte erneut versuchen.');
      return;
    }
    busy=true;revision++;controls();
    form.querySelector('button[type=submit]').disabled=true;
    try{
      const response=await fetch('/api/modules',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},
        body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(payload.action==='robot-program'?65000:18000)});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'Speichern fehlgeschlagen');
      editor.close();
      render(data);
      document.dispatchEvent(new Event('hue-service-change'));
      const message=payload.action==='delete'?'Gerät #'+payload.id+' aus dem Manager gelöscht.':'Gespeichert.';
      const info={live:' Im laufenden Betrieb übernommen.',restart:' Dienst wird neu gestartet.',started:' Dienst startet.',stopped:' Keine aktiven Geräte.'};
      notify(message+(info[data.applied]||''));
      setTimeout(()=>$('reload').click(),1200);
      return data;
    }catch(error){
      if(inline||payload.experts||payload.action==='robot-program')throw error;
      if(editor.open)$('formError').textContent=error.message;
      else notify(error.message,true);
    }finally{
      busy=false;controls();form.querySelector('button[type=submit]').disabled=false;
    }
  }
  $('provider').onchange=fieldsChanged;
  let activeModule='';
  function selectModule(id){
    const opening=id==='calendar'&&activeModule!==id;
    activeModule=id;
    $('manual').hidden=id==='calendar';
    $('calendarModule').hidden=id!=='calendar';
    if(opening)document.dispatchEvent(new Event('calendar-open'));
    $('addDevice').textContent=id==='zwave'?'Anlernen, entfernen oder übernehmen':'＋ Gerät anlegen';
    const mod=config.modules.find(m=>m.id===id);
    $('catalog').hidden=!!id;
    $('allModules').hidden=!id;
    const rows=[...$('manualList').children];
    for(const row of rows)row.hidden=!!id&&row.dataset.module!==id;
    $('moduleHeading').textContent=mod?mod.name+' · '+mod.devices.length+(mod.devices.length===1?' Gerät':' Geräte'):'Manuell angelegte Geräte';
    $('moduleEmpty').hidden=rows.some(row=>!row.hidden);
    $('moduleEmpty').textContent=mod?'Hier sind noch keine Geräte angelegt.':'Hue-Geräte erscheinen nach dem Koppeln automatisch unter „Geräte“.';
  }
  $('allModules').onclick=()=>{
    const old=activeModule;
    selectModule('');
    document.querySelector('.integration.'+old+' .openModule')?.focus();
  };
  document.querySelector('button[data-view=modules]').addEventListener('click',()=>{if(config)selectModule('')});
  $('addDevice').onclick=()=>add(activeModule||'shelly');
  $('cancelEditor').onclick=()=>editor.close();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(checking){
      $('formError').textContent='Bitte warte, bis die Suche oder Prüfung abgeschlossen ist.';
      return;
    }
    const payload={action:editing?'edit':'add',id:editing?.id,revision:Number(editor.dataset.revision),
      module:input('module').value,name:input('name').value,ip:ip.value.trim(),
      route:route.value,write:!$('writeOption').hidden&&input('allow').checked,source:extra?.get()};
    if(payload.module==='hue')payload.rid=editing.rid;
    if(payload.module==='shelly'){
      const list=channelList();
      if(!list.length){
        $('formError').textContent='Kanäle 0 bis 15 mit Komma trennen und jeden nur einmal angeben.';
        return;
      }
      payload.channels=list.map(n=>({channel:n,fields:selected[n]||[]}));
    }
    const warnings=[];
    if(extra?.prepare&&!extra.prepare(payload,warnings))return;
    if(editing){
      if(originalRoute!==payload.route)warnings.push((originalRoute==='mqtt'?'Die MQTT-Anmeldung wird entfernt. ':'')+'homee übernimmt IDs und Automationen beim Wechsel nicht automatisch.');
      const changedTarget=payload.module==='enocean'?payload.source.sender!==editing.source.sender:payload.module==='motionblinds'
        ?payload.source.host!==editing.source.host||payload.source.mac!==editing.source.mac
        :JSON.stringify(payload.source)!==JSON.stringify(editing.source);
      if(payload.module==='enocean'&&editing.source.climate&&!payload.source.climate)
        warnings.push('Temperatur und Luftfeuchte entfallen. Bitte Automationen prüfen.');
      if(payload.module==='enocean'&&payload.source.kind==='ft55'&&payload.source.rocker!==(editing.source.rocker||'double')){
        warnings.push(payload.source.rocker==='single'
          ?'Die Einzelwippe fasst A und B zusammen. Taste 3 und 4 entfallen. Bitte Automationen prüfen. Bei doppelten Expertenzuordnungen bleibt A erhalten.'
          :'Die Doppelwippe trennt A und B. Bitte Automationen und eigene vHiH-Zuordnungen prüfen.');
      }else if(editing.source&&!['modbus','mqtt'].includes(payload.module)&&changedTarget){
        warnings.push('Die Geräte-ID bleibt bestehen. Geänderte Ziele gelten auch für bisherige Befehle. Bitte Zuordnung und Automationen prüfen.');
      }
      if(editing.ip){
        if(editing.ip!==payload.ip)warnings.push('Befehle für #'+editing.id+' gehen an die neue IP.');
        const others=editing.ip===payload.ip?siblings(editing):[];
        if(others.length){
          payload.mergeIds=others.map(d=>d.id);
          warnings.push('Einträge '+others.map(d=>'#'+d.id).join(', ')+' unter #'+editing.id+' zusammenführen? Der gewählte Übertragungsweg und Aktivierungsstatus gelten für alle Kanäle. Die anderen Geräte-IDs entfallen, ihre MQTT-Anmeldungen werden entfernt. homee-Automationen müssen geprüft werden.');
        }
        if([editing,...others].flatMap(parts).some(c=>{
          const next=payload.channels.find(x=>x.channel===c.channel);
          return !next||c.fields.some(k=>!next.fields.includes(k));
        }))warnings.push('Kanäle oder Messwerte entfallen. Bitte Automationen prüfen.');
      }
    }
    if(warnings.length&&!await ask('Änderungen übernehmen?',warnings.join(' '),'Übernehmen'))return;
    if(e.submitter===$('customDevice'))return openExpert(payload,change);
    change(payload);
  };
  let states=new Map();
  function updateStates(){
    for(const badge of $('manualList').querySelectorAll('[data-state-id]')){
      const status=states.get(+badge.dataset.stateId);
      const ready=status==='present';
      badge.className='badge'+(ready?' ready':status==='offline'?' offline':'');
      badge.textContent=ready?(badge.dataset.virtual?'Bereit':'Erreichbar'):
        status==='offline'?'Nicht erreichbar':'Warte auf Dienst';
    }
  }
  document.addEventListener('manager-devices',e=>{
    states=new Map((e.detail||[]).map(d=>[d.id,d.status]));
    updateStates();
  });
  let previous='';
  document.addEventListener('manager-config',()=>{
    const signature=JSON.stringify([config.revision,config.modules,config.paired,config.output]);
    if(previous===signature)return;
    previous=signature;
    const catalog=$('catalog'), list=$('manualList');
    catalog.replaceChildren();list.replaceChildren();
    for(const m of [...config.modules,{id:'calendar',name:'iCal · Kalender',description:'Termine abonnieren und wiederkehrende Ereignisse wie Frühschicht oder Müllabfuhr für Automationen filtern.',devices:[]}]){
      const calendar=m.id==='calendar';
      const hue=m.id==='hue',count=m.devices.filter(d=>d.enabled).length;
      const card=el('article',null,'card integration '+m.id);
      const top=el('div',null,'moduleTop');
      const icon=el('span',null,'tile');
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('class','i');
      const use=document.createElementNS(svg.namespaceURI,'use');
      use.setAttribute('href',hue?'#layers':m.id==='roborock'?'#vacuum':m.id==='homeconnect'?'#layers':m.id==='zwave'?'#net':['audio','sonos','echo'].includes(m.id)?'#speaker':m.id==='demo_default'?'#bulb':m.id==='mqtt'?'#net':m.id==='motionblinds'||m.id==='velux'?'#layers':'#chip');
      svg.append(use);icon.append(svg);
      const status=calendar?'ICS':hue?(config.paired?'Gekoppelt':'Nicht gekoppelt'):count?count+' aktiv':'Nicht eingerichtet';
      top.append(icon,el('span',status,(hue?config.paired:count)?'badge ready':'badge'));
      const action=button(calendar?'Kalender verwalten →':hue?(config.paired?'Hue-Panel öffnen  →':'Hue Bridge koppeln  →'):'＋ '+(m.id==='demo_default'?'Testlicht':m.id==='motionblinds'?'Gateway':m.id==='velux'?'Antriebe':m.id==='sonos'?'Räume':m.id==='roborock'?'Roboter':m.id==='homeconnect'?'Hausgeräte':['zwave','bosch'].includes(m.id)?'Geräte':m.name)+' anlegen',
        ()=>calendar?selectModule('calendar'):hue?document.querySelector('button[data-view=settings]').click():add(m.id),hue?'primary':'');
      const heading=el('h2',m.name);
      if(m.id==='velux')heading.append(el('span','Fenster · Beta','windowBeta'));
      const open=button('',()=>{
        if(calendar)return selectModule('calendar');
        if(hue){
          $('deviceSearch').value='';
          $('deviceFilter').value='hue';
          document.querySelector('button[data-view=devices]').click();
          $('deviceFilter').onchange();
          return;
        }
        selectModule(m.id);
        $('moduleHeading').focus();
      },'openModule');
      open.setAttribute('aria-label',calendar?'Kalender verwalten':m.name+' · Geräte anzeigen');
      action.classList.add('moduleAdd');
      card.append(top,heading,el('p',m.description),action,open);
      catalog.append(card);
      for(const device of m.devices){
        const row=el('div',null,'row');
        row.dataset.module=m.id;
        const info=el('div');
        info.append(el('strong',device.name),el('small','#'+device.id+' · '+m.name+(device.ip?' · '+device.ip+' · '+(parts(device).length>1?'Kanäle ':'Kanal ')+parts(device).map(c=>c.channel).join(', '):'')+(device.source&&m.id!=='enocean'?' · '+(m.id==='audio'?device.source.items.length+' Durchsagen':device.source.host||device.source.motor||device.source.model):'')+' · '+choices[routeOf(device.id)]));
        if(device.source?.window)info.querySelector('strong').append(el('span','Dachfenster · Beta','windowBeta'));
        const badge=el('span','Pausiert','badge');
        if(device.enabled)badge.dataset.stateId=device.id;
        if(m.id==='demo_default')badge.dataset.virtual='1';
        if(m.id==='enocean')info.append(el('small',device.source.sender+' · '+({fsb:'Eltako FSB61NP · '+(device.source.channel?'Sendekanal '+device.source.channel:'nur Empfang'),handle:'Fenstergriff',motion:'NodOn Bewegungsmelder · A5-07-03',climate:'Temperatur und Luftfeuchte · A5-04-03',contact:device.source.climate?'Kontakt + Temperatur und Luftfeuchte':device.source.model==='emcsa'?'EASYFIT EMCSA · S3001-C320':'Kontakt',ft55:device.source.rocker==='single'?'FT55 · Einzelwippe':'FT55 · Doppelwippe'})[device.source.kind]));
        if(m.id==='zwave')info.append(el('small','Node '+device.source.nodeId+' · Profil '+device.source.profile+' · '+device.source.points.length+' Attribute'));
        if(m.id==='mqtt')info.append(el('small',device.source.availability?
          'Erreichbarkeit über '+device.source.availability.topic:'Erreichbarkeit über Broker'));
        if(['modbus','mqtt'].includes(m.id))info.append(el('small',(m.id==='modbus'?'Unit '+device.source.unit:'Port '+device.source.port)+' · Profil '+(device.source.profile??'automatisch')+' · '+device.source.points.length+' Attribute'));
        if(device.expert)info.append(el('small','vHiH · '+device.expert.name+' · Profil '+device.expert.profile+' · '+device.expert.fields.length+' Attribute'));
        info.append(badge);
        const toggle=button(device.enabled?'Pausieren':'Aktivieren',async()=>{
          const rev=config.revision;
          if(await ask(device.enabled?'Gerät pausieren?':'Gerät aktivieren?',device.name+' behält seine ID.','Übernehmen'))
            change({action:'toggle',id:device.id,revision:rev,enabled:!device.enabled});
        });
        const actions=el('div',null,'actions');
        actions.append(button('Bearbeiten',()=>add(m.id,device)));
        if(routeOf(device.id)==='hih')actions.append(button('vHiH-Expertenmodus',()=>openExpert({action:'expert',id:device.id,revision:config.revision},change)));
        actions.append(toggle,button('Löschen',()=>removeDevice(m.id,device.id),'deleteDevice'));
        row.append(info,actions);list.append(row);
      }
    }
    const tool=document.querySelector('#status .toolCard').cloneNode(true);
    tool.classList.add('catalogTool');
    catalog.append(tool);
    updateStates();
    selectModule(activeModule);
  });
})();

(()=>{
  const form=$('transfer'), list=$('publishList');
  const mode=()=>form.elements.mode.value;
  const labels={local:'Nur lokal',hih:'homee in homee',mqtt:'MQTT Discovery',parallel:'HiH + MQTT'};
  const withMqtt=()=>['parallel','mqtt'].includes(mode());
  let original='',requestId=0,listReady=false;
  function showMode(){
    const mqtt=withMqtt();
    $('selectionTitle').textContent=mode()==='parallel'?'Zuordnung pro Gerät':'Kompatible Geräte';
    $('broker').hidden=!mqtt;
    for(const k of ['host','port'])form.elements[k].disabled=!mqtt;
    $('routeHint').textContent={
      local:'Keine Übergabe an homee. Das Panel und die Geräte bleiben lokal verfügbar.',
      hih:'In homee die virtuelle Bridge mit dem Benutzer homee und dem Passwort aus data/access.json hinzufügen. TCP 7681 und UDP 15263 müssen frei sein.',
      parallel:'HiH und MQTT laufen gleichzeitig. Geräte ohne MQTT-Unterstützung können über HiH angebunden werden. Neue Geräte bleiben zunächst lokal. „Steuern“ gibt nur MQTT-Befehle frei.',
      mqtt:'Der Manager startet keine HiH-Verbindung. Bereits in homee angelernte HiH-Geräte bleiben dort bestehen. Beim Abwählen wird die MQTT-Anmeldung zurückgezogen.'
    }[mode()];
    if(mqtt)readList();
  }
  async function readList(){
    const seq=++requestId;
    listReady=false;
    list.textContent='Geräte werden geladen …';
    try{
      const response=await fetch('/api/monitor?view=devices',{headers:{'X-Hue-Panel':'1'},cache:'no-store'});
      const data=await response.json();
      if(seq!==requestId)return;
      if(!data.ready)throw Error();
      const parallel=mode()==='parallel';
      const old=config.output;
      const available=data.devices.filter(d=>parallel||d.mqtt||old.ids?.includes(d.id));
      for(const id of [...(old.ids||[]),...(parallel?old.hihIds||[]:[])]){
        if(!available.some(d=>d.id===id))available.push({id,name:'Derzeit nicht verfügbar'});
      }
      list.replaceChildren();
      for(const d of available){
        const row=document.createElement('div');row.className='publishRow';
        const title=document.createElement('strong');title.textContent=d.name+' · #'+d.id;
        const select=document.createElement('select');
        select.name='route';select.dataset.id=d.id;
        select.setAttribute('aria-label','Anbindung für '+d.name);
        select.add(new Option('Nur lokal','local'));
        if(parallel)select.add(new Option('homee in homee','hih'));
        if(d.mqtt||old.ids?.includes(d.id))select.add(new Option('MQTT Discovery','mqtt'));
        select.value=old.ids?.includes(d.id)?'mqtt':parallel&&
          (old.mode==='hih'||old.hihIds?.includes(d.id))?'hih':'local';
        row.append(title,select);
        const label=document.createElement('label');
        const control=document.createElement('input');
        control.type='checkbox';control.name='write';control.value=d.id;
        control.checked=old.write?.includes(d.id)||false;
        label.append(control,'Steuern');
        const update=()=>{
          label.hidden=select.value!=='mqtt'||!(d.controls?.[1]||d.controls?.[15]||old.write?.includes(d.id));
          control.disabled=label.hidden;
          if(control.disabled)control.checked=false;
        };
        select.onchange=update;
        update();
        row.append(label);
        list.append(row);
      }
      listReady=true;
      if(!available.length)list.textContent='Noch keine kompatiblen Geräte. Zuerst ein Modul einrichten.';
    }catch{if(seq===requestId)list.textContent='Bitte zuerst ein Gerät einrichten und den Dienst starten.'}
  }
  function populate(){
    if(!config)return;
    $('currentMode').textContent='Aktiv · '+labels[config.output.mode];
    const signature=JSON.stringify(config.output);
    if(signature===original)return;
    original=signature;
    form.elements.mode.value=config.output.mode;
    form.elements.host.value=config.output.host||'';
    form.elements.port.value=config.output.port||1883;
    showMode();
  }
  document.addEventListener('manager-config',populate);
  document.addEventListener('output-open',()=>{if(withMqtt())readList()});
  $('readList').onclick=readList;
  for(const radio of form.querySelectorAll('input[type=radio]'))radio.onchange=showMode;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!config||busy)return;
    if(withMqtt()&&!listReady)return notify('Bitte Geräteliste aktualisieren.',true);
    const data=new FormData(form);
    const assigned=key=>Array.from(list.querySelectorAll('select')).filter(s=>s.value===key).map(s=>Number(s.dataset.id));
    const payload={mode:mode(),revision:config.revision,host:form.elements.host.value.trim(),port:form.elements.port.valueAsNumber,
      ids:withMqtt()?assigned('mqtt'):[],hihIds:mode()==='parallel'?assigned('hih'):[],write:withMqtt()?data.getAll('write').map(Number):[]};
    if(withMqtt()&&(!payload.ids.length||!payload.host))return notify('Broker-IP eingeben und mindestens ein Gerät auswählen.',true);
    if(!await ask('Anbindung ändern?',labels[payload.mode]+(withMqtt()?' · '+payload.ids.length+' MQTT-Geräte':'')+(payload.mode==='parallel'?' · '+payload.hihIds.length+' HiH-Geräte':'')+'. Bei einem Wechsel von Betriebsart oder Broker startet der Dienst neu. Abgewählte MQTT-Geräte werden beim bisherigen Broker abgemeldet. Vorhandene homee-Automationen können betroffen sein.','Übernehmen'))return;
    busy=true;revision++;controls();
    try{
      const response=await fetch('/api/output',{method:'POST',headers:{'Content-Type':'application/json','X-Hue-Panel':'1'},
        body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(22000)});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'Speichern fehlgeschlagen');
      render(result);
      notify(result.applied==='live'?'Zuordnung im laufenden Betrieb übernommen.':'Anbindung gespeichert.');
      document.dispatchEvent(new Event('hue-service-change'));
      setTimeout(()=>$('reload').click(),1400);
    }catch(err){notify(err.message,true)}
    finally{busy=false;controls()}
  };
})();
