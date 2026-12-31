import {DatabaseSync} from 'node:sqlite';

const day=86400000;
export function eventLog(file,now=Date.now){
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER, direction TEXT, content TEXT);
    CREATE INDEX IF NOT EXISTS expiry ON events(time);
    CREATE INDEX IF NOT EXISTS directions ON events(direction,seq);`);
  const add=db.prepare('INSERT INTO events(time,direction,content) VALUES(?,?,?)');
  const purge=db.prepare('DELETE FROM events WHERE time < ?');
  let pending=[],failure=false;
  function flush(){
    if(!pending.length)return;
    try{
      db.exec('BEGIN');
      for(const row of pending)add.run(...row);
      db.exec('COMMIT');
      pending=[];
      failure=false;
    }catch{
      if(!failure)console.error('Live-Log · Lokalen Speicher prüfen');
      failure=true;
      try{db.exec('ROLLBACK')}catch{}
      pending=pending.slice(-2000);
    }
  }
  function clean(){
    try{purge.run(now()-day)}catch{failure=true}
  }
  clean();
  const cleanup=setInterval(clean,60000),writer=setInterval(flush,1500);
  cleanup.unref();writer.unref();
  return {
    append({time=now(),direction,text,id,attr,value,type,sender,kind,name,attribute,unit}){
      // No raw protocol frames, webhook bodies, headers or configuration.
      pending.push([time,direction,JSON.stringify({text,id,attr,value,type,sender,kind,name,attribute,unit})]);
      if(pending.length>=250)flush();
    },
    page(params){
      flush();
      const direction=params.get('direction'),q=params.get('q')?.trim().slice(0,100);
      const before=Number(params.get('before'));
      const args=[now()-day];
      let where='time>=?';
      if(Number.isSafeInteger(before)&&before>0){where+=' AND seq<?';args.push(before)}
      if(direction){where+=' AND direction=?';args.push(direction)}
      if(q){
        where+=' AND instr(lower(content),lower(?))>0';
        args.push(q.replace(/^#(?=\d)/,''));
      }
      const rows=db.prepare('SELECT * FROM events WHERE '+where+' ORDER BY seq DESC LIMIT 201').all(...args);
      const events=rows.slice(0,200).map(({seq,time,direction,content})=>({seq,time,direction,...JSON.parse(content)}));
      return {events,more:rows.length>200,logError:failure};
    },
    close(){clearInterval(cleanup);clearInterval(writer);flush();db.close()}
  };
}
