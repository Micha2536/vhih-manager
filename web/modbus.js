'use strict';

function modbusEditor(root,source){
  const form=$('newDevice'),name=form.elements.namedItem('name');
  const controller=new AbortController();
  const api={writable:()=>false,dispose:()=>controller.abort(),prepare:()=>false};
  const headers={'X-Hue-Panel':'1','Content-Type':'application/json'};
  const create=(tag,text='',cls='')=>{
    const el=document.createElement(tag);
    el.textContent=text;el.className=cls;
    return el;
  };
  function button(text,fn){
    const b=create('button',text);
    b.type='button';b.onclick=fn;
    return b;
  }
  function field(parent,key,label,value,options){
    const wrap=create('label',label);
    const el=create(options?'select':'input');
    if(options)for(const [id,title] of Object.entries(options))el.add(new Option(title,id));
    el.dataset.key=key;el.required=true;el.value=value;
    wrap.append(el);parent.append(wrap);
    return el;
  }
  function number(parent,key,label,value,min,max,step='any'){
    const el=field(parent,key,label,value);
    el.type='number';el.step=step;
    if(min!=null)el.min=min;
    if(max!=null)el.max=max;
    return el;
  }
  root.textContent='Lade Modbus-Vorlagen …';
  fetch('/api/modbus/profiles',{headers,signal:controller.signal}).then(async res=>{
    if(!res.ok)throw Error();
    const data=await res.json();
    if(!controller.signal.aborted)build(data);
  }).catch(()=>{if(!controller.signal.aborted)root.textContent='Vorlagen nicht verfügbar. Bitte den Editor erneut öffnen.'});
  return api;

  function build({templates,profiles,types,formats}){
    const grid=create('div','','sourceGrid busSetup'),hint=create('small');
    const template=field(grid,'template','Gerätevorlage','',{'':'Eigene Register',...Object.fromEntries(templates.map(t=>[t.id,t.title]))});
    template.required=false;
    const profile=field(grid,'profile','homee-Profil','',Object.fromEntries(Object.entries(profiles).map(([id,title])=>[id,title+' · '+id])));
    profile.prepend(new Option('Automatisch',''));profile.required=false;
    const host=field(grid,'host','Server-IP',source?.host||'');
    host.placeholder='192.168.1.25';host.inputMode='decimal';
    const port=number(grid,'port','Port',source?.port??502,1,65535,1);
    const unit=number(grid,'unit','Unit-ID',1,0,255,1);
    const interval=number(grid,'interval','Abfrage (Sek.)',15,2,3600,1);
    const top=create('div','','busActions'),count=create('strong');
    const search=create('input');
    search.type='search';search.placeholder='Name oder Registeradresse suchen';search.setAttribute('aria-label',search.placeholder);
    const list=create('div','','busList'),message=create('small'),empty=create('small','Keine passenden Register.');
    message.setAttribute('role','status');
    let rows=[],current='',suggestion='',dirty=false,revision=0;
    const selected=()=>rows.filter(r=>r.box.checked);
    function invalidate(){
      revision++;
      message.textContent='';
      for(const row of rows)row.value.textContent='';
    }
    function filter(){
      const q=search.value.trim().toLowerCase();
      for(const row of rows)row.wrap.hidden=!row.title.textContent.toLowerCase().includes(q);
      empty.hidden=rows.some(r=>!r.wrap.hidden);
      count.textContent=selected().length+' von '+rows.length+' Attributen';
    }
    function bulk(on){
      for(const row of rows)if(!row.wrap.hidden)row.enable(on);
      dirty=true;invalidate();filter();
    }
    top.append(count,button('Alle',()=>bulk(true)),button('Keine',()=>bulk(false)));
    search.oninput=filter;
    const more=button('＋ Eigenes Attribut',()=>{
      dirty=true;search.value='';invalidate();
      add({},true,true);filter();
      rows.at(-1).wrap.querySelector('[data-key=name]').focus();
    });
    const test=button('Werte testen',preview);
    const actions=create('div','','busActions');
    actions.append(more,test);
    const note=create('small','Nur lesen · Adressen ab 0 · Messwert = Rohwert × Faktor + Offset');
    root.replaceChildren(grid,hint,top,search,list,empty,actions,message,note);
    for(const input of [unit,interval,profile])input.oninput=()=>{dirty=true};
    grid.addEventListener('input',invalidate);

    function add(p,on,expanded=false){
      const wrap=create('div','','busRow'),box=create('input'),details=create('details');
      box.type='checkbox';
      const summary=create('summary'),title=create('span'),value=create('b');
      summary.append(title,value);
      const fields=create('fieldset','','busFields');
      const type=p.type??5;
      const defaults=t=>({unit:types[t][1],min:types[t][2],max:types[t][3],step:[1,25,213].includes(+t)?1:0.01});
      const data={...defaults(type),...p};
      const attrName=field(fields,'name','Bezeichnung',p.name??'');
      attrName.maxLength=50;attrName.placeholder='z. B. Außentemperatur';
      const kind=field(fields,'type','homee-Attribut',type,Object.fromEntries(Object.entries(types).map(([k,v])=>[k,v[0]+' · '+k])));
      const bank=field(fields,'bank','Register',p.bank||'input',{holding:'Holding · FC 03',input:'Input · FC 04'});
      const address=number(fields,'address','Adresse',p.address??0,0,65535,1);
      const format=field(fields,'format','Format',p.format||'u16',formats);
      const swap=field(fields,'swap','Wortfolge',p.swap?'1':'0',{0:'High / Low',1:'Low / High'});
      const factor=number(fields,'factor','Faktor',p.factor??1,-1e9,1e9);
      const offset=number(fields,'offset','Offset',p.offset??0);
      const unit=field(fields,'unit','Einheit',data.unit);
      unit.required=false;unit.maxLength=16;
      const min=number(fields,'min','Minimum',data.min),max=number(fields,'max','Maximum',data.max);
      const step=number(fields,'step','Schrittweite',data.step,0);
      const sma=field(fields,'sma','SMA-Fehlwerte',p.sma?'1':'0',{0:'Normal lesen',1:'Auslassen'});
      const info=create('small');
      fields.append(info);
      function update(){
        const label=attrName.value||'Neues Attribut';
        title.replaceChildren(create('strong',label),create('small',address.value+' · '+formats[format.value]+' · '+types[kind.value][0]+(unit.value?' ('+unit.value+')':'')));
        box.setAttribute('aria-label',label+' übernehmen');
        swap.parentElement.hidden=format.value.endsWith('16');
        address.max=format.value.endsWith('16')?65535:format.value.endsWith('64')?65532:65534;
        info.textContent=p.slot?(+kind.value===type?'Attribut '+p.slot+' · Instanz '+p.instance:'Typ geändert · beim Speichern entsteht eine neue Attribut-ID.'):'';
      }
      kind.onchange=()=>{
        const d=+kind.value===type?data:defaults(kind.value);
        unit.value=d.unit;min.value=d.min;max.value=d.max;step.value=d.step;update();
      };
      fields.oninput=()=>{dirty=true;invalidate();update()};
      fields.addEventListener('invalid',()=>{wrap.hidden=false;details.open=true},true);
      const enable=checked=>{
        box.checked=checked;fields.disabled=!checked;
        if(!checked)details.open=false;
      };
      box.onchange=()=>{enable(box.checked);dirty=true;invalidate();filter()};
      details.ontoggle=()=>{if(details.open&&!box.checked)details.open=false};
      summary.onclick=e=>{if(!box.checked){e.preventDefault();box.click();details.open=true}};
      details.append(summary,fields);details.open=expanded;
      wrap.append(box,details);list.append(wrap);
      enable(on);update();
      rows.push({wrap,box,title,value,enable,read:()=>({
        code:p.code,slot:type===+kind.value?p.slot:undefined,name:attrName.value.trim(),type:+kind.value,
        bank:bank.value,address:+address.value,format:format.value,swap:swap.value==='1',factor:+factor.value,
        offset:+offset.value,unit:unit.value.trim(),min:+min.value,max:+max.value,step:+step.value,sma:sma.value==='1'
      })});
    }

    function load(id){
      current=template.value=id;
      const t=templates.find(t=>t.id===id);
      const saved=(source?.template||'')===id?source:null;
      if(!name.value||name.value===suggestion)name.value=suggestion=t?.title||'';
      profile.value=saved?saved.profile??'':t?.profile??'';
      unit.value=saved?.unit??t?.unit??1;
      interval.min=t?.minInterval||2;
      interval.value=saved?.interval??15;
      hint.textContent=t?.hint||'Wähle eine Vorlage oder richte die Register einzeln ein.';
      search.value='';rows=[];list.replaceChildren();invalidate();
      for(const p of saved?.points||[])add(p,true);
      for(const p of t?.points||[])if(!saved?.points.some(old=>old.code===p.code))add(p,!saved);
      if(!rows.length)add({},true,true);
      dirty=false;filter();
    }
    template.onchange=async()=>{
      const next=template.value;
      if(dirty||source){
        template.value=current;
        if(!await ask('Vorlage wechseln?','Profil, Unit-ID, Intervall und Registerauswahl werden ersetzt. Erst das Speichern ändert das Gerät.','Wechseln'))return;
      }
      load(next);
    };
    load(source?.template||'');
    api.get=()=>({template:current,profile:profile.value===''?null:+profile.value,host:host.value.trim(),
      port:+port.value,unit:+unit.value,interval:+interval.value,points:selected().map(r=>r.read())});
    api.prepare=({source:next},warnings)=>{
      if(!next.points.length||next.points.length>64){
        message.textContent='Bitte 1 bis 64 Attribute auswählen.';message.scrollIntoView({block:'center'});return false;
      }
      if(source){
        const lost=source.points.filter(old=>!next.points.some(p=>p.slot===old.slot));
        if(lost.length)warnings.push('Bisherige Attribut-IDs entfallen für '+lost.map(p=>p.name).join(', ')+'. Bitte Automationen prüfen.');
        if(['profile','unit','host','port'].some(k=>(source[k]??null)!==next[k])||next.points.some(p=>{
          const old=source.points.find(o=>o.slot===p.slot);
          return old&&(old.bank!==p.bank||old.address!==p.address);
        }))warnings.push('Die Geräte-ID bleibt gleich. Bitte Profil und Zuordnung der Messwerte prüfen.');
      }
      return true;
    };
    async function preview(){
      for(const field of root.querySelectorAll('input,select'))if(!field.reportValidity())return;
      const payload=api.get();
      if(!api.prepare({source:payload},[]))return;
      for(const p of payload.points)delete p.slot;
      invalidate();
      const ticket=revision;
      message.textContent='Lese ausgewählte Register …';test.disabled=true;
      try{
        const res=await fetch('/api/modbus/test',{method:'POST',headers,body:JSON.stringify(payload),signal:controller.signal});
        const data=await res.json();
        if(ticket!==revision)return;
        if(!res.ok)throw Error(data.error);
        selected().forEach((row,i)=>{
          const v=data.values[i],p=payload.points[i];
          row.value.textContent=v==null?'Kein Wert':v.toLocaleString('de-DE',{maximumFractionDigits:8})+' '+p.unit;
        });
        message.textContent=data.values.filter(v=>v!=null).length+' von '+data.values.length+' Werten gelesen. Ergebnisse stehen direkt am Register.';
      }catch(e){if(ticket===revision)message.textContent=e.message}
      finally{test.disabled=false}
    }
  }
}
