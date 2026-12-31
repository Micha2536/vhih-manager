import dgram from 'node:dgram';
export function discover(alias,trace=()=>{}){
  const server=dgram.createSocket('udp4');
  server.on('error',e=>console.error('Discovery',e.code));
  server.on('message',(msg,peer)=>{
    if (msg.toString().toUpperCase()===alias.toUpperCase()){
      trace('homeeIn','UDP · Gerätesuche',peer.address);
      server.send(Buffer.from('initialized:'+alias+':'+alias+':homee'),peer.port,peer.address,
        err=>trace(err?'error':'homeeOut',err?'UDP · Antwort fehlgeschlagen':'UDP · Bridge gemeldet',peer.address));
    }
  });
  server.bind(15263);
}
