'use strict';
// Dynamic fields are restricted to the currently selected module.
function sourceEditor(module,source,changed,editing){
  const root=$('sourceFields');
  root.replaceChildren();
  root.hidden=!['audio','roborock','homeconnect','zwave','sonos','bosch','modbus','mqtt','motionblinds','velux'].includes(module);
  if(root.hidden)return null;
  if(module==='audio')return audioEditor(root,source,editing?.id);
  if(module==='roborock')return robotEditor(root,source,changed);
  if(module==='homeconnect')return applianceEditor(root,source);
  if(module==='zwave')return waveEditor(root,source,changed);
  if(module==='sonos')return sonosEditor(root,source);
  if(module==='bosch')return boschEditor(root,source,changed,editing);
  if(module==='velux')return veluxEditor(root,source);
  if(module==='motionblinds')return motionEditor(root,source);
  return mappingEditor(root,source,module,changed);
}

function motionEditor(root,source){
  const form=$('newDevice'),submit=form.querySelector('button[type=submit]');
  const registered=config.modules.find(m=>m.id==='motionblinds').devices;
  const hosts=[...new Set(registered.map(d=>d.source.host))];
  const known=new Map(registered.map(d=>[d.source.mac,d]));
  const defaultHost=source?.host||(hosts.length===1?hosts[0]:'');
  let ticket,rows=[],seq=0,controller,replace=false;
  function make(tag,text,cls){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  const main=make('div',null,'sourceGrid');
  const address=make('label','Gateway-IP'),host=make('input');
  host.value=defaultHost;host.maxLength=15;host.placeholder='192.168.1.31';
  host.required=true;host.inputMode='decimal';host.id='motionHost';
  address.append(host);
  if(hosts.length){
    const suggestions=make('datalist');
    suggestions.id='knownGateways';host.setAttribute('list',suggestions.id);
    for(const ip of hosts)suggestions.append(new Option(ip,ip));
    address.append(suggestions);
  }
  const access=make('label','Zugang'),mode=make('select');
  mode.id='motionMode';
  mode.append(new Option('Gespeichert oder Secretcode','auto'),new Option('Node-RED · Access Token','node-red'));
  access.append(mode);
  const secret=make('label','Secretcode'),key=make('input');
  key.type='password';key.autocomplete='new-password';key.id='motionKey';
  secret.append(key);
  const voltageLabel=make('label','Akkuspannung in HiH'),voltage=make('select');
  voltage.id='motionVoltage';
  voltage.append(new Option('Software-Version · Text','45'),new Option('Aktueller Verbrauch · V','3'),
    new Option('Spannung · V','195'));
  voltage.value=String(source?.voltageType??45);
  voltageLabel.append(voltage);
  main.append(address,access,secret,voltageLabel);
  const search=make('button','Geräte abfragen','motionSearch');
  search.type='button';
  const notice=make('small');notice.setAttribute('role','status');
  const results=make('div',null,'motors');
  root.append(main,search,notice,results);
  function refresh(){
    const n=rows.filter(r=>r.box.checked).length;
    submit.disabled=!(ticket&&n)&&!(source&&!ticket&&host.value===source.host&&!key.value&&!search.disabled);
    if(!source)submit.textContent=n===1?'1 Gerät übernehmen':n?n+' Geräte übernehmen':'Geräte übernehmen';
  }
  function invalidate(){
    seq++;controller?.abort();
    ticket=null;replace=false;rows=[];results.replaceChildren();
    search.disabled=false;
    const direct=mode.value==='node-red';
    secret.firstChild.textContent=direct?'Access Token':'Secretcode';
    key.placeholder=direct?'32 Hex-Zeichen':hosts.includes(host.value)?'Gespeichert oder neu':'Gateway-Schlüssel';
    notice.textContent=direct?'Den Wert access_token aus Node-RED verwenden. Bei gespeichertem Token leer lassen. Empfang über UDP 33465.':source?'Aktueller Motor · '+source.mac+' · Für Änderungen am Gateway erneut abfragen.':
      'Für gespeicherte Zugänge das Feld leer lassen. Sonst den festen Secretcode eingeben.';
    $('formError').textContent='';
    refresh();
  }
  mode.onchange=()=>{key.value='';invalidate()};
  host.oninput=key.oninput=invalidate;
  invalidate();
  function show(motor,verified){
    const current=source?.mac===motor.mac;
    const existing=known.get(motor.mac);
    const locked=!verified||!!(existing&&!current);
    const row=make('div',null,'channelGroup');
    const label=make('label',null,'motorChoice');
    const box=make('input');
    box.type=source?'radio':'checkbox';
    if(source)box.name='motionSelection';
    box.disabled=locked;box.checked=!!current&&!locked;
    const info=make('span');
    const position=motor.position==null?'':' · '+motor.position+' %';
    info.append(make('strong',existing?.name||motor.name),make('small',motor.mac+position+(motor.port?' · UDP '+motor.port:'')));
    if(motor.issue)info.append(make('small',motor.issue));
    label.append(box,info);
    if(existing)label.append(make('span',current?'Aktuell':'Angelegt','badge ready'));
    row.append(label);
    const name=make('input');
    if(!source&&!locked){
      name.value=motor.name;name.maxLength=60;
      name.setAttribute('aria-label','Gerätename '+motor.mac);
      name.hidden=true;row.append(name);
    }
    rows.push({box,name,mac:motor.mac});
    box.onchange=()=>{
      name.hidden=!box.checked;
      name.required=box.checked;
      refresh();
    };
    results.append(row);
  }
  search.onclick=async()=>{
    invalidate();
    const id=seq;
    controller=new AbortController();
    const request=controller;
    const timer=setTimeout(()=>request.abort(),17000);
    search.disabled=true;submit.disabled=true;
    notice.textContent='Gateway wird abgefragt …';
    try{
      const response=await fetch('/api/motion/search',{method:'POST',redirect:'error',cache:'no-store',
        headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},signal:controller.signal,
        body:JSON.stringify({host:host.value.trim(),key:key.value,mode:mode.value})});
      const data=await response.json();
      if(id!==seq||!root.contains(main))return;
      if(!response.ok)throw Error(data.error||'Gateway nicht erreichbar.');
      ticket=data.token;replace=data.replace;
      if(ticket){key.value='';key.placeholder='Abfrage erfolgreich'}
      for(const d of data.devices)show(d,!!ticket);
      notice.textContent=!rows.length?'Keine unterstützten Motoren gefunden.':
        !ticket?'Keine bestätigte Position. Details stehen beim jeweiligen Motor.':
        rows.length+(rows.length===1?' Motor gefunden.':' Motoren gefunden.')+
          (source?' Motor auswählen.':' Gewünschte Geräte auswählen und benennen.');
    }catch(e){if(id===seq)notice.textContent=e.name==='AbortError'?'Zeitüberschreitung beim Gateway.':e.message}
    finally{clearTimeout(timer);if(id===seq){search.disabled=false;refresh()}}
  };
  host.onkeydown=key.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search.click()}};
  return {
    writable:()=>true,
    focus:()=>host.focus(),
    dispose(){seq++;controller?.abort();key.value='';ticket=null},
    get:()=>source,
    prepare(payload,warnings){
      if(submit.disabled)return false;
      payload.voltageType=Number(voltage.value);
      if(payload.voltageType===3&&source?.voltageType!==3)
        warnings.push('homee kann die Spannung bei der Verbrauchsauswertung mitzählen.');
      if(!ticket){
        if(!source)return false;
        payload.source={...source,voltageType:payload.voltageType};
        return true;
      }
      const motors=rows.filter(r=>r.box.checked).map(r=>({mac:r.mac,name:source?payload.name:r.name.value.trim()}));
      if(!motors.length)return false;
      payload.scan=ticket;payload.motors=motors;
      if(source)payload.source={host:host.value.trim(),mac:motors[0].mac};
      if(replace)warnings.push('Der neue Zugang ersetzt den gespeicherten Zugang für alle Motoren dieses Gateways.');
      return true;
    }
  };
}

