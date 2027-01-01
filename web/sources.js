'use strict';
// Dynamic fields are restricted to the currently selected module.
function sourceEditor(module,source,changed,editing,editExisting){
  const root=$('sourceFields');
  root.replaceChildren();
  root.hidden=!['enocean','echo','audio','roborock','homeconnect','zwave','sonos','bosch','modbus','mqtt','motionblinds','velux'].includes(module);
  if(root.hidden)return null;
  if(module==='enocean')return enoceanEditor(root,source,editExisting,changed,editing);
  if(module==='echo')return echoEditor(root,source);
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

function enoceanEditor(root,source,editExisting,changed=()=>{},editing){
  const grid=document.createElement('div');
  grid.className='sourceGrid';
  root.append(grid);
  function add(tag,text,cls='full'){
    const node=document.createElement(tag);
    node.className=cls;
    node.textContent=text;
    grid.append(node);
    return node;
  }
  const status=add('strong','USB-Stick wird geprüft …');
  status.setAttribute('role','status');
  const help=add('small','');
  const diag=add('details','');
  const title=document.createElement('summary');
  title.textContent='EnOcean · Funkdiagnose';
  const instructions=document.createElement('p');
  instructions.textContent='Alle empfangenen ERP1-Funktelegramme vor der Geräteauswertung, auch Wiederholungen und unbekannte Profile. Für den NodOn 35 Minuten wählen und den Tab im Vordergrund lassen. Die Diagnose sendet keine Funkbefehle.';
  const filter=document.createElement('input'),pick=document.createElement('select'),duration=document.createElement('select');
  filter.placeholder='Leer für alle Sender';
  filter.autocomplete='off';
  filter.value=source?.sender||'';
  pick.add(new Option('Alle Sender',''));
  for(const d of config.modules.find(m=>m.id==='enocean').devices)
    pick.add(new Option(d.name+' · '+d.source.sender,d.source.sender));
  pick.value=filter.value;
  pick.onchange=()=>{filter.value=pick.value};
  filter.oninput=()=>{pick.value=filter.value.trim().toUpperCase()};
  duration.add(new Option('3 Minuten',180));
  duration.add(new Option('35 Minuten · z. B. NodOn',2100));
  if(source?.kind==='motion')duration.value='2100';
  diag.append(title,instructions);
  for(const [text,input] of [['Gerät',pick],['Sender-ID',filter],['Messdauer',duration]]){
    const label=document.createElement('label');
    label.textContent=text;label.append(input);diag.append(label);
  }
  const start=document.createElement('button'),report=document.createElement('textarea'),notice=document.createElement('small');
  start.type='button';
  start.disabled=true;
  start.textContent='Aufzeichnung starten';
  report.readOnly=true;
  report.hidden=true;
  report.rows=9;
  report.style.width='100%';
  report.setAttribute('aria-label','Telegramme zum Kopieren');
  report.onclick=()=>report.select();
  diag.append(start,notice,report);
  let recording,traceTimer;
  function finishTrace(message){
    clearTimeout(traceTimer);
    recording?.abort();
    recording=null;
    filter.disabled=pick.disabled=duration.disabled=false;
    start.textContent='Aufzeichnung starten';
    notice.textContent=message;
  }
  start.onclick=async()=>{
    if(recording)return finishTrace('Beendet. Zum Kopieren ins Textfeld klicken.');
    const sender=filter.value.trim().replace(/[: -]/g,'').toUpperCase();
    if(sender&&!/^[A-F0-9]{8}$/.test(sender)){notice.textContent='Bitte acht Hex-Zeichen eingeben.';filter.focus();return}
    filter.disabled=pick.disabled=duration.disabled=true;
    const controller=recording=new AbortController(),end=Date.now()+Number(duration.value)*1000;
    let count=0;
    const lines=[];
    report.hidden=false;
    report.value='';
    start.textContent='Aufzeichnung stoppen';
    notice.textContent='Starte Empfang …';
    let after;
    async function readTrace(){
      try{
        const query=new URLSearchParams({sender});
        if(after!=null)query.set('after',after);
        const r=await fetch('/api/enocean/trace?'+query,{headers:{'X-Hue-Panel':'1'},cache:'no-store',signal:controller.signal});
        if(!r.ok)throw Error();
        const data=await r.json();
        if(recording!==controller)return;
        if(data.gap)lines.push('— Empfangslücke —');
        count+=data.frames.length;
        after=data.cursor;
        for(const f of data.frames){
          const time=new Date(f.time).toLocaleTimeString('de-DE',{fractionalSecondDigits:3,hour:'2-digit',minute:'2-digit',second:'2-digit'});
          const name=known.find(d=>d.source.sender===f.sender)?.name;
          lines.push([time,f.sender,name,f.org,f.bytes,'Status '+f.status,f.rssi==null?'':f.rssi+' dBm',f.hint].filter(Boolean).join(' · '));
        }
        if(lines.length>500)lines.splice(0,lines.length-500);
        if(data.gap||data.frames.length){
          report.value=lines.join('\n');
          report.scrollTop=report.scrollHeight;
        }
        const seconds=Math.ceil((end-Date.now())/1000);
        if(seconds<=0)return finishTrace('Beendet. Zum Kopieren ins Textfeld klicken.');
        notice.textContent='Empfang aktiv · '+seconds+' s · '+count+' Telegramme · letzte 500 Zeilen';
        traceTimer=setTimeout(readTrace,500);
      }catch{if(recording===controller)finishTrace('Empfang unterbrochen. Bitte neu starten.')}
    }
    await readTrace();
  };
  const learn=add('button','Anlernen starten · 60 s');
  learn.type='button';
  learn.disabled=true;
  const note=add('small','Du kannst die Sender-ID auch von Hand eintragen.');
  const results=add('div','');
  const profile=document.createElement('select'),id=document.createElement('input');
  const kinds={fsb:'Eltako FSB61NP-230V · Rollladen (Beta)',motion:'NodOn PIR-2-1-00 · Bewegungsmelder · A5-07-03',climate:'Temperatur und Luftfeuchte · A5-04-03',contact:'Kontakt · D5-00-01',handle:'Fenstergriff · F6-10-00',ft55:'FT55 · F6-02-01'};
  for(const [key,name] of Object.entries(kinds))profile.add(new Option(name,key));
  profile.value=source?.kind||'contact';
  profile.disabled=!!source;
  id.placeholder='z. B. 01AB23CD';
  id.required=true;
  id.value=source?.sender||'';
  id.autocomplete='off';
  add('label','Gerätetyp','').append(profile);
  const reset=document.createElement('input');
  reset.type='number';reset.min='0';reset.max='86400';reset.step='1';reset.required=true;
  reset.value=source?.resetSeconds??120;
  const tx=document.createElement('select');
  tx.add(new Option('Nur Empfang','0'));
  const reserved=new Set(config.modules.find(m=>m.id==='enocean').devices.map(d=>d.source.channel));
  for(let i=1;i<=127;i++)if(!reserved.has(i)||source?.channel===i)tx.add(new Option('Virtueller Richtungstaster · Kanal '+i,String(i)));
  tx.value=String(source?.channel||0);
  const txField=add('label','Steuerung (Beta)');
  txField.append(tx);
  const txHint=add('small','Für die Suche ohne Wandtaster einen freien Sendekanal wählen. Am Aktor Bestätigungstelegramme aktivieren und den Lernmodus für Richtungstaster wählen. „Auf“ einmal senden. Bleibt die Aktor-ID leer, nach dem Einlernen im Normalbetrieb erneut drücken. Nur bei gemeldetem Fahrtstart folgt ein Stoppversuch. Fahrweg freihalten und lokale Bedienung bereithalten.');
  const trial=add('div','');
  trial.className='full sourceGrid';
  trial.hidden=true;
  let travel=source?.travel,trialStart=0;
  let refreshTrial=()=>{};
  const sameActor=()=>id.value.trim().replace(/[: -]/g,'').toUpperCase()===source?.sender;
  if(source?.kind==='fsb'){
    trial.hidden=false;
    const title=document.createElement('strong'),help=document.createElement('small');
    const info=document.createElement('small'),message=document.createElement('small');
    const begin=document.createElement('button'),controls=document.createElement('div');
    for(const element of [title,help,info,message,begin,controls])element.className='full';
    title.textContent='Probelauf · Position messen';
    help.textContent='Messung starten, dann von einer bestätigten Endlage vollständig zur anderen und wieder zurück fahren. Jede Richtung einzeln auslösen. Fahrweg freihalten. Ein Zwischenstopp unterbricht die Messfahrt. 0 % offen · 100 % geschlossen.';
    controls.classList.add('motorButtons');
    begin.type='button';
    begin.textContent='Messung starten';
    trial.append(title,help,begin,controls,info,message);
    const describe=t=>t?'Auf '+t.up.toFixed(1).replace('.',',')+' s · Ab '+t.down.toFixed(1).replace('.',',')+' s':'Noch keine Fahrzeiten gespeichert.';
    info.textContent=describe(travel);
    controls.hidden=true;
    begin.disabled=true;
    begin.onclick=()=>{
      trialStart=trialStart?0:Date.now()+offset;
      begin.textContent=trialStart?'Messung abbrechen':'Messung starten';
      controls.hidden=!trialStart;
      message.textContent=trialStart?'Messung aktiv. Bei unbekannter Position zuerst eine Endlage anfahren.':'Messung beendet. Eine laufende Fahrt vor Ort stoppen.';
      info.textContent=describe(travel);
    };
    if(source.channel&&editing?.enabled!==false){
      for(const [value,name] of ['Auf','Ab','Stopp'].entries()){
        const button=document.createElement('button');
        button.type='button';button.textContent=name;
        button.onclick=async()=>{
          if(!trialStart||!sameActor()||Number(tx.value)!==source.channel)return;
          button.disabled=true;
          message.textContent='Warte auf Rückmeldung …';
          try{
            const r=await fetch('/api/control',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},redirect:'error',
              body:JSON.stringify({nodeId:editing.id,rid:'enocean-'+editing.id,type:135,value,instance:0})});
            const result=await r.json();
            message.textContent=result.ok&&result.confirmed!==false?'Fahrbefehl bestätigt.':result.error||'Fahrt vor Ort prüfen.';
          }catch{message.textContent='Keine Antwort. Fahrt vor Ort prüfen.'}
          finally{button.disabled=false}
        };
        controls.append(button);
      }
    }else help.textContent+=' Den vorhandenen Wandtaster verwenden.';
    refreshTrial=events=>{
      begin.disabled=!trialStart&&(!online||!sameActor()||Number(tx.value)!==source.channel);
      if(!trialStart)return;
      const e=events.find(e=>e.kind==='fsb'&&e.sender===source.sender);
      const t=e?.travel;
      const up=t?.upRun?.start>=trialStart?t.upRun.seconds:null;
      const down=t?.downRun?.start>=trialStart?t.downRun.seconds:null;
      const state=['Oben · jetzt Ab','Unten · jetzt Auf','Gestoppt · erst Endlage anfahren','Öffnet …','Schließt …'][e?.value];
      info.textContent=(state||'Erst eine Endlage anfahren')+' · Auf '+(up??'–')+' s · Ab '+(down??'–')+' s';
      if(up&&down&&sameActor()){
        travel={up,down};trialStart=0;controls.hidden=true;
        info.textContent=describe(travel)+' · Zum Übernehmen Gerät speichern.';
        begin.textContent='Erneut messen';
        changed();
      }
    };
  }
  const probeButtons=add('div','');
  probeButtons.className='full motorButtons';
  const probeNote=add('small','');
  probeNote.setAttribute('role','status');
  const savedActors=add('div','');
  const recentActors=add('div','');
  let probing=false,online=false,shutters=[],recentKey='';
  const known=config.modules.find(m=>m.id==='enocean').devices;
  function actorChoices(){
    savedActors.hidden=recentActors.hidden=profile.value!=='fsb'||probing;
    if(savedActors.hidden)return;
    const channel=Number(tx.value);
    const key=JSON.stringify([channel,shutters]);
    if(key===recentKey)return;
    recentKey=key;
    savedActors.replaceChildren();
    recentActors.replaceChildren();
    function option(parent,text,action){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=text;
      button.onclick=action;
      parent.append(button);
    }
    function heading(parent,text){
      const label=document.createElement('strong');
      label.textContent=text;
      parent.append(label);
      parent.className='full actorChoices';
    }
    const actors=known.filter(d=>d.source.kind==='fsb');
    if(!source&&actors.length&&editExisting){
      heading(savedActors,'Bereits angelegte Aktoren');
      for(const d of actors)option(savedActors,d.name+' · '+d.source.sender+' · Bearbeiten',()=>editExisting(d,channel));
    }
    heading(recentActors,'Aktorantworten der letzten 2 Minuten');
    for(const e of shutters){
      const used=known.find(d=>d.source.sender===e.sender);
      if(used&&used.source.kind!=='fsb')continue;
      if(used&&source&&source.sender!==e.sender)continue;
      const name=used?' · '+used.name:'';
      const text=e.sender+name+' · '+actorLabel(e)+' · '+new Date(e.time).toLocaleTimeString('de-DE');
      const existing=used&&!source&&editExisting;
      option(recentActors,text+(existing?' · Bearbeiten':' · ID übernehmen'),()=>{
        if(existing)return editExisting(used,channel);
        if(id.value&&id.value!==e.sender&&!confirm('Eingetragene Aktor-ID durch '+e.sender+' ersetzen?'))return;
        id.value=e.sender;
        probeNote.textContent='Aktor-ID '+e.sender+' übernommen. Kanal und Zuordnung vor dem Speichern prüfen.';
        changed();
      });
    }
    if(recentActors.childElementCount===1){
      const empty=document.createElement('small');
      empty.textContent='Noch keine Start- oder Stoppmeldung empfangen. Die Liste aktualisiert sich automatisch.';
      recentActors.append(empty);
    }
  }
  function actorLabel(e){
    if(e.value===2)return 'Stopp · '+(e.tenths/10).toLocaleString('de-DE')+' s';
    return e.value===3?'Start auf':'Start ab';
  }
  for(const up of [true,false]){
    const button=document.createElement('button');
    button.type='button';
    button.textContent=(up?'↑ Auf':'↓ Ab')+' · Aktor-ID suchen';
    button.onclick=()=>probeActor(up);
    probeButtons.append(button);
  }
  function probeState(){
    actorChoices();
    probeButtons.hidden=profile.value!=='fsb'||!Number(tx.value)||editing?.enabled===false;
    for(const button of probeButtons.children)button.disabled=probing||!online;
    learn.disabled=probing||!online;
  }
  async function probeActor(up){
    if(probing||disposed||probeButtons.hidden||!online)return;
    const channel=Number(tx.value);
    probing=true;
    until=0;
    learn.textContent='Anlernen starten · 60 s';
    results.replaceChildren();found.clear();note.textContent='';
    profile.disabled=tx.disabled=true;
    id.readOnly=true;
    probeState();
    probeNote.textContent='Kanal '+channel+' · Warte auf Bestätigung des Aktors …';
    try{
      const response=await fetch('/api/enocean/probe',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(13500),
        body:JSON.stringify({channel,up,nodeId:editing?.id,revision:Number(root.closest('dialog')?.dataset.revision??config.revision)})});
      const result=await response.json();
      if(disposed)return;
      if(!response.ok){probeNote.textContent=result.error||'Suche fehlgeschlagen.';return}
      if(!result.sent){probeNote.textContent='Stick hat den Impuls nicht bestätigt. Fahrzustand prüfen.';return}
      if(!result.sender){
        probeNote.textContent=result.ambiguous?'Mehrere Aktoren haben geantwortet. Keine ID übernommen. Fahrzustand prüfen.':
          result.unexpected?'Abweichende Fahrtrichtung. Keine ID übernommen. Fahrt am Aktor prüfen.':
          'Impuls gesendet. Keine eindeutige Aktorantwort. Kein Stopp gesendet. Fahrt prüfen. Spätere Meldungen erscheinen unter „Aktorantworten“. Bei einem bereits erfassten Aktor „Bearbeiten“ wählen.';
        return;
      }
      const feedback=result.stopped?'Stopp bestätigt · '+(result.tenths/10).toLocaleString('de-DE')+' s.':
        result.ended?'Endlage gemeldet.':result.stationary?'Stoppmeldung empfangen.':'Stopp nicht bestätigt. Fahrt vor Ort prüfen!';
      const used=known.find(d=>d.source.sender===result.sender);
      const entered=id.value.trim().replace(/[: -]/g,'').toUpperCase();
      probeNote.textContent='Aktor '+result.sender+' · '+feedback+' ';
      if(used&&used.id!==editing?.id){
        probeNote.textContent+='Bereits angelegt als „'+used.name+'“.';
        if(!source&&used.source.kind==='fsb'&&editExisting){
          const open=document.createElement('button');
          open.type='button';open.textContent='„'+used.name+'“ bearbeiten';
          open.onclick=()=>editExisting(used,channel);
          probeNote.append(open);
        }
      }else if(entered&&entered!==result.sender){
        probeNote.textContent+='Vorhandene ID bleibt erhalten. Zum Ersetzen Feld leeren und erneut suchen.';
      }else{
        id.value=result.sender;
        probeNote.textContent+='Aktor-ID übernommen. Zuordnung prüfen und speichern.';
        changed();
      }
    }catch{if(!disposed)probeNote.textContent='Antwort fehlt. Fahrzustand vor Ort prüfen.'}
    finally{
      probing=false;
      if(!disposed){profile.disabled=!!source;tx.disabled=false;id.readOnly=false;probeState()}
    }
  }
  const motionLayout=add('label','Bewegung zurücksetzen nach (Sekunden)','');
  motionLayout.append(reset);
  const motionHint=add('small','Jede Bewegung startet die Zeit neu. 0 wartet ausschließlich auf eine Meldung des Sensors. Beim Anlernen die Pairing-Taste kurz drücken.');
  const model=document.createElement('select');
  model.add(new Option('Allgemeiner Magnetkontakt','generic'));
  model.add(new Option('EASYFIT EMCSA · S3001-C320','emcsa'));
  model.value=source?.model==='emcsa'?'emcsa':'generic';
  const contact=add('label','Kontaktmodell','');
  contact.append(model);
  const extraClimate=document.createElement('select');
  extraClimate.add(new Option('Nur Kontakt','no'));
  extraClimate.add(new Option('Kontakt + Temperatur und Luftfeuchte · A5-04-03','yes'));
  extraClimate.value=source?.climate?'yes':'no';
  const extraLayout=add('label','Messwerte derselben Sender-ID','');
  extraLayout.append(extraClimate);
  const extraHint=add('small','');
  const contactHint=add('small','');
  const senderLabel=add('label','','');
  const senderText=document.createElement('span');
  senderLabel.append(senderText,id);
  const rocker=document.createElement('select');
  rocker.add(new Option('Einzelwippe · 2 Tasten','single'));
  rocker.add(new Option('Doppelwippe · 4 Tasten','double'));
  rocker.value=source?.rocker||'double';
  const layout=add('label','Wippenausführung');
  layout.append(rocker);
  const hint=add('small','');
  function showLayout(){
    probeNote.hidden=txField.hidden=txHint.hidden=tx.disabled=profile.value!=='fsb';
    probeState();
    motionLayout.hidden=motionHint.hidden=reset.disabled=profile.value!=='motion';
    contact.hidden=extraLayout.hidden=profile.value!=='contact';
    extraHint.hidden=contact.hidden;
    extraHint.textContent=extraClimate.value==='yes'?'Zusätzliche Werte nur aus A5-04-03. D5 meldet weiterhin den Kontakt.':'Nur bei zusätzlichem A5-04-03-Telegramm derselben ID die Klimawerte aktivieren.';
    contactHint.hidden=contact.hidden||model.value!=='emcsa';
    contactHint.textContent='Standardmodus · Magnet entfernen und wieder anlegen. Vergleiche die letzten 8 Stellen der aufgedruckten ID mit dem Fund. Ein Lerntelegramm allein zeigt noch keinen Zustand.';
    if(profile.value==='climate'){
      contactHint.hidden=false;
      contactHint.textContent='EASYFIT ETHSA · A5-04-03. Zum Erkennen des Profils die Lerntaste kurz drücken. A5-Datentelegramme allein enthalten keine Profilkennung.';
    }
    senderText.textContent=profile.value==='fsb'?'Aktor-ID · 8 Hex-Zeichen':contact.hidden&&profile.value!=='climate'?'Sender-ID · 8 Hex-Zeichen':'Sender-ID · 8 Stellen oder 12 mit führendem 0000';
    layout.hidden=hint.hidden=profile.value!=='ft55';
    hint.textContent=rocker.value==='single'
      ?'Taste 1 (I) reagiert auf AI oder BI, Taste 2 (O) auf AO oder BO. Gleichzeitige Signale derselben Richtung zählen einmal.'
      :'AI, AO, BI und BO melden Drücken und Loslassen getrennt.';
  }
  tx.onchange=()=>{probeNote.textContent='';probeState();changed()};
  profile.onchange=model.onchange=extraClimate.onchange=rocker.onchange=()=>{showLayout();changed()};
  showLayout();
  let offset=0,disposed=false,until=0,cursor=0,timer,latest=0;
  const found=new Map();
  function show(e){
    if(profile.value==='fsb'?(e.kind!=='fsb'||e.value<2):e.kind==='fsb')return;
    const key=e.sender+':'+e.kind;
    const row=found.get(key)||document.createElement('button');
    row.type='button';
    const used=known.find(d=>d.source.sender===e.sender);
    const four=e.kind==='fourbs';
    const detected=four?(e.eep==='A5-07-03'||!e.eep&&profile.value==='motion'?'motion':'climate'):e.kind;
    const value=e.kind==='fsb'?actorLabel(e):four?(e.teach?'Lerntelegramm':'Datentelegramm'):e.kind==='ft55'?(e.keys.length?e.keys:e.previous||[]).map(i=>['AI','AO','BI','BO'][i]).join(' + '):
      ['Geschlossen','Offen','Gekippt'][e.value]??'Lerntelegramm';
    row.textContent=[e.sender,four?(e.eep||'A5 · Profil unbekannt'):kinds[e.kind],value,e.rssi==null?'':e.rssi+' dBm',used?.name].filter(Boolean).join(' · ');
    const combine=four&&detected==='climate'&&profile.value==='contact'&&e.sender===id.value.trim().replace(/[: -]/g,'').toUpperCase().replace(/^0000(?=.{8}$)/,'')&&(!used||used.source.sender===source?.sender);
    if(combine)row.textContent+=' · Klimawerte ergänzen';
    const own=used&&used.source.sender===source?.sender;
    const existing=used&&!source&&editExisting;
    if(existing)row.textContent+=' · Bereits angelegt – bearbeiten';
    else if(used&&!own)row.textContent+=' · Bereits vergeben';
    row.disabled=!existing&&((!combine&&((!!used&&!own)||!!source&&source.kind!==detected))||
      four&&!!e.eep&&!['A5-04-03','A5-07-03'].includes(e.eep));
    row.onclick=()=>{
      if(existing){
        const channel=profile.value==='fsb'&&detected==='fsb'?Number(tx.value):0;
        editExisting(used,channel);
        return;
      }
      if(four&&!e.eep&&!confirm('A5 ohne Profilkennung. Als '+kinds[detected]+' übernehmen? Bei abweichendem Profil zuerst den Gerätetyp wählen.'))return;
      if(combine)extraClimate.value='yes';
      else profile.value=detected;
      showLayout();
      id.value=e.sender;
      changed();
      until=0;
      note.textContent='Sender übernommen. Namen und Profil prüfen und speichern.';
      learn.textContent='Anlernen starten · 60 s';
      results.replaceChildren();
    };
    if(!found.has(key))results.append(row);
    found.set(key,row);
  }
  learn.onclick=()=>{
    if(until){until=0;learn.textContent='Anlernen starten · 60 s';note.textContent='Suche beendet.';return}
    found.clear();results.replaceChildren();
    until=Date.now()+60000;
    cursor=latest;
    learn.textContent='Suche stoppen';
    note.textContent=profile.value==='fsb'?'Fahrt am vorhandenen Taster starten. Start- und Stoppmeldungen werden angeboten.':'Jetzt Griff bewegen, Kontakt öffnen oder Lern- bzw. Sendetaste kurz drücken. Dann den Sender auswählen.';
  };
  async function poll(){
    try{
      const response=await fetch('/api/enocean',{headers:{'X-Hue-Panel':'1'},cache:'no-store'});
      const {usb,seq,events,now,shutters:recent=[]}=await response.json();
      if(disposed)return;
      shutters=recent;
      latest=seq;offset=now-Date.now();
      status.textContent=usb.online?'ESP3 verbunden · '+(usb.model||'EnOcean')+' · '+usb.chip+' · Firmware '+usb.version:usb.message;
      help.textContent=usb.online?'Die Suche ist passiv. Prüfe bei ähnlichen Funksendern die ID vor dem Speichern.':'USB-Stick am Host anschließen und bash install.sh erneut ausführen. Für generische Adapter siehe README.';
      start.disabled=!usb.online;online=usb.online;probeState();refreshTrial(events);
      if(!usb.online&&recording)finishTrace('USB-Verbindung unterbrochen.');
      if(!contact.hidden){
        const sender=id.value.trim().replace(/[: -]/g,'').toUpperCase().replace(/^0000(?=.{8}$)/,'');
        const packet=events.find(e=>e.sender===sender&&e.kind==='fourbs');
        if(packet)extraHint.textContent='Zuletzt empfangen · '+(packet.eep||'A5 ohne Profilkennung')+' · '+new Date(packet.time).toLocaleString('de-DE')+
          (packet.eep==='A5-04-03'?'':packet.eep?' · Abweichendes Profil.':' · Profil vor Auswahl prüfen.');
      }
      if(until&&(!usb.online||Date.now()>=until)){
        until=0;
        learn.textContent='Anlernen starten · 60 s';
        note.textContent=found.size?'Suche beendet. Sender auswählen.':'Keine passenden Telegramme empfangen.';
      }
      if(until){
        learn.textContent='Suche stoppen · '+Math.ceil((until-Date.now())/1000)+' s';
        for(const e of (profile.value==='fsb'?shutters:events))if(e.seq>cursor&&e.time>=until-60000+offset)show(e);
        cursor=seq;
      }
    }catch{status.textContent='USB-Status nicht abrufbar.';online=false;probeState()}
    if(!disposed)timer=setTimeout(poll,until?600:1800);
  }
  poll();
  function showExisting(channel){
    const adopt=source.kind==='fsb'&&!source.channel&&channel>0;
    if(adopt)tx.value=String(channel);
    probeState();
    changed();
    note.textContent='Sender '+source.sender+' bereits angelegt. '+(adopt?'Kanal '+channel+' zur Prüfung übernommen. ':'')+'Änderungen erst nach dem Speichern wirksam.';
    (source.kind==='fsb'?tx:id).focus();
  }
  return {showExisting,prepare:()=>!probing,writable:()=>false,get:()=>({sender:id.value,kind:profile.value,
    ...(profile.value==='fsb'?{channel:Number(tx.value),travel:sameActor()?travel:null}:{}),
    ...(profile.value==='motion'?{resetSeconds:reset.valueAsNumber}:{}),
    ...(profile.value==='contact'?{model:model.value,climate:extraClimate.value==='yes'}:{}),
    ...(profile.value==='ft55'?{rocker:rocker.value}:{})}),dispose(){disposed=true;clearTimeout(timer);finishTrace('Beendet.')}};
}
