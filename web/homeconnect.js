'use strict';
function applianceEditor(root,source){
  function el(tag,text='',cls=''){
    const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;
  }
  root.append(el('div','Home Connect · Nur lesen. Betriebszustand, Tür, Fortschritt und Restzeit hängen vom Gerät und den empfangenen Ereignissen ab.','explain'));
  if(source){
    root.append(el('strong',source.model),el('small','Die Gerätekennung bleibt erhalten.'));
    return {get:()=>source,writable:()=>false};
  }
  const submit=$('newDevice').querySelector('[type=submit]');
  const id=el('input'),label=el('label','Home-Connect-Client-ID'),portal=el('a','App für Device Flow registrieren ↗');
  portal.href='https://developer.home-connect.com/';portal.target='_blank';portal.rel='noopener noreferrer';
  id.placeholder='Client-ID aus dem Entwicklerportal';id.maxLength=128;id.autocomplete='off';label.append(id);
  const pair=el('button',config.homeConnectPaired?'Konto neu verbinden':'Konto verbinden');
  const search=el('button','Hausgeräte abrufen','motionSearch'),notice=el('small'),approval=el('div'),list=el('div','','motors');
  pair.type=search.type='button';notice.setAttribute('role','status');
  root.append(label,portal,pair,approval,search,notice,list);
  const controller=new AbortController();
  const known=config.modules.find(m=>m.id==='homeconnect').devices;
  let timer,token,rows=[],paired=config.homeConnectPaired;
  const selected=()=>rows.filter(r=>r.box.checked);
  function update(){
    submit.disabled=!selected().length;
    submit.textContent=submit.disabled?'Hausgeräte auswählen':selected().length+' übernehmen und Dienst starten';
  }
  function reset(){
    token=null;rows=[];list.replaceChildren();update();
    search.disabled=!paired;notice.textContent=paired?'Konto verbunden.':'Mit deiner Client-ID starten und die Freigabe bei Home Connect bestätigen.';
  }
  reset();
  async function post(action,body){
    const res=await fetch('/api/homeconnect/'+action,{method:'POST',redirect:'error',signal:controller.signal,
      headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await res.json();
    if(!res.ok)throw Error(result.error||'Home Connect nicht erreichbar.');
    return result;
  }
  async function authorize(ticket){
    pair.disabled=search.disabled=true;
    notice.textContent='Warte auf Freigabe …';
    try{
      const data=await post('pair',ticket?{ticket}:{clientId:id.value.trim()});
      if(controller.signal.aborted)return;
      if(data.ok){paired=true;approval.replaceChildren();pair.disabled=false;pair.textContent='Konto neu verbinden';reset();return}
      if(data.url){
        const link=el('a','Home Connect öffnen ↗');
        link.href=data.url;link.target='_blank';link.rel='noopener noreferrer';
        approval.replaceChildren(el('strong','Freigabecode '+data.code),link);
      }
      timer=setTimeout(()=>authorize(ticket||data.ticket),data.wait*1000);
    }catch(e){pair.disabled=false;search.disabled=!paired;notice.textContent=e.message;approval.replaceChildren()}
  }
  pair.onclick=async()=>{
    if(!id.value.trim()){notice.textContent='Client-ID eingeben.';id.focus();return}
    if(paired&&!await ask('Konto neu verbinden?','Die neue Freigabe gilt für alle Home-Connect-Geräte. Verwende dasselbe Konto.','Verbinden'))return;
    reset();authorize();
  };
  search.onclick=async()=>{
    reset();search.disabled=true;notice.textContent='Hausgeräte werden abgerufen …';
    try{
      const result=await post('search',{});
      token=result.token;
      for(const d of result.devices){
        const old=known.find(k=>k.source.haId===d.haId);
        const row=el('div','','channelGroup'),box=el('input'),line=el('label','','motorChoice'),info=el('span'),name=el('input');
        box.type='checkbox';box.disabled=!!old;
        info.append(el('strong',d.name),el('small',d.model+' · '+(d.connected?'Online':'Offline')+(old?' · Im Bestand #'+old.id:'')));
        name.hidden=true;name.value=d.name;name.maxLength=60;name.setAttribute('aria-label','Anzeigename für '+d.name);
        box.onchange=()=>{name.hidden=!box.checked;name.required=box.checked;update()};
        line.append(box,info);row.append(line,name);list.append(row);rows.push({box,name,haId:d.haId});
      }
      notice.textContent=rows.length+' Hausgeräte gefunden.';
    }catch(e){notice.textContent=e.message}
    finally{search.disabled=false}
  };
  return {focus:()=>paired?search.focus():id.focus(),get:()=>undefined,writable:()=>false,
    dispose(){controller.abort();clearTimeout(timer)},
    prepare(payload){
      if(!token||!selected().length)return false;
      payload.scan=token;payload.devices=selected().map(r=>({haId:r.haId,name:r.name.value.trim()}));return true;
    }};
}
