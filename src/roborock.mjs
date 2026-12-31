import {appendProgram} from './robot-programs.mjs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {dir} from './storage.mjs';
import {changeDevice} from './catalog.mjs';

export const robotActions=['status','start','pause','stop','dock'];
const python='/opt/roborock/bin/python';
const script=fileURLToPath(new URL('./robot_bridge.py',import.meta.url));
export function robotClient(executable=python){
  let active;
  function launch(){
    const proc=spawn(executable,['-B','-u',script],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,DATA_DIR:dir}});
    const pending=new Map(),session={proc,pending};
    function end(){
      clearTimeout(session.idle);
      if(active===session)active=null;
      for(const task of pending.values())task.finish();
      proc.kill('SIGKILL');
    }
    proc.once('error',end);proc.once('exit',end);proc.stdin.on('error',end);
    createInterface({input:proc.stdout}).on('line',line=>{
      try{
        const msg=JSON.parse(line);
        pending.get(msg.id)?.finish(msg.result);
      }catch{end()}
    });
    return session;
  }
  return {
    close(){clearTimeout(active?.idle);active?.proc.stdin.end();active=null},
    call(op,args={}){
      const session=active??=launch();
      const {pending,proc}=session;
      clearTimeout(session.idle);
      if(op==='code')session.loginUntil=Date.now()+650000;
      if(op==='login')session.loginUntil=0;
      session.idle=setTimeout(()=>{
        if(session===active){proc.stdin.end();active=null}
      },Math.max(120000,(session.loginUntil||0)-Date.now()));
      session.idle.unref();
      return new Promise((resolve,reject)=>{
        if(pending.size>=32)return reject(Error());
        const id=randomUUID();
        const timer=setTimeout(()=>{finish();proc.kill('SIGKILL')},45000);
        function finish(data){
          clearTimeout(timer);pending.delete(id);
          if(data)resolve(data);else reject(Error());
        }
        pending.set(id,{finish});
        proc.stdin.write(JSON.stringify({...args,id,op})+'\n');
      });
    }
  };
}

