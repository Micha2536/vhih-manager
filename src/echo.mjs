import {fork} from 'node:child_process';
import fs from 'node:fs';
import {dir} from './storage.mjs';
import {AudioError} from './modules/audio.mjs';

// The container sees /data, SSH needs the actual Linux bind mount on the host.
export function loginTunnel(){
  try{
    const [user,host,port,socket,end,...extra]=fs.readFileSync(dir+'/echo-tunnel.info','utf8').split('\n');
    if(end!==''||extra.length||!socket.startsWith('/')||!socket.endsWith('/echo/login.sock')||
       /[':\\\x00-\x1f\x7f]/.test(socket))return {error:'SSH-Pfad ungültig. Bitte einen Installationsordner ohne Sonderzeichen wie Doppelpunkt oder Apostroph wählen.'};
    if(Buffer.byteLength(socket)>107)return {error:'SSH-Pfad zu lang. Den Manager in einen kürzeren Pfad verschieben und bash install.sh erneut starten.'};
    return {user,host,port,socket};
  }catch{return null}
}

export function echoService(){
  const folder=dir+'/echo';
  let child,timer,state='off',seq=0,opened=false;
  const pending=new Map();
  const messages={missing:'Echo im Amazon-Konto nicht gefunden.',offline:'Echo antwortet nicht.',
    volume:'Echo-Lautstärke nicht lesbar. Bitte einen einzelnen Lautsprecher testen.',
    failed:'Amazon hat den Auftrag nicht bestätigt. Verbindung prüfen.'};
  function stop(next='off'){
    clearTimeout(timer);
    state=next;opened=false;
    const old=child;child=null;
    old?.kill();
    for(const done of pending.values())done('failed');
    fs.rmSync(folder+'/login.sock',{force:true});
  }
  function start(login=false){
    stop('connecting');
    const proc=child=fork(new URL('./echo-session.mjs',import.meta.url),login?['login']:[],
      {execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
    timer=setTimeout(()=>stop('error'),login?300000:90000);
    proc.on('message',msg=>{
      if(child!==proc)return;
      if(msg.opened){opened=true;return}
      if(msg.state){
        state=msg.state;
        if(state==='ready')clearTimeout(timer);
      }else pending.get(msg.id)?.(msg.error,msg.data);
    });
    const lost=()=>{if(child===proc)stop('error')};
    proc.once('error',lost);proc.once('exit',lost);
  }
  function request(job){
    if(state!=='ready'||!child?.connected)throw new AudioError('Echo nicht verbunden. Amazon Echo im Modul prüfen.');
    const id=++seq;
    return new Promise((resolve,reject)=>{
      function done(error,data){
        clearTimeout(timeout);pending.delete(id);
        if(error)reject(new AudioError(messages[error]||messages.failed));
        else resolve(data);
      }
      const timeout=setTimeout(()=>done('failed'),31000);
      pending.set(id,done);
      child.send({id,job},err=>{if(err)done('failed')});
    });
  }
  const saved=()=>fs.existsSync(folder+'/session.json');
  if(saved())start();
  async function api(op){
    if(op==='login')start(true);
    else if(op==='reconnect'&&saved())start();
    else if(op==='logout'){
      stop();
      for(const file of ['session.json','registration.json'])fs.rmSync(folder+'/'+file,{force:true});
    }else if(op==='cancel')stop();
    else if(!['status','refresh'].includes(op))throw new AudioError('Echo-Aktion prüfen.');
    const result=state==='ready'?await request({op:op==='refresh'?'refresh':'list'}):{};
    return {state,saved:saved(),...result,...(state==='login'?{tunnel:loginTunnel(),opened}:{})};
  }
  return {api,request,stop};
}
