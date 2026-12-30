'use strict';
function robotEditor(root,source,changed){
  function el(tag,text='',cls=''){
    const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;
  }
  const submit=$('newDevice').querySelector('[type=submit]');
  if(source){
    root.append(el('strong',source.model),el('small','Die Gerätekennung bleibt erhalten. Für eine neue Anmeldung unter Roborock „Roboter anlegen“ öffnen.'));
    return {get:()=>source,writable:()=>true};
  }
  submit.disabled=true;
  if(!config.robotAvailable){
    root.append(el('div','Roborock benötigt den 64-Bit-Container ab Alpha 7.26. Bitte das Update mit bash install.sh installieren.','explain'));
    return {writable:()=>false,prepare:()=>false};
  }
  const info=el('div','Nutze das Konto der Roborock-App. Die Anmeldung gilt für alle Roboter im Manager.','explain');
  const email=el('input'),emailLabel=el('label','E-Mail-Adresse bei Roborock');
  email.type='email';email.autocomplete='email';email.placeholder='name@beispiel.de';
  emailLabel.append(email);
  const code=el('input'),codeLabel=el('label','Code aus der E-Mail');
  code.inputMode='numeric';code.autocomplete='one-time-code';code.maxLength=10;
  codeLabel.append(code);
  const send=el('button','Code anfordern'),login=el('button','Anmelden','primary'),
    search=el('button','Roboter abrufen','motionSearch'),notice=el('small'),list=el('div','','motors');
  for(const button of [send,login,search])button.type='button';
  codeLabel.hidden=login.hidden=true;
  notice.setAttribute('role','status');
  root.append(info,emailLabel,send,codeLabel,login,search,notice,list);
  const controller=new AbortController(),known=config.modules.find(m=>m.id==='roborock').devices;
  let paired=config.robotPaired,ticket,token,rows=[];
  const selected=()=>rows.filter(r=>r.box.checked);
  function update(){
    submit.disabled=!selected().length;
    submit.textContent=submit.disabled?'Roboter auswählen':selected().length+' übernehmen und Dienst starten';
  }
  function clear(){rows=[];token=null;list.replaceChildren();update()}
  function lock(busy){
    send.disabled=login.disabled=email.disabled=code.disabled=busy;
    search.disabled=busy||!paired;
  }
  async function post(action,body,success){
    clear();lock(true);notice.textContent='Warte auf Roborock …';
    try{
      const response=await fetch('/api/roborock/'+action,{method:'POST',redirect:'error',signal:controller.signal,
        headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'Roborock nicht erreichbar.');
      if(!controller.signal.aborted)success(data);
    }catch(error){notice.textContent=error.message}
    finally{lock(false)}
  }
  email.oninput=()=>{ticket=null;code.value='';codeLabel.hidden=login.hidden=true};
  send.onclick=async()=>{
    if(!email.value.trim()||!email.reportValidity()){notice.textContent='E-Mail-Adresse prüfen.';email.focus();return}
    if(paired&&!await ask('Roborock neu verbinden?','Die neue Anmeldung ersetzt die Sitzung für alle Roboter. Verwende dasselbe Konto.','Code anfordern'))return;
    if(controller.signal.aborted)return;
    email.oninput();
    await post('code',{email:email.value.trim()},data=>{
      ticket=data.ticket;codeLabel.hidden=login.hidden=false;
      notice.textContent='Code versendet. E-Mail prüfen und den Code hier eingeben.';
    });
    if(ticket)code.focus();
  };
  login.onclick=()=>{
    if(!ticket||!code.value.trim()){notice.textContent='Bitte den E-Mail-Code eingeben.';return}
    const value=code.value.trim();code.value='';
    post('login',{ticket,code:value},()=>{
      paired=config.robotPaired=true;email.oninput();email.value='';
      notice.textContent='Konto verbunden. Jetzt Roboter abrufen.';
    });
  };
  search.onclick=()=>post('search',{},result=>{
    token=result.token;
    for(const d of result.devices){
      const old=known.find(k=>k.source.key===d.key);
      const row=el('div','','channelGroup'),box=el('input'),line=el('label','','motorChoice'),label=el('span'),name=el('input');
      box.type='checkbox';box.disabled=!!old;
      label.append(el('strong',d.name),el('small',d.model+(old?' · Im Bestand #'+old.id:'')));
      name.hidden=true;name.value=d.name;name.maxLength=60;name.setAttribute('aria-label','Anzeigename '+d.name);
      box.onchange=()=>{name.hidden=!box.checked;name.required=box.checked;update();changed()};
      line.append(box,label);row.append(line,name);list.append(row);rows.push({box,name,key:d.key});
    }
    notice.textContent=rows.length?rows.length+' Roboter gefunden.':'Keine unterstützten V1- oder Q10-Geräte im Konto gefunden.';
  });
  clear();lock(false);
  notice.textContent=paired?'Konto verbunden. Jetzt Roboter abrufen.':'Einmalcode anfordern und hier bestätigen.';
  return {focus:()=>paired?search.focus():email.focus(),get:()=>undefined,writable:()=>true,
    dispose(){controller.abort();email.value=code.value='';ticket=null},
    prepare(payload){
      if(!token||!selected().length)return false;
      payload.scan=token;payload.devices=selected().map(r=>({key:r.key,name:r.name.value.trim()}));return true;
    }};
}

function robotPlanner(nodeId){
  function el(tag,text,cls){
    const e=document.createElement(tag);
    if(text)e.textContent=text;
    if(cls)e.className=cls;
    if(tag==='button')e.type='button';
    return e;
  }
  const root=el('details','','robotPlan'),summary=el('summary','Räume, Zonen und Reinigungsmodus');
  const box=el('div'),notice=el('p'),reload=el('button','Auswahl neu laden');
  notice.setAttribute('role','status');
  root.append(summary,box,notice,reload);
  let loaded=false;
  async function post(action,body={}){
    const response=await fetch('/api/roborock/'+action,{method:'POST',redirect:'error',
      headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify({nodeId,...body})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'Roborock nicht erreichbar.');
    return result;
  }
  async function load(){
    loaded=true;reload.disabled=true;box.replaceChildren();
    notice.textContent='Aktuelle Karte und Räume werden geladen …';
    try{await draw(await post('selection'));notice.textContent=''}
    catch(e){notice.textContent=e.message}
    finally{reload.disabled=false}
  }
  reload.onclick=load;
  root.ontoggle=()=>{if(root.open&&!loaded)load()};
  async function draw({token,rooms,image,modes,current}){
    const names={vacuum:'Saugen',mop:'Wischen',vac_and_mop:'Saugen und Wischen',custom:'Individuell je Raum',smart_mode:'Smart'};
    const mode=el('select'),label=el('label','Reinigungsmodus'),tabs=el('div','','sonosTransport');
    mode.add(new Option('Beibehalten'+(names[current]?' · '+names[current]:''),''));
    for(const m of modes)if(names[m])mode.add(new Option(names[m],m));
    label.append(mode);
    const roomsBox=el('div','','sonosTransport'),zonesBox=el('div'),zones=[],chosen=new Set();
    const start=el('button','','primary'),undo=el('button','Letzte Zone entfernen');
    let scope=rooms.length?'rooms':image?'zones':'all',bitmap;
    if(image){
      try{bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(image),c=>c.charCodeAt(0))],{type:'image/png'}))}
      catch{if(scope==='zones')scope='all'}
    }
    const choices=[['rooms','Räume',rooms.length],['zones','Zonen',bitmap],['all','Gesamte Wohnung',true]];
    function render(){
      roomsBox.hidden=scope!=='rooms';zonesBox.hidden=scope!=='zones';
      choices.forEach(([key],i)=>tabs.children[i].setAttribute('aria-pressed',String(scope===key)));
      start.disabled=scope==='rooms'?!chosen.size:scope==='zones'?!zones.length:false;
      start.textContent=scope==='rooms'?'Raumreinigung starten ('+chosen.size+')':
        scope==='zones'?'Zonenreinigung starten ('+zones.length+')':'Gesamte Wohnung reinigen';
      undo.disabled=!zones.length;
    }
    for(const [key,name,available] of choices){
      const b=el('button',name);
      b.disabled=!available;b.onclick=()=>{scope=key;render()};tabs.append(b);
    }
    for(const r of rooms){
      const b=el('button',r.name);
      b.setAttribute('aria-pressed','false');
      b.onclick=()=>{
        if(chosen.has(r.id))chosen.delete(r.id);else chosen.add(r.id);
        b.setAttribute('aria-pressed',String(chosen.has(r.id)));render();
      };
      roomsBox.append(b);
    }
    if(bitmap){
      const canvas=el('canvas'),ctx=canvas.getContext('2d');
      canvas.width=bitmap.width;canvas.height=bitmap.height;
      canvas.setAttribute('aria-label','Reinigungszonen auf der aktiven Karte aufziehen');
      let origin,pointer;
      function paint(draft){
        ctx.drawImage(bitmap,0,0);
        ctx.fillStyle='rgba(87,66,223,.27)';ctx.strokeStyle='#4225da';ctx.lineWidth=Math.max(1,canvas.width/250);
        for(const [x,y,u,v] of draft?[...zones,draft]:zones){
          ctx.fillRect(x,y,u-x,v-y);ctx.strokeRect(x,y,u-x,v-y);
        }
      }
      function point(e){
        const r=canvas.getBoundingClientRect();
        return [Math.round(canvas.width*Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))),
          Math.round(canvas.height*Math.max(0,Math.min(1,(e.clientY-r.top)/r.height)))];
      }
      function rect(e){
        const [x,y]=point(e),[a,b]=origin;
        return [Math.min(x,a),Math.min(y,b),Math.max(x,a),Math.max(y,b)];
      }
      canvas.onpointerdown=e=>{
        if(e.button||origin||zones.length>=5)return;
        canvas.setPointerCapture(e.pointerId);pointer=e.pointerId;origin=point(e);
      };
      canvas.onpointermove=e=>{if(origin&&e.pointerId===pointer)paint(rect(e))};
      canvas.onpointerup=e=>{
        if(!origin||pointer!==e.pointerId)return;
        const r=rect(e);origin=null;
        if(r[2]>r[0]&&r[3]>r[1])zones.push(r);
        paint();render();
      };
      canvas.onlostpointercapture=e=>{if(e.pointerId===pointer){origin=null;paint()}};
      undo.onclick=()=>{zones.pop();paint();render()};
      paint();
      zonesBox.append(el('p','Auf der Karte bis zu fünf Rechtecke aufziehen. Mindestgröße je Zone 50 × 50 cm.'),canvas,undo);
    }
    const preset=el('details'),save=el('button','Programm speichern und Dienst neu starten');
    const edit=el('select'),name=el('input');
    const rev=config.revision;
    const known=config.modules.find(m=>m.id==='roborock').devices.find(d=>d.id===nodeId)?.programs||[];
    preset.append(el('summary','Als Reinigungsprogramm speichern'));
    const add=(text,control)=>{
      const label=el('label',text);label.append(control);preset.append(label);
    };
    edit.add(new Option('Neues Programm',''));
    for(const d of known)edit.add(new Option('Ersetzen · '+d.name,d.id));
    if(known.length)add('Programm',edit);
    name.maxLength=60;name.placeholder='z. B. Küche saugen';
    add('Programmname',name);
    edit.onchange=()=>{name.value=known.find(d=>d.id===Number(edit.value))?.name||''};
    preset.append(el('p','Speichert einen Impulstaster am Roboter. Die Anbindung folgt dem Roboter. Beim Speichern startet keine Reinigung.'),save);
    save.onclick=async()=>{
      if(start.disabled||!name.value.trim()){notice.textContent='Bereich auswählen und Programmnamen eingeben.';return}
      if(edit.value&&!confirm('Programm durch die aktuelle Auswahl ersetzen? ID und Verknüpfungen bleiben erhalten.'))return;
      const request={revision:rev,nodeId,token,scope,mode:mode.value,values:scope==='rooms'?[...chosen]:scope==='zones'?zones:[],
        id:edit.value?Number(edit.value):null,name:name.value.trim()};
      box.inert=true;reload.disabled=true;notice.textContent='Programm wird gespeichert …';
      try{
        await window.saveRobotProgram(request);
        box.replaceChildren();notice.textContent='Programm gespeichert. Die Geräteliste wird aktualisiert.';
      }catch(e){notice.textContent=e.message}
      finally{box.inert=false;reload.disabled=false}
    };
    start.onclick=async()=>{
      if(start.disabled)return;
      const values=scope==='rooms'?[...chosen]:scope==='zones'?zones:[];
      const request={token,scope,values,mode:mode.value};
      box.replaceChildren();reload.disabled=true;notice.textContent='Auftrag wird gesendet …';
      try{
        await post('clean',request);
        notice.textContent='Auftrag gesendet. Der Roboter meldet seinen Status separat.';
      }catch(e){notice.textContent=e.message}
      finally{reload.disabled=false}
    };
    box.append(tabs);
    if(!rooms.length||!bitmap)box.append(el('p',[!rooms.length?'Keine Räume gemeldet.':'',!bitmap?'Keine kalibrierte Karte verfügbar.':''].join(' ')));
    box.append(roomsBox,zonesBox,label,el('p','Ein gewählter Modus kann am Roboter aktiv bleiben.'),start,preset);
    render();
  }
  return root;
}
