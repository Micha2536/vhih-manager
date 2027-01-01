import {normalizeEcho} from './modules/echo.mjs';
import {normalizeAudio} from './modules/audio.mjs';
import {address} from './modules/zwave-client.mjs';
import {recommendedSlots,profilesFor} from './modules/bosch-fields.mjs';
import {sources,normalize} from './modules/sources.mjs';
import {channelsOf,meterInstances} from './modules/shelly/channels.mjs';
import {usesMqtt} from './outputs/routing.mjs';
import {localIp} from './storage.mjs';

export const catalog=[
  {id:'hue',name:'Philips Hue',description:'Lichter, Räume, Zonen und Sensoren automatisch von der Hue Bridge übernehmen.'},
  {id:'shelly',name:'Shelly',description:'Schalter und Steckdosen mit lokaler RPC-Schnittstelle ab Gen 2 verbinden.'},
  {id:'bosch',name:'Bosch Smart Home',description:'Controller lokal koppeln und Geräte nach Raum auswählen. Heizung und Schalter steuern.'},
  {id:'roborock',name:'Roborock',description:'Saugroboter über das Roborock-Konto verbinden. Reinigung starten, pausieren und zur Station schicken.'},
  {id:'homeconnect',name:'Bosch Home Connect',description:'Hausgeräte über das Home-Connect-Konto verbinden. Betrieb, Tür und Programmfortschritt verfolgen.'},
  {id:'zwave',name:'Z-Wave JS UI',description:'Verbundene Geräte vom lokalen Z-Wave JS Server abrufen, auswählen und steuern.'},
  {id:'audio',name:'Sprachausgabe & Audio',description:'Texte auf Sonos und Echo ausgeben, Audiodateien auf Sonos abspielen. Taster für homee und MQTT anlegen.'},
  {id:'enocean',name:'EnOcean',description:'Fenstergriffe, Kontakte, Bewegungsmelder, Klimasensoren und FT55 empfangen. Eltako FSB61NP steuern (Beta).'},
  {id:'echo',name:'Amazon Echo',description:'Echo über Amazon.de verbinden. Radiosender speichern, Wiedergabe steuern und Texte über Alexa ausgeben.'},
  {id:'sonos',name:'Sonos',description:'Lautsprecher im Heimnetz finden, Räume auswählen und die Wiedergabe steuern.'},
  ...sources,
  {id:'virtual_button',name:'Virtueller Taster',description:'Automationen per Tastendruck auslösen und Impulse an homee senden.'},
  {id:'demo_default',name:'Testlicht',description:'Ein virtuelles Licht anlegen und ohne zusätzliche Hardware schalten und dimmen.'}
];

export const paired=cfg=>Boolean(cfg.key && cfg.pin);
export const useHue=cfg=>paired(cfg)&&cfg.hueEnabled!==false;
export const runnable=cfg=>useHue(cfg)||Boolean(cfg.devices?.some(d=>d.enabled));
export function publicModules(cfg){
  return {
    alias:cfg.alias||'HUEBRIDGE',revision:cfg.revision||0,
    modules:catalog.map(m=>({...m,devices:(cfg.devices||[]).filter(d=>d.module===m.id)
      .map(d=>d.module==='bosch'?{...d,recommended:recommendedSlots(d.source)}:d)})),
    hueEnabled:cfg.hueEnabled!==false
  };
}

