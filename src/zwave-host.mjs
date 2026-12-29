import fs from 'node:fs';
import path from 'node:path';
import {dir,localIp} from './storage.mjs';

export function waveHost(folder=dir){
  const read=name=>{
    const f=path.join(folder,'zwave-'+name);
    try{return fs.lstatSync(f).isFile()?fs.readFileSync(f,'utf8').trim():''}catch{return ''}
  };
  function status(){
    const host=read('address');
    if(!localIp(host))return null;
    const stick=read('prepared');
    return {host,prepared:/^\/dev\/serial\/by-id\/[A-Za-z0-9._:+-]+$/.test(stick),requested:!!read('request')};
  }
  function install(){
    if(!status()?.prepared)throw Error('Bitte den Host zuerst mit bash install.sh --zwave vorbereiten.');
    if(Date.now()-Number(read('request'))<120000)throw Error('Installation bereits angefordert. Bitte zwei Minuten warten.');
    const {O_WRONLY,O_CREAT,O_NOFOLLOW,O_NONBLOCK}=fs.constants;
    const fd=fs.openSync(path.join(folder,'zwave-request'),O_WRONLY|O_CREAT|O_NOFOLLOW|O_NONBLOCK,0o600);
    try{
      const info=fs.fstatSync(fd);
      if(!info.isFile()||info.nlink!==1)throw Error('Anforderungsdatei prüfen.');
      fs.ftruncateSync(fd);
      fs.writeFileSync(fd,String(Date.now()));
    }finally{fs.closeSync(fd)}
    return status();
  }
  return {status,install};
}
