import {isDeepStrictEqual as same} from 'node:util';
import {combine} from './modules/index.mjs';

// Each device owns its timers and command queue. Keep a stable facade for MQTT.
function backend({name,expert,...source}){return source}
function unchanged(old,d){return old&&same(backend(old.device),backend(d))}
export function liveDevices(hue,send,monitor){
  let parts=new Map(),commands=new Map();
  const model={entries:[],controls:new Map()};
  function prepare(config){
    const next=new Map(),byAttr=new Map(),entries=[...(hue?.model.entries||[])];
    const controls=new Map(hue?.model.controls);
    const devices=config.devices||[];
    // A new Z-Wave context needs the controller's initial interview snapshot.
    const group=d=>d.module==='zwave'?[d.source.host,d.source.port,d.source.homeId].join('/'):null;
    const reconnect=new Set();
    for(const d of devices)if(group(d)&&d.enabled&&!unchanged(parts.get(d.id),d))reconnect.add(group(d));
    for(const d of devices){
      const old=parts.get(d.id);
      if(next.has(d.id))throw Error('Doppelte Geräte-ID');
      let part=old;
      if(!unchanged(old,d)||reconnect.has(group(d))){
        const token={active:false};
        const forward=(...args)=>{if(token.active)send(...args)};
        const runtime=combine(null,{devices:[d]},forward,monitor,{active:()=>token.active});
        part={device:d,runtime,token};
      }
      next.set(d.id,part);
      entries.push(...part.runtime.model.entries);
      for(const [id,value] of part.runtime.model.controls)controls.set(id,value);
    }
    const ids=new Set();
    for(const {node} of entries){
      if(ids.has(node.id))throw Error('Doppelte Geräte-ID');
      ids.add(node.id);
      for(const a of node.attributes){
        if(byAttr.has(a.id))throw Error('Attributkonflikt');
        byAttr.set(a.id,next.get(node.id)?.runtime||hue);
      }
    }
    return ()=>{
      for(const [id,p] of parts)if(p!==next.get(id)){
        p.token.active=false;
        for(const stop of p.stops)stop?.();
      }
      for(const d of devices)for(const {node} of next.get(d.id).runtime.model.entries)node.name=d.name;
      parts=next;commands=byAttr;
      model.entries=entries;model.controls=controls;
      return ()=>{
        for(const p of parts.values())if(!p.token.active){
          p.token.active=true;
          p.stops=p.runtime.start();
        }
      };
    };
  }
  return {model,prepare,
    async command(attr,...args){
      const target=commands.get(Number(attr));
      if(!target)throw Error('Unbekanntes Ziel');
      return target.command(attr,...args);
    },
    async control(input){
      const target=parts.get(input.nodeId)?.runtime||hue;
      return target?target.control(input):{status:409,error:'Gerät nicht verfügbar'};
    }
  };
}
