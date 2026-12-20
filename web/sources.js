'use strict';
// Dynamic fields are restricted to the currently selected module.
function sourceEditor(module,source,changed){
  const root=$('sourceFields');
  root.replaceChildren();
  const bus=module==='modbus',mqtt=module==='mqtt';
  root.hidden=!['modbus','mqtt','motionblinds','velux'].includes(module);
  if(root.hidden)return null;
  const points=[];
  function element(tag,text,cls){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  function field(parent,key,label,value='',options={}){
    const wrapper=element('label',label);
    const input=element(options.list?'select':'input');
    if(options.list){
      for(const [id,title] of Object.entries(options.list))input.add(new Option(title,id));
    }else if(options.min!==undefined){
      Object.assign(input,{type:'number',min:options.min,max:options.max,step:options.step||1});
    }else{
      input.placeholder=options.placeholder||'';
      input.maxLength=options.maxLength||80;
    }
    input.dataset.key=key;
    input.required=!options.optional;
    input.value=value;
    wrapper.append(input);
    parent.append(wrapper);
    return input;
  }
  const main=element('div',null,'sourceGrid');
  root.append(main);
  const hint=element('small');
  root.append(hint);
  const read=group=>Object.fromEntries([...group.querySelectorAll('[data-key]')].filter(n=>!n.disabled||n.dataset.key==='type')
    .map(n=>[n.dataset.key,n.type==='number'||n.dataset.key==='type'?Number(n.value):n.value.trim()]));
  if(module==='velux'){
    field(main,'home','Haus-ID',source?.home);
    field(main,'motor','Modul-ID',source?.motor);
    hint.textContent='Cloud-Modul für VELUX ACTIVE. Eigene OAuth-Daten in data/velux.json erforderlich. Mehr dazu in der README.';
  }else{
    field(main,'host',mqtt?'Broker-IP':bus?'Server-IP':'Bridge-IP',source?.host,{placeholder:'192.168.1.25'});
    if(module==='motionblinds'){
      field(main,'mac','MAC des Motors',source?.mac,{placeholder:'AABBCCDDEEFF'});
      hint.textContent='Lokale Bridge mit Schlüssel in data/modules.json. Pro Motor ein Gerät anlegen.';
    }else{
      field(main,'port','Port',source?.port??(bus?502:1883),{min:1,max:65535});
      if(bus){
        field(main,'unit','Unit-ID',source?.unit??1,{min:0,max:255});
        field(main,'interval','Abfrage in Sekunden',source?.interval??15,{min:2,max:3600});
      }
      hint.textContent=bus?'Nur lesend. Die Registeradresse beginnt bei 0. Der Faktor wird mit dem Rohwert multipliziert.':
        'Eigener Eingangsbroker. Für JSON einen Pfad wie sensor.temp angeben. Anmeldedaten bei Bedarf in data/modules.json hinterlegen.';
    }
  }
  function add(p={}){
    const group=element('div',null,'channelGroup');
    const header=element('div',null,'moduleTop');
    const remove=element('button','Entfernen');
    remove.type='button';
    const title=element('strong',p.slot?'Attribut '+p.slot:'Neues Attribut');
    header.append(title,remove);
    const grid=element('div',null,'sourceGrid');
    group.append(header,grid);
    const types={4:'Energie (Wh)',5:'Temperatur (°C)',7:'Luftfeuchte (%)',8:'Batterie (%)',25:'Bewegung',195:'Spannung (V)',267:'Leistung (W)'};
    if(mqtt)types[1]='Schalter';
    const type=field(grid,'type','Typ',p.type??5,{list:types});
    type.disabled=!!p.slot;
    field(grid,'name','Bezeichnung',p.name,{maxLength:50,placeholder:'z. B. Außentemperatur'});
    if(bus){
      field(grid,'bank','Register',p.bank||'input',{list:{input:'Input · FC 04',holding:'Holding · FC 03'}});
      field(grid,'address','Adresse',p.address??0,{min:0,max:65535});
      const format=field(grid,'format','Datenformat',p.format||'u16',{list:{u16:'UInt16',i16:'Int16',u32:'UInt32',i32:'Int32',float:'Float32'}});
      field(grid,'factor','Faktor',p.factor??1,{min:-1e9,max:1e9,step:'any'});
      const swap=field(grid,'swap','Wortfolge',p.swap?'1':'0',{list:{0:'High / Low',1:'Low / High'}});
      format.onchange=()=>{swap.parentElement.hidden=format.value.endsWith('16')};
      format.onchange();
    }else{
      field(grid,'topic','Statusthema',p.topic,{placeholder:'haus/zimmer/status',maxLength:240});
      field(grid,'path','JSON-Pfad (optional)',p.path,{optional:true,maxLength:150});
      const command=field(grid,'command','Befehlsthema für ON / OFF',p.command,{placeholder:'haus/zimmer/set',maxLength:240});
      command.parentElement.className='full';
      type.onchange=()=>{command.disabled=command.parentElement.hidden=type.value!=='1';changed()};
      command.disabled=command.parentElement.hidden=type.value!=='1';
    }
    const row={group,type,get(){
      const data=read(grid);
      if(bus)data.swap=data.swap==='1';
      return {...data,slot:p.slot};
    }};
    remove.onclick=()=>{group.remove();points.splice(points.indexOf(row),1);changed()};
    points.push(row);
    root.insertBefore(group,more);
    changed();
  }
  const more=element('button','＋ Attribut hinzufügen');
  if(bus||mqtt){
    more.type='button';
    more.onclick=()=>{if(points.length<9)add()};
    root.append(more);
    for(const p of source?.points||[{}])add(p);
  }
  return {
    writable:()=>!bus&&(!mqtt||points.some(p=>p.type.value==='1')),
    get:()=>({...read(main),...((bus||mqtt)?{points:points.map(p=>p.get())}:{})})
  };
}