export class RobotError extends Error {}
export function robotSetup(client=robotClient(),now=Date.now){
  let busy=false,pending,scan,nextCode=0;
  const blocked=new Map();
  const fail=msg=>{throw new RobotError(msg)};
  return {
    available:()=>existsSync(python),
    paired:()=>existsSync(path.join(dir,'roborock.json')),
    async panel(op,input={},cfg={}){
      if(busy)fail('Roborock-Abfrage läuft bereits.');
      busy=true;
      try{
        if(['selection','clean','save'].includes(op)){
          const device=cfg.devices?.find(d=>d.enabled&&d.module==='roborock'&&d.id===input?.nodeId);
          if(!device||device.program)fail('Roboter nicht aktiv.');
          const args={key:device.source.key};
          if(op!=='selection'){
            const {token,scope,values,mode}=input;
            if(typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token)||typeof mode!=='string'||
              !['','vacuum','mop','vac_and_mop','custom','smart_mode'].includes(mode)||
              !Array.isArray(values)||!(scope==='all'&&!values.length||
              scope==='rooms'&&values.length>0&&values.length<=32&&values.every(Number.isSafeInteger)||
              scope==='zones'&&values.length>0&&values.length<=5&&values.every(r=>Array.isArray(r)&&r.length===4&&r.every(Number.isSafeInteger))))
              fail('Auswahl prüfen.');
            Object.assign(args,{token,scope,values,mode});
          }
          const result=await client.call(op,args);
          if(result.problem)fail(({
            protocol:'Die Reinigungsauswahl erfordert einen Roborock mit V1-Protokoll.',
            expired:'Karte oder Auswahl geändert. Bitte neu laden.',
            fault:'Roboter meldet einen Fehler. Bitte in der Roborock-App prüfen.',
            busy:'Roboter ist beschäftigt oder pausiert. Laufenden Auftrag zuerst beenden.',
            zone:'Zone prüfen. Jede Seite muss mindestens 50 cm lang sein.'
          })[result.problem]||'Auswahl prüfen.');
          return result;
        }
        if(op==='code'){
          const email=String(input.email||'').trim();
          if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)fail('Roborock-E-Mail-Adresse prüfen.');
          if(now()<nextCode)fail('Bitte eine Minute warten, bevor du erneut einen Code anforderst.');
          nextCode=now()+60000;pending=null;
          await client.call(op,{email});
          pending={ticket:randomUUID(),until:now()+600000,attempts:0};
          return {ticket:pending.ticket};
        }
        if(op==='login'){
          if(!pending||input.ticket!==pending.ticket||now()>=pending.until||pending.attempts>=5)
            fail('Bitte einen neuen E-Mail-Code anfordern.');
          if(typeof input.code!=='string'||!/^\d{4,10}$/.test(input.code))fail('Zahlencode aus der E-Mail eingeben.');
          pending.attempts++;
          await client.call(op,{code:input.code});
          scan=pending=null;
          return {ok:true};
        }
        if(op!=='search')fail('Unbekannte Roborock-Aktion.');
        const {devices}=await client.call(op);
        scan={token:randomUUID(),devices:devices.map(({key,name,model})=>({key,name,model})),until:now()+600000};
        return {token:scan.token,devices:scan.devices};
      }catch(e){
        if(e instanceof RobotError)throw e;
        fail(({clean:'Keine Bestätigung. Bitte vor einem neuen Start den Roboterstatus und Modus prüfen.',code:'Code konnte nicht gesendet werden. Roborock-Konto und Internet prüfen.',
          login:'Anmeldung fehlgeschlagen. Code prüfen oder neu anfordern.'})[op]||'Roborock nicht erreichbar. Konto und Verbindung prüfen.');
      }finally{busy=false}
    },
    async saveProgram(cfg,input){
      const next=structuredClone(cfg);
      const parent=next.devices.find(d=>d.id===input.nodeId&&d.module==='roborock'&&d.enabled);
      const old=parent?.programs?.find(p=>!p.deleted&&p.id===input.id);
      if(!parent||(input.id!=null&&!old))fail('Programm oder Roboter prüfen.');
      if(input.remove===true){
        if(!old)fail('Programm nicht gefunden.');
        if(parent.expert){
          const fields=parent.expert.fields.filter(f=>f.id!==old.id);
          if(!fields.length||fields.some(f=>f.read===old.id||f.write===old.id))
            fail('Bitte zuerst die Verknüpfungen im Expertenmodus anpassen.');
          parent.expert.fields=fields;
        }
        // Never recycle a slot. The next program gets its own ID and instance.
        parent.programs[parent.programs.indexOf(old)]={id:old.id,enabled:false,deleted:true};
        next.revision=(cfg.revision||0)+1;
        return next;
      }
      const name=typeof input.name==='string'?input.name.trim():'';
      if(!name||name.length>60||/[\x00-\x1f]/.test(name)||
        parent.programs?.some(p=>!p.deleted&&p!==old&&p.name.toLowerCase()===name.toLowerCase()))fail('Eindeutigen Programmnamen eingeben.');
      const {program}=await this.panel('save',input,cfg);
      if(!program)fail('Auswahl neu laden.');
      if(old){
        const field=parent.expert?.fields.find(f=>f.id===old.id);
        if(field)field.name=name;
        else if(parent.expert)parent.expert.fields.push({id:old.id,name,read:old.id,write:old.id,type:304,unit:'',editable:1});
        Object.assign(old,{name,plan:program,enabled:true});
      }else appendProgram(parent,name,program);
      next.revision=(cfg.revision||0)+1;
      return next;
    },
    prepare(cfg,input){
      if(!scan||input.scan!==scan.token||now()>=scan.until||!Array.isArray(input.devices)||
        !input.devices.length||input.devices.length>scan.devices.length)fail('Roboter erneut abrufen.');
      let next=cfg;
      for(const item of input.devices){
        const found=scan.devices.find(d=>d.key===item?.key);
        if(!found)fail('Unbekannter Roboter.');
        next=changeDevice(next,{action:'add',module:'roborock',source:{key:found.key,model:found.model},
          name:item.name,route:input.route,write:input.write});
      }
      return {...next,revision:(cfg.revision||0)+1};
    },
    async execute(cfg,{nodeId,action,programId}){
      const device=cfg.devices?.find(d=>d.module==='roborock'&&d.enabled&&d.id===nodeId);
      if(action==='program'){
        const parent=device,program=parent?.programs?.find(p=>p.id===programId&&p.enabled);
        if(!program)fail('Programm nicht verfügbar.');
        if((blocked.get(parent.id)||0)>now())fail('Programm läuft bereits.');
        blocked.set(parent.id,Infinity);
        try{
          const result=await client.call('program',{...program.plan,key:parent.source.key});
          if(!result.ok)fail(({
            fault:'Roboter meldet einen Fehler. Bitte in der Roborock-App prüfen.',
            busy:'Roboter ist nicht startbereit. Laufenden Auftrag und Status prüfen.',
            map:'Aktive Karte stimmt nicht mit der gespeicherten Karte überein. Etage prüfen.',
            rooms:'Raumzuordnung geändert. Räume neu abrufen und das bestehende Programm aktualisieren.',
            no_rooms:'Keine Raumliste empfangen. Räume erneut abrufen.',
            mode:'Gespeicherter Reinigungsmodus nicht verfügbar. Modus im Programm prüfen.',
            protocol:'Roboter unterstützt diese Programmauswahl nicht.',
            timeout:'Zeitüberschreitung. Vor einem erneuten Start den Roboterstatus prüfen.'
          })[result.problem]||'Programm nicht bestätigt. Roboterstatus prüfen.');
          return result;
        }finally{blocked.set(parent.id,now()+4000)}
      }
      if(!device||!robotActions.includes(action))fail('Unbekannter Roborock-Befehl.');
      return client.call(action,{key:device.source.key});
    },
    close:client.close
  };
}
