'use strict';
const openExpert=(()=>{
  const dialog=document.createElement('dialog');
  dialog.id='expertEditor';
  dialog.setAttribute('aria-label','vHiH-Expertenmodus');
  document.body.append(dialog);
  function el(tag,text,cls){
    const e=document.createElement(tag);
    if(text!=null)e.textContent=text;
    if(cls)e.className=cls;
    return e;
  }
  function label(title,input){
    const l=el('label',title);
    l.append(input);
    return l;
  }
  function fill(options,value){
    const s=el('select');
    for(const [id,title] of options)s.add(new Option(title,id));
    s.value=String(value);
    return s;
  }
  function nameBox(value,max=60){
    const box=el('input');
    box.value=value;box.required=true;box.maxLength=max;box.pattern='.*\\S.*';
    return box;
  }
  // Only render one long list at a time, even on multi-device imports.
  function picker(title,entries,initial,image=false,source=false){
    const button=el('button',null,'exPicker');
    button.type='button';
    const display=id=>source?entries[id]:entries[id]?(image?entries[id]:id+' · '+entries[id]):id;
    function set(id){
      button.value=String(id);
      button.textContent=display(button.value);
      button.title=button.textContent;
      button.setAttribute('aria-label',title+' · '+button.textContent);
    }
    set(initial);
    button.onclick=()=>{
      const modal=el('dialog'),form=el('form'),query=el('input'),list=el('div'),count=el('small');
      modal.id='exCatalog';modal.setAttribute('aria-label',title);
      query.type='search';query.placeholder=source?'Attributname oder ID':image?'Name oder nodeicon_…':'Name oder ID';
      query.setAttribute('aria-label',query.placeholder);
      const back=el('button','Zurück'),custom=el('button','Eigene Kennung verwenden');
      back.type=custom.type='button';back.onclick=()=>modal.close();
      const choose=id=>{set(id);modal.close();button.dispatchEvent(new Event('change',{bubbles:true}))};
      const items=Object.entries(entries);
      if(!Object.hasOwn(entries,button.value))items.unshift([button.value,'Eigene Kennung']);
      const fold=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ß/g,'ss');
      function filter(){
        const raw=query.value.trim(),term=fold(raw);
        const id=image?raw:String(Number(raw));
        const valid=image?/^nodeicon_[a-zA-Z0-9_]{1,60}$/.test(raw):
          /^\d+$/.test(raw)&&+raw<=65535&&(+raw>0||title==='Node-Profil');
        custom.hidden=source||!valid||Object.hasOwn(entries,id);
        custom.onclick=()=>choose(id);
        const matches=items.filter(([k,v])=>fold(k+' '+v).includes(term));
        matches.sort(([a],[b])=>Number(b===raw)-Number(a===raw));
        count.textContent=matches.length+' von '+items.length+(source?' Quellen':' · '+(image?'Eigene Kennung mit nodeicon_ eingeben':'Eigene ID direkt eingeben'));
        list.replaceChildren();
        for(const [k,v] of matches){
          const row=el('button',v);
          row.type='button';row.setAttribute('aria-pressed',String(k===button.value));
          row.append(el('small',k));row.onclick=()=>choose(k);list.append(row);
        }
        list.scrollTop=0;
      }
      query.oninput=filter;
      form.onsubmit=e=>{e.preventDefault();if(!custom.hidden)custom.click();else list.firstChild?.click()};
      form.append(el('h3',title),query,count,custom,list,back);
      modal.append(form);document.body.append(modal);
      modal.onclose=()=>modal.remove();
      filter();modal.showModal();query.focus();
    };
    return button;
  }
  function card(d,catalog){
    const section=el('section'),header=el('div',null,'toolrow');
    const reset=el('button','Modulvorgabe');
    reset.type='button';
    header.append(el('h3',d.name+' · #'+d.id),reset);
    const area=el('div'),summary=el('p',null,'exSummary');
    section.append(header,area);
    let readPlan;
    function draw(old,resetting=false){
      area.replaceChildren();
      const grid=el('div',null,'exGrid');
      const name=nameBox(old?.name??d.name);
      const image=old?.image??d.image;
      const icon=picker('Node-Symbol',catalog.images,image,true);
      const profiles=Object.entries(catalog.profiles).map(([id,title])=>[id,title+
        (+id===d.profile?' (Modul)':d.suggested.includes(+id)?' (passend)':'')]);
      const profile=picker('Node-Profil',Object.fromEntries(profiles),old?.profile??d.profile);
      grid.append(label('Name in homee',name),label('Node-Symbol',icon),label('Node-Profil',profile));
      area.append(grid,summary);
      let dirty=false;
      const sources=Object.fromEntries(d.fields.map(b=>[b.id,
        (b.read.startsWith(b.name)?b.read:b.name+' · '+b.read)+' · Typ '+b.type+' · #'+b.id]));
      const rows=d.fields.map(a=>{
        const f=old?.fields.find(x=>x.id===a.id);
        const box=el('article',null,'exField');
        const enabled=el('input');enabled.type='checkbox';enabled.checked=old?!!f:a.selected;
        const top=el('label',null,'exHead');
        const title=el('span',a.name);
        title.append(el('small','#'+a.id+' · Backend-Typ '+a.type+' · Backend-Instanz '+a.instance));
        top.append(enabled,title);
        const body=el('div',null,'exGrid');
        const attr=nameBox(f?.name??a.name,100);
        const compatible=d.fields.filter(b=>a.type===b.type&&a.unit===b.unit&&a.min===b.min&&a.max===b.max);
        const option=(b,key)=>[b.id,b[key]+' · #'+b.id];
        const read=picker('Statusquelle',sources,f?.read??a.id,false,true);
        const write=fill([['','Nur lesen'],...compatible.filter(b=>b.write).map(b=>option(b,'write'))],
          f?(f.write??''):(a.write?a.id:''));
        const note=el('small','Status und Steuerung verwenden unterschiedliche Kanäle.','exWarn');
        const current=f?.type??a.output.type;
        const type=picker('homee-Attributtyp',catalog.types,current);
        const unit=el('input');unit.maxLength=24;unit.value=f?.unit??a.output.unit;unit.placeholder='ohne Einheit';
        const editable=fill([[0,'0 · Nur lesen'],[1,'1 · Steuerbar']],write.value?1:0);
        editable.options[1].disabled=write.options.length===1;
        write.remove(0);
        let lastTarget=f?.write??(a.write?a.id:write.options[0]?.value);
        editable.onchange=()=>{if(editable.value==='1')write.value=lastTarget};
        write.onchange=()=>{lastTarget=write.value};
        const sourceField=()=>d.fields.find(b=>b.id===Number(read.value));
        const textOnly=b=>editable.value==='1'&&(b.min!==a.min||b.max!==a.max);
        read.onchange=()=>{
          const b=sourceField();
          unit.value=textOnly(b)?'text':b.output.unit;
        };
        body.append(label('Attributname',attr),label('homee-Attributtyp',type),label('Einheit (unit)',unit),
          label('Statusquelle',read),label('Bearbeitbar (editable)',editable),label('Steuerziel',write),note);
        function update(){
          body.hidden=!enabled.checked;
          attr.disabled=read.disabled=type.disabled=unit.disabled=editable.disabled=!enabled.checked;
          write.disabled=body.hidden||editable.value==='0';
          if(editable.value==='0')write.selectedIndex=-1;
          const b=sourceField();
          note.hidden=read.value===a.id.toString()&&(write.disabled||read.value===write.value);
          note.textContent=textOnly(b)?'Abweichender Wertebereich. Die Quelle liefert nur den Anzeigetext. Der Zahlenbereich bleibt beim Steuerziel.':
            'Anzeige von '+b.name+(write.disabled?' · Nur lesen':' · Befehl an '+d.fields.find(v=>v.id===Number(write.value))?.name)+'.';
          if(textOnly(b))unit.value='text';
          unit.disabled=!enabled.checked||textOnly(b);
        }
        box.onchange=update;update();
        box.append(top,body);area.append(box);
        return ()=>enabled.checked?{id:a.id,name:attr.value.trim(),type:+type.value,
          unit:unit.value.trim(),editable:+editable.value,read:+read.value,write:editable.value==='1'?+write.value:null}:null;
      });
      const selected=()=>rows.map(r=>r()).filter(Boolean);
      function refresh(){
        const fields=selected();
        summary.textContent=(resetting&&!dirty?'Modulvorgabe · ':'')+name.value+' · '+fields.length+' von '+rows.length+' Attributen · '+fields.filter(f=>f.write!==null).length+' steuerbar';
      }
      area.oninput=area.onchange=()=>{dirty=true;refresh()};
      refresh();
      readPlan=()=>{
        if(resetting&&!dirty)return null;
        const fields=selected();
        if(!fields.length)throw Error(d.name+' · Mindestens ein Attribut auswählen.');
        if(fields.some(f=>!f.read))throw Error('Bitte die Statusquelle prüfen.');
        return {name:name.value.trim(),profile:+profile.value,image:icon.value,fields};
      };
    }
    reset.onclick=()=>draw(null,true);
    if(d.heatitTest){
      const box=el('div',null,'explain');
      box.append(el('strong','Heatit · Vier-Tasten-Fernbedienung · Profil 26 (Test)'),
        el('p','Nur Tasten 1–4 und LEDs 1–4 an homee übergeben. Für externe LED-Steuerung den jeweiligen Parameter 4–7 in Z-Wave JS UI auf 0 stellen. Bestehende Homeegramme vor dem Speichern prüfen.'));
      const buttons=el('div',null,'toolrow');
      for(const [type,title] of [[9,'Status-LED · Typ 9'],[1,'An/Aus · Typ 1']]){
        const btn=el('button',title);
        btn.type='button';
        btn.onclick=()=>draw({...d.heatitTest,name:area.querySelector('input').value,
          fields:d.heatitTest.fields.map(f=>f.editable?{...f,type}:f)});
        buttons.append(btn);
      }
      const restore=el('button','Auswahl zurücksetzen');
      restore.type='button';restore.onclick=()=>draw(d.existing);
      buttons.append(restore);box.append(buttons);section.insertBefore(box,area);
    }
    draw(d.existing);
    return {section,get:()=>({id:d.id,rid:d.rid,extraKeys:d.extraKeys,plan:readPlan()})};
  }

  return async function(payload,save){
    const form=el('form'),back=el('button','Zurück'),submit=el('button','Speichern','primary');
    back.type='button';back.onclick=()=>dialog.close();
    const status=el('p','Attribute werden geladen …');
    status.setAttribute('role','alert');
    const footer=el('div',null,'toolrow');
    footer.append(back,submit);submit.disabled=true;
    const content=el('div');
    form.append(el('h2','vHiH-Expertenmodus'),el('p','Wähle die Attribute für homee. Als Statusquelle ist jedes Attribut dieses Geräts wählbar. Das Steuerziel bleibt separat eingestellt. Typ und Einheit gelten für homee. Werte werden nicht umgerechnet. Nur kompatible Steuerziele erlauben editable 1.','explain'),content,status,footer);
    dialog.replaceChildren(form);dialog.showModal();dialog.scrollTop=0;
    dialog.onclose=()=>{if(!dialog.open&&dialog.firstChild===form)dialog.replaceChildren()};
    try{
      const response=await fetch('/api/modules',{method:'POST',headers:{'X-Hue-Panel':'1','Content-Type':'application/json'},
        body:JSON.stringify({...payload,preview:true}),redirect:'error',signal:AbortSignal.timeout(18000)});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'Vorschau nicht verfügbar.');
      if(!form.isConnected)return;
      const cards=data.cards.map(d=>card(d,data.catalog));
      content.append(...cards.map(c=>c.section));
      status.textContent='Gilt nur für die Ausgabe über HiH. Geänderte Ziele wirken auch auf bestehende Automationen. Profil und Symbol hängen von der homee-App ab.';
      submit.disabled=false;
      form.onsubmit=async e=>{
        e.preventDefault();
        try{
          const experts=cards.map(c=>c.get());
          if(payload.action!=='add'&&!await ask('vHiH-Zuordnung speichern?','Geräte- und Attribut-IDs bleiben bestehen. Prüfe bei geänderten Kanälen deine Automationen.','Speichern'))return;
          submit.disabled=back.disabled=true;
          dialog.oncancel=e=>e.preventDefault();
          try{await save({...payload,experts});dialog.close()}
          finally{dialog.oncancel=null;submit.disabled=back.disabled=false}
        }catch(error){status.textContent=error.message}
      };
    }catch(error){status.textContent=error.message||'Vorschau nicht verfügbar.'}
  };
})();
