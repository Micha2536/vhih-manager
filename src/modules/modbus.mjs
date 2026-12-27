import net from 'node:net';
import {once} from 'node:events';
import Modbus from 'jsmodbus';
import {describe,poll} from './sources.mjs';
import {words} from './modbus-profiles.mjs';

const readers={u16:'readUInt16BE',i16:'readInt16BE',u32:'readUInt32BE',i32:'readInt32BE',
  float:'readFloatBE',u64:'readBigUInt64BE',i64:'readBigInt64BE',f64:'readDoubleBE'};
const missing={i16:[-32768],u16:[65535],i32:[-2147483648],u32:[4294967295,0xfffffd],
  i64:[-(2n**63n)],u64:[2n**64n-1n]};
export function decodeRegister(bytes,point){
  const b=Buffer.from(bytes);
  if(b.length!==words(point.format)*2)throw Error('Unvollständiges Register');
  if(point.swap){
    for(let i=0;i+2<=b.length/2;i+=2){
      const j=b.length-i-2,first=b.readUInt16BE(i);
      b.writeUInt16BE(b.readUInt16BE(j),i);
      b.writeUInt16BE(first,j);
    }
  }
  const raw=b[readers[point.format]](0);
  if(point.sma&&missing[point.format]?.includes(raw))return null;
  if(typeof raw==='bigint'&&!Number.isSafeInteger(Number(raw)))throw Error('Zählerstand zu groß');
  const value=Number(raw)*point.factor+(point.offset??0);
  if(!Number.isFinite(value))throw Error('Kein Messwert');
  return Number.isInteger(value)?value:Number(value.toPrecision(15));
}
export async function readBus({host,port,unit,points}){
  const socket=new net.Socket();
  const client=new Modbus.client.TCP(socket,unit,3000);
  socket.on('error',()=>socket.destroy());
  socket.setTimeout(4000,()=>socket.destroy(Error('Modbus Timeout')));
  const deadline=setTimeout(()=>socket.destroy(Error('Modbus Timeout')),12000);
  try{
    socket.connect(port,host);
    await once(socket,'connect');
    const values=[];
    for(const p of points){
      if(socket.destroyed)break;
      try{
        const method=p.bank==='holding'?'readHoldingRegisters':'readInputRegisters';
        const {response}=await client[method](p.address,words(p.format));
        const v=decodeRegister(response.body.valuesAsBuffer,p);
        values.push(v<p.min||v>p.max?null:v);
      }catch{
        // Unsupported registers must not hide valid readings from this device.
        values.push(null);
      }
    }
    while(values.length<points.length)values.push(null);
    return values;
  }finally{clearTimeout(deadline);socket.destroy()}
}
export default {
  id:'modbus',discover:devices=>devices.map(describe),
  start(ctx){
    const s=ctx.device.source;
    return poll(ctx,s.interval,async()=>{
      const values=await readBus(s);
      const failed=[];
      values.forEach((v,i)=>{if(v==null)failed.push(i)});
      ctx.markStale(failed);
      for(const [i,p] of s.points.entries()){
        if(!failed.includes(i)&&!ctx.emit(p.type,values[i],p.instance))throw Error('Messbereich');
      }
      const names=failed.map(i=>s.points[i].name+' ('+s.points[i].address+')');
      ctx.online(failed.length<s.points.length,names.length?'Modbus · Keine aktuellen Werte für '+names.join(', '):null);
    });
  }
};
