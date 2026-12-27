import {randomUUID} from 'node:crypto';
import {BoschError,credentials,inspect,pair,snapshot} from './modules/bosch-client.mjs';
import {inventory} from './modules/bosch.mjs';
import {changeDevice} from './catalog.mjs';

export function boschSetup(api={credentials,inspect,pair,snapshot}){
  let pending,scan;
  return {
    async inspect({host,renew}){
      pending=null;
      const saved=api.credentials(host);
      if(saved&&!renew)return {paired:true};
      const pins=await api.inspect(host);
      if(saved&&saved.pins[8444]!==pins[8444])
        throw new BoschError('Controller-Zertifikat geändert. Bestehende Zuordnung vor einer neuen Kopplung prüfen.');
      pending={host,pins,challenge:randomUUID(),until:Date.now()+180000};
      return {pins,challenge:pending.challenge};
    },
    async search({host,password,challenge},config){
      if(challenge){
        const ticket=pending;
        pending=null;
        if(!ticket||ticket.host!==host||ticket.challenge!==challenge||ticket.until<Date.now())
          throw new BoschError('Controller erneut prüfen.');
        await api.pair(host,ticket.pins,password);
      }
      const known=new Map((config.devices||[]).filter(d=>d.module==='bosch'&&d.source.host===host)
        .flatMap(d=>d.source.members.map(m=>[m.id,d.id])));
      const rows=inventory(host,await api.snapshot(host),known);
      scan={token:randomUUID(),rows,until:Date.now()+600000};
      return {token:scan.token,devices:rows.map(({source,name,online})=>({
        id:source.id,name,room:source.room,online,services:source.services,members:source.members.map(m=>m.name),
        known:source.members.some(m=>known.has(m.id)),fields:source.points.map(p=>p.name),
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
        next=changeDevice(next,{action:'add',module:'bosch',source:row.source,name:item.name,
          route:input.route,write:input.write});
      }
      return {...next,revision:(config.revision||0)+1};
    }
  };
}
