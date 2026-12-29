'use strict';
function waveEditor(root,source,changed){
  const make=(tag,text='',cls='')=>{
    const node=document.createElement(tag);
    node.textContent=text;node.className=cls;return node;
  };
  const existing=config.modules.find(m=>m.id==='zwave').devices;
  const previous=source||existing[0]?.source;
  const grid=make('div','','waveAddress');
  function field(text,value,type){
    const label=make('label',text),input=make('input');
    input.type=type;input.value=value;input.required=true;
    label.append(input);grid.append(label);return input;
  }
  const host=field('IP von Z-Wave JS UI',previous?.host||config.waveHost?.host||'','text');
  host.placeholder='z. B. 192.168.1.40';host.inputMode='decimal';
  const port=field('WS-Port',previous?.port||3000,'number');
  port.min=1;port.max=65535;
  const address=()=>({host:host.value.trim(),port:Number(port.value)});
  const setup=make('div','','explain waveSetup'),open=make('a','Z-Wave JS UI öffnen ↗');
  open.target='_blank';open.rel='noopener noreferrer';
  function link(){
    const value=host.value.trim();
    const parts=value.split('.');
    open.hidden=!(parts.length===4&&parts.every(n=>/^(0|[1-9]\d{0,2})$/.test(n)&&+n<256)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value));
    if(open.hidden)open.removeAttribute('href');else open.href='http://'+value+':8091/';
  }
  host.addEventListener('input',link);link();
  if(!source){
    const note=make('small',config.waveHost?'Bei einer neuen Installation /dev/zwave als seriellen Anschluss wählen und die Benutzeranmeldung einrichten.':'Schon installiert? Server-IP eintragen. Für eine neue Installation am Pi im Manager-Ordner bash install.sh --zwave ausführen.');
    setup.append(note);
    if(config.waveHost?.prepared){
      const install=make('button','Z-Wave JS UI installieren');install.type='button';
      install.onclick=async()=>{
        const ip=config.waveHost.host;
        if(!await ask('Z-Wave JS UI installieren?','Der Pi verwendet den zuvor ausgewählten USB-Stick und gibt '+ip+' auf TCP 8091 und 3000 im Heimnetz frei. Vorhandene Installationen werden übersprungen.','Installieren'))return;
        install.disabled=true;
        try{
          const r=await fetch('/api/zwave/install',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:'{}',redirect:'error'});
          const result=await r.json();if(!r.ok)throw Error(result.error);
          host.value=ip;port.value=3000;host.dispatchEvent(new Event('input'));
          note.textContent='Installation angefordert. Nach dem Download UI öffnen, /dev/zwave auswählen und WS Server aktivieren. Bei Problemen am Pi journalctl -u vhih-zwave.service prüfen.';
        }catch(e){note.textContent=e.message;install.disabled=false}
      };
      setup.append(install);
    }
    root.append(setup);
  }
  root.append(grid,open,make('small','In Z-Wave JS UI unter Einstellungen → Home Assistant den WS Server aktivieren. Verwende den WebSocket-Port, üblicherweise 3000.'));
  if(source){
    root.append(make('strong','Node '+source.nodeId+' · Profil '+source.profile),
      make('small',source.points.map(p=>p.name).join(' · ')),
      make('small','Die Adresse gilt für dieses Gerät. Home-ID und Node-ID bleiben erhalten.'));
    return {get:()=>({...source,...address()}),writable:()=>source.points.some(p=>p.writable)};
  }
  const submit=$('newDevice').querySelector('[type=submit]');
  const search=make('button','Geräte abrufen','motionSearch'),notice=make('small'),list=make('div','','motors');
  const filter=make('input');
  filter.placeholder='Name oder Node-ID suchen';filter.setAttribute('aria-label',filter.placeholder);
  search.type='button';notice.setAttribute('role','status');
  const panel=make('div','','explain waveSetup'),actions=make('div','','waveButtons');
  const learn=make('button','Gerät anlernen','primary'),remove=make('button','Gerät entfernen','danger'),stop=make('button','Abbrechen');
  for(const b of [learn,remove,stop]){b.type='button';actions.append(b)}
  const insecure=make('input'),legacy=make('label',''),feedback=make('strong');
  insecure.type='checkbox';legacy.append(insecure,' Ohne Verschlüsselung (nur für Altgeräte)');
  feedback.setAttribute('role','status');
  panel.append(make('strong','Z-Wave-Controller'),actions,legacy,
    make('small','Für Geräte mit S2-PIN bitte direkt in Z-Wave JS UI anlernen.'),feedback);
  root.append(panel,search,notice,filter,list);
  let disposed=false,ticket,poll;
  function lock(active){
    host.disabled=port.disabled=learn.disabled=remove.disabled=insecure.disabled=search.disabled=active;
    stop.hidden=!active;stop.disabled=!ticket;
    const install=setup.querySelector('button');
    if(install)install.hidden=active;
  }
  lock(false);
  async function manage(body){
    const res=await fetch('/api/zwave/manage',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},
      body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(6000)});
    const result=await res.json();
    if(!res.ok)throw Error(result.error||'Controller nicht erreichbar.');
    return result;
  }
  function cancel(){
    if(ticket)manage({action:'cancel',ticket}).catch(()=>{});
  }
  async function run(body){
    try{
      const info=await manage(body);
      ticket=info.done?null:info.ticket;
      if(disposed){if(body.action!=='status')cancel();return}
      feedback.textContent=info.message;
      lock(!info.done);
      if(info.done){insecure.checked=false;return}
      poll=setTimeout(()=>run({action:'status',ticket}),900);
    }catch(e){
      if(disposed)return;
      cancel();ticket=null;lock(false);
      feedback.textContent=e.message+' Controllerstatus in Z-Wave JS UI prüfen.';
    }
  }
  async function begin(action){
    if(!host.reportValidity()||!port.reportValidity())return;
    const exclude=action==='exclusion';
    if(exclude&&!await ask('Gerät aus Z-Wave entfernen?','Der Controller '+host.value+' entfernt das nächste Gerät, an dem du die Exklusion auslöst. Auch ein Gerät aus einem anderen Netz kann seine Zuordnung verlieren. Der Manager-Eintrag bleibt bestehen.','Entfernen starten'))return;
    if(!exclude&&insecure.checked&&!await ask('Ohne Verschlüsselung anlernen?','Nur für Altgeräte ohne Sicherheitsfunktionen verwenden.','Anlernen'))return;
    if(disposed)return;
    reset();changed();lock(true);feedback.textContent='Verbindung zum Controller …';
    run({...address(),action,confirm:exclude,insecure:!exclude&&insecure.checked});
  }
  learn.onclick=()=>begin('inclusion');
  remove.onclick=()=>begin('exclusion');
  stop.onclick=()=>{stop.disabled=true;cancel()};
  let request,token,rows=[];
  const selected=()=>rows.filter(r=>r.box.checked);
  function update(){
    const count=selected().length;
    submit.disabled=!count;
    submit.textContent=count?count+' übernehmen und Dienst starten':'Geräte auswählen';
    changed();
  }
  function reset(){
    request?.abort();request=null;token=null;rows=[];list.replaceChildren();
    filter.hidden=true;filter.value='';notice.textContent='';search.disabled=false;
    submit.disabled=true;submit.textContent='Geräte auswählen';
  }
  reset();host.oninput=port.oninput=()=>{feedback.textContent='';reset();changed()};
  filter.oninput=()=>{for(const r of rows)r.row.hidden=!r.row.textContent.toLowerCase().includes(filter.value.toLowerCase().trim())};
  search.onclick=async()=>{
    if(!host.reportValidity()||!port.reportValidity())return;
    reset();changed();
    const current=request=new AbortController();search.disabled=true;
    notice.textContent='Geräteliste wird geladen …';
    try{
      const res=await fetch('/api/zwave/search',{method:'POST',signal:current.signal,redirect:'error',
        headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify(address())});
      const result=await res.json();
      if(request!==current)return;
      if(!res.ok)throw Error(result.error||'Abfrage fehlgeschlagen.');
      token=result.token;
      for(const d of result.devices){
        const known=existing.find(x=>x.source.homeId===d.homeId&&x.source.nodeId===d.nodeId);
        const reason=known?'Im Bestand · #'+known.id:!d.ready?'Interview läuft':!d.fields.length?'Noch keine unterstützten Attribute':'';
        const row=make('div','','channelGroup'),box=make('input'),line=make('label','','motorChoice'),label=make('span');
        box.type='checkbox';box.disabled=!!reason;
        label.append(make('strong',d.name),make('small',['Node '+d.nodeId,d.model,d.dead?'Nicht erreichbar':'',reason||'Profil '+d.profile].filter(Boolean).join(' · ')));
        if(d.fields.length)label.append(make('small',d.fields.join(' · ')));
        line.append(box,label);
        const name=make('input');name.hidden=true;name.value=d.name;name.maxLength=60;
        name.setAttribute('aria-label','Anzeigename für Node '+d.nodeId);
        box.onchange=()=>{name.hidden=!box.checked;name.required=box.checked;update()};
        row.append(line,name);list.append(row);rows.push({row,box,name,device:d});
      }
      filter.hidden=rows.length<5;
      notice.textContent=rows.length+' gefunden · '+rows.filter(r=>!r.box.disabled).length+' auswählbar';
    }catch(e){if(request===current)notice.textContent=e.message}
    finally{if(request===current)search.disabled=false}
  };
  return {focus:()=>host.focus(),get:()=>undefined,dispose(){disposed=true;clearTimeout(poll);cancel();reset()},writable:()=>selected().some(r=>r.device.writable),
    prepare(payload){
      if(!token||!selected().length)return false;
      payload.scan=token;payload.devices=selected().map(r=>({nodeId:r.device.nodeId,name:r.name.value.trim()}));
      return true;
    }};
}
