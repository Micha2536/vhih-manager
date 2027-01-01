import enocean,{ShutterError} from './enocean.mjs';
import {echoProvider} from './echo.mjs';
import {audioProvider,AudioError} from './audio.mjs';
import roborock,{RobotCommandError} from './roborock.mjs';
import homeconnect from './homeconnect.mjs';
import {templates} from './modbus-profiles.mjs';
import {VeluxError} from './velux-window.mjs';
import {MotionError,UnconfirmedMove} from './motion-udp.mjs';
import Node from '../node.mjs';
import Attribute from '../attribute.mjs';
import shelly from './shelly/index.mjs';
import virtualButton from './virtual-button.mjs';
import demo from './demo_default/index.mjs';

import modbus from './modbus.mjs';
import mqtt from './mqtt-input.mjs';
import motion from './motionblinds.mjs';
import {selectedSlots} from './bosch-fields.mjs';
import zwave from './zwave.mjs';
import {WaveError} from './zwave-client.mjs';
import sonos,{SonosError} from './sonos.mjs';
import bosch from './bosch.mjs';
import {BoschError} from './bosch-client.mjs';
import velux from './velux.mjs';
const keyOf=(type,instance)=>instance?type+':'+instance:String(type);
const providers=[enocean,shelly,demo,virtualButton,modbus,mqtt,motion,velux,bosch,sonos,zwave,homeconnect,roborock];

