import {connect} from 'mqtt';
import {discovery,decode} from './discovery.mjs';

const availability=(uid,id)=>'vhih/'+uid+(id==null?'':'/'+id)+'/availability';
const retained={retain:true,qos:1};

export const options=(host,port,uid)=>({
  host,port,protocol:'mqtt',protocolVersion:4,clean:true,keepalive:30,connectTimeout:5000,
  clientId:'vhih-'+uid,reconnectPeriod:5000,queueQoSZero:false,resubscribe:false
});

export function startMqtt({settings,uid,runtime,monitor,client}){
  const {entries,controls}=runtime.model;
  const routes=new Map(),pending=new Map(),announced=new Set();
  const selected=new Set(settings.ids);
  const writable=new Set(settings.write);
  const rows=new Map(entries.filter(r=>selected.has(r.node.id)).map(r=>[r.node.id,r]));
  const inputs=[...rows.values()].filter(row=>['roborock','homeconnect','mqtt','bosch','sonos','zwave'].includes(row.kind));
  const will=inputs.length?{topic:availability(uid),payload:'offline',...retained}:undefined;
  client??=connect({...options(settings.host,settings.port,uid),will});
  const availabilitySent=new Map(),initial=new Map();
  let generation=0;
  function reset(){
    generation++;
    for(const timer of initial.values())clearTimeout(timer);
    initial.clear();availabilitySent.clear();announced.clear();routes.clear();
  }
  function reportAvailability(id,online){
    if(availabilitySent.get(id)===online)return;
    client.publish(availability(uid,id),online?'online':'offline',retained);
    availabilitySent.set(id,online);
  }
  async function publish(id,announce=false){
    const row=rows.get(id);
    if(!row||!client.connected||(!announce&&!announced.has(id)))return;
    const current=()=>discovery(row,controls.get(id),uid,writable.has(id));
    let d=current();
    if(!d)return;
    if(announce){
      const ticket=generation;
      await client.publishAsync(d.configTopic,JSON.stringify(d.config),retained);
      if(!client.connected||ticket!==generation)return;
      // Input feedback can arrive while the broker acknowledges discovery.
      d=current();
      if(!d)return;
      announced.add(id);
      for(const {topic,instance,position,volume} of d.commands){
        routes.set(topic,{row,instance,position,volume});
        client.subscribe(topic,err=>{if(err)monitor.record('error','MQTT-Abonnement fehlgeschlagen',id)});
      }
    }
    const online=row.node.state!==2;
    const becameOnline=['roborock','homeconnect','mqtt','bosch','sonos','zwave'].includes(row.kind)&&online&&!availabilitySent.get(id);
    if(['roborock','homeconnect','mqtt','bosch','sonos','zwave'].includes(row.kind))reportAvailability(id,online);
    if(!online)return;
    client.publish(d.config.state_topic,JSON.stringify(d.state),{retain:false});
    // homee may still be subscribing when the first state is sent.
    if(announce||becameOnline){
      clearTimeout(initial.get(id));
      initial.set(id,setTimeout(()=>{initial.delete(id);publish(id)},2000));
    }
  }
  client.on('connect',async()=>{
    reset();
    const ticket=generation;
    monitor.mqtt(true);
    for(const id of settings.retiredRobots||[]){
      client.publish('homeassistant/device/vhih_'+uid+'_'+id+'/config','',retained);
      client.publish(availability(uid,id),'',retained);
    }
    if(inputs.length){
      for(const row of inputs)if(row.missing||row.node.state===2)reportAvailability(row.node.id,false);
      client.publish(availability(uid),'online',retained);
    }
    for(const id of rows.keys()){
      if(ticket!==generation||!client.connected)return;
      try{await publish(id,true)}catch{monitor.record('error','MQTT-Anmeldung fehlgeschlagen',id)}
    }
  });
  client.on('error',()=>monitor.mqtt(false));
  client.on('close',()=>{reset();monitor.mqtt(false)});
  client.on('message',(topic,payload,packet)=>{
    const {row,instance,position,volume}=routes.get(topic)||{};
    if(!row||packet.retain||row.missing||row.node.state===2)return;
    const nodeId=row.node.id;
    if((pending.get(nodeId)?.count||0)>=16)return;
    let values;
    try{values=decode(payload,controls.get(nodeId),row.kind,position,volume)}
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
  return {publish,stop(){clearInterval(tick);reset();client.end(true)}};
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
          const topics=ids.flatMap(id=>['homeassistant/device/vhih_'+uid+'_'+id+'/config',availability(uid,id)]);
          if(settings.ids?.every(id=>ids.includes(id)))topics.push(availability(uid));
          Promise.all(topics.map(topic=>client.publishAsync(topic,'',retained))).then(resolve,reject);
        });
      }),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout')),7500)})
    ]);
  }finally{clearTimeout(timer);client.end(true)}
}
