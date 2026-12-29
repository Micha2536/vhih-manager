import {randomUUID} from 'node:crypto';
import {address,connectWave,WaveError} from './modules/zwave-client.mjs';

// A controller event has no request ID. Keep one listener and wait for
// ownership (begin result) before acting on events or sending stop.
export function wavePair(invalidate,connect=connectWave,limit=60000,grace=5000){
  let job;
  return function manage(input){
    const mode=input?.action;
    if(mode==='status'||mode==='cancel'){
      if(!job||input.ticket!==job.state.ticket)throw new WaveError('Vorgang unbekannt. Controller in Z-Wave JS UI prüfen.');
      if(mode==='cancel'&&!job.state.done)job.cancel('Abbruch');
      return {...job.state};
    }
    if(!['inclusion','exclusion'].includes(mode)||mode==='exclusion'&&input.confirm!==true)
      throw new WaveError('Z-Wave-Aktion bestätigen.');
    if(job&&!job.state.done)throw new WaveError('Es läuft bereits ein Z-Wave-Vorgang.');
    const source={host:input.host,port:input.port};
    address(source);
    const add=mode==='inclusion',queue=[];
    const state={ticket:randomUUID(),done:false,message:'Warte auf Controller …'};
    let owned=false,starting=false,stopped=false,pending,waiting,found,security=false;
    const client=connect(source,{ready,event,error:e=>finish(e.message+' Controllerstatus prüfen.')});
    job={state,cancel};
    const timer=setTimeout(()=>cancel('Zeitlimit erreicht'),limit);
    function finish(message,nodeId){
      if(state.done)return;
      clearTimeout(timer);clearTimeout(waiting);
      Object.assign(state,{done:true,message,nodeId});
      client.close();
      if(nodeId)invalidate();
    }
    async function ready(){
      starting=true;
      try{
        const ok=await client.manage(mode,true,input.insecure===true);
        if(state.done)return;
        if(!ok)return finish('Controller hat den Start abgelehnt. Ist er bereits beschäftigt?');
        owned=true;
        state.message='Controller bereit. Jetzt den '+(add?'Anlern':'Entfern')+'vorgang am Gerät auslösen.';
        for(const e of queue)event(e);
        if(pending&&!state.done&&!stopped){const reason=pending;pending=null;cancel(reason)}
      }catch(e){finish(e.message+' Controllerstatus prüfen.')}
    }
    async function cancel(reason){
      if(state.done||pending)return;
      pending=reason;
      if(!starting)return finish(reason+' vor dem Start.');
      state.message=reason+' · Warte auf Controller …';
      if(!owned||stopped)return;
      try{
        const ok=await client.manage(mode,false);
        if(!stopped)finish(reason+(ok?' · Controller hat den Stopp bestätigt.':' · Stopp unbestätigt. Z-Wave JS UI prüfen.'));
      }catch{if(!stopped)finish('Stopp unbestätigt. Z-Wave JS UI prüfen.')}
    }
    function event(e){
      if(state.done||!starting||e?.source!=='controller')return;
      if(!owned){if(queue.length<64)queue.push(e);return}
      const id=e.node?.nodeId??e.nodeId;
      if(add&&e.event==='node found'){
        found=id;
        state.message='Gerät erkannt. Warte auf Abschluss …';
      }
      if(add&&['grant security classes','validate dsk and enter pin'].includes(e.event)){
        security=true;
        state.message='S2-Freigabe erforderlich. Bitte in Z-Wave JS UI neu anlernen.';
        client.decline(e.event).catch(()=>finish('S2-Abbruch unbestätigt. Z-Wave JS UI prüfen.'));
      }
      if(e.event===(add?'node added':'node removed')&&Number.isInteger(id)&&id>0&&!e.replaced&&(!found||found===id)){
        const warning=security||e.result?.lowSecurity||e.result?.lowSecurityReason!=null;
        return finish('Controller bestätigt · Node '+id+(add?' angelernt. ':' entfernt. ')+
          (add?(warning?'Sicherheit prüfen! Für S2 in Z-Wave JS UI neu anlernen.':'Nach dem Interview Geräte abrufen.'):'Manager-Eintrag bleibt bestehen.'),id);
      }
      if(e.event===mode+' failed')return finish(security?'S2 erforderlich. Bitte in Z-Wave JS UI anlernen.':'Controller meldet einen Fehler beim '+(add?'Anlernen.':'Entfernen.'));
      // Z-Wave JS may stop scanning before it emits the final node event.
      if(e.event===mode+' stopped'&&!stopped){
        stopped=true;
        state.message='Controller gestoppt. Warte auf Gerätebestätigung …';
        waiting=setTimeout(()=>finish(security?'S2 erforderlich. Z-Wave JS UI prüfen.':
          (pending?pending+' · ':'')+'Controller gestoppt. Keine Geräteänderung bestätigt.'),grace);
      }
    }
    return {...state};
  };
}
