import {Worker} from 'node:worker_threads';
import {existsSync,statSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {read,atomic} from './storage.mjs';
import {filterEvents,condition,scheduleTimes,calendarStep} from './calendar-time.mjs';

const limit=2*1024*1024;
function requireValue(ok,msg='Bitte Kalendereingaben prüfen.'){
  if(!ok)throw Error(msg);
}
async function download(url){
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/calendar'}});
  if(!res.ok||Number(res.headers.get('content-length'))>limit)throw Error();
  let total=0;
  const chunks=[];
  for await(const part of res.body){
    if((total+=part.length)>limit)throw Error();
    chunks.push(part);
  }
  return Buffer.concat(chunks).toString('utf8');
}
function parse(text,now){
  // Bound expansion of untrusted recurrence rules independently of the bridge.
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./calendar-parser.mjs',import.meta.url),{
      workerData:{text,now},resourceLimits:{maxOldGenerationSizeMb:96}
    });
    const timer=setTimeout(()=>worker.terminate(),12000);
    worker.once('message',rows=>rows?resolve(rows):reject(Error()));
    worker.once('error',reject);
    worker.once('exit',()=>{clearTimeout(timer);reject(Error())});
  });
}
const load=file=>existsSync(file)?read(file):{revision:0,feeds:[],filters:[]};
export function calendarService(dir,now=Date.now){
  const file=dir+'/calendar.json';
  let state=load(file),busy=false;
  async function sync(feed){
    try{
      const text=feed.url?await download(feed.url):feed.text;
      const events=await parse(text,now());
      Object.assign(feed,{events,synced:now(),failed:false});
    }catch{feed.failed=true}
    feed.checked=now();
  }
  function view(){
    const flowsFile=dir+'/automations.json';
    const rules=existsSync(flowsFile)?read(flowsFile).rules:[];
    function uses(node,id){
      if(node.triggers?.some(t=>t.calendar===id)||node.conditions.some(c=>c.calendar===id))return true;
      return [...node.then,...node.otherwise].some(s=>s.conditions&&uses(s,id));
    }
    const sample=rows=>rows.filter(e=>e.end>=now()&&e.start<=now()+30*86400000)
      .slice(0,100).map(({title,start,end,allDay})=>({title,start,end,allDay}));
    return {revision:state.revision,feeds:state.feeds.map(({id,name,url,interval,synced,failed,events})=>({
      id,name,remote:!!url,interval,synced,failed,preview:sample(events)
    })),filters:state.filters.map(f=>({...f,
      rules:rules.filter(r=>uses(r,f.id)).map(({id,name})=>({id,name})),
      preview:sample(filterEvents(state.feeds.find(x=>x.id===f.feed),f))}))};
  }
  async function request(input={}){
    const {op,id,revision}=input;
    if(op==='list')return view();
    requireValue(!busy,'Kalender wird gerade aktualisiert. Bitte kurz warten.');
    requireValue(op==='auto'||revision===state.revision,'Kalender geändert. Bitte neu öffnen.');
    busy=true;
    try{
      const next={revision:state.revision,feeds:state.feeds.slice(),filters:state.filters.slice()};
      const {feeds,filters}=next;
      const i=feeds.findIndex(x=>x.id===id),j=filters.findIndex(x=>x.id===id);
      if(op==='auto'||op==='refresh'){
        const k=op==='auto'?feeds.findIndex(f=>now()-f.checked>=f.interval*60000):i;
        if(k<0){requireValue(op==='auto','Kalender fehlt.');return}
        feeds[k]={...feeds[k]};
        await sync(feeds[k]);
      }else if(op==='delete'){
        requireValue(i>=0||j>=0);
        requireValue(i<0||!filters.some(x=>x.feed===id),'Zuerst die Ereignisfilter dieses Kalenders entfernen.');
        if(i>=0)feeds.splice(i,1);
        else filters.splice(j,1);
      }else{
        const name=String(input.name||'').trim();
        requireValue(name&&name.length<=80,'Bitte einen Namen eingeben.');
        if(op==='feed'){
          requireValue(id?i>=0:feeds.length<12);
          const old=feeds[i],feed={id:id||randomUUID(),name,interval:input.interval};
          if(input.url){
            const url=String(input.url).trim().replace(/^webcal:/i,'https:');
            requireValue(URL.canParse(url)&&url.length<=4096,'Gültigen ICS-Link eingeben.');
            const u=new URL(url);
            requireValue(u.protocol==='https:'&&!u.username&&!u.password,'HTTPS-Link ohne Benutzername und Passwort verwenden.');
            feed.url=u.href;
          }else if(input.text){
            requireValue(typeof input.text==='string'&&Buffer.byteLength(input.text)<=limit,'ICS-Datei zu groß (maximal 2 MB).');
            feed.text=input.text;
          }else if(old){
            if(old.url)feed.url=old.url;else feed.text=old.text;
          }else throw Error('ICS-Link oder Datei fehlt.');
          if(!feed.url)feed.interval=1440;
          requireValue(Number.isInteger(feed.interval)&&feed.interval>=5&&feed.interval<=1440);
          await sync(feed);
          requireValue(!feed.failed,'Kalender konnte nicht geladen werden. ICS-Format, Zeitzone, Größe und direkten Link prüfen.');
          feeds[i<0?feeds.length:i]=feed;
        }else{
          requireValue(op==='filter'&&(id?j>=0:filters.length<100)&&feeds.some(f=>f.id===input.feed));
          const {field,match,feed}=input,query=String(input.query||'').trim();
          requireValue(['title','location','description','categories'].includes(field)&&['contains','exact','prefix','exclude','all'].includes(match));
          requireValue(match==='all'||query&&query.length<=200,'Bitte Suchkennung eingeben.');
          filters[j<0?filters.length:j]={id:id||randomUUID(),name,field,match,query,feed};
        }
      }
      if(!['auto','refresh'].includes(op))next.revision++;
      atomic(file,JSON.stringify(next));state=next;
      if(op!=='auto')return view();
    }finally{busy=false}
  }
  const update=()=>request({op:'auto'}).catch(()=>{});
  if(state.feeds.length)update();
  const timer=setInterval(update,30000);
  timer.unref();
  return {request,close:()=>clearInterval(timer)};
}

