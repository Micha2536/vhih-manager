import fs from 'node:fs';
import {identity,loadBase,reconcile} from './bestand.mjs';
import {client,delay} from './hue.mjs';
import {connect} from './werte.mjs';
import {atomic,read,stateFile as file} from '../../storage.mjs';

function prepare(){
  if(!fs.existsSync(file) && fs.existsSync(file+'.bak')) throw Error('Speicherstand fehlt');
  return loadBase(fs.existsSync(file)?read(file):null);
}

function store(entries) {
  const json=JSON.stringify({version:1,identity,entries},null,2);
  if (fs.existsSync(file)) atomic(file+'.bak',fs.readFileSync(file));
  atomic(file,json);
  return json;
}

export async function discover({config,send,monitor,log}){
  const base=prepare();
  const hue=client(config);
  let data;
  monitor.record('toBackend','Hue · Bestand anfordern');
  try { data=await hue.snapshot(); monitor.record('fromBackend','Hue · Bestand erhalten'); }
  catch(e) {
    monitor.failure('Hue-Verbindung',e);
    if(!config.devices?.some(d=>d.enabled))throw e;
    // Keep existing Hue IDs reserved while independent modules are usable.
    // The parent reloads the full inventory once Hue responds again.
    const entries=base.entries.map(row=>({...row,missing:true,node:{...row.node,state:2}}));
    return {
      model:{entries,controls:new Map()},
      persist(){},
      async command(){throw Error('Hue nicht erreichbar')},
      async control(){return {status:503,error:'Hue nicht erreichbar'}},
      async start(){
        for(;;){
          await delay(30000);
          try{await hue.snapshot()}catch{continue}
          log('Hue wieder erreichbar, Module werden neu geladen');
          process.exit(0);
        }
      }
    };
  }
  monitor.success();
  const model=reconcile(base,data);
  for (const warning of model.warnings) log(warning);

  const owners=new Map();
  for(const entry of model.entries){
    owners.set(entry.rid,entry.node.id);
    for(const pin of Object.values(entry.pins||{}))owners.set(pin,entry.node.id);
  }
  let source='event';
  const runtime=connect(model,(value,origin)=>send(value,origin==='local'?'local':source),
    hue.put,(action,id,attr,value,type,sender)=>{
      if(action==='homee → Hue'||action==='Hue-Auftrag'){
        monitor.record('toModule','Befehl · Hue',id,attr,value,type,sender);
        monitor.record('toBackend','Befehl · Hue',id,attr,value,type,sender);
      }else if(action==='Hue akzeptiert'||action==='Panel → Hue'){
        const aid=action==='Hue akzeptiert'?id:attr;
        monitor.traffic('fromBackend','Hue · Auftrag angenommen',sender,action==='Hue akzeptiert'?undefined:id,aid);
        monitor.traffic('fromModule','Hue · Auftrag angenommen',sender,action==='Hue akzeptiert'?undefined:id,aid);
      }else monitor.report(action,id,attr,value,type,sender);
    });
  const refresh=['light','grouped_light','zigbee_connectivity','motion','device_power','light_level','temperature'];
  for (const kind of refresh) for (const item of data[kind]) runtime.event(item,false,false);
  const nodes=model.entries.map(e=>e.node);
  log(identity,nodes.length,'Geräte,',nodes.reduce((n,x)=>n+x.attributes.length,0),'Attribute');
  for (const id of model.added) {
    const row=model.entries.find(e=>e.node.id===id);
    log('Zusätzliches Gerät',id,row.node.name,row.node.attributes.map(a=>a.id).join(', '));
  }
  return {model,command:runtime.command,control:runtime.control,
    persist:()=>store(model.entries),start:()=>listen()};
  async function listen(){
    // Eine spätere Antwort des Abgleichs darf neuere Events nicht überschreiben.
    const revisions=new Map();
    async function sync(kinds) {
      for (const kind of kinds) {
        const before=new Map(revisions);
        const list=await hue.get(kind);
        monitor.read();
        for (const item of list) {
          if (before.get(item.id)===revisions.get(item.id)) {
            source='sync';
            try { runtime.event(item,true,false); } finally { source='event'; }
            revisions.set(item.id,(revisions.get(item.id)||0)+1);
          }
        }
      }
    }
    if (config.abfrageintervall===true) {
      const poll=async()=>{
        try { await sync(['light']); } catch (e) { log('Lichtabgleich',e.message); }
        setTimeout(poll,35000);
      };
      setTimeout(poll,30000);
    }
    let retry=1000;
    let recovering=false;
    for (;;) {
      try {
        if (recovering) {
          await sync(refresh);
          monitor.success();
          log('Hue-Werte nach Verbindungsfehler abgeglichen');
          recovering=false;
        }
        const events=await hue.events();
        monitor.success();
        for (const event of events) {
          if (event.type==='delete' || event.type==='add') {
            monitor.changed();
            log('Bestandsänderung – beim nächsten Start prüfen');
            continue;
          }
          for (const item of event.data) {
            if (!item || !item.id) continue;
            revisions.set(item.id,(revisions.get(item.id)||0)+1);
            monitor.record('fromBackend','Hue · Ereignis',owners.get(item.id)??model.zigbee.get(item.id));
            runtime.event(item);
          }
        }
        retry=1000;
        if (!events.length) await delay(500);
      } catch (e) {
        recovering=true;
        monitor.failure('Hue-Verbindung',e);
        log('Hue Eventstream',e.message,'– neuer Versuch in',retry/1000,'s');
        await delay(retry);
        retry=Math.min(30000,retry*2);
      }
    }
  }

}
