import net from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {generateKeyPairSync,createPublicKey,diffieHellman,createCipheriv,createDecipheriv,createHash,createHmac,randomUUID} from 'node:crypto';
import path from 'node:path';
import {dir,atomic,read,localIp} from '../storage.mjs';

// VELUX ACTIVE Netcom interoperability. See NOTICE for the protocol reference.
export class VeluxError extends Error {}
const encode=b=>b.toString('base64').replaceAll('+','-').replaceAll('/','_');
const hash=b=>createHash('sha512').update(b).digest();
function check(ok){
  if(!ok)throw new VeluxError('Ungültige Kopplungsantwort. Gateway und Tastendruck prüfen.');
}
function frame(type,data=Buffer.alloc(0)){
  const header=Buffer.alloc(4);
  header.writeUInt16LE(type);
  header.writeUInt16LE(data.length,2);
  return Buffer.concat([header,data]);
}
function iv(index){
  const b=Buffer.alloc(12);
  b.writeUInt32BE(index,8);
  return b;
}
export async function handshake(socket){
  const input=socket[Symbol.asyncIterator]();
  let buffer=Buffer.alloc(0);
  async function take(n){
    while(buffer.length<n){
      const chunk=await input.next();
      check(!chunk.done);
      buffer=Buffer.concat([buffer,chunk.value]);
    }
    const result=buffer.subarray(0,n);
    buffer=buffer.subarray(n);
    return result;
  }
  async function receive(...types){
    const header=await take(4);
    check(types.includes(header.readUInt16LE()));
    return take(header.readUInt16LE(2));
  }
  socket.write(frame(0));
  check((await receive(1)).length===0);
  const local=generateKeyPairSync('x25519');
  const pub=local.publicKey.export({format:'jwk'});
  socket.write(frame(0x201,Buffer.concat([Buffer.of(1),Buffer.from(pub.x,'base64url')])));
  let peer=await receive(0x202);
  if(peer.length===33&&peer[0]<=1)peer=peer.subarray(1);
  check(peer.length===32);
  const publicKey=createPublicKey({format:'jwk',key:{...pub,x:peer.toString('base64url')}});
  const key=hash(diffieHellman({publicKey,privateKey:local.privateKey})).subarray(0,32);
  let tx=0,rx=0;
  function send(type,data){
    const cipher=createCipheriv('chacha20-poly1305',key,iv(tx++),{authTagLength:16});
    socket.write(frame(0x200,Buffer.concat([cipher.update(frame(type,data)),cipher.final(),cipher.getAuthTag()])));
  }
  async function exchange(type,data){
    send(type,data);
    let response=Buffer.alloc(0);
    do{
      const payload=await receive(0x200,0x203);
      check(payload.length>16&&rx<64);
      const decipher=createDecipheriv('chacha20-poly1305',key,iv(rx++),{authTagLength:16});
      decipher.setAuthTag(payload.subarray(-16));
      response=Buffer.concat([response,decipher.update(payload.subarray(0,-16)),decipher.final()]);
    }while(response.length<4||response.length<4+response.readUInt16LE(2));
    check(response.readUInt16LE()===type+1&&response.readUInt16LE(2)===response.length-4);
    return response.subarray(4);
  }
  const id=Buffer.from(randomUUID().replaceAll('-',''),'hex');
  const answer=await exchange(0x20e,Buffer.concat([Buffer.of(0),id]));
  if(answer[0]===3)throw new VeluxError('Das Gateway meldet einen vollen Schlüsselspeicher.');
  check(answer.length===33&&answer[0]===0);
  const secret=answer.subarray(1);
  const challenge=await exchange(0x20a,Buffer.of(0));
  check(challenge.length===16);
  const proof=hash(Buffer.concat([id,secret,challenge]));
  const accepted=await exchange(0x20c,Buffer.concat([id,proof]));
  check(accepted[0]===0);
  send(8);
  return {id:encode(id),secret:encode(secret)};
}
export async function pairLocal(ip){
  if(!localIp(ip))throw new VeluxError('Lokale IPv4-Adresse des VELUX-Gateways eingeben.');
  for(let i=0;i<4;i++){
    const socket=net.createConnection({host:ip,port:25050,family:4});
    socket.setTimeout(1500,()=>socket.destroy(Error('Timeout')));
    try{await once(socket,'connect')}
    catch{
      socket.destroy();
      if(i===3)throw new VeluxError('Gateway auf TCP 25050 nicht erreichbar. IP, LED und Tastendruck prüfen.');
      await delay(500);
      continue;
    }
    const timer=setTimeout(()=>socket.destroy(Error('Timeout')),6000);
    try{
      socket.setTimeout(0);
      const result=await handshake(socket);
      socket.end();
      return result;
    }finally{clearTimeout(timer);socket.destroySoon()}
  }
}
export function windowStore(folder=dir){
  const file=path.join(folder,'velux-windows.json');
  function load(){
    try{
      const items=read(file);
      if(Array.isArray(items))return items;
    }catch(e){if(e.code==='ENOENT')return []}
    throw new VeluxError('data/velux-windows.json prüfen.');
  }
  function find(home,bridge){return load().find(k=>k.home===home&&k.bridge===bridge)}
  function save(home,bridge,credentials){
    const keep=load().filter(k=>k.home!==home||k.bridge!==bridge);
    atomic(file,JSON.stringify([...keep,{...credentials,home,bridge}],null,2));
  }
  return {find,save};
}
export function signer(){
  let last=0,nonce=0;
  return (pair,id,bridge,target_position)=>{
    const now=Math.floor(Date.now()/1000);
    nonce=now>last?0:nonce+1;
    last=Math.max(last,now);
    const secret=Buffer.from(pair.secret,'base64url');
    check(secret.length===32&&pair.id);
    const message='target_position'+target_position+last+nonce+id;
    const digest=createHmac('sha512',secret).update(message).digest();
    return {id,bridge,target_position,nonce,timestamp:last,sign_key_id:pair.id,hash_target_position:encode(digest)};
  };
}
