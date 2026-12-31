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
    submit.textContent=submit.disabled?'Roboter auswählen':selected().length+' übernehmen';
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

function robotPlanner(nodeId,submit,online){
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
  const wrapper=el('div','','robotLibrary'),list=el('div','','robotPrograms');
  const device=config?.modules?.find(m=>m.id==='roborock')?.devices.find(d=>d.id===nodeId);
  const known=device?.programs||[],revision=config?.revision;
  const names={vacuum:'Saugen',mop:'Wischen',vac_and_mop:'Saugen und Wischen',custom:'Individuell je Raum',smart_mode:'Smart'};
  const runs=new Map();
  let selected=null,action='new';
  function button(title,fn){
    const b=el('button',title);
    b.onclick=fn;
    return b;
  }
  function describe(plan){
    const area=plan.scope==='rooms'?plan.rooms.map(r=>r[2]).join(' → '):
      plan.scope==='zones'?plan.values.length+(plan.values.length===1?' Zone':' Zonen'):'Gesamte Wohnung';
    return [area,names[plan.mode]||plan.mode||'Modus beibehalten',plan.scope==='all'?'Standardablauf':'1 Durchgang'].join(' · ');
  }
  async function openProgram(p,task){
    if(reload.disabled)return;
    selected=p;action=task;
    summary.textContent=p?({view:'Vorschau',edit:'Bearbeiten',copy:'Kopie anlegen'})[task]+' · '+p.name:'Räume, Zonen und Reinigungsmodus';
    root.open=true;
    root.scrollIntoView({block:'nearest'});
    await load();
  }
  known.forEach((p,index)=>{
    if(p.deleted)return;
    const row=el('section','','robotPreset'),tools=el('div','','sonosTransport');
    const run=el('small');
    runs.set(p.id,run);
    const start=button('Starten',async()=>{
      start.disabled=true;
      try{await submit(4+index)}finally{start.disabled=!online||!p.enabled}
    });
    start.disabled=!online||!p.enabled;
    const remove=button('Löschen',async()=>{
      if(!confirm('„'+p.name+'“ löschen? Der Impulstaster entfällt. Verknüpfte Homeegramme bitte prüfen.'))return;
      remove.disabled=true;
      try{await window.saveRobotProgram({revision,nodeId,id:p.id,remove:true})}
      catch(e){alert(e.message);remove.disabled=false}
    });
    remove.className='robotRemove';
    tools.append(start,button('Anzeigen',()=>openProgram(p,'view')),button('Bearbeiten',()=>openProgram(p,'edit')),
      button('Duplizieren',()=>openProgram(p,'copy')),remove);
    row.append(el('strong',p.name+(p.enabled?'':' · Pausiert')),el('p',describe(p.plan)),run,tools);
    list.append(row);
  });
  wrapper.updateRuns=(history={})=>{
    for(const [id,label] of runs){
      const last=history[id];
      label.textContent=last?'Letzter Startversuch · '+new Date(last.time).toLocaleString('de-DE')+' · '+last.message:'Noch kein Startversuch protokolliert';
    }
  };
  if(list.childElementCount)wrapper.append(el('strong','Reinigungsprogramme'),list,button('＋ Neues Programm',()=>openProgram(null,'new')));
  wrapper.append(root);
  let validUntil=0;
  async function post(action,body={}){
    const response=await fetch('/api/roborock/'+action,{method:'POST',redirect:'error',
      headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify({nodeId,...body})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'Roborock nicht erreichbar.');
    return result;
  }
  async function load(){
    validUntil=0;reload.disabled=true;box.replaceChildren();
    if(selected)box.append(el('p',describe(selected.plan)));
    notice.textContent='Aktuelle Karte und Räume werden geladen …';
    try{
      const data=await post('selection');
      await draw(data);
      if(data.rooms.length&&data.image)validUntil=Date.now()+590000;
      notice.textContent='';
    }
    catch(e){notice.textContent=e.message}
    finally{reload.disabled=false}
  }
  reload.onclick=load;
  root.ontoggle=()=>{if(root.open&&!reload.disabled&&Date.now()>=validUntil)load()};
  async function draw(data){
    const {token,rooms,image,modes,current}=data;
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
    const plan=selected?.plan,view=action==='view';
    const blocked=message=>{
      box.replaceChildren(el('p',message));
      if(action==='edit'||action==='copy'){
        box.append(button('Bereich und Modus neu auswählen',()=>{
          if(confirm('Die gespeicherte Auswahl für diesen Entwurf zurücksetzen? Erst Speichern ändert das Programm.'))
            draw({...data,reset:true});
        }));
      }
    };
    if(plan&&!data.reset){
      if(plan.floor!==data.floor)return blocked('Eine andere Karte ist aktiv. Bitte die passende Etage wählen und neu laden.');
      scope=plan.scope;
      if(scope==='rooms'){
        for(const [id,,name] of plan.rooms){
          if(!rooms.some(r=>r.id===id&&r.name===name))return blocked('Raum fehlt oder wurde umbenannt. Bitte die Auswahl prüfen.');
          chosen.add(id);
        }
      }else if(scope==='zones'){
        if(!bitmap||!data.geometry)return blocked('Aktuell ist keine kalibrierte Karte verfügbar.');
        const [w,h,[ox,sx],[oy,sy]]=data.geometry;
        for(const [l,b,r,t] of plan.values){
          const xs=[(l-ox)/sx,(r-ox)/sx].sort((a,b)=>a-b);
          const ys=[(b-oy)/sy,(t-oy)/sy].sort((a,b)=>a-b);
          const rect=[xs[0],ys[0],xs[1],ys[1]].map(Math.round);
          if(!rect.every(Number.isFinite)||rect[0]<0||rect[1]<0||rect[2]>w||rect[3]>h||
            rect[2]<=rect[0]||rect[3]<=rect[1])return blocked('Zone liegt außerhalb der aktuellen Karte.');
          zones.push(rect);
        }
      }
      if(plan.mode&&!modes.includes(plan.mode)&&!view)return blocked('Gespeicherter Modus wird aktuell nicht angeboten.');
      mode.value=plan.mode||'';
    }
    let redraw=()=>{};
    const choices=[['rooms','Räume',rooms.length],['zones','Zonen',bitmap],['all','Gesamte Wohnung',true]];
    function render(){
      roomsBox.hidden=scope!=='rooms'||view;
      zonesBox.hidden=!bitmap||scope==='all';
      redraw();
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
      b.setAttribute('aria-pressed',String(chosen.has(r.id)));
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
        ctx.clearRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(bitmap,0,0);
        if(scope==='rooms'){
          const radius=Math.max(9,canvas.width/42);
          ctx.font='bold '+radius+'px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
          let n=0;
          for(const id of chosen){
            n++;
            const pos=data.markers?.[id];
            if(!pos)continue;
            ctx.fillStyle='#5033d9';ctx.beginPath();ctx.arc(...pos,radius,0,Math.PI*2);ctx.fill();
            ctx.fillStyle='white';ctx.fillText(String(n),...pos);
          }
          return;
        }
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
        if(view||scope!=='zones'||e.button||origin||zones.length>=5)return;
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
      const help=el('p');
      redraw=()=>{
        undo.hidden=view||scope!=='zones';
        canvas.style.touchAction=view||scope!=='zones'?'auto':'none';
        canvas.style.cursor=view||scope!=='zones'?'default':'crosshair';
        help.textContent=scope==='rooms'?[...chosen].map((id,i)=>(i+1)+'. '+rooms.find(r=>r.id===id).name+
          (data.markers?.[id]?'':' (ohne Kartenposition)')).join(' · '):
          view?'Gespeicherte Zonen':'Bis zu fünf Rechtecke aufziehen. Mindestgröße je Zone 50 × 50 cm.';
        canvas.setAttribute('aria-label',help.textContent||'Aktuelle Karte');
        paint();
      };
      zonesBox.append(help,canvas,undo);
    }
    const preset=el('details'),save=el('button','Programm speichern');
    const name=el('input'),editing=action==='edit';
    preset.open=!!selected;
    preset.append(el('summary',editing?'Programm aktualisieren':'Als Reinigungsprogramm speichern'));
    name.maxLength=60;name.placeholder='z. B. Küche saugen';
    name.value=selected?(editing?selected.name:(selected.name.slice(0,52)+' – Kopie')):'';
    const nameLabel=el('label','Programmname');
    nameLabel.append(name);
    preset.append(nameLabel,el('p',editing?'Taster-ID und Verknüpfungen bleiben erhalten. Speichern startet keine Reinigung.':'Erstellt einen neuen Impulstaster am Roboter. Speichern startet keine Reinigung.'),save);
    save.onclick=async()=>{
      if(start.disabled||!name.value.trim()){notice.textContent='Bereich auswählen und Programmnamen eingeben.';return}
      if(editing&&!confirm('„'+selected.name+'“ mit dieser Auswahl aktualisieren?'))return;
      const request={revision,nodeId,token,scope,mode:mode.value,values:scope==='rooms'?[...chosen]:scope==='zones'?zones:[],
        id:editing?selected.id:null,name:name.value.trim()};
      box.inert=true;reload.disabled=true;notice.textContent='Programm wird gespeichert …';
      try{
        await window.saveRobotProgram(request);
        validUntil=0;box.replaceChildren();notice.textContent='Programm gespeichert. Die Geräteliste wird aktualisiert.';
      }catch(e){notice.textContent=e.message}
      finally{box.inert=false;reload.disabled=false}
    };
    start.onclick=async()=>{
      if(start.disabled)return;
      const values=scope==='rooms'?[...chosen]:scope==='zones'?zones:[];
      const request={token,scope,values,mode:mode.value};
      validUntil=0;box.replaceChildren();reload.disabled=true;notice.textContent='Auftrag wird gesendet …';
      try{
        await post('clean',request);
        notice.textContent='Auftrag gesendet. Der Roboter meldet seinen Status separat.';
      }catch(e){notice.textContent=e.message}
      finally{reload.disabled=false}
    };
    if(view){
      if(!bitmap||scope==='all')box.append(el('p',scope==='all'?'Das Programm reinigt die gesamte Wohnung.':'Keine Kartenansicht verfügbar.'));
      box.append(zonesBox,button('Programm bearbeiten',()=>openProgram(selected,'edit')));
      render();
      return;
    }
    box.append(tabs);
    if(!rooms.length||!bitmap)box.append(el('p',[!rooms.length?'Keine Räume gemeldet.':'',!bitmap?'Keine kalibrierte Karte verfügbar.':''].join(' ')));
    box.append(roomsBox,zonesBox,label,el('p','Ein gewählter Modus kann am Roboter aktiv bleiben.'));
    if(!selected)box.append(start);
    box.append(preset);
    render();
  }
  return wrapper;
}
