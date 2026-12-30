// Program slots never move. Retired device IDs stay reserved even after migration.
export function appendProgram(device,name,plan,legacyAid,enabled=true){
  const programs=device.programs??=[];
  const slot=programs.length;
  if(slot>=990)throw Error('Programmlimit erreicht.');
  const id=legacyAid??20000000+device.id*1000+10+slot;
  const program={id,name,enabled,plan};
  programs.push(program);
  if(device.expert&&enabled)device.expert.fields.push({id,name,read:id,write:id,type:304,unit:'',editable:1});
  return program;
}

export function migrateRobots(config){
  const devices=config.devices||[];
  const legacy=devices.filter(d=>d.module==='roborock'&&d.program);
  const parents=devices.filter(d=>d.module==='roborock'&&!d.program);
  for(const d of parents){
    if(d.robotVersion===2)continue;
    d.robotVersion=2;
    const plan=d.expert;
    if(!plan)continue;
    if(plan.profile===18)plan.profile=43;
    if(plan.image==='default'||plan.image==='nodeicon_doubleplug')plan.image='nodeicon_remote';
    const base=20000000+d.id*1000;
    for(const f of plan.fields){
      if([1,2,8].includes(f.id-base)){
        if(f.type===1)f.type=304;
        if(f.id===base+1&&f.name==='Reinigung')f.name='Start / Fortsetzen';
      }
    }
    for(const [offset,name] of [[8,'Stopp'],[9,'Pause']]){
      const id=base+offset;
      if(!plan.fields.some(f=>f.id===id))plan.fields.push({id,name,type:304,read:id,write:id,editable:1,unit:''});
    }
  }
  if(!legacy.length)return;
  const out=config.output||{};
  for(const d of legacy){
    const parent=parents.find(r=>r.id===d.program.parent&&r.source.key===d.source.key);
    if(!parent)throw Error('Roboter für Programm #'+d.id+' fehlt. Bitte Sicherung prüfen.');
    appendProgram(parent,d.name,d.program,20000000+d.id*1000+1,d.enabled);
    config.lastDeviceId=Math.max(config.lastDeviceId||0,d.id);
    if(out.ids?.includes(d.id))out.retiredRobots=[...(out.retiredRobots||[]),d.id];
    for(const key of ['ids','hihIds','write'])if(out[key])out[key]=out[key].filter(id=>id!==d.id);
  }
  config.devices=devices.filter(d=>!legacy.includes(d));
}
