import {usesMqtt,usesHih} from './outputs/routing.mjs';
// Forward event metadata to the local journal. Never include raw payloads.
import {supported} from './outputs/discovery.mjs';

export function createMonitor(mode='hih',route=()=>mode,sink) {
  let broker=null;
  function mqtt(ok){
    if(broker===ok)return;
    broker=ok;
    record(ok?'system':'error',ok?'MQTT verbunden':'MQTT getrennt');
  }
  const started=Date.now(), history=[], sockets=new Set();
  let model, lastHue=null, hue='waiting', issue='', changes=false, seq=0;
  let index=new Map(), attrIndex=new Map();
  function record(direction,text,id,attr,value,type,sender) {
    const row=index.get(id);
    const a=attrIndex.get(attr);
    const entry={seq:++seq,time:Date.now(),direction,text,id,attr,value,sender,
      kind:row?.kind,name:row?.node.name,attribute:a?.name,type:type??a?.type,unit:a?.unit};
    if(direction==='fromModule'&&row?.kind==='enocean'&&a?.type===40){
      row.presses??={};
      const last=row.presses[attr];
      if(value===1)row.presses[attr]={at:entry.time,count:(last?.count??0)+1};
      if(value===2&&last)last.released=entry.time;
      if(row.presses[attr])entry.press={...row.presses[attr]};
    }
    if(sink)return sink(entry);
    history.unshift(entry);
    if (history.length>1000) history.pop();
  }
  function read(){lastHue=Date.now()}
  function success(){
    if (hue==='error') record('system','Hue antwortet wieder');
    lastHue=Date.now();
    hue='ok';
  }
  function failure(stage,error) {
    // Limit error details to known diagnostics. Never forward HTTP bodies or request headers.
    const msg=String(error.message||'');
    const known=/^(Attributkonflikt|Abweich|Doppel|ID |Geänderte Hue|Sensor-Dienst|Ungültige oder|Unbekanntes zusätzliches|Profilkonflikt|Weitere NodeFile|Keine bekannten|Gruppendienst fehlt|Dienst fehlt|Unklare Erst|Leeres Gerät|Unbekannter Speicherstand|Speicherstand)/;
    const desc=known.test(msg)?msg.slice(0,200):error.code==='EACCES'?'Fehlende Dateirechte':
      msg.includes('JSON')?'Ungültige JSON-Antwort oder Datei':(msg.match(/HTTP \d{3}|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|Timeout/)||[])[0]||'Details im Dienstprotokoll';
    const reason=stage+' · '+desc;
    if (stage==='Start') issue=reason;
    if (stage==='Hue-Verbindung') hue='error';
    record('error',reason);
  }
  function ready(next){
    model=next;

    issue='';
    index=new Map(model.entries.map(row=>[row.node.id,row]));
    attrIndex=new Map();
    for (const {node} of model.entries) for (const a of node.attributes) attrIndex.set(a.id,a);
    record('system','Bestand geladen · '+index.size+' Geräte · '+attrIndex.size+' Attribute');
  }
  function socket(ws) {
    const name=ws.isHomeeTool?'homee-tool.de':'homee-WebSocket';
    if(!ws.isHomeeTool)sockets.add(ws);
    const connection=state=>record('system',name+' '+state,null,null,null,null,ws.sender?.());
    connection('verbunden');
    ws.once('close',()=>{sockets.delete(ws);connection('getrennt')});
  }
  function changed(){
    if (!changes) record('system','Hue-Bestand geändert. Beim nächsten Start prüfen.');
    changes=true;
  }
  function report(command,id,attr,value,type,sender) {
    if(command==='Panel → Hue') record('panel','Von Hue angenommen',id,attr,value,type);
    if(command==='Panel-Fehler') record('error','Panel-Befehl fehlgeschlagen',id);
    if(command==='homee → Hue') record('out','Befehl',id,attr,value,type,sender);
    if(command==='Hue akzeptiert'){
      const a=attrIndex.get(id);
      record('ack','Von Hue angenommen',a && a.node_id,id,null,null,sender);
    }
  }
  function update(data,source) {
    const a=data.attribute,id=a?.node_id??data.node.id;
    const label=source==='local'?'Lokale Rückmeldung':source==='sync'?'Abgleich':a?'Wert':'Erreichbarkeit';
    const kind=index.get(id)?.kind;
    const player=(kind==='sonos'&&a?.type===1)||(kind==='echo'&&[1,2].includes(a?.type));
    const text=player&&a.instance===0
      ?(a.type===1?'Wiedergabe':'Lautstärke')+' · current_value='+a.current_value+' · target_value='+a.target_value:label;
    record('fromModule',text,id,a?.id,a?a.current_value:data.node.state);
  }
  // Log the projected HiH attribute separately from its backend source.
  function traffic(direction,text,sender,nodeId,attributeId,value,type){
    const id=nodeId||attrIndex.get(attributeId)?.node_id;
    record(direction,text,id,attributeId,value,type,sender);
  }
  function snapshot(view,onlyId) {
    const problems=[];
    if(issue) problems.push(issue);
    if(changes) problems.push('Hue meldet eine Bestandsänderung. Beim nächsten Start abgleichen.');
    if(hue==='error') problems.push('Der Ereignisabruf wird erneut versucht.');
    if(usesMqtt(mode)&&broker===false)problems.push('MQTT-Broker nicht erreichbar.');
    if(usesHih(mode)&&model && !sockets.size) problems.push('Kein offener homee-WebSocket.');
    const devices=[];
    for (const {node,kind,missing,rid,pins,labels,stale,hihFields,expert,watchMode,rssi,presses,scenes,indicatorModes,waveSettings,window:isWindow,issue:moduleIssue} of onlyId==null?index.values():[index.get(onlyId)].filter(Boolean)) {
      const paused=missing&&['enocean','echo','audio','roborock','homeconnect','zwave','sonos','bosch','shelly','virtual_button','demo_default','mqtt','modbus','motionblinds','velux'].includes(kind);
      if(missing&&!paused) problems.push('#'+node.id+' '+node.name+' · reserviert, im Abruf nicht enthalten');
      else if(!paused&&moduleIssue) problems.push('#'+node.id+' '+node.name+' · '+moduleIssue);
      else if(!paused&&node.state===2) problems.push('#'+node.id+' '+node.name+' · als unerreichbar gemeldet');
      for(const a of node.attributes) if(a.current_value==null)
        problems.push('#'+a.id+' '+node.name+' · kein aktueller Wert');
      if(view==='devices') devices.push({id:node.id,name:node.name,profile:node.profile,kind,rid,pins,watchMode,
        ...(scenes?{scenes,indicatorModes,waveSettings}:{}),
        ...(expert?{expert}:{}),
        ...(isWindow?{window:true}:{}),
        controls:missing||node.state===2?undefined:model.controls?.get(node.id),
        output:route(node.id),mqtt:supported({node,missing,kind},model.controls?.get(node.id)),
        status:paused?'paused':missing?'missing':node.state===2?'offline':'present',
        attrs:node.attributes.map(a=>({id:a.id,name:a.name,type:a.type,unit:a.unit,instance:a.instance,
          ...(expert?{hih:expert.ids.includes(a.id)}:['bosch','roborock'].includes(kind)&&hihFields?{hih:hihFields.has(a.id)}:{}),
          ...(['echo','audio','roborock','homeconnect','zwave','sonos','bosch','modbus','mqtt','enocean'].includes(kind)?{display:stale?.has(a.id)||(kind==='bosch'&&a.type===14&&a.current_value==null)?'Kein aktueller Wert':
            ['echo','audio','roborock','homeconnect','zwave','sonos','bosch'].includes(kind)&&a.unit==='text'?a.data:['bosch','zwave'].includes(kind)&&a.type===14?(a.current_value?'Offen':'Geschlossen'):labels?.[a.id]?.[a.current_value],customUnit:a.unit}:{}),
          ...(presses?.[a.id]?{press:{...presses[a.id]}}:{}),
          ...(kind==='enocean'&&a.type===33&&rssi!=null?{rssi}:{}),
          value:a.current_value,target:a.target_value,editable:a.editable,min:a.minimum,max:a.maximum}))});
    }
    const result={mode,broker,started,now:Date.now(),uptime:Math.floor(process.uptime()),lastHue,hue,
      clients:sockets.size,ready:Boolean(model),count:index.size,attributes:attrIndex.size,problems};
    if(view==='devices') result.devices=devices;
    if(view==='events') result.events=history.slice();
    return result;
  }
  return {traffic,mqtt,read,ready,success,failure,changed,record,report,update,socket,snapshot};
}
