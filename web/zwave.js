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
  const host=field('IP von Z-Wave JS UI',previous?.host||'','text');
  host.placeholder='z. B. 192.168.1.40';host.inputMode='decimal';
  const port=field('WS-Port',previous?.port||3000,'number');
  port.min=1;port.max=65535;
  const address=()=>({host:host.value.trim(),port:Number(port.value)});
  root.append(grid,make('small','In Z-Wave JS UI unter Einstellungen → Home Assistant den WS Server aktivieren. Verwende den WebSocket-Port, üblicherweise 3000.'));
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
  root.append(search,notice,filter,list);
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
  reset();host.oninput=port.oninput=()=>{reset();changed()};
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
  return {focus:()=>host.focus(),get:()=>undefined,dispose:reset,writable:()=>selected().some(r=>r.device.writable),
    prepare(payload){
      if(!token||!selected().length)return false;
      payload.scan=token;payload.devices=selected().map(r=>({nodeId:r.device.nodeId,name:r.name.value.trim()}));
      return true;
    }};
}
