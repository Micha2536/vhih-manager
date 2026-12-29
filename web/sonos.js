'use strict';
function sonosEditor(root,source){
  const make=(tag,text='',cls='')=>{
    const node=document.createElement(tag);
    node.textContent=text;node.className=cls;
    return node;
  };
  const host=make('input'),address=make('label',source?'Lautsprecher-IP':'Lautsprecher-IP (optional)');
  host.id='sonosHost';host.inputMode='decimal';host.placeholder='z. B. 192.168.1.40';
  host.value=source?.host||'';host.required=!!source;
  address.append(host);
  const info=make('small','HiH nutzt das Dimmerprofil 15. Ein und Aus starten oder pausieren die Gruppe, der Regler ändert die Lautstärke im gewählten Raum. MQTT bietet zusätzlich Stumm.');
  if(source){
    root.append(make('strong',source.model),address,make('small','Die Gerätekennung bleibt erhalten. Bei einer neuen IP muss derselbe Lautsprecher antworten.'),info);
    return {get:()=>({...source,host:host.value.trim()}),writable:()=>true};
  }
  const submit=$('newDevice').querySelector('[type=submit]');
  const search=make('button','Räume suchen','motionSearch'),notice=make('small'),list=make('div','','motors');
  search.type='button';notice.setAttribute('role','status');
  root.append(address,make('small','Leer lassen für die automatische Suche im Heimnetz. Alternativ die IP eines Sonos-Lautsprechers eingeben.'),search,notice,list,info);
  const known=new Map(config.modules.find(m=>m.id==='sonos').devices.map(d=>[d.source.uid,d]));
  let controller,token,rows=[];
  const selected=()=>rows.filter(r=>r.box.checked);
  function update(){
    submit.disabled=!selected().length;
    submit.textContent=submit.disabled?'Räume auswählen':selected().length+' übernehmen und Dienst starten';
  }
  function reset(){
    controller?.abort();controller=null;token=null;rows=[];list.replaceChildren();
    notice.textContent='';search.disabled=false;update();
  }
  reset();host.oninput=reset;
  search.onclick=async()=>{
    reset();
    const request=new AbortController();controller=request;search.disabled=true;
    notice.textContent='Suche im Heimnetz …';
    try{
      const res=await fetch('/api/sonos/search',{method:'POST',signal:request.signal,redirect:'error',
        headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify({host:host.value.trim()})});
      const result=await res.json();
      if(controller!==request)return;
      if(!res.ok)throw Error(result.error||'Suche fehlgeschlagen.');
      token=result.token;
      for(const d of result.devices){
        const existing=known.get(d.uid);
        const row=make('div','','channelGroup'),box=make('input'),line=make('label','','motorChoice'),label=make('span');
        box.type='checkbox';box.disabled=!!existing;
        label.append(make('strong',d.name),make('small',[d.model,d.host,d.leader&&d.leader!==d.name?'Gruppe mit '+d.leader:'',
          existing?'Im Bestand · #'+existing.id:''].filter(Boolean).join(' · ')));
        line.append(box,label);
        const name=make('input');name.hidden=true;name.value=d.name;name.maxLength=60;
        name.setAttribute('aria-label','Anzeigename für '+d.name);
        box.onchange=()=>{name.hidden=!box.checked;name.required=box.checked;update()};
        row.append(line,name);list.append(row);rows.push({box,name,uid:d.uid});
      }
      notice.textContent=rows.length+' gefunden · Räume auswählen und Namen prüfen';
    }catch(e){if(controller===request)notice.textContent=e.message}
    finally{if(controller===request)search.disabled=false}
  };
  return {focus:()=>host.focus(),get:()=>undefined,writable:()=>true,dispose:reset,
    prepare(payload){
      if(!token||!selected().length)return false;
      payload.scan=token;payload.devices=selected().map(r=>({uid:r.uid,name:r.name.value.trim()}));
      return true;
    }};
}
