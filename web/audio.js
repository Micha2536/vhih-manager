'use strict';
function audioEditor(root,source,deviceId){
  let hookOrigin=location.origin;
  const speakers=config.modules.filter(m=>['sonos','echo'].includes(m.id)).flatMap(m=>m.devices.filter(d=>d.enabled).map(d=>({...d,module:m.id})));
  const rows=[];
  let library={files:[],voices:[]},working=false;
  function el(tag,text='',cls=''){
    const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;
  }
  function button(text,onclick){
    const b=el('button',text);b.type='button';b.onclick=onclick;return b;
  }
  function input(type,value){
    const e=el('input');e.type=type;e.value=value??'';return e;
  }
  function label(name,control){
    const l=el('label',name);l.append(control);return l;
  }
  function option(select,id,text){select.add(new Option(text,id))}
  const msg=el('p','','audioNote'),setup=el('details'),assets=el('div'),list=el('div','','audioList');
  msg.setAttribute('role','status');
  setup.hidden=!speakers.some(d=>d.module==='sonos');setup.open=!source&&!setup.hidden;
  setup.append(el('summary','Stimmen & Audiothek'),assets);
  const volume=input('range',source?.volume??25),gain=el('output');
  volume.min=1;volume.max=100;
  volume.oninput=()=>{gain.textContent=' '+volume.value+' %';rows.forEach(row=>row.syncLevel())};volume.oninput();
  const level=label('Standardlautstärke',volume);level.prepend(gain);
  const from=input('time',source?.from),until=input('time',source?.until),times=el('div','','addressGrid');
  times.append(label('Ruhezeit ab',from),label('Bis',until));
  root.append(el('small','Jeder Taster kann eigene Räume und eine eigene Lautstärke verwenden.'),level,times,
    el('small','Uhrzeit Berlin · Für durchgehende Wiedergabe beide Zeiten leer lassen.'),setup,msg,list);
  if(!speakers.length)root.prepend(el('p','Zuerst einen Sonos-Raum oder Echo hinzufügen und aktivieren.','audioNote'));
  async function api(op,body){
    const file=body instanceof File;
    const r=await fetch('/api/audio'+op,{method:body?'POST':'GET',redirect:'error',
      headers:{'X-Hue-Panel':'1','Content-Type':file?'application/octet-stream':'application/json'},
      body:file?body:JSON.stringify(body)});
    if(r.ok&&op==='/preview')return r.blob();
    const data=await r.json();
    if(!r.ok)throw Error(data.error||'Anfrage fehlgeschlagen.');
    return data;
  }
  async function task(text,fn){
    if(working)return;
    working=true;msg.textContent=text;assets.inert=true;list.inert=true;
    try{msg.textContent=await fn()||''}
    catch(e){msg.textContent=e.message}
    finally{working=false;assets.inert=false;list.inert=false}
  }
  function refresh(data){
    library=data;assets.replaceChildren();
    if(!data.available)assets.append(el('p','Für die Wiedergabe wird das 64-Bit-Image benötigt.'));
    for(const v of data.voices){
      const line=el('div','','audioLine');
      line.append(el('span',voiceName(v.id)),v.ready?el('span','Installiert','badge ready'):
        button('Herunterladen',()=>task('Lade Sprachmodell herunter …',async()=>{
          refresh(await api('/install',{voice:v.id}));return 'Stimme ist lokal verfügbar.';
        })));
      if(v.ready)line.append(button('Neu laden',()=>{
        if(confirm('Sprachmodell erneut herunterladen?'))task('Lade Sprachmodell …',async()=>{
          refresh(await api('/install',{voice:v.id,force:true}));return 'Stimme neu geladen.';
        });
      }));
      assets.append(line);
    }
    const upload=input('file');upload.accept='.mp3,.wav';
    upload.onchange=()=>{
      const f=upload.files[0];if(!f)return;
      task('Lade Datei …',async()=>{
        if(f.size>10485760)throw Error('Maximal 10 MB je Datei.');
        refresh(await api('/upload?name='+encodeURIComponent(f.name),f));return 'Datei gespeichert.';
      });
    };
    assets.append(el('small','Beim Download wird nur das Sprachmodell abgerufen. Texte werden lokal auf dem Pi verarbeitet.'),label('MP3 oder WAV hinzufügen · bis 10 MB',upload));
    for(const f of data.files){
      const line=el('div','','audioLine');
      line.append(el('span',f.name),button('Löschen',()=>{
        if(confirm('„'+f.name+'“ aus der Audiothek löschen?'))task('Entferne Datei …',async()=>{
          refresh(await api('/remove',{id:f.id}));return 'Datei entfernt.';
        });
      }));
      assets.append(line);
    }
    rows.forEach(row=>row.refresh());
  }
  function voiceName(id){return id.includes('kerstin')?'Kerstin · Deutsch':'Thorsten · Deutsch'}
  function add(p={}){
    const card=el('section','','audioItem'),name=input('text',p.name),kind=el('select'),voice=el('select'),file=el('select');
    const text=el('textarea'),targets=el('div','','audioTargets');
    name.maxLength=60;name.placeholder='z. B. Waschmaschine fertig';
    text.maxLength=400;text.rows=3;text.value=p.text||'';text.placeholder='Die Waschmaschine ist fertig.';
    option(kind,'speech','Text vorlesen');option(kind,'file','Audiodatei abspielen');
    kind.value=p.kind||'speech';
    const voiceLabel=label('Stimme',voice),textLabel=label('Ansage',text),fileLabel=label('Audiothek',file);
    kind.onchange=()=>{voiceLabel.hidden=textLabel.hidden=kind.value==='file';fileLabel.hidden=kind.value!=='file'};
    kind.onchange();
    const hook=el('div','','audioHook'),enabled=input('checkbox'),settings=el('div','','hookOptions');
    enabled.checked=!!p.hook;
    const toggle=el('label','','audioRoom');
    toggle.append(enabled,el('span','Lokalen Webhook für homee aktivieren'));
    const path=input('text',p.hook?.path||'ansage'),mode=el('select');
    path.maxLength=48;path.spellcheck=false;path.autocapitalize='none';
    option(mode,'play','Speichern und vorlesen');option(mode,'save','Nur speichern');
    mode.value=p.hook?.play===false?'save':'play';
    const url=input('text'),hint=el('small'),actions=el('div','','audioTools');
    url.readOnly=true;url.setAttribute('aria-label','Webhook-URL');url.onclick=()=>url.select();
    let rotate=false;
    const copy=button('URL kopieren',async()=>{
      try{
        if(navigator.clipboard)await navigator.clipboard.writeText(url.value);
        else{url.focus();url.select();if(!document.execCommand('copy'))throw Error()}
        hint.textContent='URL kopiert. Bitte vertraulich behandeln.';
      }catch{url.focus();url.select();hint.textContent='URL markiert. Bitte manuell kopieren.'}
    });
    const renew=button('Schlüssel erneuern',()=>{
      if(confirm('Beim Speichern wird die alte URL ungültig. Anschließend die URL im Homeegramm ersetzen?')){
        rotate=true;updateHook();
      }
    });
    const receipt=el('small','','audioNote');
    receipt.setAttribute('role','status');
    function showReceipt(data){
      if(!p.hook)return;
      const last=data.entries.find(x=>x.id===deviceId&&x.slot===p.slot);
      const describe=e=>[new Date(e.time).toLocaleTimeString('de-DE'),e.method,e.status?'HTTP '+e.status:'',e.chars?e.chars+' Zeichen':'',e.message].filter(Boolean).join(' · ');
      const lines=[last?'Letzter Aufruf · '+describe(last):'Seit dem Managerstart kein Aufruf für diesen Taster.'];
      if(data.rejected&&(!last||data.rejected.time>last.time))lines.push('Nicht zugeordneter Aufruf am Manager · '+describe(data.rejected));
      receipt.textContent=lines.join(' | ');
    }
    actions.append(copy,renew);
    settings.append(label('Pfad · a–z, 0–9, - und _',path),label('Bei Empfang',mode),url,actions,hint,receipt,
      el('small','Homeegramm → Webhook · POST · text/plain · Ansage als Body senden. Maximal 400 Zeichen. Jede Nachricht ersetzt den bisherigen Text, auch während der Ruhezeit.'));
    hook.append(toggle,settings);
    function updateHook(){
      hook.hidden=kind.value!=='speech';
      settings.hidden=!enabled.checked;
      const saved=p.hook?.key&&!rotate&&path.value===p.hook.path;
      url.hidden=actions.hidden=receipt.hidden=!saved;
      url.value=saved?hookOrigin+'/hook/tts/'+p.hook.path+'/'+p.hook.key:'';
      hint.textContent=saved?'Diese URL ist ein privater Schlüssel. Nur im Heimnetz verwenden.':'Speichern und das Gerät erneut bearbeiten, um die URL zu kopieren.';
    }
    enabled.onchange=path.oninput=updateHook;
    kind.addEventListener('change',updateHook);
    updateHook();
    let ownLevel=p.volume!=null;
    const slider=input('range',p.volume??volume.value),percent=el('output');
    slider.min=1;slider.max=100;slider.step=1;
    slider.setAttribute('aria-label','Lautstärke dieser Ansage');
    const levelBox=el('div'),levelLabel=label('Lautstärke dieser Ansage',slider);
    levelLabel.prepend(percent);
    const resetLevel=button('Standard verwenden',()=>{ownLevel=false;syncLevel()});
    function syncLevel(){
      if(!ownLevel)slider.value=volume.value;
      percent.textContent=slider.value+' %'+(ownLevel?'':' · Standard');
      resetLevel.hidden=!ownLevel;
    }
    slider.oninput=()=>{ownLevel=true;syncLevel()};
    levelBox.append(levelLabel,resetLevel);
    syncLevel();
    const classic=input('checkbox'),classicLabel=el('label','','audioRoom');
    classic.checked=p.classic===true;
    classicLabel.append(classic,el('span','Sonos S1 · normale Wiedergabe'));
    const interrupt=input('checkbox'),radioLabel=el('label','','audioRoom');
    interrupt.checked=p.interruptRadio===true;
    radioLabel.append(interrupt,el('span','Radio kurz unterbrechen und danach fortsetzen'));
    const classicNote=el('small','Durchsagen verwenden die eingestellte Ansagelautstärke. Danach wird die vorherige Lautstärke wiederhergestellt, sofern möglich. Nur für einzelne Räume. Mit der Radio-Option startet TuneIn anschließend wieder live.');
    classic.onchange=()=>{radioLabel.hidden=classicNote.hidden=!classic.checked};
    classic.onchange();
    const announcement=input('checkbox'),announceLabel=el('label','','audioRoom');
    announcement.checked=!!p.announcement;
    announceLabel.append(announcement,el('span','Echo · Als Ankündigung ausgeben'));
    const cloud=el('small','Echo spricht mit der Alexa-Stimme. Der Text wird an Amazon übermittelt. Audiodateien sind nur auf Sonos möglich.');
    const boxes=speakers.map(d=>{
      const check=input('checkbox',d.id);check.checked=!!p.targets?.includes(d.id);
      const l=el('label','','audioRoom');l.append(check,el('span',(d.module==='echo'?'Echo · ':'Sonos · ')+d.name));targets.append(l);return check;
    });
    if(p.targets?.some(id=>!speakers.some(d=>d.id===id)))targets.append(el('small','Ein bisheriger Raum ist deaktiviert. Bitte die Ziele prüfen.'));
    const row={
      syncLevel,
      report(data){
        if(!card.isConnected)return;
        if(!url.hidden&&p.hook)url.value=hookOrigin+'/hook/tts/'+p.hook.path+'/'+p.hook.key;
        showReceipt(data);
      },
      refresh(){
        const v=voice.value||p.voice,f=file.value||p.file;
        voice.replaceChildren();file.replaceChildren();
        for(const entry of library.voices)option(voice,entry.id,voiceName(entry.id)+(entry.ready?'':' · Download nötig'));
        option(file,'','Datei auswählen …');
        for(const entry of library.files)option(file,entry.id,entry.name);
        if(v)voice.value=v;
        if(f)file.value=f;
      },
      get:()=>({name:name.value,...(ownLevel?{volume:+slider.value}:{}),announcement:announcement.checked,classic:classic.checked,interruptRadio:classic.checked&&interrupt.checked,slot:p.slot,kind:kind.value,targets:boxes.filter(b=>b.checked).map(b=>Number(b.value)),
        ...(kind.value==='file'?{file:file.value}:{voice:voice.value,text:text.value,hook:enabled.checked?{path:path.value,play:mode.value==='play',rotate}:null})})
    };
    row.refresh();rows.push(row);
    const tools=el('div','','audioTools'),note=el('small');note.setAttribute('role','status');
    const player=el('audio'),listen=button('Im Browser anhören',async()=>{
      if(working)return;
      working=true;card.inert=true;note.textContent='Erzeuge Vorschau …';
      clearPreview();
      try{
        const blob=await api('/preview',{voice:voice.value,text:text.value});
        if(!card.isConnected||!$('deviceEditor').open)return;
        player.src=URL.createObjectURL(blob);player.hidden=false;
        note.textContent='Vorschau bereit. Zum Anhören auf Play drücken.';
        try{await player.play();note.textContent='Vorschau im Browser · 44,1 kHz';}catch{}
      }catch(e){note.textContent=e.message}
      finally{working=false;card.inert=false}
    });
    player.controls=true;player.hidden=true;player.style.width='100%';
    function clearPreview(){
      player.pause();
      if(player.src)URL.revokeObjectURL(player.src);
      player.removeAttribute('src');player.hidden=true;
    }
    $('deviceEditor').addEventListener('close',clearPreview,{once:true});
    listen.hidden=kind.value!=='speech';
    kind.addEventListener('change',()=>{listen.hidden=kind.value!=='speech';clearPreview()});
    function selection(){
      const speech=kind.value==='speech';
      boxes.forEach((b,i)=>{
        b.disabled=!speech&&speakers[i].module==='echo';
        if(b.disabled)b.checked=false;
      });
      const hasEcho=boxes.some((b,i)=>b.checked&&speakers[i].module==='echo');
      const hasSonos=boxes.some((b,i)=>b.checked&&speakers[i].module==='sonos')||!hasEcho&&!setup.hidden;
      announceLabel.hidden=!hasEcho;
      cloud.hidden=!hasEcho&&speech;
      listen.hidden=voiceLabel.hidden=!speech||!hasSonos;
      classicLabel.hidden=!hasSonos;
      classicNote.hidden=radioLabel.hidden=!hasSonos||!classic.checked;
    }
    boxes.forEach(b=>b.onchange=selection);
    kind.addEventListener('change',selection);selection();
    voice.onchange=text.oninput=clearPreview;
    tools.append(button('Verbindung prüfen',async()=>{
      if(working)return;
      const {targets}=row.get();
      if(!targets.length){note.textContent='Bitte mindestens einen Raum auswählen.';return}
      working=true;card.inert=true;note.textContent='Prüfe Lautsprecher ohne Wiedergabe …';
      try{note.textContent=(await api('/probe',{targets,classic:classic.checked,interruptRadio:interrupt.checked})).results.join(' | ')}
      catch(e){note.textContent=e.message}
      finally{working=false;card.inert=false}
    }),button('Test abspielen',async()=>{
      if(working)return;
      const item=row.get();item.name=item.name||'Vorschau';
      if(!item.targets.length){note.textContent='Bitte mindestens einen Raum auswählen.';return}
      const testLevel=item.volume??+volume.value;
      if(!confirm(item.classic?'Ansage mit '+testLevel+' % Lautstärke abspielen? Der Test wechselt die Quelle und ignoriert die Ruhezeit.':'Jetzt auf den ausgewählten Lautsprechern bei '+testLevel+' % testen? Der Test ignoriert die Ruhezeit.'))return;
      clearPreview();working=true;note.textContent='Bereite Durchsage vor …';card.inert=true;
      try{await api('/test',{item,volume:testLevel});note.textContent=boxes.some((b,i)=>b.checked&&speakers[i].module==='echo')?'Auftrag übermittelt. Ausgabe am Echo prüfen.':item.classic?'S1 · Sonos hat die Audiodaten abgerufen und PLAYING gemeldet.':'Sonos hat Audiodaten vom Manager abgerufen.'}
      catch(e){note.textContent=e.message}
      finally{working=false;card.inert=false}
    }),listen,button('Duplizieren',()=>{const copy=row.get();delete copy.slot;delete copy.hook;copy.name=copy.name.slice(0,52)+' – Kopie';add(copy)}),
      button('Entfernen',()=>{
        if(p.slot&&!confirm('Taster entfernen? Bitte verknüpfte Homeegramme prüfen.'))return;
        clearPreview();rows.splice(rows.indexOf(row),1);card.remove();
      }));
    card.append(label('Tastername',name),label('Wiedergabe',kind),voiceLabel,textLabel,fileLabel,levelBox,hook,el('strong','Ausgabegeräte'),targets,cloud,announceLabel,classicLabel,radioLabel,classicNote,tools,player,note);
    list.append(card);
  }
  for(const item of source?.items||[{}])add(item);
  if(source?.items.some(p=>p.hook)){
    let timer,closed=false;
    const poll=async()=>{
      try{
        const data=await api('/hooks');
        if(closed)return;
        if(location.protocol==='http:'&&location.hostname.endsWith('.local')&&data.lan)hookOrigin=data.lan;
        rows.forEach(row=>row.report(data));
      }catch{if(!closed)msg.textContent='Webhook-Status nicht erreichbar.'}
      if(!closed&&list.isConnected)timer=setTimeout(poll,3000);
    };
    $('deviceEditor').addEventListener('close',()=>{closed=true;clearTimeout(timer)},{once:true});
    poll();
  }
  root.append(button('＋ Durchsage hinzufügen',()=>add()));
  task('Lade Audiothek …',async()=>{refresh(await api(''))});
  return {writable:()=>true,get:()=>({volume:+volume.value,from:from.value,until:until.value,items:rows.map(r=>r.get())}),
    prepare(){
      if(working||!rows.length||!speakers.length){
        $('formError').textContent=working?'Bitte die laufende Aktion abwarten.':'Mindestens eine Durchsage und einen Lautsprecher anlegen.';return false;
      }
      return true;
    }};
}
