import {cancelRead,linkRelay,binaryReport,readRelay,syncDisplays,followsRelay} from './heatit-relay.mjs';
import {notifyScene,clearScenes,sceneNumber,isHeatit} from './zwave-scenes.mjs';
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

function resetEvents(ctx){
  cancelRead(ctx);
  clearScenes(ctx);
}
function update(ctx,v,initial=false){
  if(ctx.binaryEndpoints&&!initial&&v.commandClass===112&&v.property===10&&!(v.endpoint??0))
    linkRelay(ctx,v.valueRaw??v.value);
  if(ctx.multilevel&&v.commandClass===112&&!(v.endpoint??0)&&v.propertyKey===1&&v.property>=13&&v.property<=18){
    ctx.multilevel.set(v.property-12,v.valueRaw??v.value);
    syncDisplays(ctx);
  }
  binaryReport(ctx,v,initial?'Geräteabgleich':'Meldung');
  if(ctx.indicators&&v.commandClass===112&&!(v.endpoint??0)&&v.property>=4&&v.property<=9){
    const indicator=ctx.indicators.get(Number(v.property)-3);
    if(indicator)indicator.mode=v.valueRaw??v.value;
    syncDisplays(ctx);
    ctx.indicatorModes?.(Array.from(ctx.indicators.values(),i=>i.mode));
  }
  for(const p of ctx.device.source.points){
    if(p.scene)continue;
    const endpointLed=p.led&&v.commandClass===135&&v.endpoint===p.led&&v.property===p.id.property&&v.propertyKey===2;
    if(!endpointLed&&key(p.id)!==key(v))continue;
    if(initial&&p.led&&ctx.relay?.state!=null&&followsRelay(ctx,p.led))continue;
    if(p.type===2&&ctx.relay?.state!=null&&ctx.relay.endpoint===v.endpoint&&ctx.multilevel.get(v.endpoint)===0)continue;
    if(ctx.relay?.endpoint===v.endpoint&&p.type===1&&[37,38].includes(v.commandClass))continue;
    const value=reading(p,v.value);
    if(value!==undefined)ctx.emit(p.type,value,p.instance);
  }
}
function attach(ctx,node){
  resetEvents(ctx);
  ctx.trace?.('fromBackend','Z-Wave · Geräteabgleich');
  const source=ctx.device.source;
  if(!node||node.isControllerNode||node.nodeId!==source.nodeId||node.ready===false){
    ctx.online(false,'Z-Wave · Gerät fehlt oder Interview läuft.');
    return false;
  }
  const live=describe(node,source.homeId);
  if(live.fingerprint.some((id,i)=>source.fingerprint[i]!=null&&source.fingerprint[i]!==id)||
    source.points.some(p=>!live.points.some(q=>p.type===q.type&&p.writable===q.writable&&
      (p.scene?q.scene&&q.id.endpoint===p.id.endpoint&&sceneNumber(q.id)===sceneNumber(p.id):key(q.id)===key(p.id))))){
    ctx.online(false,'Z-Wave · Gerätekennung oder Fähigkeiten geändert. Zuordnung prüfen.');
    return false;
  }
  if(isHeatit(node)){
    ctx.binaryEndpoints=new Set(node.values.filter(v=>v.commandClass===37&&v.property==='currentValue'&&
      !v.metadata?.secret&&v.metadata?.readable!==false).map(v=>v.endpoint));
    const mode=node.values.find(v=>v.commandClass===112&&v.property===10&&!(v.endpoint??0));
    linkRelay(ctx,mode?.valueRaw??mode?.value);
    ctx.multilevel=new Map();
    ctx.indicators=new Map(source.points.filter(p=>p.led).map(p=>[p.led,{
      instance:p.instance,
      available:node.values.some(v=>key(v)===key(p.id)&&v.metadata?.writeable===true&&!v.metadata?.secret)
    }]));
  }
  if(isHeatit(node))ctx.waveSettings?.(node.values.filter(v=>v.commandClass===112&&!v.metadata?.secret&&
    Number(v.property)>=1&&Number(v.property)<=26&&Number.isFinite(v.value)).map(v=>({
      number:v.property,name:v.metadata?.label||v.label||'Parameter '+v.property,
      value:v.metadata?.states?.[v.value]??v.states?.find?.(s=>s.value===v.value)?.text??String(v.value)
    })));
  // Read the configuration first and apply CC 37 before cached display values, regardless of interview order.
  const values=ctx.relay?[...node.values].sort((a,b)=>rank(a)-rank(b)):node.values;
  function rank(v){return v.commandClass===112?0:v.commandClass===37?1:2}
  for(const v of values)update(ctx,v,true);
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
          if(e.source==='node'&&sceneNumber(e.args||{})&&['value notification','value updated','value added'].includes(e.event)){
            if(g.attached.has(nodeId)&&e.event!=='value added'){
              const press=notifyScene(c,e.args);
              if(press&&!(e.args.endpoint??0))readRelay(c,g.session,sceneNumber(e.args));
            }
            return;
          }
          c.trace?.('fromBackend','Z-Wave · Ereignis');
          if(e.source==='controller'&&e.event==='node removed'){
            g.attached.delete(nodeId);resetEvents(c);c.online(false,'Z-Wave · Gerät entfernt.');return;
          }
          if(e.source!=='node')return;
          if(e.event==='ready'){
            g.attached.delete(nodeId);
            if(attach(c,e.nodeState))g.attached.add(nodeId);
            return;
          }
          if(!g.attached.has(nodeId))return;
          if(e.event==='dead'){resetEvents(c);c.online(false)}
          if(['alive','sleep','wake up'].includes(e.event))c.online(true);
          if(['value updated','value added'].includes(e.event)&&e.args)
            update(c,{...e.args,valueRaw:e.args.newValueRaw??e.args.valueRaw,value:e.args.newValue??e.args.value});
          if(e.event==='value updated'&&e.args?.commandClass===38&&e.args.property==='currentValue'&&!c.relayRead&&c.multilevel?.get(e.args.endpoint)!==0)
            readRelay(c,g.session,e.args.endpoint);
          if(e.event==='value removed'&&e.args&&c.indicators){
            if(e.args.commandClass===112)update(c,{...e.args,value:undefined});
            if(e.args.commandClass===135&&!(e.args.endpoint??0)&&e.args.propertyKey===2)
              Object.assign(c.indicators.get(e.args.property-66)??{},{available:false});
          }
          if(e.event==='value removed'&&e.args&&c.device.source.points.some(p=>!p.led&&key(p.id)===key(e.args))){
            g.attached.delete(nodeId);resetEvents(c);c.online(false,'Z-Wave · Attribut entfernt. Geräte prüfen.');
          }
        },
        error(err){
          g.attached.clear();
          for(const c of g.contexts.values()){resetEvents(c);c.online(false,err.message)}
          g.timer=setTimeout(run,retry);
        }
      });
    }
    if(!g.session)run();
    return ()=>{
      resetEvents(ctx);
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
      if(p?.led&&g?.attached.has(s.nodeId)){
        const indicator=g.contexts.get(s.nodeId)?.indicators?.get(p.led);
        if(!indicator?.available)throw new WaveError('Indicator '+p.target.property+' · kein schreibbarer LED-Ausgang auf Endpunkt 0.');
        if(!Number.isInteger(indicator.mode))throw new WaveError('Parameter '+(3+p.led)+' unbekannt. In Z-Wave JS UI neu auslesen.');
        if(indicator.mode!==0)throw new WaveError('Parameter '+(3+p.led)+' steht auf '+indicator.mode+'. Für externe Steuerung in Z-Wave JS UI auf 0 stellen.');
        try{await g.session.write(s.nodeId,p.target,!!value);return}
        catch(error){
          if(!(error instanceof WaveError))throw error;
          throw new WaveError('Indicator '+p.target.property+' · Endpunkt 0 · '+error.message);
        }
      }
      if(!g?.attached.has(s.nodeId)||!p?.writable||![37,38].includes(p.target?.commandClass)||
        p.target.property!=='targetValue')throw new WaveError('Z-Wave-Ziel nicht verfügbar.');
      const raw=p.type===2?Math.round(value*99/100):p.target.commandClass===38?(value?255:0):!!value;
      await g.session.write(s.nodeId,p.target,raw);
      const ctx=g.contexts.get(s.nodeId);
      if(ctx&&g.attached.has(s.nodeId))readRelay(ctx,g.session,p.id.endpoint);
    }
  };
}
export default createWave();
