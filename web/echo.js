'use strict';
function echoEditor(root,source){
  const form=$('newDevice'),submit=form.querySelector('[type=submit]'),name=form.elements.namedItem('name');
  function el(tag,text='',cls=''){
    const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;
  }
  function button(text,onclick){
    const b=el('button',text);b.type='button';b.onclick=onclick;return b;
  }
  function label(title,field){
    const l=el('label',title);l.append(field);return l;
  }
  const state=el('p','','audioNote'),tools=el('div','','audioTools'),login=el('div','','audioItem');
  state.setAttribute('role','status');
  const command=el('textarea'),host=el('input'),user=el('input'),port=el('input');
  const feedback=el('small'),advanced=el('details'),path=el('small');
  command.readOnly=true;command.rows=4;
  command.onclick=()=>command.select();
  feedback.setAttribute('role','status');
  const link=el('a','2 · Amazon-Anmeldung öffnen');
  link.href='http://127.0.0.1:3456/';link.target='_blank';link.rel='noreferrer';
  const copy=button('1 · SSH-Befehl kopieren',async()=>{
    const text=command.value;
    if(!text)return;
    try{
      if(!navigator.clipboard?.writeText)throw Error();
      await navigator.clipboard.writeText(text);
    }catch{
      command.focus();command.select();
      if(!document.execCommand?.('copy')){
        feedback.textContent='Befehl markiert. Mit Strg+C oder ⌘C kopieren.';return;
      }
    }
    feedback.textContent='Kopiert. Jetzt im Terminal einfügen und mit Enter starten.';
  });
  let socket,tunnelError;
  function refreshCommand(){
    const u=user.value.trim(),h=host.value.trim(),p=port.value.trim();
    const valid=/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(u)&&/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(h)&&/^[1-9]\d{0,4}$/.test(p)&&Number(p)<=65535;
    copy.disabled=!socket||!valid;
    path.textContent=copy.disabled?'':'Anmeldung über '+u+'@'+h;
    link.hidden=copy.disabled;
    command.value=copy.disabled?'':"ssh -N -o ExitOnForwardFailure=yes "+(p==='22'?'':'-p '+p+' ')+"-L '127.0.0.1:3456:"+socket+"' "+u+'@'+h;
    feedback.textContent=!socket?tunnelError||'Installationspfad fehlt. Auf dem Server im Manager-Ordner bash install.sh erneut ausführen.':!valid?'SSH-Benutzer, Serveradresse und Port prüfen.':'';
    if(!valid&&socket)advanced.open=true;
  }
  for(const field of [host,user,port])field.oninput=refreshCommand;
  function configure(tunnel){
    if(socket===tunnel?.socket&&socket)return;
    socket=tunnel?.socket;
    tunnelError=tunnel?.error;
    host.value=tunnel?.host||'';user.value=tunnel?.user||'';port.value=tunnel?.port||'22';

    refreshCommand();
  }
  advanced.append(el('summary','SSH-Daten und Befehl anzeigen'),el('small','Bei eigener Manager-IP die SSH-Adresse des Servers verwenden. Der Pfad wird bei der Installation bestimmt.'),
    label('SSH-Server',host),label('SSH-Benutzer',user),label('SSH-Port',port),label('Terminalbefehl',command));
  login.hidden=true;
  login.append(el('strong','Amazon verbinden · 5 Minuten Zeit'),path,
    el('small','Auf diesem Computer Terminal (Mac/Linux) oder PowerShell (Windows) öffnen. Den Befehl dort ausführen und bei Bedarf das SSH-Passwort eingeben.'),
    copy,feedback,advanced,el('small','Bleibt das Terminal ohne Fehlermeldung offen, hier weitermachen. Amazon-Zugangsdaten nur im Anmeldefenster eingeben.'),link,
    el('small','Sobald die Geräte erscheinen, den Tunnel im Terminal mit Strg+C schließen.'));
  const select=el('select'),list=el('div','','audioList');
  select.required=true;select.disabled=!!source;
  if(source)select.add(new Option(name.value,source.uid));
  else submit.disabled=true;
  select.onchange=()=>{
    if(!source){
      submit.disabled=!select.value;
      if(select.value)name.value=select.selectedOptions[0].dataset.name;
    }
  };
  let timer,closed=false;
  async function update(op){
    clearTimeout(timer);
    tools.inert=true;
    try{
      const response=await fetch('/api/echo',{method:'POST',redirect:'error',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify({op})});
      const data=await response.json();
      if(closed)return;
      if(!response.ok)throw Error(data.error||'Amazon nicht erreichbar.');
      const busy=['login','connecting'].includes(data.state);
      state.textContent=({login:'Bereit für die Anmeldung',connecting:'Verbinde mit Amazon …',off:'Nicht verbunden',ready:'Verbunden · '+data.devices?.length+' Geräte und Gruppen',error:'Verbindung fehlgeschlagen. Sitzung und Internetzugang prüfen.'})[data.state];
      if(data.state==='ready'&&socket)state.textContent+=' · SSH-Tunnel jetzt mit Strg+C schließen.';
      login.hidden=data.state!=='login';
      if(!login.hidden){
        configure(data.tunnel);
        if(data.opened)state.textContent='Anmeldeproxy erreicht · Anmeldung bei Amazon abschließen.';
      }
      tools.replaceChildren();
      if(busy){
        tools.append(button('Anmeldung abbrechen',()=>update('cancel')));
        timer=setTimeout(()=>update('status'),1800);
      }else if(data.state==='ready')tools.append(button('Geräte aktualisieren',()=>update('refresh')));
      else{
        if(data.saved)tools.append(button('Neu verbinden',()=>update('reconnect')));
        tools.append(button('Bei Amazon anmelden',()=>update('login')));
      }
      if(!busy&&data.saved)tools.append(button('Abmelden',()=>{
        if(confirm('Die lokale Sitzung für alle Echos löschen? Die Geräte und Sender bleiben gespeichert.'))update('logout');
      }));
      if(!source){
        const previous=select.value;
        select.replaceChildren(new Option('Echo auswählen …',''));
        const used=config.modules.find(m=>m.id==='echo').devices.map(d=>d.source.uid);
        for(const d of data.devices||[]){
          const option=new Option(d.name+' · '+d.model+(d.online?'':' · offline')+(used.includes(d.uid)?' · angelegt':''),d.uid);
          option.dataset.name=d.name;option.disabled=used.includes(d.uid);select.add(option);
          if(previous===d.uid&&!option.disabled)option.selected=true;
        }
        submit.disabled=!select.value;
      }
    }catch(e){
      if(!closed){login.hidden=true;state.textContent=e.message;tools.replaceChildren(button('Erneut prüfen',()=>update('status')))}
    }finally{tools.inert=false}
  }
  const stations=[];
  function add(row={}){
    const box=el('div','','audioItem'),title=el('input'),guide=el('input');
    title.required=true;title.maxLength=80;title.placeholder='z. B. 104.6 RTL';title.value=row.name||'';
    guide.placeholder='z. B. s12345';guide.pattern='s[0-9]{1,12}';guide.value=row.guide||'';
    const get=()=>({slot:row.slot,name:title.value.trim(),guide:guide.value.trim()});
    stations.push(get);
    box.append(label('Sendername',title),label('TuneIn-ID (optional)',guide),button('Sender entfernen',()=>{
      if(row.slot&&!confirm('Sendertaster entfernen? Bitte verknüpfte Automationen und Homeegramme prüfen.'))return;
      stations.splice(stations.indexOf(get),1);box.remove();
    }));
    list.append(box);
  }
  for(const row of source?.stations||[])add(row);
  root.append(el('small','Beta · Inoffizielle Amazon.de-Anbindung. Die Sitzung wird lokal gespeichert. Sprachtexte und Befehle gehen an Amazon.'),state,tools,login,label('Lautsprecher',select),
    el('strong','Radiosender'),el('small','Jeder Sender erhält einen eigenen Taster. Ohne ID fragt Alexa bei TuneIn nach dem Namen. Mit ID wird der Sender direkt angefordert.'),list,
    button('＋ Radiosender',()=>add()),el('small','„Fortsetzen“ setzt die letzte Wiedergabe fort. „Stopp“ beendet die Wiedergabe auf diesem Echo.'));
  update('status');
  return {writable:()=>true,get:()=>({uid:select.value,stations:stations.map(get=>get())}),dispose(){closed=true;clearTimeout(timer)}};
}