// The automation worker reads only atomically committed snapshots.
export function calendarIndex(file){
  let version,filters=new Map(),times=new Map();
  function refresh(){
    const info=statSync(file,{throwIfNoEntry:false});
    const stamp=info&&info.ino+'-'+info.mtimeMs;
    if(version===stamp)return;
    const state=load(file);
    const next=new Map();
    for(const f of state.filters){
      const feed=state.feeds.find(x=>x.id===f.feed);
      const events=filterEvents(feed,f);
      next.set(f.id,{events,id:f.id,name:f.name,feed:feed.name,allDay:events.length>0&&events.every(e=>e.allDay),until:feed.synced+400*86400000});
    }
    version=stamp;filters=next;times.clear();
  }
  function get(s){
    const f=filters.get(s.calendar);
    requireValue(f,'Kalenderfilter fehlt. Bitte ersetzen oder entfernen.');
    return f;
  }
  function next(s,now){
    const f=get(s),key=JSON.stringify(s);
    if(!times.has(key)){
      if(times.size>=256)times.clear();
      times.set(key,scheduleTimes(f.events,s));
    }
    return times.get(key).find(t=>t.ms>=now);
  }
  return {refresh,get,next,list:()=>[...filters.values()].map(({events,until,...f})=>f),
    check(s,now){
      const f=get(s);
      requireValue(now+32*86400000<f.until,'Kalenderdaten abgelaufen.');
      return condition(f.events,s,now);
    },
    preview(s,now){return next(calendarStep(s,true),now)||null}
  };
}
