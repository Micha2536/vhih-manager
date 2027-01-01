// Civil dates use the same zone as the manager's weekly schedules.
const formats=new Map();
export function local(ms,zone='Europe/Berlin'){
  if(!formats.has(zone))formats.set(zone,new Intl.DateTimeFormat('sv-SE',{
    timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }));
  return formats.get(zone).format(ms).replace(' ','T');
}
export function instant(wall,zone='Europe/Berlin'){
  const nominal=Date.parse(wall+'Z');
  let ms=nominal;
  for(let i=0;i<3;i++){
    const diff=nominal-Date.parse(local(ms,zone)+'Z');
    if(!diff)break;
    ms+=diff;
  }
  return ms;
}
const day=86400000;
function shift(date,n){
  return new Date(Date.parse(date)+n*day).toISOString().slice(0,10);
}
export function filterEvents(feed,f){
  const fold=s=>String(s??'').normalize().toLocaleLowerCase('de');
  const q=fold(f.query);
  return feed.events.filter(e=>{
    const v=fold(e[f.field]);
    return f.match==='all'||(f.match==='exact'?v===q:f.match==='prefix'?v.startsWith(q):f.match==='exclude'?!v.includes(q):v.includes(q));
  });
}
export function calendarStep(s,trigger){
  if(trigger&&s.op==='day'&&[-1,0,1].includes(s.day)&&typeof s.at==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s.at))
    return {calendar:s.calendar,op:s.op,day:s.day,at:s.at};
  const valid=n=>Number.isInteger(n)&&n>=0&&n<=44640;
  if(trigger&&['start','end'].includes(s.op)&&valid(Math.abs(s.offset))&&Number.isInteger(s.offset))
    return {calendar:s.calendar,op:s.op,offset:s.offset};
  if(!trigger&&['today','tomorrow','yesterday','active','starts','ends'].includes(s.op)){
    const window=['starts','ends'].includes(s.op);
    if(!window||valid(s.window)&&s.window>0)return {calendar:s.calendar,op:s.op,negate:s.negate===true,...(window?{window:s.window}:{})};
  }
  throw Error('Kalenderzeit prüfen. Maximal 31 Tage Abstand.');
}
export function scheduleTimes(events,s){
  return events.map(e=>{
    const ms=s.op==='day'?instant(shift(local(e.start).slice(0,10),s.day)+'T'+s.at+':00'):e[s.op]+s.offset*60000;
    return {ms,title:e.title};
  }).sort((a,b)=>a.ms-b.ms);
}
export function condition(events,s,now){
  const date=shift(local(now).slice(0,10),({yesterday:-1,tomorrow:1})[s.op]||0);
  const a=instant(date+'T00:00:00'),b=instant(shift(date,1)+'T00:00:00');
  const yes=events.some(e=>{
    if(s.op==='active')return e.start<=now&&now<e.end;
    if(s.op==='starts'||s.op==='ends'){
      const ms=s.op==='starts'?e.start:e.end;
      return ms>=now&&ms<=now+s.window*60000;
    }
    return e.start<b&&Math.max(e.end,e.start+1)>a;
  });
  return s.negate?!yes:yes;
}
