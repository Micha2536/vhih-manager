// The library's interactive sign-in runs only after a user request and only on loopback.
import AlexaRemote from 'alexa-remote2';
import fs from 'node:fs';
import net from 'node:net';
import {atomic,read,dir} from './storage.mjs';
import {echoClient} from './echo-client.mjs';
process.umask(0o077);
const folder=dir+'/echo',file=folder+'/session.json',socket=folder+'/login.sock';
fs.mkdirSync(folder,{recursive:true,mode:0o700});
const interactive=process.argv[2]==='login';
const send=data=>{if(process.connected)process.send(data,()=>{})};
const remote=new AlexaRemote();
const execute=echoClient(remote);
let relay,ready=false,opened=false;
const clients=new Set();
function closeLogin(){
  relay?.close();relay=null;
  for(const client of clients)client.destroy();
  remote.stopProxyServer(()=>{});
}
function fatal(){
  send({state:'error'});
  setTimeout(()=>process.exit(1),100);
}
process.once('disconnect',()=>process.exit(0));
remote.on('error',fatal);
function persist(){
  if(!remote.cookieData?.localCookie)throw Error('session');
  atomic(file,JSON.stringify(remote.cookieData));
}
remote.on('cookie',()=>{if(ready)persist()});
const options={amazonPage:'amazon.de',acceptLanguage:'de-DE',amazonPageProxyLanguage:'de_DE',
  proxyOnly:true,proxyOwnIp:'127.0.0.1',proxyListenBind:'127.0.0.1',proxyPort:3456,
  setupProxy:interactive,formerDataStorePath:folder+'/registration.json',
  cookieRefreshInterval:86400000,useWsMqtt:false,usePushConnection:false,logger:()=>{}};
function disableLogin(){
  remote.generateCookie=(_email,_password,cb)=>cb(Error('session'));
}
if(!interactive){
  disableLogin();
  options.cookie=read(file);
}
function connect(err){
  if(err){
    if(!interactive||ready||relay||!err.message?.includes('http://127.0.0.1:3456/'))return fatal();
    fs.rmSync(socket,{force:true});
    // A private Unix socket lets ssh -L reach loopback even in the DHCP container.
    relay=net.createServer(client=>{
      const upstream=net.createConnection(3456,'127.0.0.1');
      upstream.once('connect',()=>{
        if(!opened&&!ready){opened=true;send({opened:true})}
      });
      clients.add(client);
      client.on('close',()=>{clients.delete(client);upstream.destroy()});
      client.on('error',()=>client.destroy());
      upstream.on('error',()=>client.destroy());
      client.pipe(upstream).pipe(client);
    });
    relay.on('error',fatal);
    relay.listen(socket,()=>send({state:'login'}));
    return;
  }
  disableLogin();
  persist();
  ready=true;
  if(relay)closeLogin();
  send({state:'ready'});
}
remote.init(options,connect,err=>{if(err)return fatal();persist();send({state:'ready'})});
process.on('message',async({id,job})=>{
  try{
    if(!ready)throw Error('session');
    send({id,data:await execute(job)});
  }catch(e){send({id,error:['missing','offline','volume'].includes(e.message)?e.message:'failed'})}
});
