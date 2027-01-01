// Device discovery in the style of SHB Server. An independent publisher ID
// keeps the manager's entities separate from devices already exported by SHB.
const sensors={
  7:['Luftfeuchte','humidity','%'],195:['Spannung','voltage','V'],
  5:['Temperatur','temperature','°C'],8:['Batterie','battery','%'],
  25:['Bewegung','motion'],11:['Beleuchtungsstärke','illuminance','lx'],
  267:['Leistung','power','W'],4:['Energie','energy','Wh']
};
function sensor(kind,a){
  if(kind==='enocean'&&![5,7,11,14,25,195].includes(a.type))return [a.name];
  if(['enocean','zwave','bosch'].includes(kind)&&a.type===14)return [a.name,'opening'];
  if(['virtual_button','echo','audio','roborock'].includes(kind)&&a.type===45)return [a.name];
  if(kind==='bosch'||kind==='homeconnect'){
    if(a.type===1&&a.editable)return;
    return [a.name,({5:'temperature',6:'temperature',7:'humidity',3:'power',4:'energy'})[a.type],
      a.unit==='text'?undefined:a.unit||undefined];
  }
  if(kind!=='modbus'&&(kind!=='mqtt'||a.type===1))return sensors[a.type];
  const classes={W:'power',kW:'power',Wh:'energy',kWh:'energy',A:'current',V:'voltage',Hz:'frequency','°C':'temperature'};
  const cls=a.unit==='%'?({7:'humidity',8:'battery',273:'battery'})[a.type]:Object.hasOwn(classes,a.unit)?classes[a.unit]:undefined;
  return [a.name,a.type===25?'motion':cls,a.unit||undefined];
}
export function supported(row,controls){
  if(row.missing)return false;
  return !!controls?.[15]||!!controls?.[1]||row.node.attributes.some(a=>sensor(row.kind,a));
}
export function discovery(row,c,uid,writable){
  if(!supported(row,c))return null;
  const {node,kind}=row;
  const id='vhih_'+uid+'_'+node.id;
  const base='vhih/'+uid+'/'+node.id;
  const configTopic='homeassistant/device/'+id+'/config';
  const components={};
  const commandTopic=!['virtual_button','echo','audio','roborock','zwave'].includes(kind)&&c?.[1]&&writable?base+'/set':null;
  const config={device:{identifiers:[id],name:node.name,manufacturer:'vHiH Manager',model:kind},
    origin:{name:'vHiH Manager'},state_topic:base+'/state',components};
  if(['virtual_button','echo','audio','roborock'].includes(kind)||kind==='homeconnect'||kind==='zwave'||kind==='mqtt'||kind==='bosch'||kind==='sonos'||kind==='enocean'){
    config.availability=[{topic:'vhih/'+uid+'/availability'},{topic:base+'/availability'}];
    config.availability_mode='all';
  }
  const state={},commands=[];
  if(kind==='sonos'){
    for(const [key,name,type,instance] of [['play','Wiedergabe',1,0],['mute','Stumm',1,1],['volume','Lautstärke',2,0]]){
      const value=c[instance?'1:1':type].value;
      const topic=base+'/'+key+'/set';
      const component={name,unique_id:id+'_'+key,platform:type===2?'number':'switch',
        value_template:'{{ value_json.'+key+' }}',state_topic:config.state_topic,
        command_topic:writable?topic:base+'/'+key+'/readonly'};
      if(type===2)Object.assign(component,{min:0,max:100,step:1,unit_of_measurement:'%'});
      components[key]=component;
      state[key]=type===2?value:value?'ON':'OFF';
      if(writable)commands.push({topic,instance,volume:type===2});
    }
    return {configTopic,config,state,commandTopic:null,commands};
  }
  if(kind==='zwave'||['virtual_button','echo','audio','roborock'].includes(kind)){
    for(const a of node.attributes.filter(a=>a.editable)){
      const key='a'+a.id,dim=a.type===2,topic=base+'/set/'+a.id;
      components[key]={name:a.name,unique_id:id+'_'+key,platform:dim?'number':'switch',
        value_template:'{{ value_json.'+key+' }}',command_topic:writable?topic:base+'/readonly/'+a.id,
        ...(dim?{min:0,max:100,step:1,unit_of_measurement:'%'}:{})};
      if(a.current_value!=null)state[key]=dim?a.current_value:a.current_value?'ON':'OFF';
      if(writable)commands.push({topic,instance:a.instance,volume:dim});
    }
  }else if(c?.[1]){
    const modes=[];
    const lamp={platform:'light',name:'Licht',unique_id:id+'_light',schema:'json',
      command_topic:commandTopic||base+'/readonly',retain:false,transition:false,qos:0};
    components.licht=lamp;
    state.state=c[1].value?'ON':'OFF';
    if(c[2]){
      Object.assign(lamp,{brightness:true,brightness_scale:255});
      if(c[2].value!=null)state.brightness=Math.round(255*c[2].value/100);
    }
    if(c[23])modes.push('rgb');
    if(c[42]){
      modes.push('color_temp');
      Object.assign(lamp,{color_temp_kelvin:false,min_mireds:c[42].min,max_mireds:c[42].max});
    }
    lamp.supported_color_modes=modes.length?modes:[c[2]?'brightness':'onoff'];
    if(c[42]?.value!=null){
      state.color_mode='color_temp';state.color_temp=c[42].value;
    }else if(c[23]?.value!=null){
      const rgb=c[23].value;
      state.color_mode='rgb';state.color={r:rgb>>16,g:rgb>>8&255,b:rgb&255};
    }
    if(kind==='shelly'||kind==='mqtt'||kind==='bosch'){
      delete components.licht;
      const switches=node.attributes.filter(a=>a.type===1&&(kind!=='bosch'||a.editable));
      for(const a of switches){
        const instance=a.instance;
        const key=instance?'a'+a.id:'state';
        const suffix=instance?'_'+a.id:'';
        const topic=instance?base+'/set/'+a.id:base+'/set';
        const control=instance?c['1:'+instance]:c[1];
        state[key]=control.value?'ON':'OFF';
        components['schalter'+suffix]={platform:'switch',
          name:control.name||(switches.length>1?'Kanal '+control.channel:'Schalter'),unique_id:id+'_switch'+suffix,
          value_template:'{{ value_json.'+key+' }}',command_topic:writable?topic:base+'/readonly'+suffix};
        if(writable)commands.push({topic,instance});
      }
    }else if(commandTopic){
      commands.push({topic:commandTopic,instance:0});
    }
  }
  if(c?.[15]&&['motionblinds','velux'].includes(kind)){
    const cover={platform:'cover',name:'Position',device_class:row.window?'window':'blind',unique_id:id+'_cover',
      position_topic:config.state_topic,position_template:'{{ value_json.position }}',
      value_template:'{{ value_json.cover_state }}',position_open:0,position_closed:100};
    const direction=c[135]?.value;
    state.cover_state=direction===3?'opening':direction===4?'closing':c[15].value===100?'closed':'open';
    state.position=c[15].value;
    if(writable){
      cover.set_position_topic=base+'/position/set';
      cover.command_topic=base+'/set';
      commands.push({topic:cover.set_position_topic,instance:0,position:true},{topic:cover.command_topic,instance:0});
    }
    components.cover=cover;
  }
  for(const a of node.attributes){
    const spec=sensor(kind,a);
    if(!spec)continue;
    const [label,device_class,unit]=spec;
    const key='a'+a.id;
    const binary=a.type===25||(['enocean','zwave','bosch'].includes(kind)&&a.type===14);
    components[key]={name:a.name||label,unique_id:id+'_'+key,platform:binary?'binary_sensor':'sensor',
      device_class,unit_of_measurement:unit,value_template:'{{ value_json.'+key+' }}'};
    if(a.current_value!=null&&!row.stale?.has(a.id))state[key]=(kind==='bosch'||kind==='homeconnect'||['virtual_button','echo','audio','roborock'].includes(kind))&&a.unit==='text'?a.data:binary?(a.current_value?'ON':'OFF'):
      a.type===11&&!['zwave','enocean'].includes(kind)?Number(Math.pow(10,(a.current_value-1)/10000).toFixed(2)):a.current_value;
  }
  return {configTopic,config,state,commandTopic,commands};
}

