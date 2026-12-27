import {boschType,matchingProfiles} from './bosch-profiles.js';

window.boschEditor=function boschEditor(root,source,changed,editing){
  const make=(tag,label='',cls='')=>{
    const el=document.createElement(tag);
    el.textContent=label;el.className=cls;
    return el;
  };
  function profileField(name){
    const label=make('label','homee-Node-Profil','boschProfile');
    const select=make('select'),note=make('small');
    select.setAttribute('aria-label','Node-Profil für '+name);
    label.append(select,note);
    const update=(types,previous=select.value)=>{
      const choices=matchingProfiles(types);
      const title=p=>p.name+' · '+p.id;
      select.replaceChildren(new Option('Automatisch · '+title(choices[0]),''),
        ...choices.map(p=>new Option(title(p),String(p.id))));
      const valid=choices.some(p=>String(p.id)===String(previous));
      select.value=valid?String(previous):'';
      note.textContent=previous!==''&&!valid?'Auswahl passt nicht mehr. Automatisches Profil aktiv.':
        choices[0].id===0?'Für diese Attribute ist kein passendes Profil bekannt.':'';
      note.hidden=!note.textContent;
    };
    return {label,update,value:()=>select.value===''?null:Number(select.value)};
  }
  if(source){
    const profile=profileField(editing.name);
    root.append(make('strong',source.room||'Bosch Smart Home'),
      make('small',source.host+' · '+source.members.map(m=>m.name).join(' · ')));
    const defaults=editing.recommended||source.points.map((_,i)=>i);
    const chosen=new Set(editing.hihSlots||defaults);
    const count=make('strong'),list=make('div','','motors boschFields');
    const reset=make('button','Empfohlene Auswahl');
    reset.type='button';
    const basic=make('button','Nur Thermostatwerte');
    basic.type='button';
    const basicSlots=defaults.filter(i=>[5,6,18].includes(boschType(source.points[i])));
    basic.hidden=!basicSlots.some(i=>source.points[i].type===6);
    const slots=()=>boxes.flatMap((box,i)=>box.checked?[i]:[]);
    const update=(initial=false)=>{
      const selected=slots();
      count.textContent='HiH · '+selected.length+' von '+boxes.length+' Attributen';
      profile.update(selected.map(i=>boschType(source.points[i])),initial===true?editing.hihProfile??'':undefined);
    };
    const boxes=source.points.map((p,i)=>{
      const label=make('label','','motorChoice'),box=make('input'),info=make('span',p.name);
      box.type='checkbox';box.checked=chosen.has(i);box.onchange=update;
      info.append(make('small','Typ '+boschType(p)+' · Instanz '+(p.instance||0)+(p.writable?' · steuerbar':'')));
      label.append(box,info);list.append(label);
      return box;
    });
    const apply=indices=>{boxes.forEach((b,i)=>b.checked=indices.includes(i));update()};
    reset.onclick=()=>apply(defaults);
    basic.onclick=()=>apply(basicSlots);
    update(true);
    root.append(profile.label,count,make('small','Nur markierte Werte werden über HiH veröffentlicht. Im Panel bleiben alle verfügbar. MQTT bleibt unverändert.'),list,reset,basic);
    return {get:()=>source,writable:()=>source.points.some(p=>p.type===1&&p.writable),
      prepare(payload,warnings){
        const selected=slots();
        if(!selected.length){$('formError').textContent='Mindestens ein HiH-Attribut auswählen.';return false}
        if(payload.route==='hih'&&[...chosen].some(i=>!selected.includes(i)))
          warnings.push('Abgewählte HiH-Attribute sind für homee und bestehende Automationen nicht mehr verfügbar.');
        payload.hihProfile=profile.value();
        payload.hihSlots=JSON.stringify(selected)===JSON.stringify(defaults)?null:selected;
        return true;
      }};

  }
  const submit=$('newDevice').querySelector('[type=submit]');
  const address=make('label','IP-Adresse des Controllers'),host=make('input');
  host.id='boschHost';host.inputMode='decimal';host.required=true;
  const hosts=new Set(config.modules.find(m=>m.id==='bosch').devices.map(d=>d.source.host));
  if(hosts.size===1)host.value=[...hosts][0];
  address.append(host);
  const pairing=make('div','','channelGroup'),pins=make('small'),trust=make('label','','motorChoice');
  const consent=make('input'),password=make('input'),label=make('label','Bosch-Systempasswort');
  consent.type='checkbox';trust.append(consent,make('span','Zertifikate geprüft und vertrauenswürdig'));
  password.type='password';password.autocomplete='new-password';label.append(password);
  pairing.append(make('strong','Controller bestätigen'),pins,trust,
    make('small','Nur über HTTPS oder einen SSH-Tunnel koppeln. Das Passwort wird nicht gespeichert.'),label);
  const search=make('button','Controller prüfen','motionSearch'),renew=make('button','Erneut koppeln'),
    notice=make('small'),filter=make('input'),list=make('div','','motors');
  notice.setAttribute('role','status');
  search.type=renew.type='button';
  filter.type='search';filter.placeholder='Gerät, Raum oder Dienst suchen';
  filter.setAttribute('aria-label',filter.placeholder);
  const hint=make('small','Vor der ersten Prüfung oder erneuten Kopplung die Taste am Controller II kurz drücken, beim ersten Modell bis zum Blinken halten. Bereits gekoppelte Controller benötigen keinen Tastendruck.');
  root.append(address,hint,pairing,search,renew,notice,filter,list,
    make('small','Nur zur privaten Nutzung. Je nach Übertragungsweg erhält homee oder der MQTT-Broker die ausgewählten Gerätedaten. Die Solltemperatur ist im Panel und über HiH steuerbar.'));
  let challenge,token,controller,rows=[];
  const selected=()=>rows.filter(r=>r.box.checked);
  function refresh(){
    submit.disabled=!selected().length;
    submit.textContent=submit.disabled?'Geräte auswählen':selected().length+' übernehmen und Dienst starten';
    changed();
  }
  function reset(){
    controller?.abort();controller=null;
    token=challenge=null;rows=[];list.replaceChildren();
    trust.hidden=false;consent.checked=false;password.value=filter.value='';
    pairing.hidden=renew.hidden=filter.hidden=true;
    notice.textContent='';search.textContent='Controller prüfen';search.disabled=false;
    submit.disabled=true;
  }
  reset();
  host.oninput=()=>{reset();refresh()};
  filter.oninput=()=>{
    for(const {row} of rows)row.hidden=!row.textContent.toLowerCase().includes(filter.value.trim().toLowerCase());
  };
  function show(d){
    const row=make('div','','channelGroup'),box=make('input'),name=make('input');
    const line=make('label','','motorChoice'),info=make('span');
    box.type='checkbox';box.disabled=d.known;
    name.value=d.name;name.maxLength=60;name.placeholder='Gerätename';name.hidden=true;
    name.setAttribute('aria-label','Anzeigename für '+d.name);
    info.append(make('strong',d.name),make('small',[d.room,d.known?'Im Bestand':d.writable?'Steuerbar':'Nur Anzeige',
      d.online?'':'Offline'].filter(Boolean).join(' · ')),make('small',d.fields.join(' · ')));
    line.append(box,info);
    const details=make('details');
    details.append(make('summary','Geräte und Dienste'),make('small',d.members.join(' · ')),make('small',d.services.join(' · ')));
    const profile=profileField(d.name);
    profile.label.hidden=true;
    box.onchange=()=>{
      name.hidden=profile.label.hidden=!box.checked;
      if(box.checked)profile.update(d.types||[]);
      name.required=box.checked;refresh();
    };
    row.append(line,details,name,profile.label);list.append(row);
    rows.push({row,box,name,d,profile});
  }
  function confirmController(result){
    challenge=result.challenge;
    pins.textContent=Object.entries(result.pins).map(([port,pin])=>'SHA-256 · '+port+'\n'+pin).join('\n');
    label.hidden=!!result.apiOnly;
    pairing.hidden=false;
    search.textContent=result.apiOnly?'Bestätigen und Geräte abrufen':'Koppeln und Geräte abrufen';
    notice.textContent=result.apiOnly?'Registrierung erfolgreich. Der Gerätezugang verwendet ein weiteres Zertifikat. Bitte separat prüfen.':'';
  }
  async function run(again){
    if(!host.value.trim())return host.focus();
    if(challenge&&(!consent.checked||(!label.hidden&&!password.value))){
      notice.textContent=label.hidden?'Zertifikat bestätigen.':'Zertifikate bestätigen und Systempasswort eingeben.';return;
    }
    const request=new AbortController();
    controller=request;
    const post=async(path,data)=>{
      const response=await fetch('/api/bosch/'+path,{method:'POST',redirect:'error',cache:'no-store',
        headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},signal:request.signal,
        body:JSON.stringify({host:host.value.trim(),...data})});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'Bosch-Abfrage fehlgeschlagen.');
      return result;
    };
    search.disabled=true;renew.hidden=true;
    notice.textContent='Verbindung wird geprüft …';
    rows=[];list.replaceChildren();filter.value='';filter.hidden=true;refresh();
    try{
      if(!challenge){
        const result=await post('inspect',{renew:again});
        if(controller!==request)return;
        if(!result.paired)return confirmController(result);
      }
      const job=post('search',{challenge,password:password.value});
      password.value='';challenge=null;pairing.hidden=true;consent.checked=false;
      search.textContent='Geräte abrufen';notice.textContent='Geräte werden abgerufen …';
      const result=await job;
      if(controller!==request)return;
      if(result.apiOnly)return confirmController(result);
      token=result.token;
      result.devices.forEach(show);
      filter.hidden=rows.length<5;
      notice.textContent=rows.length+' Einträge gefunden · Auswahl und Namen prüfen';
      refresh();
    }catch(e){
      if(controller!==request)return;
      notice.textContent=e.message;renew.hidden=false;search.textContent='Controller prüfen';
    }finally{if(controller===request)search.disabled=false}
  }
  search.onclick=()=>run(false);renew.onclick=()=>run(true);
  return {focus:()=>host.focus(),get:()=>undefined,dispose:reset,
    writable:()=>selected().some(r=>r.d.switchable),
    prepare(payload){
      if(!token||!selected().length)return false;
      payload.scan=token;payload.devices=selected().map(r=>({id:r.d.id,name:r.name.value.trim(),hihProfile:r.profile.value()}));
      return true;
    }};
}