function veluxEditor(root,source){
  function make(tag,text,cls){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  const submit=$('newDevice').querySelector('[type=submit]');
  const registered=config.modules.find(m=>m.id==='velux').devices;
  if(source){
    root.append(make('small','VELUX ACTIVE · '+(source.window?'Dachfenster · Beta':'Antrieb')+' · Haus '+source.home+' · Motor '+source.motor));
    return {get:()=>source,writable:()=>true};
  }
  const grid=make('div',null,'sourceGrid');
  const email=make('input'),password=make('input');
  email.type='email';email.id='veluxEmail';email.autocomplete='off';
  password.type='password';password.id='veluxPassword';password.autocomplete='new-password';
  for(const [text,input] of [['VELUX E-Mail',email],['Passwort',password]]){
    const label=make('label',text);
    label.append(input);grid.append(label);
  }
  const search=make('button','Geräte abrufen','motionSearch');
  search.type='button';search.id='veluxSearch';
  const notice=make('small');notice.setAttribute('role','status');
  const list=make('div',null,'motors');
  root.append(grid,make('small','Melde dich über eine geschützte Verbindung mit deinem VELUX-Konto an. Der App-Zugang ist bereits eingerichtet. Für spätere Abfragen beide Felder leer lassen. Das Passwort wird nicht gespeichert.'),search,notice,list);
  const pairing=make('div');
  root.insertBefore(pairing,list);
  let rows=[],ticket,controller,pairBusy=false;
  const gatewayKey=d=>d.home+'/'+d.bridge;
  function showGateways(){
    pairing.replaceChildren();
    const seen=new Set();
    for(const {d} of rows){
      const key=gatewayKey(d);
      if(!d.window||seen.has(key))continue;
      seen.add(key);
      const group=make('div',null,'channelGroup');
      pairing.append(group);
      group.append(make('strong',d.house+' · Gateway '+(d.bridge||'unbekannt')),make('span','Fenster · Beta','windowBeta'));
      const note=make('small');
      note.setAttribute('role','status');
      if(d.paired||!d.bridge){
        note.textContent=d.paired?'Fenstersteuerung gekoppelt':'Gateway-Zuordnung fehlt. Bitte VELUX erneut abfragen.';
        group.append(note);continue;
      }
      const label=make('label','Lokale Gateway-IP'),ip=make('input');
      ip.placeholder='192.168.1.30';ip.maxLength=15;ip.inputMode='decimal';label.append(ip);
      const button=make('button','Kopplung starten','motionSearch');
      button.type='button';
      note.textContent='Erst nach dem Start die Konfigurationstaste am grün blinkenden Gateway kurz drücken.';
      group.append(label,button,note);
      let step='begin';
      button.onclick=async()=>{
        if(pairBusy||!ticket)return;
        const scan=ticket;
        pairBusy=true;refresh();
        button.disabled=search.disabled=ip.disabled=email.disabled=password.disabled=true;
        note.textContent=step==='begin'?'Kopplung wird angefordert …':'Gateway wird gekoppelt …';
        try{
          const res=await fetch('/api/velux/pair',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},
            redirect:'error',signal:AbortSignal.timeout(20000),body:JSON.stringify({step,scan,ip:ip.value.trim(),home:d.home,bridge:d.bridge})});
          const result=await res.json();
          if(!result.ok)throw Error(result.error||'Kopplung fehlgeschlagen.');
          if(scan!==ticket)return;
          if(step==='begin'){
            step='finish';
            note.textContent='Bei grün blinkender LED die Konfigurationstaste kurz drücken. Danach hier bestätigen.';
            button.textContent='Taste gedrückt · Kopplung abschließen';
          }else{
            for(const row of rows)if(gatewayKey(row.d)===key)row.d.paired=true;
            showGateways();
          }
        }catch(e){
          step='begin';button.textContent='Kopplung erneut starten';note.textContent=e.message;
        }finally{
          pairBusy=false;button.disabled=search.disabled=email.disabled=password.disabled=false;
          ip.disabled=step==='finish';refresh();
        }
      };
    }
  }
  function refresh(){
    for(const {box,d,known,name,kind} of rows){
      box.disabled=pairBusy||!!(known&&(!d.window||known.source.window))||(d.window&&!d.paired);
      kind.disabled=pairBusy;
      if(box.disabled&&!pairBusy)box.checked=false;
      name.hidden=!box.checked;
      name.required=box.checked;
    }
    const n=rows.filter(r=>r.box.checked).length;
    submit.disabled=pairBusy||!ticket||!n;
    submit.textContent=n?n+' '+(n===1?'Gerät':'Geräte')+' übernehmen':'Geräte übernehmen';
  }
  function reset(){
    controller?.abort();controller=null;
    rows=[];ticket=null;list.replaceChildren();pairing.replaceChildren();notice.textContent='';
    search.disabled=false;refresh();
  }
  email.oninput=password.oninput=reset;
  email.onkeydown=password.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search.click()}};
  reset();
  search.onclick=async()=>{
    reset();
    if(!email.reportValidity())return;
    if(!!email.value.trim()!==!!password.value){notice.textContent='E-Mail und Passwort zusammen eingeben.';return}
    const request=controller=new AbortController();
    const timer=setTimeout(()=>request.abort(),47000);
    search.disabled=true;
    notice.textContent='Häuser und Antriebe werden abgerufen …';
    try{
      const body=JSON.stringify({email:email.value.trim(),password:password.value});
      password.value='';
      const res=await fetch('/api/velux/search',{method:'POST',redirect:'error',cache:'no-store',
        headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body,signal:request.signal});
      const data=await res.json();
      if(controller!==request)return;
      if(!res.ok)throw Error(data.error||'VELUX nicht erreichbar.');
      email.value='';ticket=data.token;
      for(const d of data.devices){
        const known=registered.find(r=>r.source.motor===d.motor);
        if(known?.source.window)d.window=true;
        const row=make('div',null,'channelGroup'),label=make('label',null,'motorChoice');
        const box=make('input'),info=make('span'),name=make('input');
        box.type='checkbox';box.disabled=!!known;
        info.append(make('strong',known?.name||d.name),make('small',d.house+' · '+d.motor+' · '+(d.window?'Dachfenster':d.veluxType||'Typ unbekannt')),
          make('small',(d.position==null?'Position unbekannt':d.position+' % geschlossen')+(d.bridge?'':' · Bridge unbekannt')));
        if(d.window)info.querySelector('strong').append(make('span','Beta','windowBeta'));
        label.append(box,info);
        if(known)label.append(make('span','Angelegt','badge ready'));
        row.append(label);
        name.value=d.name;name.maxLength=60;name.hidden=true;
        name.setAttribute('aria-label','Gerätename '+d.name);
        box.onchange=()=>{name.hidden=!box.checked;name.required=box.checked;refresh()};
        const kind=make('select');
        if(!d.window&&!d.veluxType){
          kind.add(new Option('Rollladen','blind'));kind.add(new Option('Dachfenster · Beta','window'));
          kind.setAttribute('aria-label','Gerätetyp '+d.name);
          kind.onchange=()=>{d.window=kind.value==='window';showGateways();refresh()};
          row.append(kind);
        }
        if(!known)row.append(name);
        else if(!known.source.window&&(!d.veluxType||d.window))
          row.append(make('small','Als Fenster übernehmen behält ID, Namen und Übertragungsweg.'));
        list.append(row);
        rows.push({box,name,d,known,kind});
      }
      showGateways();
      notice.textContent=(rows.length?rows.length+' Antriebe gefunden. Auswahl markieren und Namen prüfen.':'Keine VELUX-Antriebe vom Typ NXO gefunden.')+' '+data.warnings.join(' ');
      refresh();
    }catch(e){if(controller===request)notice.textContent=request.signal.aborted?'Zeitüberschreitung bei VELUX.':e.message}
    finally{clearTimeout(timer);if(controller===request)search.disabled=false}
  };
  return {
    writable:()=>true,focus:()=>email.focus(),get:()=>undefined,
    dispose(){reset();password.value='';email.value=''},
    prepare(payload){
      if(!ticket||submit.disabled)return false;
      payload.scan=ticket;
      payload.motors=rows.filter(r=>r.box.checked).map(({d,name})=>({home:d.home,motor:d.motor,window:d.window,name:name.value.trim()}));
      return !!payload.motors.length;
    }
  };
}
