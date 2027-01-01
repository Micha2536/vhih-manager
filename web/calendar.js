'use strict';
(()=>{
  const root=document.getElementById('calendarModule');
  const fields={title:'Titel',location:'Ort',description:'Beschreibung',categories:'Kategorie'};
  const matches={contains:'enthält',exact:'ist gleich',prefix:'beginnt mit',exclude:'enthält nicht',all:'alle Termine'};
  let data,pending=false;
  function el(tag,text,cls){
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  }
  function button(text,fn,cls){
    const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;
  }
  function row(...children){
    const n=el('div',null,'calRow');n.append(...children);return n;
  }
  const body=el('div'),note=el('p');
  note.setAttribute('role','status');
  root.append(row(button('← Alle Module',()=>document.getElementById('allModules').click()),el('h2','iCal · Kalender')),note,body);
  async function send(op,values={}){
    if(pending)return;
    pending=true;
    note.textContent=op==='list'?'Kalender laden …':'Kalender aktualisieren …';
    body.inert=true;
    try{
      const response=await fetch('/api/calendar',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},
        body:JSON.stringify({op,revision:data?.revision,...values}),cache:'no-store',redirect:'error'});
      const result=await response.json();
      if(!response.ok||result.error)throw Error(result.error||'Kalender nicht verfügbar.');
      data=result;list();
    }catch(e){note.textContent=e.message}
    finally{pending=false;body.inert=false}
  }
  function date(ms,allDay=false){
    return new Date(ms).toLocaleString('de-DE',{timeZone:'Europe/Berlin',dateStyle:'medium',timeStyle:allDay?undefined:'short'});
  }
  function entry(x,isFilter){
    const card=el('article');
    const actions=row(el('h3',x.name));
    if(!isFilter&&x.remote)actions.append(button('Aktualisieren',()=>send('refresh',{id:x.id})));
    actions.append(button('Bearbeiten',()=>edit(isFilter,x)),button('Löschen',()=>{
      if(confirm('„'+x.name+'“ löschen?'+(isFilter?' Verknüpfte Automationen bleiben bis zur neuen Zuordnung blockiert.':'')))send('delete',{id:x.id});
    },'deleteDevice'));
    card.append(actions);
    const desc=isFilter?data.feeds.find(f=>f.id===x.feed).name+' · '+(x.match==='all'?'Alle Termine':fields[x.field]+' '+matches[x.match]+' „'+x.query+'“'):
      (x.remote?'ICS-Abo · alle '+x.interval+' Min.':'ICS-Datei · lokale Kopie')+' · Stand '+date(x.synced);
    card.append(el('p',desc));
    if(x.failed)card.append(el('strong','Abruf fehlgeschlagen. Die Automationen verwenden den letzten gespeicherten Stand.'));
    const details=el('details');
    details.append(el('summary','Nächste 30 Tage · '+x.preview.length+(x.preview.length===100?' oder mehr':'')+' Termine'));
    for(const e of x.preview)details.append(el('p',date(e.start,e.allDay)+(e.allDay?' · ganztägig':' – '+date(e.end))+' · '+(e.title||'Ohne Titel')));
    card.append(details);
    if(x.rules?.length)card.append(row(el('b','Verwendet in'),...x.rules.map(r=>button(r.name,()=>{
      document.dispatchEvent(new CustomEvent('automation-edit',{detail:r.id}));
    }))));
    return card;
  }
  function list(){
    note.textContent='Zeitzone Europa/Berlin · Terminfilter unter Automationen als Auslöser oder Bedingung verwenden.';
    body.replaceChildren(row(el('h3','Kalenderquellen'),button('＋ Kalender',()=>edit(false),'primary')));
    for(const x of data.feeds)body.append(entry(x,false));
    if(!data.feeds.length){body.append(el('p','Beginne mit einem privaten ICS-Link oder einer Kalenderdatei.'));return}
    body.append(row(el('h3','Ereignisfilter'),button('＋ Ereignisfilter',()=>edit(true),'primary')));
    if(!data.filters.length)body.append(el('p','Ein Filter wie „Frühschicht“ findet auch künftige Termine. Die Uhrzeit wählst du in der Automation.'));
    for(const x of data.filters)body.append(entry(x,true));
  }
  function edit(isFilter,x={}){
    note.textContent=isFilter?'Die Suche ignoriert Groß- und Kleinschreibung. Beim Bearbeiten bleibt die Verknüpfung zu Automationen erhalten.':'Private Links bleiben auf dem Manager. Eine Datei ist eine Momentaufnahme. Für laufende Änderungen einen direkten HTTPS-Link verwenden.';
    const form=el('form');
    function field(title,value='',items){
      const label=el('label',title),control=el(items?'select':'input');
      if(items)for(const [v,t] of items)control.add(new Option(t,v));
      if(value!=='')control.value=value;
      label.append(control);form.append(label);return control;
    }
    const name=field('Name',x.name);
    name.required=true;name.maxLength=80;name.placeholder=isFilter?'Frühschicht':'Dienstplan';
    let params;
    if(isFilter){
      const feed=field('Kalender',x.feed,data.feeds.map(f=>[f.id,f.name]));
      const key=field('Suchfeld',x.field,Object.entries(fields));
      const match=field('Vergleich',x.match,Object.entries(matches));
      const query=field('Kennung',x.query);
      query.placeholder='Frühschicht oder #Robi';query.maxLength=200;
      match.onchange=()=>{key.disabled=query.disabled=match.value==='all';query.required=!query.disabled};
      match.onchange();
      params=()=>({feed:feed.value,field:key.value,match:match.value,query:query.value});
    }else{
      const mode=field('Quelle',x.remote===false?'file':'link',[['link','ICS-Link abonnieren'],['file','ICS-Datei importieren']]);
      const url=field('ICS-Link');url.autocomplete='off';url.type='password';
      url.placeholder=x.remote?'Unverändert lassen oder ersetzen':'https://…/kalender.ics';
      const interval=field('Abruf alle … Minuten',x.remote?x.interval:30);
      interval.type='number';interval.min=5;interval.max=1440;
      const file=field('ICS-Datei bis 2 MB');file.type='file';file.accept='.ics,text/calendar';
      mode.onchange=()=>{
        const local=mode.value==='file';
        for(const c of [url,interval])c.parentElement.hidden=c.disabled=local;
        file.parentElement.hidden=file.disabled=!local;
        url.required=!local&&!x.remote;file.required=local&&x.remote!==false;
      };
      mode.onchange();
      params=async()=>{
        if(mode.value==='link')return {url:url.value.trim(),interval:interval.valueAsNumber};
        if(file.files[0]?.size>2097152)throw Error('Die Datei ist größer als 2 MB.');
        return {text:await file.files[0]?.text()};
      };
    }
    const save=el('button','Speichern','primary');save.type='submit';
    form.append(row(button('Abbrechen',list),save));
    form.onsubmit=async ev=>{
      ev.preventDefault();
      try{await send(isFilter?'filter':'feed',{id:x.id,name:name.value,...await params()})}
      catch(e){note.textContent=e.message}
    };
    body.replaceChildren(form);name.focus();
  }
  document.addEventListener('calendar-open',()=>send('list'));
})();
