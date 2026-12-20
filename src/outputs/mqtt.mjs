import {connect} from 'mqtt';
import {discovery,decode} from './discovery.mjs';

export const options=(host,port,uid)=>({
  host,port,protocol:'mqtt',protocolVersion:4,clean:true,keepalive:30,connectTimeout:5000,
  clientId:'vhih-'+uid,reconnectPeriod:5000,queueQoSZero:false,resubscribe:false
});

export function startMqtt({settings,uid,runtime,monitor,client=connect(options(settings.host,settings.port,uid))}){
  const {entries,controls}=runtime.model;
  const routes=new Map(),pending=new Map(),announced=new Set();
  const selected=new Set(settings.ids);
  const writable=new Set(settings.write);
  const rows=new Map(entries.filter(r=>selected.has(r.node.id)).map(r=>[r.node.id,r]));
  async function publish(id,announce=false){
    const row=rows.get(id);
    if(!row||!client.connected||(!announce&&!announced.has(id)))return;
    const d=discovery(row,controls.get(id),uid,writable.has(id));
    if(!d)return;
    if(announce){
      await client.publishAsync(d.configTopic,JSON.stringify(d.config),{retain:true,qos:1});
      if(!client.connected)return;
      announced.add(id);
      for(const {topic,instance,position} of d.commands){
        routes.set(topic,{row,instance,position});
        client.subscribe(topic,err=>{if(err)monitor.record('error','MQTT-Abonnement fehlgeschlagen',id)});
      }
    }
    if(row.node.state!==2)client.publish(d.config.state_topic,JSON.stringify(d.state),{retain:false});
  }
  client.on('connect',async()=>{
    monitor.mqtt(true);
    try{for(const id of rows.keys())await publish(id,true)}catch{monitor.record('error','MQTT-Anmeldung fehlgeschlagen')}
  });
  client.on('error',()=>monitor.mqtt(false));
  client.on('close',()=>{announced.clear();routes.clear();monitor.mqtt(false)});
  client.on('message',(topic,payload,packet)=>{
    const {row,instance,position}=routes.get(topic)||{};
    if(!row||packet.retain||row.missing||row.node.state===2)return;
    const nodeId=row.node.id;
    if((pending.get(nodeId)?.count||0)>=16)return;
    let values;
    try{values=decode(payload,controls.get(nodeId),row.kind,position)}
    catch{monitor.record('error','Ungültiger MQTT-Befehl',nodeId);return}
    const queue=pending.get(nodeId)||{tail:Promise.resolve(),count:0};
    pending.set(nodeId,queue);
    queue.count++;
    queue.tail=queue.tail.then(async()=>{
      if(!client.connected||row.node.state===2)return;
      const [type]=Object.keys(values);
      const result=await runtime.control({nodeId,rid:row.rid,type:Number(type),value:values[type],instance,values,sender:'MQTT'});
      if(!result.ok)throw Error();
      monitor.record('module','MQTT-Befehl angenommen',nodeId);
    }).catch(()=>monitor.record('error','MQTT-Befehl fehlgeschlagen',nodeId))
      .finally(()=>{if(--queue.count===0)pending.delete(nodeId)});
  });
  // Repeat unretained state for newly joined listeners and after discovery.
  const tick=setInterval(()=>{for(const id of rows.keys())publish(id)},30000);
  const initial=setTimeout(()=>{for(const id of rows.keys())publish(id)},2000);
  return {publish,stop(){clearInterval(tick);clearTimeout(initial);client.end(true)}};
}

// Explicitly withdraw retained discovery messages before changing publisher settings.
export async function withdraw(settings,uid,ids){
  if(!ids.length)return;
  const client=connect({...options(settings.host,settings.port,uid),clientId:'remove-'+uid,reconnectPeriod:0});
  let timer;
  try{
    await Promise.race([
      new Promise((resolve,reject)=>{
        client.on('error',reject);
        client.once('connect',()=>{
          Promise.all(ids.map(id=>client.publishAsync('homeassistant/device/vhih_'+uid+'_'+id+'/config','',{qos:1,retain:true}))).then(resolve,reject);
        });
      }),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout')),7500)})
    ]);
  }finally{clearTimeout(timer);client.end(true)}
}
