import Node from '../node.mjs';
import Attribute from '../attribute.mjs';
import shelly from './shelly/index.mjs';
import demo from './demo_default/index.mjs';

const providers=[shelly,demo];

// Hue keeps its original IDs. Conflicts abort before publishing any nodes.
export function combine(hue,config,send,monitor){
  const entries=[...(hue?.model.entries||[])];
  const controls=hue?.model.controls||new Map();
  const routes=new Map(), targets=new Map(), starters=[];
  const reserved=new Set(entries.map(e=>e.node.id));
  const attrIds=new Set(entries.flatMap(e=>e.node.attributes.map(a=>a.id)));
  for(const provider of providers){
    const devices=(config.devices||[]).filter(d=>d.module===provider.id);
    for(const def of provider.discover(devices)){
      const device=def.device, id=device.id, rid=provider.id+'-'+id;
      if(!Number.isSafeInteger(id)||id<10000||reserved.has(id))throw Error('Doppelte Geräte-ID '+id);
      reserved.add(id);
      const node=new Node(device.name,id,def.profile,[]);
      const row={node,rid,kind:provider.id,pins:{},missing:!device.enabled};
      entries.push(row);
      const values={};
      const ctx={device,busy:false,
        online(ok){
          const state=ok?1:2;
          if(node.state===state)return;
          node.state=state;
          node.state_changed=Math.floor(Date.now()/1000);
          send({node},'module');
        },
        emit(type,value,instance=0){
          const a=node.attributes.find(x=>x.type===type&&x.instance===instance);
          if(!a||!Number.isFinite(value)||value<a.minimum||value>a.maximum)return;
          if(values[type])values[type].value=value;
          if(a.current_value===value)return;
          a.last_value=a.current_value;
          a.target_value=a.current_value=value;
          a.last_changed=Math.floor(Date.now()/1000);
          send({attribute:a},'module');
        }
      };
      for(const field of def.attributes){
        const aid=id*10+(field.slot??(node.attributes.length+1));
        if(!field.type||attrIds.has(aid))throw Error('Attributkonflikt '+aid);
        attrIds.add(aid);
        const instance=field.instance??node.attributes.filter(a=>a.type===field.type).length;
        const v=field.initial??0;
        const a=new Attribute(aid,id,instance,0,field.max,v,v,v,field.unit||'',1,Number(field.writable),field.type,'');
        a.name=field.name;
        node.attributes.push(a);
        if(!a.editable)continue;
        values[a.type]={min:0,max:a.maximum,value:v};
        const execute=async(value,sender)=>{
          if(!device.enabled||node.state===2||ctx.busy)throw Error('Gerät nicht verfügbar oder beschäftigt');
          if(!Number.isInteger(value)||value<0||value>a.maximum)throw Error('Ungültiger Wert');
          ctx.busy=true;
          try{
            await provider.handleCommand({...ctx,attribute:a,value});
            monitor.record('module','Befehl · '+device.module,id,aid,value,a.type,sender);
          }finally{ctx.busy=false}
        };
        routes.set(aid,{id,execute});
        targets.set(rid+'|'+a.type,{id,execute});
      }
      if(device.enabled){
        controls.set(id,values);
        if(provider.start){
          node.state=2;
          starters.push(()=>provider.start(ctx));
        }
      }else node.state=2;
    }
  }
  return {
    model:{entries,controls},
    start(){for(const start of starters)start();if(hue)hue.start()},
    async command(attr,node,target,sender){
      const route=routes.get(Number(attr));
      if(!route&&hue)return hue.command(attr,node,target,sender);
      if(!route||(Number(node)!==0&&route.id!==Number(node))||target==null||!String(target).trim())throw Error('Unbekanntes Ziel');
      return route.execute(Number(target),sender);
    },
    async control(input){
      const route=targets.get(input.rid+'|'+input.type);
      if(!route&&hue)return hue.control(input);
      if(!route||route.id!==input.nodeId)return {status:409,error:'Gerät nicht verfügbar'};
      try{await route.execute(input.value,input.sender||'Panel');return {ok:true}}
      catch{return {status:409,error:'Gerät nicht verfügbar oder beschäftigt.'}}
    }
  };
}
