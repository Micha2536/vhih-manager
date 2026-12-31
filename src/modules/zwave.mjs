import {address,connectWave,WaveError} from './zwave-client.mjs';
import {describe,key,reading} from './zwave-fields.mjs';

export function scanWave(source,connect=connectWave){
  return new Promise((resolve,reject)=>{
    const session=connect(source,{
      error:reject,
      ready({homeId,nodes,controller}){
        session.close();
        try{
          const devices=nodes.filter(n=>Number.isInteger(n.nodeId)&&n.nodeId>0&&n.nodeId!==controller&&!n.isControllerNode)
            .map(n=>({...describe(n,homeId),ready:n.ready!==false,dead:n.status===3}));
          resolve(devices);
        }catch{reject(new WaveError('Z-Wave-Geräteliste konnte nicht gelesen werden.'))}
      }
    });
  });
}

function update(ctx,v){
  for(const p of ctx.device.source.points){
    if(key(p.id)!==key(v))continue;
    const value=reading(p,v.value);
    if(value!==undefined)ctx.emit(p.type,value,p.instance);
  }
}
function attach(ctx,node){
  ctx.trace?.('fromBackend','Z-Wave · Geräteabgleich');
  const source=ctx.device.source;
  if(!node||node.isControllerNode||node.nodeId!==source.nodeId||node.ready===false){
    ctx.online(false,'Z-Wave · Gerät fehlt oder Interview läuft.');
    return false;
  }
  const live=describe(node,source.homeId);
  if(live.fingerprint.some((id,i)=>source.fingerprint[i]!=null&&source.fingerprint[i]!==id)||
    source.points.some(p=>!live.points.some(q=>key(q.id)===key(p.id)&&p.type===q.type&&p.writable===q.writable))){
    ctx.online(false,'Z-Wave · Gerätekennung oder Fähigkeiten geändert. Zuordnung prüfen.');
    return false;
  }
  for(const v of node.values)update(ctx,v);
  ctx.online(node.status!==3);
  return true;
}

export function createWave(connect=connectWave,retry=5000){
  const gateways=new Map();
  const gatewayKey=s=>address(s)+'/'+s.homeId;
  function start(ctx){
    const s=ctx.device.source,id=gatewayKey(s);
    let g=gateways.get(id);
    if(!g){
      g={contexts:new Map(),attached:new Set()};
      gateways.set(id,g);
    }
    ctx.trace?.('toBackend','Z-Wave · Gerät anmelden');
    g.contexts.set(s.nodeId,ctx);
    function run(){
      g.session=connect(s,{
        ready({nodes,controller}){
          for(const [nodeId,c] of g.contexts){
            if(attach(c,nodes.find(n=>n.nodeId===nodeId&&nodeId!==controller)))g.attached.add(nodeId);
          }
        },
        event(e){
          const nodeId=e.nodeId??e.node?.nodeId,c=g.contexts.get(nodeId);
          if(!c)return;
          c.trace?.('fromBackend','Z-Wave · Ereignis');
          if(e.source==='controller'&&e.event==='node removed'){
            g.attached.delete(nodeId);c.online(false,'Z-Wave · Gerät entfernt.');return;
          }
          if(e.source!=='node')return;
          if(e.event==='ready'){
            g.attached.delete(nodeId);
            if(attach(c,e.nodeState))g.attached.add(nodeId);
            return;
          }
          if(!g.attached.has(nodeId))return;
          if(e.event==='dead')c.online(false);
          if(['alive','sleep','wake up'].includes(e.event))c.online(true);
          if(['value updated','value added'].includes(e.event)&&e.args)
            update(c,{...e.args,value:e.args.newValue});
          if(e.event==='value removed'&&e.args&&c.device.source.points.some(p=>key(p.id)===key(e.args))){
            g.attached.delete(nodeId);c.online(false,'Z-Wave · Attribut entfernt. Geräte prüfen.');
          }
        },
        error(err){
          g.attached.clear();
          for(const c of g.contexts.values())c.online(false,err.message);
          g.timer=setTimeout(run,retry);
        }
      });
    }
    if(!g.session)run();
    return ()=>{
      g.contexts.delete(s.nodeId);g.attached.delete(s.nodeId);
      if(!g.contexts.size){clearTimeout(g.timer);g.session.close();gateways.delete(id)}
    };
  }
  return {
    id:'zwave',start,
    discover:devices=>devices.map(device=>({device,profile:device.source.profile,
      attributes:device.source.points.map((p,i)=>({...p,aid:20000000+device.id*1000+i+1}))})),
    async handleCommand({device,attribute,value}){
      const s=device.source,g=gateways.get(gatewayKey(s));
      const p=s.points.find(x=>x.type===attribute.type&&x.instance===attribute.instance);
      if(!g?.attached.has(s.nodeId)||!p?.writable||![37,38].includes(p.target?.commandClass)||
        p.target.property!=='targetValue')throw new WaveError('Z-Wave-Ziel nicht verfügbar.');
      const raw=p.type===2?Math.round(value*99/100):p.target.commandClass===38?(value?255:0):!!value;
      await g.session.write(s.nodeId,p.target,raw);
    }
  };
}
export default createWave();
