import {WebSocket} from 'ws';
import {localIp} from '../storage.mjs';

export class WaveError extends Error {}
export function address({host,port}={}){
  if(!localIp(host)||!Number.isInteger(port)||port<1||port>65535)
    throw new WaveError('Private IPv4-Adresse und WebSocket-Port prüfen.');
  return 'ws://'+host+':'+port;
}

// Schema 28 returns a boolean setValue result. One connection per gateway.
export function connectWave(source,handlers={},open=url=>new WebSocket(url,{
  handshakeTimeout:5000,maxPayload:32*1024*1024,perMessageDeflate:false,followRedirects:false
})){
  const ws=open(address(source));
  const pending=new Map();
  let schema,sequence=0,homeId,active=false,closed=false,alive=true,heartbeat;
  const timeout=setTimeout(()=>fail('Z-Wave JS antwortet nicht. WS-Server und Port prüfen.'),10000);
  function close(){
    if(closed)return;
    closed=true;active=false;
    clearTimeout(timeout);clearInterval(heartbeat);
    for(const {reject,timer} of pending.values()){
      clearTimeout(timer);reject(new WaveError('Verbindung zu Z-Wave JS getrennt.'));
    }
    pending.clear();
    ws.terminate();
  }
  function fail(reason){
    if(closed)return;
    close();handlers.error?.(new WaveError(reason));
  }
  function send(command,args={}){
    return new Promise((resolve,reject)=>{
      if(closed||ws.readyState!==WebSocket.OPEN)return reject(new WaveError('Z-Wave JS getrennt.'));
      const messageId=String(++sequence);
      const timer=setTimeout(()=>{
        pending.delete(messageId);
        reject(new WaveError('Z-Wave JS hat den Befehl nicht bestätigt.'));
      },9000);
      pending.set(messageId,{resolve,reject,timer});
      ws.send(JSON.stringify({messageId,command,...args}));
    });
  }
  async function begin(msg){
    if(sequence||msg.minSchemaVersion>28||!(msg.maxSchemaVersion>=4))
      return fail('Z-Wave JS Server · API-Version nicht unterstützt.');
    schema=Math.min(28,msg.maxSchemaVersion);
    await send('initialize',{schemaVersion:schema});
    const {state}=await send('start_listening');
    homeId=state?.controller?.homeId??msg.homeId;
    if(!Number.isSafeInteger(homeId)||homeId<=0||!Array.isArray(state?.nodes)||
      (msg.homeId!=null&&msg.homeId!==homeId)||(source.homeId!=null&&source.homeId!==homeId))
      return fail('Z-Wave-Netz stimmt nicht überein. Home-ID prüfen.');
    clearTimeout(timeout);
    active=true;
    heartbeat=setInterval(()=>{
      if(!alive)return fail('Z-Wave JS reagiert nicht.');
      alive=false;ws.ping();
    },20000);
    handlers.ready({homeId,nodes:state.nodes,controller:state.controller?.ownNodeId});
  }
  ws.on('pong',()=>{alive=true});
  ws.on('error',()=>fail('Z-Wave JS nicht erreichbar. WS-Server, IP und Port prüfen.'));
  ws.on('close',()=>fail('Z-Wave JS getrennt oder Treiber noch nicht bereit.'));
  ws.on('message',raw=>{
    try{
      const msg=JSON.parse(raw.toString());
      if(msg.type==='version')begin(msg).catch(()=>fail('Z-Wave JS konnte die Geräteliste nicht laden.'));
      if(msg.type==='event'&&active)handlers.event?.(msg.event);
      if(msg.type!=='result')return;
      const task=pending.get(msg.messageId);
      if(!task)return;
      pending.delete(msg.messageId);clearTimeout(task.timer);
      if(msg.success===true)task.resolve(msg.result);
      else task.reject(new WaveError('Z-Wave JS hat die Anfrage abgelehnt.'));
    }catch{fail('Unerwartete Z-Wave-Antwort. WebSocket-Port prüfen.')}
  });
  return {close,async manage(mode,start,insecure=false){
    if(!active||schema<8||!['inclusion','exclusion'].includes(mode))
      throw new WaveError('Z-Wave JS Server prüfen. Anlernen erfordert Schema 8 oder neuer.');
    const args=start&&mode==='inclusion'?{options:{strategy:insecure?2:0}}:{};
    const result=await send('controller.'+(start?'begin_':'stop_')+mode,args);
    return result?.success===true;
  },async decline(prompt){
    if(prompt==='grant security classes')await send('controller.grant_security_classes',{inclusionGrant:false});
    else if(prompt==='validate dsk and enter pin')await send('controller.validate_dsk_and_enter_pin',{pin:false});
  },async poll(nodeId,valueId){
    if(!active||homeId!==source.homeId)throw new WaveError('Z-Wave-Netz nicht verbunden.');
    const result=await send('node.poll_value',{nodeId,valueId});
    return result?.value;
  },async write(nodeId,valueId,value){
    if(!active||homeId!==source.homeId)throw new WaveError('Z-Wave-Netz nicht verbunden.');
    const result=await send('node.set_value',{nodeId,valueId,value});
    if(result?.success!==true)throw new WaveError('Z-Wave-Befehl fehlgeschlagen.');
  }};
}
