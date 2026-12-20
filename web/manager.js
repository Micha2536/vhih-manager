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
  function fieldsChanged(){
    const shelly=input('module').value==='shelly';
    $('shellyFields').hidden=!shelly;
    for(const field of ['ip','meters','channel'])input(field).disabled=!shelly;
    input('ip').required=shelly;
    $('effect').textContent=(shelly?'Lokale Shelly-RPC ohne Passwort. Kanal 0 ist der erste Schalter.':'Virtuelles Licht mit Schalter und Dimmer. Es ist keine Hardware nötig.')+
      ' Der gemeinsame Dienst startet neu. Die Verbindung zu homee wird kurz unterbrochen.';
  }
  function add(id){
    if(!config||busy)return;
    form.reset();
    editor.dataset.revision=config.revision;
    input('module').value=id;
    fieldsChanged();
    $('formError').textContent='';
    editor.showModal();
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
  form.onsubmit=e=>{
    e.preventDefault();
    change({action:'add',revision:Number(editor.dataset.revision),module:input('module').value,
      name:input('name').value,ip:input('ip').value.trim(),channel:input('channel').valueAsNumber,meters:input('meters').checked});
  };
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
        info.append(el('strong',device.name),el('small','#'+device.id+' · '+m.name+(device.ip?' · '+device.ip+' · Kanal '+device.channel:'')+(device.enabled?'':' · Pausiert')));
        const toggle=button(device.enabled?'Pausieren':'Aktivieren',async()=>{
          const rev=config.revision;
          if(await ask(device.enabled?'Gerät pausieren?':'Gerät aktivieren?',device.name+' behält seine ID. Der Dienst für alle Module wird neu gestartet.','Übernehmen'))
            change({action:'toggle',id:device.id,revision:rev,enabled:!device.enabled});
        });
        row.append(info,toggle);list.append(row);
      }
    }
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
