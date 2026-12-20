import net from 'node:net';
import {once} from 'node:events';
import Modbus from 'jsmodbus';
import {describe,poll} from './sources.mjs';

export function decodeRegister(bytes,point){
  const b=Buffer.from(bytes);
  if(point.swap&&b.length===4)b.writeUInt32BE(b.readUInt16BE(2)*65536+b.readUInt16BE(0));
  const read={u16:'readUInt16BE',i16:'readInt16BE',u32:'readUInt32BE',i32:'readInt32BE',float:'readFloatBE'}[point.format];
  const value=b[read](0)*point.factor;
  if(!Number.isFinite(value))throw Error('Kein Messwert');
  return Number(value.toPrecision(12));
}
export async function readBus({host,port,unit,points}){
  const socket=new net.Socket();
  const client=new Modbus.client.TCP(socket,unit,3000);
  socket.on('error',()=>socket.destroy());
  socket.setTimeout(4000,()=>socket.destroy(Error('Modbus Timeout')));
  try{
    socket.connect(port,host);
    await once(socket,'connect');
    const values=[];
    for(const p of points){
      const count=p.format.endsWith('16')?1:2;
      const method=p.bank==='holding'?'readHoldingRegisters':'readInputRegisters';
      const {response}=await client[method](p.address,count);
      const bytes=response.body.valuesAsBuffer;
      if(bytes.length!==count*2)throw Error('Unvollständiges Register');
      values.push(decodeRegister(bytes,p));
    }
    return values;
  }finally{socket.destroy()}
}
export default {
  id:'modbus',discover:devices=>devices.map(describe),
  start(ctx){
    const s=ctx.device.source;
    return poll(ctx,s.interval,async()=>{
      const values=await readBus(s);
      for(const [i,p] of s.points.entries()){
        if(!ctx.emit(p.type,values[i],p.instance))throw Error('Messbereich');
      }
      ctx.online(true);
    });
  }
};