// A number is reserved for the entire lifetime of a device, including pauses.
export function changeDevice(cfg,input){
  const devices=structuredClone(cfg.devices||[]);
  const name=typeof input.name==='string'?input.name.trim():'';
  const module=input.module;
  if(input.action==='delete'){
    const index=devices.findIndex(d=>d.id===input.id&&d.module===module);
    if(index<0||!Number.isSafeInteger(input.id)||!catalog.some(m=>m.id===module&&module!=='hue'))
      throw Error('Gerät oder Modul stimmt nicht überein. Bitte die Liste neu laden.');
    const device=devices[index];
    if(module==='sonos'||module==='echo'){
      const linked=devices.filter(d=>d.module==='audio'&&d.source.items.some(i=>i.targets.includes(device.id)));
      if(linked.length)throw Error('Dieser Raum wird noch für Ansagen verwendet. Bitte zuerst die Ausgabegeräte ändern bei '+linked.map(d=>d.name+' (#'+d.id+')').join(', ')+'.');
    }
    devices.splice(index,1);
    cfg={...cfg,lastDeviceId:Math.max(cfg.lastDeviceId||9999,device.id)};
    if(cfg.output){
      cfg.output=structuredClone(cfg.output);
      for(const key of ['ids','write','hihIds'])
        if(cfg.output[key])cfg.output[key]=cfg.output[key].filter(id=>id!==device.id);
    }
  }else if(input.action==='toggle'){
    const item=devices.find(d=>d.id===input.id);
    if(!item||typeof input.enabled!=='boolean')throw Error('Unbekanntes Gerät');
    item.enabled=input.enabled;
  }else if(['add','edit'].includes(input.action)){
    const edit=input.action==='edit';
    const current=edit?devices.find(d=>d.id===input.id):null;
    if(edit&&(!current||current.module!==module))throw Error('Gerät oder Modul stimmt nicht überein.');
    if(!catalog.some(m=>m.id===module&&module!=='hue')||!name||name.length>60||/[\x00-\x1f]/.test(name))
      throw Error('Modul und Gerätenamen prüfen.');
    if(!edit&&devices.length>=500)throw Error('Gerätelimit erreicht.');
    if(devices.some(d=>d!==current&&d.name.toLowerCase()===name.toLowerCase()))throw Error('Dieser Name ist bereits vergeben.');
    const device=current||{module,id:Math.max(cfg.lastDeviceId||9999,...devices.map(d=>d.id))+1,enabled:true};
    device.name=name;
    if(module==='shelly'){
      const {ip}=input;
      if(!localIp(ip))throw Error('Private IPv4-Adresse angeben.');
      const channels=channelsOf(input);
      const others=devices.filter(d=>d!==device&&d.module==='shelly'&&d.ip===ip);
      if(others.length){
        if(!edit||current.ip!==ip||!Array.isArray(input.mergeIds)||
          !others.every(d=>input.mergeIds.includes(d.id)))
          throw Error('Dieser Shelly ist bereits angelegt. Bitte die Kanäle unter Bearbeiten ergänzen.');
        const removed=others.map(d=>d.id);
        for(const other of others){
          for(const c of channelsOf(other)){
            if(!channels.some(k=>k.channel===c.channel))throw Error('Beim Zusammenführen müssen alle bisherigen Kanäle enthalten sein.');
          }
        }
        cfg={...cfg,lastDeviceId:Math.max(cfg.lastDeviceId||0,...removed)};
        if(cfg.output){
          cfg.output=structuredClone(cfg.output);
          for(const key of ['ids','write','hihIds'])
            if(cfg.output[key])cfg.output[key]=cfg.output[key].filter(id=>!removed.includes(id));
        }
        for(const other of others)devices.splice(devices.indexOf(other),1);
      }
      if(edit){
        const primary=channelsOf(device)[0].channel;
        const index=channels.findIndex(c=>c.channel===primary);
        if(index<0)throw Error('Der ursprüngliche Kanal '+primary+' muss für seine IDs erhalten bleiben.');
        channels.unshift(...channels.splice(index,1));
      }
      Object.assign(device,{ip,channels,meterInstances:meterInstances(channels,current)});
      delete device.channel;
      delete device.fields;
      delete device.meters;
    }
    if(module==='enocean'){
      let sender=String(input.source?.sender??'').trim().replace(/[: -]/g,'').toUpperCase();
      const kind=input.source?.kind;
      if(['contact','climate'].includes(kind)&&/^0000[A-F0-9]{8}$/.test(sender))sender=sender.slice(4);
      if(!/^[A-F0-9]{8}$/.test(sender)||['00000000','FFFFFFFF'].includes(sender)||
         !['handle','contact','ft55','climate','motion','fsb'].includes(kind))throw Error('EnOcean-Sender-ID und Profil prüfen.');
      if(current&&kind!==current.source.kind)throw Error('Für ein anderes Profil bitte ein neues Gerät anlegen.');
      if(devices.some(d=>d!==device&&d.module===module&&d.source.sender===sender))throw Error('Dieser Sender ist bereits angelegt.');
      const rocker=input.source.rocker??current?.source.rocker??'double';
      if(kind==='ft55'&&!['single','double'].includes(rocker))throw Error('Bitte Einzel- oder Doppelwippe auswählen.');
      const single=kind==='ft55'&&rocker==='single';
      if(single&&current?.expert&&current.source.rocker!=='single'){
        const plan=device.expert;
        // Keep the A slot if both sides were selected. Map B-only plans to I/O.
        const base=device.id*10;
        const fold=id=>id===base+3||id===base+4?id-2:id;
        const selected=new Set(plan.fields.map(f=>f.id));
        plan.fields=plan.fields.filter(f=>fold(f.id)===f.id||!selected.has(fold(f.id)))
          .map(f=>({...f,id:fold(f.id),read:fold(f.read)}));
      }
      const previous=current?.source;
      device.source=single?{sender,kind,rocker}:{sender,kind};
      if(kind==='fsb'){
        const channel=input.source.channel??previous?.channel??0;
        if(!Number.isInteger(channel)||channel<0||channel>127)throw Error('EnOcean-Sendekanal 1 bis 127 oder 0 für nur Empfang wählen.');
        if(channel&&devices.some(d=>d!==device&&d.module==='enocean'&&d.source.channel===channel))throw Error('Dieser EnOcean-Sendekanal ist bereits vergeben.');
        device.source.channel=channel;
        const travel=input.source.travel===undefined&&sender===previous?.sender?previous.travel:input.source.travel;
        if(travel!=null){
          if(![travel.up,travel.down].every(v=>Number.isFinite(v)&&v>=1&&v<=205&&Number.isInteger(v*10)))
            throw Error('Beide Fahrzeiten von 1 bis 205 Sekunden mit höchstens einer Nachkommastelle angeben.');
          device.source.travel={up:travel.up,down:travel.down};
        }
      }
      if(kind==='motion'){
        const seconds=input.source.resetSeconds??previous?.resetSeconds??120;
        if(!Number.isInteger(seconds)||seconds<0||seconds>86400)throw Error('Rücksetzzeit in ganzen Sekunden von 0 bis 86400 angeben.');
        device.source.resetSeconds=seconds;
      }
      if(kind==='contact'){
        if((input.source.model??previous?.model)==='emcsa')device.source.model='emcsa';
        if((input.source.climate??previous?.climate)===true)device.source.climate=true;
        else if(previous?.climate&&device.expert?.fields.some(f=>[f.id,f.read].some(id=>id>=device.id*10+3)))
          throw Error('Bitte Temperatur und Luftfeuchte zuerst aus der vHiH-Expertenzuordnung entfernen.');
      }
      input={...input,write:false};
    }
    if(module==='roborock'){
      const source=current?.source||input.source;
      if(!/^[a-f0-9]{64}$/.test(source?.key)||devices.some(d=>d!==device&&d.module===module&&d.source.key===source.key))
        throw Error('Roboter fehlt oder ist bereits vorhanden.');
      device.source={key:source.key,model:source.model};
      device.robotVersion=2;
    }
    if(module==='homeconnect'){
      const source=current?.source||input.source;
      if(!source?.haId||devices.some(d=>d!==device&&d.module===module&&d.source.haId===source.haId))
        throw Error('Hausgerät fehlt oder ist bereits vorhanden.');
      device.source=source;
      input={...input,write:false};
    }
    if(module==='zwave'){
      const source=edit?{...current.source,host:input.source?.host,port:input.source?.port}:input.source;
      address(source);
      if(devices.some(d=>d!==device&&d.module==='zwave'&&d.source.homeId===source.homeId&&d.source.nodeId===source.nodeId))
        throw Error('Dieser Z-Wave-Knoten ist bereits angelegt.');
      device.source=source;
      if(!source.points.some(p=>p.writable))input={...input,write:false};
    }
    if(module==='echo'){
      device.source=normalizeEcho(input.source,current?.source);
      if(devices.some(d=>d!==device&&d.module==='echo'&&d.source.uid===device.source.uid))throw Error('Echo ist bereits angelegt.');
    }
    if(module==='audio')device.source=normalizeAudio(input.source,devices,current?.source);
    if(module==='sonos'){
      const source=edit?{...current.source,host:input.source?.host??current.source.host}:input.source;
      if(!localIp(source?.host)||!source.uid)throw Error('Sonos-IP prüfen.');
      if(devices.some(d=>d!==device&&d.module==='sonos'&&d.source.uid===source.uid))
        throw Error('Dieser Sonos-Raum ist bereits angelegt.');
      device.source=source;
    }
    if(module==='bosch'){
      const source=current?.source||input.source;
      if(devices.some(d=>d!==device&&d.module==='bosch'&&d.source.host===source.host&&
        d.source.members.some(m=>source.members.some(n=>n.id===m.id))))throw Error('Bosch-Gerät bereits im Bestand.');
      device.source=source;
      if(edit&&input.hihSlots!==undefined){
        const slots=input.hihSlots;
        if(slots===null)delete device.hihSlots;
        else{
          if(!Array.isArray(slots)||!slots.length||slots.length>source.points.length||
            new Set(slots).size!==slots.length||
            slots.some(i=>!Number.isInteger(i)||i<0||i>=source.points.length))
            throw Error('Mindestens ein gültiges Bosch-Attribut für HiH auswählen.');
          device.hihSlots=[...slots].sort((a,b)=>a-b);
        }
      }
      if(input.hihProfile!==undefined){
        if(input.hihProfile===null)delete device.hihProfile;
        else device.hihProfile=input.hihProfile;
      }
      if(device.hihProfile!==undefined&&!profilesFor(device).some(p=>p.id===device.hihProfile))
        throw Error('Das Node-Profil passt nicht zu den ausgewählten HiH-Attributen.');
      if(!source.points.some(p=>p.type===1&&p.writable))input={...input,write:false};
    }
    if(sources.some(m=>m.id===module)){
      const source=normalize(module,input.source,current?.source);
      if(!source.points&&devices.some(d=>d!==device&&d.module===module&&
        (module==='velux'?d.source.motor===source.motor:d.source.mac===source.mac)))
        throw Error('Antrieb bereits vorhanden.');
      device.source=source;
      if(source.points&&!source.points.some(p=>p.command))input={...input,write:false};
    }
    if(!edit)devices.push(device);
    if(input.route!==undefined){
      const output=structuredClone(cfg.output||{mode:'hih'});
      const {mode}=output;
      const routes=mode==='parallel'?['local','mqtt','hih']:mode==='mqtt'?['local','mqtt']:[mode];
      if(!routes.includes(input.route))throw Error('Übertragungsweg zuerst unter Anbindung aktivieren.');
      if(usesMqtt(mode)){
        for(const [key,yes] of [['ids',input.route==='mqtt'],['write',input.route==='mqtt'&&input.write===true],['hihIds',input.route==='hih']]){
          if(key==='hihIds'&&mode!=='parallel')continue;
          output[key]=(output[key]||[]).filter(id=>id!==device.id);
          if(yes)output[key].push(device.id);
        }
        cfg={...cfg,output};
      }
    }
  }else throw Error('Unbekannte Aktion');
  return {...cfg,devices,revision:(cfg.revision||0)+1};
}

// Keep local display names separate from the Hue inventory and its ID checks.
export function renameHue(config,input,snapshot){
  const found=snapshot?.devices?.find(d=>d.id===input.id&&d.rid===input.rid&&d.rid&&
    !catalog.some(m=>m.id===d.kind));
  if(!found)throw Error('Hue-Gerät nicht gefunden. Bitte neu laden.');
  const name=typeof input.name==='string'?input.name.trim():'';
  if(!name||name.length>60||/[\x00-\x1f]/.test(name))throw Error('Gerätenamen prüfen.');
  return {...config,revision:(config.revision||0)+1,hueNames:{...config.hueNames,[found.id]:{rid:found.rid,name}}};
}
