import mdns from 'multicast-dns';
import {localIp} from '../../storage.mjs';
import {rpc} from './index.mjs';

const service='_shelly._tcp.local';

// Only offer private IPv4 senders that announce the Shelly service.
// Reading the channel list is a separate, user-initiated operation.
export function announcements(packet,peer){
  if(!localIp(peer.address))return [];
  const found=[];
  for(const record of [...(packet.answers||[]),...(packet.additionals||[])]){
    if(record.type!=='PTR'||record.ttl===0||record.name?.toLowerCase()!==service||
       typeof record.data!=='string'||!record.data.toLowerCase().endsWith('.'+service))continue;
    const name=record.data.slice(0,-service.length-1);
    if(name&&name.length<=100)found.push({ip:peer.address,name});
  }
  return found;
}
export function search(create=mdns,ms=3500){
  return new Promise((resolve,reject)=>{
    const devices=new Map();
    const browser=create({type:'udp4',reuseAddr:true});
    const timer=setTimeout(()=>finish(),ms);
    const retry=setTimeout(query,Math.floor(ms/2));
    let done=false;
    function finish(err){
      if(done)return;
      done=true;
      clearTimeout(timer);
      clearTimeout(retry);
      browser.destroy();
      if(err)reject(err);
      else resolve([...devices.values()].sort((a,b)=>a.name.localeCompare(b.name)));
    }
    function query(){browser.query(service,'PTR',err=>{if(err)finish(err)})}
    browser.on('error',finish);
    browser.on('response',(packet,peer)=>{
      for(const device of announcements(packet,peer)){
        if(devices.size<128)devices.set(device.ip,device);
      }
    });
    query();
  });
}

export async function inspect(ip,call=rpc){
  if(!localIp(ip))throw Error('IP');
  const [info,status]=await Promise.all([call({ip},'Shelly.GetDeviceInfo'),call({ip},'Shelly.GetStatus')]);
  if(typeof info.id!=='string'||!info.id||!Number.isInteger(info.gen)||info.gen<2)throw Error('Gerät');
  const channels=[];
  for(const [key,state] of Object.entries(status)){
    const match=/^switch:(\d+)$/.exec(key);
    if(!match||+match[1]>15||typeof state?.output!=='boolean')continue;
    const fields=[];
    if(Number.isFinite(state.apower))fields.push('pwr_in','pwr_out');
    if(Number.isFinite(state.aenergy?.total))fields.push('eng_in');
    if(Number.isFinite(state.ret_aenergy?.total))fields.push('eng_out');
    channels.push({channel:+match[1],on:state.output,fields});
  }
  return {ip,name:String(info.name||info.id).slice(0,60),model:String(info.model||'Shelly').slice(0,60),
    channels:channels.sort((a,b)=>a.channel-b.channel)};
}
