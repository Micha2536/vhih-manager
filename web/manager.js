'use strict';
(()=>{
  const form=$('newDevice'), editor=$('deviceEditor');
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
  const meters=[...$('readings').querySelectorAll('input')];
  const choices={local:'Nur lokal',hih:'homee in homee',mqtt:'MQTT Discovery'};
  const routeOf=id=>config.output.ids?.includes(id)?'mqtt':
    config.output.mode==='hih'||config.output.hihIds?.includes(id)?'hih':'local';
  const channel=input('channel'),ip=input('ip'),route=input('route');
  let editing,checking=false,sequence=0,probe,originalRoute,autoName='';
  function resetProbe(){
    sequence++;
    checking=false;
    probe=null;
    $('channelLabel').hidden=true;
    channel.parentElement.hidden=false;
    channel.disabled=input('module').value!=='shelly';
    for(const box of meters)box.disabled=false;
    $('probeInfo').textContent='IP eingeben oder im LAN suchen. Kanal 0 ist der erste Schalter.';
  }
  function showChannel(){
    const current=probe.channels.find(c=>c.channel===Number($('channels').value));
    channel.value=current.channel;
    for(const box of meters){
      box.disabled=!current.fields.includes(box.value);
      if(box.disabled)box.checked=false;
    }
    $('probeInfo').textContent=probe.model+' · Kanal '+current.channel+' · '+(current.on?'Ein':'Aus')+
      (current.fields.length?' · Messwerte auswählbar':' · Keine Messwerte');
    if(!input('name').value||input('name').value===autoName){
      autoName=probe.name.slice(0,48)+(probe.channels.length>1?' · Kanal '+current.channel:'');
      input('name').value=autoName;
    }
  }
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
      const select=$('channels');
      select.replaceChildren(...data.channels.map(c=>new Option(String(c.channel),String(c.channel))));
      if(data.channels.some(c=>c.channel===channel.valueAsNumber))select.value=channel.value;
      $('channelLabel').hidden=false;
      channel.parentElement.hidden=channel.disabled=true;
      showChannel();
    }catch(error){if(ticket===sequence)note.textContent=error.message||'Abfrage fehlgeschlagen.'}
    finally{if(ticket===sequence){checking=false;$('formError').textContent=''}}
  }
  $('found').onchange=e=>{if(e.target.value){ip.value=e.target.value;lookup(false)}};
  $('scan').onclick=()=>lookup(true);
  $('probe').onclick=()=>lookup(false);
  $('channels').onchange=showChannel;
  ip.oninput=()=>{$('found').value='';resetProbe()};
  editor.onclose=()=>{sequence++};
  route.onchange=()=>$('writeOption').hidden=route.value!=='mqtt';
  function fieldsChanged(){
    const shelly=input('module').value==='shelly';
    $('shellyFields').hidden=!shelly;
    ip.disabled=!shelly;
    ip.required=shelly;
    resetProbe();
    $('effect').textContent=(shelly?'Shelly ab Gen 2 ohne Passwort. ':'Virtuelles Licht mit Dimmer. ')+
      'Weitere Wege unter „Anbindung“ aktivieren. Beim Speichern startet der Dienst für alle Module neu.';
  }
  function add(id,device){
    if(!config||busy)return;
    editing=device;
    form.reset();
    autoName='';
    $('found').hidden=true;
    editor.dataset.revision=config.revision;
    input('module').value=id;
    input('module').disabled=!!device;
    input('name').value=device?.name||'';
    ip.value=device?.ip||'';
    channel.value=device?.channel??0;
    for(const box of meters)box.checked=device?.fields?.includes(box.value)??!!device?.meters;
    const mode=config.output.mode;
    const options=mode==='parallel'?['local','hih','mqtt']:mode==='mqtt'?['local','mqtt']:[mode];
    route.replaceChildren(...options.map(key=>new Option(choices[key],key)));
    originalRoute=route.value=routeOf(device?.id);
    input('allow').checked=!!config.output.write?.includes(device?.id);
    route.onchange();
    $('editorTitle').textContent=device?'Gerät bearbeiten · #'+device.id:'Gerät anlegen';
    form.querySelector('[type=submit]').textContent=device?'Änderungen speichern':'Anlegen und Dienst starten';
    fieldsChanged();
    $('formError').textContent='';
    editor.showModal();
    editor.scrollTop=0;
    input('name').focus();
  }
  async function change(payload){
    if(busy)return;
    busy=true;revision++;controls();
    form.querySelector('button[type=submit]').disabled=true;
    try{
      const response=await fetch('/api/modules',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},
        body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(18000)});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'Speichern fehlgeschlagen');
      editor.close();
      render(data);
      document.dispatchEvent(new Event('hue-service-change'));
      notify('Gespeichert. '+(data.canStart?'Der Dienst startet mit der neuen Geräteliste.':'Alle Geräte sind pausiert.'));
      setTimeout(()=>$('reload').click(),1200);
    }catch(error){
      if(editor.open)$('formError').textContent=error.message;
      else notify(error.message,true);
    }finally{
      busy=false;controls();form.querySelector('button[type=submit]').disabled=false;
    }
  }
  $('provider').onchange=fieldsChanged;
  $('addDevice').onclick=()=>add('shelly');
  $('cancelEditor').onclick=()=>editor.close();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(checking){
      $('formError').textContent='Bitte warte, bis die Suche oder Prüfung abgeschlossen ist.';
      return;
    }
    const payload={action:editing?'edit':'add',id:editing?.id,revision:Number(editor.dataset.revision),
      module:input('module').value,name:input('name').value,ip:ip.value.trim(),channel:channel.valueAsNumber,
      route:route.value,write:input('allow').checked,fields:meters.filter(b=>b.checked&&!b.disabled).map(b=>b.value)};
    const warnings=[];
    if(editing){
      if(originalRoute!==payload.route)warnings.push((originalRoute==='mqtt'?'Die MQTT-Anmeldung wird entfernt. ':'')+'homee übernimmt IDs und Automationen beim Wechsel nicht automatisch.');
      if(editing.ip&&(editing.ip!==payload.ip||editing.channel!==payload.channel))
        warnings.push('Bisherige Befehle für #'+editing.id+' gehen an den neuen Anschluss.');
      if(meters.some(b=>(editing.fields?.includes(b.value)||editing.meters)&&!payload.fields.includes(b.value)))
        warnings.push('Bisherige Messwerte entfallen. Bitte Automationen prüfen.');
    }
    if(warnings.length&&!await ask('Änderungen übernehmen?',warnings.join(' '),'Übernehmen'))return;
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
    const signature=JSON.stringify([config.revision,config.modules,config.paired]);
    if(previous===signature)return;
    previous=signature;
    const catalog=$('catalog'), list=$('manualList');
    catalog.replaceChildren();list.replaceChildren();
    for(const m of config.modules){
      const hue=m.id==='hue',count=m.devices.filter(d=>d.enabled).length;
      const card=el('article',null,'card integration '+m.id);
      const top=el('div',null,'moduleTop');
      const icon=el('span',null,'tile');
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('class','i');
      const use=document.createElementNS(svg.namespaceURI,'use');
      use.setAttribute('href',hue?'#layers':m.id==='shelly'?'#chip':'#bulb');
      svg.append(use);icon.append(svg);
      const status=hue?(config.paired?'Gekoppelt':'Nicht gekoppelt'):count?count+' aktiv':'Nicht eingerichtet';
      top.append(icon,el('span',status,(hue?config.paired:count)?'badge ready':'badge'));
      const action=button(hue?(config.paired?'Hue-Panel öffnen  →':'Hue Bridge koppeln  →'):m.id==='shelly'?'＋ Shelly anlegen':'＋ Testlicht anlegen',
        ()=>hue?document.querySelector('[data-view=settings]').click():add(m.id),hue?'primary':'');
      card.append(top,el('h2',m.name),el('p',m.description),action);
      catalog.append(card);
      for(const device of m.devices){
        const row=el('div',null,'row');
        const info=el('div');
        info.append(el('strong',device.name),el('small','#'+device.id+' · '+m.name+(device.ip?' · '+device.ip+' · Kanal '+device.channel:'')+' · '+choices[routeOf(device.id)]));
        const badge=el('span','Pausiert','badge');
        if(device.enabled)badge.dataset.stateId=device.id;
        if(!device.ip)badge.dataset.virtual='1';
        info.append(badge);
        const toggle=button(device.enabled?'Pausieren':'Aktivieren',async()=>{
          const rev=config.revision;
          if(await ask(device.enabled?'Gerät pausieren?':'Gerät aktivieren?',device.name+' behält seine ID. Der Dienst für alle Module wird neu gestartet.','Übernehmen'))
            change({action:'toggle',id:device.id,revision:rev,enabled:!device.enabled});
        });
        const actions=el('div',null,'actions');
        actions.append(button('Bearbeiten',()=>add(m.id,device)),toggle);
        row.append(info,actions);list.append(row);
      }
    }
    updateStates();
    if(!list.children.length)list.append(el('p','Hue-Geräte erscheinen nach dem Koppeln automatisch unter „Geräte“.','manualEmpty'));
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
          label.hidden=select.value!=='mqtt'||!(d.controls?.[1]||old.write?.includes(d.id));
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
    if(!await ask('Anbindung ändern?',labels[payload.mode]+(withMqtt()?' · '+payload.ids.length+' MQTT-Geräte':'')+(payload.mode==='parallel'?' · '+payload.hihIds.length+' HiH-Geräte':'')+'. Der Dienst startet neu. Abgewählte MQTT-Geräte werden beim bisherigen Broker abgemeldet. Vorhandene homee-Automationen können betroffen sein.','Übernehmen'))return;
    busy=true;revision++;controls();
    try{
      const response=await fetch('/api/output',{method:'POST',headers:{'Content-Type':'application/json','X-Hue-Panel':'1'},
        body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(22000)});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'Speichern fehlgeschlagen');
      render(result);
      notify('Anbindung gespeichert.');
      document.dispatchEvent(new Event('hue-service-change'));
      setTimeout(()=>$('reload').click(),1400);
    }catch(err){notify(err.message,true)}
    finally{busy=false;controls()}
  };
})();
