// Parameter 10 assigns a button to the built-in relay. Its binary switch
// reports can differ from the multilevel switch and from the programmable LED.
export function cancelRead(ctx){
  clearTimeout(ctx.relayRead?.timer);
  ctx.relayRead=null;
}

export function linkRelay(ctx,mode){
  cancelRead(ctx);
  ctx.relay=null;
  if(!Number.isInteger(mode)||mode<1||mode>6||!ctx.binaryEndpoints?.has(mode))return;
  const point=ctx.device.source.points.find(p=>p.type===1&&!p.led&&p.id.endpoint===mode&&[37,38].includes(p.id.commandClass));
  const dim=ctx.device.source.points.find(p=>p.type===2&&p.id.endpoint===mode);
  if(point)ctx.relay={endpoint:mode,instance:point.instance,dim:dim?.instance};
}

// Only project the binary state when the device configuration links the values.
export function followsRelay(ctx,led){
  const mode=ctx.indicators?.get(led)?.mode;
  return mode===5||mode===6||(led===ctx.relay?.endpoint&&(mode===1||mode===2));
}
export function syncDisplays(ctx){
  const relay=ctx.relay;
  if(relay?.state==null)return;
  if(relay.dim!=null&&ctx.multilevel?.get(relay.endpoint)===0)
    ctx.emit(2,relay.state*100,relay.dim);
  for(const [led,indicator] of ctx.indicators){
    const mode=indicator.mode;
    if(followsRelay(ctx,led))
      ctx.emit(1,mode===2||mode===6?1-relay.state:relay.state,indicator.instance);
  }
}

export function binaryReport(ctx,v,origin='Meldung'){
  const relay=ctx.relay;
  if(!relay||v.commandClass!==37||v.property!=='currentValue'||v.endpoint!==relay.endpoint)return;
  const value=v.valueRaw??v.value;
  if(![true,false,1,0,255].includes(value))return;
  cancelRead(ctx);
  ctx.trace?.('fromBackend','Heatit · Kanal '+relay.endpoint+' · CC 37 · '+origin+' · '+(value?'Ein':'Aus'));
  relay.state=Number(!!value);
  ctx.emit(1,relay.state,relay.instance);
  syncDisplays(ctx);
}

export function readRelay(ctx,session,endpoint){
  if(ctx.relay?.endpoint!==endpoint||!session?.poll)return;
  cancelRead(ctx);
  const pending=ctx.relayRead={};
  pending.timer=setTimeout(async()=>{
    const id={commandClass:37,endpoint,property:'currentValue'};
    ctx.trace?.('toBackend','Heatit · Kanal '+endpoint+' · CC 37 · Schaltzustand abfragen');
    try{
      const value=await session.poll(ctx.device.source.nodeId,id);
      // A newer scene or a live report supersedes this request.
      if(ctx.relayRead!==pending)return;
      binaryReport(ctx,{...id,value},'Abfrage');
    }catch{/* No inferred switch state on timeout or rejection. */}
    if(ctx.relayRead===pending){
      cancelRead(ctx);
      ctx.trace?.('error','Heatit · Kanal '+endpoint+' · CC 37 · keine gültige Antwort auf die Statusabfrage');
    }
  },400);
  pending.timer.unref();
}
