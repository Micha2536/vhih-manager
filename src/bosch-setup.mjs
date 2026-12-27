import {randomUUID} from 'node:crypto';
import {BoschError,credentials,inspect,pair,snapshot,approveApi} from './modules/bosch-client.mjs';
import {boschType} from '../web/bosch-profiles.js';
import {recommendedSlots} from './modules/bosch-fields.mjs';
import {inventory} from './modules/bosch.mjs';
import {changeDevice} from './catalog.mjs';

export function boschSetup(api={credentials,inspect,pair,snapshot,approveApi}){
  let pending,scan;
  function confirm(host,pins,clientId){
    pending={host,pins,clientId,challenge:randomUUID(),until:Date.now()+180000};
    return {pins,challenge:pending.challenge,apiOnly:!!clientId};
  }
  async function checkApi(host,client){
    const pin=await api.inspect(host,8444,client);
    if(pin!==client.pins[8443])return confirm(host,{8444:pin},client.id);
    // Identical fingerprint was explicitly approved during registration.
    api.approveApi(host,client.id,pin);
    return {paired:true};
  }
  return {
    async inspect({host,renew}){
      pending=null;
      const saved=api.credentials(host);
      if(saved&&!renew)return saved.pins[8444]?{paired:true}:checkApi(host,saved);
      const pin=await api.inspect(host,8443);
      if(saved&&saved.pins[8443]!==pin)
        throw new BoschError('Controller-Zertifikat geändert. Bestehende Zuordnung vor einer neuen Kopplung prüfen.');
      return confirm(host,{8443:pin});
    },
    async search({host,password,challenge},config){
      if(challenge){
        const ticket=pending;
        pending=null;
        if(!ticket||ticket.host!==host||ticket.challenge!==challenge||ticket.until<Date.now())
          throw new BoschError('Controller erneut prüfen.');
        if(ticket.clientId){
          api.approveApi(host,ticket.clientId,ticket.pins[8444]);
        }else{
          const previous=api.credentials(host);
          await api.pair(host,{...previous?.pins,...ticket.pins},password);
          if(!previous?.pins[8444]){
            const result=await checkApi(host,api.credentials(host));
            if(!result.paired)return result;
          }
        }
      }
      const known=new Map((config.devices||[]).filter(d=>d.module==='bosch'&&d.source.host===host)
        .flatMap(d=>d.source.members.map(m=>[m.id,d.id])));
      const rows=inventory(host,await api.snapshot(host),known);
      scan={token:randomUUID(),rows,until:Date.now()+600000};
      return {token:scan.token,devices:rows.map(({source,name,online})=>({
        id:source.id,name,types:recommendedSlots(source).map(i=>boschType(source.points[i])),room:source.room,online,services:source.services,members:source.members.map(m=>m.name),
        known:source.members.some(m=>known.has(m.id)),fields:recommendedSlots(source).map(i=>source.points[i].name),
        writable:source.points.some(p=>p.writable),switchable:source.points.some(p=>p.writable&&p.type===1)
      }))};
    },
    prepare(config,input){
      if(!scan||scan.token!==input.scan||scan.until<Date.now()||!Array.isArray(input.devices)||
        !input.devices.length||input.devices.length>500)throw Error('Bosch-Geräte erneut abrufen und auswählen.');
      let next=config;
      for(const item of input.devices){
        const row=scan.rows.find(r=>r.source.id===item.id);
        if(!row||row.source.points.length>999)throw Error('Bosch-Gerät oder Attributanzahl ungültig.');
        next=changeDevice(next,{action:'add',module:'bosch',source:row.source,name:item.name,hihProfile:item.hihProfile,
          route:input.route,write:input.write});
      }
      return {...next,revision:(config.revision||0)+1};
    }
  };
}
