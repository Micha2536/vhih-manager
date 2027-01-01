import ICAL from 'ical.js';
import {parentPort,workerData} from 'node:worker_threads';
import {instant} from './calendar-time.mjs';

export function expand(text,now){
  const cal=new ICAL.Component(ICAL.parse(text.replace(/^\uFEFF/,'').trim()));
  if(cal.name!=='vcalendar')throw Error('Kein iCalendar');
  const exceptions=new Map(),masters=[],out=[];
  for(const c of cal.getAllSubcomponents('vevent')){
    const uid=c.getFirstPropertyValue('uid');
    if(c.hasProperty('recurrence-id')){
      // A cancellation may identify only the original occurrence.
      if(c.getFirstPropertyValue('status')==='CANCELLED'&&!c.hasProperty('dtstart'))
        c.addPropertyWithValue('dtstart',c.getFirstPropertyValue('recurrence-id'));
      if(!exceptions.has(uid))exceptions.set(uid,[]);
      exceptions.get(uid).push(c);
    }else masters.push(c);
  }
  const until=now+400*86400000,since=now-33*86400000;
  function stamp(t,c,key){
    if(t.zone.tzid==='UTC'||t.zone.component)return t.toUnixTime()*1000;
    const zone=c.getFirstProperty(key)?.getParameter('tzid')||c.getFirstProperty('dtstart')?.getParameter('tzid');
    return instant(t.toString()+(t.isDate?'T00:00:00':''),t.isDate?undefined:zone);
  }
  const cancelled=c=>c.getFirstPropertyValue('status')==='CANCELLED';
  let iterations=0;
  for(const c of masters){
    if(cancelled(c))continue;
    const event=new ICAL.Event(c,{exceptions:exceptions.get(c.getFirstPropertyValue('uid'))||[]});
    const iter=event.iterator();
    for(let occurrence;(occurrence=iter.next());){
      if(++iterations>100000)throw Error('Zu viele Wiederholungen');
      if(occurrence.toUnixTime()*1000>until+86400000)break;
      const item=event.getOccurrenceDetails(occurrence),component=item.item.component;
      if(cancelled(component))continue;
      const start=stamp(item.startDate,component,'dtstart'),end=stamp(item.endDate,component,'dtend');
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)throw Error('Ungültiger Termin');
      if(start>until||end<since)continue;
      const field=key=>String(component.getFirstPropertyValue(key)??c.getFirstPropertyValue(key)??'').slice(0,2048);
      const categories=(component.hasProperty('categories')?component:c).getAllProperties('categories').flatMap(p=>p.getValues()).join(', ');
      out.push({start,end,allDay:item.startDate.isDate,title:field('summary'),location:field('location'),description:field('description'),categories});
      if(out.length>5000)throw Error('Zu viele Termine');
    }
  }
  return out.sort((a,b)=>a.start-b.start);
}
if(parentPort){
  try{parentPort.postMessage(expand(workerData.text,workerData.now))}
  catch{parentPort.postMessage(null)}
}