// Hue keeps its original IDs. Conflicts abort before publishing any nodes.
export function combine(hue,config,send,monitor,{mqttStateDir,active=()=>true}={}){
  const entries=[...(hue?.model.entries||[])];
  const controls=hue?.model.controls||new Map();
  const routes=new Map(), targets=new Map(), starters=[];
  const reserved=new Set(entries.map(e=>e.node.id));
  const attrIds=new Set(entries.flatMap(e=>e.node.attributes.map(a=>a.id)));
  for(const provider of [...providers,audioProvider(),echoProvider()]){
    const devices=(config.devices||[]).filter(d=>d.module===provider.id);
    for(const def of provider.discover(devices)){
      const device=def.device, id=device.id, rid=provider.id+'-'+id;
      if(!Number.isSafeInteger(id)||id<10000||reserved.has(id))throw Error('Doppelte Geräte-ID '+id);
      reserved.add(id);
      const node=new Node(device.name,id,def.profile,[]);
      if(def.image)node.image=def.image;
      const row={node,rid,kind:provider.id,pins:{},missing:!device.enabled};
      if(provider.id==='zwave')row.hihFields=new Set(def.attributes.map(p=>p.aid));
      if(provider.id==='homeconnect')row.hihFields=new Set(def.attributes.slice(0,4).map(p=>p.aid));
      if(provider.id==='roborock')row.hihFields=new Set(def.attributes.map(a=>a.aid));
      if(provider.id==='sonos')row.hihFields=new Set(def.attributes.filter(p=>p.hih).map(p=>p.aid));
      if(provider.id==='bosch')row.hihFields=new Set(selectedSlots(device).map(i=>def.attributes[i].aid));
      if(provider.id==='velux'&&device.source.window)row.window=true;
      if(provider.id==='modbus'){
        row.labels={};
        row.stale=new Set();
        const template=templates.find(t=>t.id===device.source.template);
        for(const field of def.attributes){
          const original=template?.points.find(p=>p.code===field.code);
          if(original?.labels&&original.type===field.type&&original.address===field.address)row.labels[field.aid]=original.labels;
        }
      }
      entries.push(row);
      const values={};
      let tail=Promise.resolve(),pending=0;
      const ctx={device,mqttStateDir,busy:false,
        indicatorModes(modes){if(active()&&row.indicatorModes!==modes){row.indicatorModes=modes;monitor.deviceChanged?.(id)}},
        waveSettings(settings){if(active()&&row.waveSettings!==settings){row.waveSettings=settings;monitor.deviceChanged?.(id)}},
        scene(instance,label){
          if(active()&&row.scenes?.[instance]){Object.assign(row.scenes[instance],{label,at:Date.now()});monitor.deviceChanged?.(id)}
        },
        signal(dbm){if(active()&&row.rssi!==dbm){row.rssi=dbm;monitor.deviceChanged?.(id)}},
        watchMode(value){if(active()&&row.watchMode!==value){row.watchMode=value;monitor.deviceChanged?.(id)}},
        trace(direction,text){
          if(active())monitor.record(direction,text,id);
        },
        issue(message){
          if(!active()||row.issue===message)return;
          row.issue=message;
          if(message)monitor.record('error',message,id);
        },
        enqueue(fn){
          if(pending>=20)return Promise.reject(Error('Gerät beschäftigt'));
          pending++;
          const task=tail.then(fn).finally(()=>pending--);
          tail=task.catch(()=>{});
          return task;
        },
        markStale(indices){
          const next=new Set(indices.map(i=>node.attributes[i].id));
          if(next.size!==(row.stale?.size??0)||[...next].some(key=>!row.stale.has(key)))monitor.deviceChanged?.(id);
          row.stale=next;
        },
        online(ok,issue=null){
          if(ok||issue)ctx.issue(issue);
          const state=ok?1:2;
          if(node.state===state)return;
          node.state=state;
          node.state_changed=Math.floor(Date.now()/1000);
          send({node},'module');
        },
        emit(type,value,instance=0,target=value,data,confirm=false){
          const a=node.attributes.find(x=>x.type===type&&x.instance===instance);
          if(!a||!Number.isFinite(value)||value<a.minimum||value>a.maximum)return false;
          const control=values[keyOf(type===304&&['virtual_button','echo','audio','roborock'].includes(provider.id)?1:type,instance)];
          if(control)control.value=value;
          if(a.current_value===value&&a.target_value===target&&(data===undefined||a.data===data)){
            if(confirm)send({attribute:a},'module');
            return true;
          }
          if(data!==undefined)a.data=data;
          // No previous sample exists on the first successful read.
          a.last_value=a.current_value??0;
          a.target_value=target;
          a.current_value=value;
          a.last_changed=Math.floor(Date.now()/1000);
          send({attribute:a},'module');
          return true;
        }
      };
      for(const field of def.attributes){
        const aid=field.aid??(id*10+node.attributes.length+1);
        if(!field.type||attrIds.has(aid))throw Error('Attributkonflikt '+aid);
        attrIds.add(aid);
        const instance=field.instance??node.attributes.filter(a=>a.type===field.type).length;
        if(provider.id==='zwave'&&field.scene&&field.type===40){
          row.scenes??=[];
          row.scenes.push({name:field.scene,instance});
        }
        const unknown=(provider.id==='enocean'&&![40,25].includes(field.type))||(provider.id==='zwave'&&!field.scene)||provider.id==='bosch'||provider.id==='modbus'||(provider.id==='mqtt'&&field.type!==1);
        const v=unknown?null:field.initial??0;
        const a=new Attribute(aid,id,instance,field.min??0,field.max,v,v,v??0,field.unit||'',field.step??1,field.writable?1:0,field.type,'');
        a.name=field.name;
        node.attributes.push(a);
        if(!a.editable)continue;
        // Panel and MQTT use binary channels. HiH exposes the actual impulse attribute.
        const key=keyOf(['virtual_button','echo','audio','roborock'].includes(provider.id)&&a.type===304?1:a.type,instance);
        const commandMax=field.commandMax??a.maximum;
        const thermostat=device.module==='bosch'&&a.type===6;
        values[key]={min:thermostat?a.minimum:0,max:commandMax,value:v};
        if(['mqtt','bosch','sonos','echo','zwave','roborock','audio'].includes(device.module))values[key].name=field.name;
        if(field.channel!==undefined)values[key].channel=field.channel;
        const execute=(value,sender)=>{
          monitor.record('toModule','Befehl',id,aid,value,a.type,sender);
          return ctx.enqueue(async()=>{
            if(!active()||!device.enabled||node.state===2||ctx.busy)throw Error('Gerät nicht verfügbar oder beschäftigt');
            if(!Number.isInteger(thermostat?value*2:value)||value<values[key].min||value>commandMax)throw Error('Ungültiger Wert');
            ctx.busy=true;
            try{
              const external=!['demo_default','virtual_button','audio'].includes(device.module)&&
                (device.module!=='roborock'||value);
              if(external)monitor.record('toBackend','Befehl',id,aid,value,a.type,sender);
              await provider.handleCommand({...ctx,attribute:a,channel:field.channel,value});
              if(external)monitor.record('fromBackend','Auftrag verarbeitet',id,aid,null,a.type,sender);
              monitor.record('fromModule','Befehl verarbeitet',id,aid,value,a.type,sender);
            }catch(err){
              monitor.record('error',err instanceof WaveError||err instanceof ShutterError||device.module==='echo'&&err instanceof AudioError?err.message:'Modulbefehl fehlgeschlagen',id,aid,value,a.type,sender);
              throw err;
            }finally{ctx.busy=false}
          });
        };
        routes.set(aid,{id,execute});
        targets.set(rid+'|'+key,{id,execute});
      }
      if(device.enabled){
        controls.set(id,values);
        if(provider.start){
          node.state=2;
          starters.push(()=>{
            try{return provider.start(ctx)}catch{ctx.issue('Modulstart fehlgeschlagen · '+device.module)}
          });
        }
      }else node.state=2;
    }
  }
  return {
    model:{entries,controls},
    start(){const stops=starters.map(start=>start());if(hue)hue.start();return stops},
    async command(attr,node,target,sender){
      const route=routes.get(Number(attr));
      if(!route&&hue)return hue.command(attr,node,target,sender);
      if(!route||(Number(node)!==0&&route.id!==Number(node))||target==null||!String(target).trim())throw Error('Unbekanntes Ziel');
      return route.execute(Number(target),sender);
    },
    async control(input){
      const route=targets.get(input.rid+'|'+keyOf(input.type,input.instance));
      if(!route&&hue)return hue.control(input);
      if(!route||route.id!==input.nodeId)return {status:409,error:'Gerät nicht verfügbar'};
      try{await route.execute(input.value,input.sender||'Panel');return {ok:true}}
      catch(err){
        if(err instanceof ShutterError||err instanceof AudioError||err instanceof RobotCommandError||err instanceof WaveError||err instanceof SonosError||err instanceof BoschError||err instanceof VeluxError)return {status:409,error:err.message};
        if(err instanceof MotionError){
          const sent=err instanceof UnconfirmedMove;
          monitor.record(sent?'module':'error',(sent?'Fahrbefehl gesendet, Bestätigung fehlt · ':'MotionBlinds · ')+err.message,route.id);
          if(sent)return {ok:true,confirmed:false};
          return {status:409,error:err.message};
        }
        return {status:409,error:'Gerät nicht verfügbar oder beschäftigt.'};
      }
    }
  };
}