export function decode(payload,c,kind,position=false,volume=false){
  if(!Buffer.isBuffer(payload)||!payload.length||payload.length>1024)throw Error('Payload');
  const text=payload.toString().trim();
  if(kind==='sonos'||kind==='zwave'||['virtual_button','echo','audio','roborock'].includes(kind)){
    if(volume&&/^(?:100|[1-9]?[0-9])$/.test(text))return {2:Number(text)};
    if(!volume&&['ON','OFF'].includes(text))return {1:Number(text==='ON')};
    throw Error('Ungültiger Schalt- oder Stellwert');
  }
  if(['motionblinds','velux'].includes(kind)){
    if(position&&/^(?:100|[1-9]?[0-9])$/.test(text))return {15:Number(text)};
    const operation=['OPEN','CLOSE','STOP'].indexOf(text);
    if(!position&&operation>=0)return {135:operation};
    throw Error('Antriebsbefehl');
  }
  const data=(kind==='shelly'||kind==='mqtt'||kind==='bosch')?{state:text}:JSON.parse(text);
  if(!data||typeof data!=='object'||Array.isArray(data)||
    Object.keys(data).some(k=>!['state','brightness','color_temp','color','color_mode'].includes(k)))throw Error('Format');
  const values={};
  if('state' in data){
    if(!['ON','OFF'].includes(data.state))throw Error('Schaltwert');
    values[1]=Number(data.state==='ON');
  }
  if('brightness' in data){
    if(!c[2]||!Number.isInteger(data.brightness)||data.brightness<0||data.brightness>255)throw Error('Dimmer');
    if(!data.brightness)values[1]=0;
    else values[2]=Math.max(c[2].min,Math.round(data.brightness*100/255));
  }
  if('color_temp' in data)values[42]=data.color_temp;
  if('color' in data){
    const rgb=data.color;
    if(!rgb||'color_temp' in data||!['r','g','b'].every(k=>Number.isInteger(rgb[k])&&rgb[k]>=0&&rgb[k]<=255))throw Error('Farbe');
    values[23]=(rgb.r<<16)+(rgb.g<<8)+rgb.b;
  }
  if(!Object.keys(values).length)throw Error('Leerer Befehl');
  for(const [type,n] of Object.entries(values)){
    if(!c[type]||!Number.isInteger(n)||n<c[type].min||n>c[type].max)throw Error('Bereich');
  }
  if(values[1]===0)return {1:0};
  if(Object.keys(values).length>1)delete values[1];
  return values;
}
