// Adapted from Tobias Graf's homeejs. See NOTICE and LICENSE.
import EventEmitter from 'node:events';
import http from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {WebSocketServer,WebSocket} from 'ws';
import {discover} from './discovery.mjs';
import Settings from './settings.mjs';
import {equal} from './storage.mjs';

// The local web app posts a SHA-512 Basic login, then opens a v2 socket.
const toolOrigin='http://homee-tool.de';

// The tool subtracts system node -1 from the count and reads these three
// attributes unconditionally. No Brain Cube telemetry exists on this bridge.
const toolSystem={
  id:-1,name:'vHiH%20Bridge',profile:0,protocol:0,state:1,
  attributes:[311,312,313].map(type=>({
    id:-type,node_id:-1,type,instance:0,editable:0,current_value:'–',unit:'%25',name:''
  }))
};

function toolAttribute(a){
  // Stored dimming units are already escaped, battery units are plain text.
  return a.unit==='%' ? {...a,unit:'%25'} : a;
}

function toolNode(node){
  return {...node,name:encodeURIComponent(node.name||''),attributes:node.attributes.map(toolAttribute)};
}

function toolEvent(data){
  if(data.node)return {...data,node:toolNode(data.node)};
  if(data.attribute)return {...data,attribute:toolAttribute(data.attribute)};
  return data;
}

// These optional labels describe the client, never its permissions.
function clientLabel(params){
  const homee=params.my_homeeid||params.homee_id;
  const app=params.device_app||params.app_id;
  return [
    /^[0-9a-f]{12}$/i.test(homee||'')?'homee-ID '+homee:'',
    /^[a-z0-9_.-]{1,32}$/i.test(app||'')?'App-ID '+app:''
  ].filter(Boolean).join(' · ');
}

export default class HomeeAPI extends EventEmitter {
  constructor(homeeID,{identity,creds}) {
    super();
    this.homeeID=homeeID;
    this.uid=identity.uid;
    this.AccessToken=identity.token;
    this.wss=new WebSocketServer({noServer:true,maxPayload:65536});
    const tickets=new Map();
    let connectionNumber=0;
    this.server=http.createServer((req,res)=>{
      const peer=req.socket.remoteAddress?.replace(/^::ffff:/,'');
      const action=req.url.split('?')[0]==='/access_token'?'Anmeldung':'HTTP-Anfrage';
      this.emit('traffic','homeeIn',action,peer);
      res.once('finish',()=>this.emit('traffic','homeeOut',action+' · HTTP '+res.statusCode,peer));
      if(req.method==='GET' && req.url==='/vhih-check'){
        this.emit('tool-login','Porttest erfolgreich (kein Login)');
        res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
        res.end('VHiH Hue Bridge · Port 7681 erreichbar. Dies prüft nur den direkten Zugriff, keine Anmeldung.');
        return;
      }
      if(req.url.split('?')[0]!=='/access_token'){
        res.writeHead(404);res.end();return;
      }
      const tool=req.headers.origin===toolOrigin;
      res.setHeader('Vary','Origin');
      res.setHeader('Cache-Control','no-store');
      if(tool)res.setHeader('Access-Control-Allow-Origin',toolOrigin);
      if(!tool && req.headers.origin)
        this.emit('tool-login',req.headers.origin==='https://homee-tool.de'?
          'HTTPS erkannt. Für lokale Anmeldung http://homee-tool.de/ öffnen.':
          'Browseranfrage mit anderer Herkunft. Lokale Tool-Adresse prüfen.');
      if(req.method==='OPTIONS'){
        if(!tool||req.headers['access-control-request-method']!=='POST'){
          res.writeHead(403);res.end();return;
        }
        res.setHeader('Access-Control-Allow-Methods','POST');
        res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
        if(req.headers['access-control-request-private-network']==='true')
          res.setHeader('Access-Control-Allow-Private-Network','true');
        this.emit('tool-login','Browser-Voranfrage erlaubt');
        res.writeHead(204);res.end();return;
      }
      if(req.method!=='POST'){res.writeHead(405);res.end();return;}
      const auth=req.headers.authorization||'';
      const plain=auth.startsWith('Basic ')?Buffer.from(auth.slice(6),'base64').toString():'';
      const hash=createHash('sha512').update(creds.homee).digest('hex');
      if(!equal(plain,'homee:'+creds.homee) && !equal(plain,'homee:'+hash)){
        if(tool)this.emit('tool-login','Anmeldung abgelehnt (401)');
        res.writeHead(401,{'WWW-Authenticate':'Basic realm="homee"'});res.end();return;
      }
      // Login tokens can be shared by multiple clients. Do not assign login
      // metadata to a later socket by IP alone.
      const ip=req.socket.remoteAddress?.replace(/^::ffff:/,'');
      let form='';
      req.on('data',chunk=>{if(form.length<=4096)form+=chunk.toString()});
      req.on('end',()=>{
        if(form.length>4096)return;
        const label=clientLabel(Object.fromEntries(new URLSearchParams(form)));
        if(label)this.emit('client-label',[ip,label].filter(Boolean).join(' · '));
      });
      // A browser only needs a one-use ticket, never the paired homee's token.
      let token=this.AccessToken;
      if(tool){
        this.emit('tool-login','Anmeldung erfolgreich');
        token=randomBytes(32).toString('hex');
        if(tickets.size>=32)tickets.delete(tickets.keys().next().value);
        tickets.set(token,Date.now()+60000);
      }
      res.writeHead(200,{'Content-Type':'application/x-www-form-urlencoded'});
      res.end('access_token='+token+'&user_id=1&device_id=1&expires='+(tool?60:31536000));
    });
    this.server.on('upgrade',(req,socket,head)=>{
      try {
        const url=new URL(req.url,'http://localhost');
        const token=url.searchParams.get('access_token')||'';
        const tool=req.headers.origin===toolOrigin;
        if(url.pathname!=='/connection')return socket.destroy();
        if(tool){
          if(!(tickets.get(token)>Date.now())){
            this.emit('tool-login','WebSocket abgelehnt. Bitte erneut anmelden.');
            return socket.destroy();
          }
          tickets.delete(token);
        }else if(!equal(token,this.AccessToken))return socket.destroy();
        this.wss.handleUpgrade(req,socket,head,ws=>{
          ws.isHomeeTool=tool;
          ws.peer=['WS-'+(++connectionNumber),socket.remoteAddress?.replace(/^::ffff:/,''),
            tool?'homee-tool.de':''].filter(Boolean).join(' · ');
          ws.clientLabel=clientLabel(Object.fromEntries(url.searchParams));
          ws.sender=()=>ws.clientLabel?ws.peer+' · Eigenangabe · '+ws.clientLabel:ws.peer;
          this.wss.emit('connection',ws,req);
        });
      } catch { socket.destroy(); }
    });
    this.wss.on('connection',ws=>{
      ws.on('error',()=>{});
      ws.on('message',message=>{
        try {this.onWSMessage(message.toString(),ws)}
        catch {this.emit('traffic','error','Unbekannte homee-Nachricht',ws.sender?.())}
      });
    });
  }
  start(){
    this.server.on('error',err=>{console.error('homee API',err.code);process.exit(1)});
    this.server.listen(7681,'0.0.0.0',()=>discover(this.homeeID,(...args)=>this.emit('traffic',...args)));
  }
  // The text unit carries the display string in data. Keep numeric values
  // intact for the API, and never modify the shared panel/MQTT model.
  hihAttribute(a){
    if(this.hihFields?.has(a.node_id)){
      // Bosch units are stored as plain text in the local model. Encode once
      // for both WebSocket clients, including single-attribute events.
      const unit=a.unit==='°C'||a.unit==='%'?encodeURIComponent(a.unit):a.unit;
      return {...a,unit,editable:a.editable===1?1:0,last_value:a.last_value??0};
    }
    if(a.type!==195||this.plans?.has(a.node_id))return a;
    const type=this.motionTypes?.get(a.node_id);
    if(type===3)return {...a,type,name:'Accuspannung',unit:'V'};
    if(type!==45)return a;
    const volts=a.current_value;
    const data=Number.isFinite(volts)&&volts>0?volts.toFixed(2).replace('.',',')+' V':'–';
    return {...a,type,name:'Accuspannung',unit:'text',data};
  }
  hihNode(node){
    const plan=this.plans?.get(node.id);
    if(plan){
      const virtual=plan.inventory(node);
      return {...virtual,attributes:virtual.attributes.map(a=>this.hihAttribute(a))};
    }
    const fields=this.hihFields?.get(node.id);
    if(fields)return {...node,attributes:node.attributes.filter(a=>fields.has(a.id)).map(a=>this.hihAttribute(a))};
    return this.motionTypes?.has(node.id)
      ?{...node,attributes:node.attributes.map(a=>this.hihAttribute(a))}:node;
  }
  send(event) {
    if(typeof event==='string')event=JSON.parse(event);
    const plan=this.plans?.get(event.attribute?.node_id);
    if(plan){
      for(const a of plan.events(event.attribute))this.broadcast({...event,attribute:this.hihAttribute(a)});
      return;
    }
    const fields=this.hihFields?.get(event.attribute?.node_id);
    if(fields&&!fields.has(event.attribute.id))return;
    const value=event.attribute?{...event,attribute:this.hihAttribute(event.attribute)}:
      event.node?{...event,node:this.hihNode(event.node)}:event;
    this.broadcast(value);
  }
  broadcast(value){
    const data=JSON.stringify(value);
    let toolData;
    for(const ws of this.wss.clients){
      if(ws.readyState!==WebSocket.OPEN)continue;
      if(ws.isHomeeTool)toolData??=JSON.stringify(toolEvent(value));
      const a=value.attribute;
      this.reply(ws,ws.isHomeeTool?toolData:data,a?'Attribut':'Gerät',
        a?.node_id??value.node?.id,a?.id,a?a.current_value:value.node?.state,a?.type);
    }
  }
  reply(ws,payload,label,...details){
    // Only log allowlisted metadata. Pairing and settings contain credentials.
    ws.send(payload);
    this.emit('traffic','homeeOut',label,ws.sender?.(),...details);
  }
  setNodes(nodes,motionTypes=new Map(),hihFields=new Map(),plans=new Map()) {
    this.plans=plans;
    this.hihFields=hihFields;
    this.motionTypes=motionTypes;
    this.nodes = nodes;
  }

  nodesFor(ws){
    const nodes=this.nodes.map(node=>this.hihNode(node));
    return ws.isHomeeTool ? [toolSystem,...nodes.map(toolNode)] : nodes;
  }

  sendInventory(ws,query,payload){
    const nodes=(payload.all||payload).nodes;
    ws.send(JSON.stringify(payload),err=>{
      if(!err)this.emit('inventory-sent',query,nodes,ws.sender?.());
      else this.emit('traffic','error','Bestand konnte nicht gesendet werden',ws.sender?.());
    });
  }

  onWSMessage( message, ws) {

    const parsed = parse(message);
    const verb=['get','put','post','delete','ping'].includes(parsed.method)?parsed.method.toUpperCase():'Anfrage';
    const resource=['attributes','settings','all','plans','nodes','devices'].includes(parsed.target)?parsed.target:'';
    if(parsed.method!=='put'||parsed.target!=='attributes'||(!parsed.commands.attributes&&!parsed.parameters.ids))
      this.emit('traffic','homeeIn',[verb,resource].filter(Boolean).join(' '),ws.sender?.(),Number(parsed.commands.nodes)||undefined);

    if ( parsed.method === 'ping') {
      this.reply(ws,'pong','PONG');
    }
    if ( iequals(parsed.method, 'get') ) {
      if (iequals( parsed.target, 'nodes')) {
        if ( parsed.commands['nodes'] == 0 ) {
          this.emit('GET:nodes', []);
          this.sendInventory(ws,'GET:Nodes',{nodes:this.nodesFor(ws)});
        } else {
          const node=this.nodesFor(ws).find(n=>n.id===Number(parsed.commands.nodes));
          if(node) this.reply(ws,JSON.stringify({node}),'GET nodes',node.id);
        }
      }
      if(parsed.target==='plans')this.reply(ws,JSON.stringify({plans:[]}),'GET plans');
      if ( parsed.target === 'all') {
        this.emit('GET:all', []);
        this.sendInventory(ws,'GET:all',{'all':
        {
          'nodes': this.nodesFor(ws),
          'users': [
            {
              'id': 1,
              'username': 'homee',
              'forename': 'homee',
              'surname': 'homee',
              'image': '',
              'role': 2,
              'type': 1,
              'email': '',
              'phone': '',
              'added': '27. Jan 2016 13:37:00 (1453898220)',
              'homee_name': '🏠',
              'homee_image': 'profileicon_5_1',
              'access': 1,
              'cube_push_notifications': 1,
              'cube_email_notifications': 0,
              'cube_sms_notifications': 0,
              'node_push_notifications': 1,
              'node_email_notifications': 0,
              'node_sms_notifications': 0,
              'warning_push_notifications': 1,
              'warning_email_notifications': 0,
              'warning_sms_notifications': 0,
              'update_push_notifications': 1,
              'update_email_notifications': 0,
              'update_sms_notifications': 0,
              'api_push_notifications': 0,
              'api_email_notifications': 0,
              'api_sms_notifications': 0}],
          'groups': [],
          'relationships': [],
          'homeegrams': [],
          'settings': new Settings(this.homeeID,this.uid),
          'plans': [],
        },
        });
      }
      if ( parsed.target === 'settings') {
        this.emit('GET:settings', []);
        this.reply(ws,JSON.stringify( {'settings':
          new Settings(this.homeeID,this.uid),
        } ),'GET settings');
      }
    }
    if ( parsed.method === 'put' ) {
      if ( parsed.target === 'attributes') {
        if ( parsed.commands['attributes'] === 0) {
          (parsed.parameters['ids'] || '').split(',').forEach((id) => {
            if (id !== '') {
              this.emit('PUT:attributes',
                  id,
                  parsed.commands['nodes'],
                  parsed.parameters['target_value'],
                  parsed,ws.sender?.());
            }
          });
        } else {
          this.emit('PUT:attributes',
              parsed.commands['attributes'],
              parsed.commands['nodes'],
              parsed.parameters['target_value'],
              parsed,ws.sender?.());
        }
      }
    }
    if ( parsed.method === 'post' && !ws.isHomeeTool ) {
      if ( parsed.target === 'nodes') {
        const label=clientLabel(parsed.parameters);
        if(label && ws.sender && label!==ws.clientLabel){
          ws.clientLabel=label;
          this.emit('client-identified',ws.sender());
        }
        const protocol = parsed.parameters['protocol'];
        const check = parsed.parameters['compatibility_check'];
        const version = parsed.parameters['my_version'];
        const startPairing = parsed.parameters['start_pairing'];
        if ( protocol === '21') {
          if ( check === '1') {
            // just echo back what homee wants to hear

            const payload = {
        compatibility_check: {
          compatible: true,
          account: true,
          external_homee_status: "none",
          your_version: true,
          my_version: version.replace(/ /g, '+'),
          my_homeeID: String(this.homeeID),
        },
      };

            this.reply(ws,JSON.stringify(payload),'Kompatibilitätsprüfung');
          }
          if ( startPairing === '1') {
            // just echo back what homee wants to hear
            this.reply(ws,'{' +
              '    "pairing":{' +
              '        "access_token": "' + this.AccessToken + '",' +
              '        "expires": 31536000,' +
              '        "userID": 1,' +
              '        "deviceID": 1' +
              '    }' +
              '}','Kopplung');
          }
        }
      }
    }
    if ( parsed.method === 'delete' ) {
      if ( parsed.target === 'devices') {
        this.reply(ws,'{\n' +
          '    "warning": {\n' +
          '        "code": 600,\n' +
          '        "description": "Your device got removed.",\n' +
          '        "message": "You have been logged out.",\n' +
          '        "data": {}\n' +
          '    }\n' +
          '}','Abmeldung');
          ws.close(4444, 'DEVICE_DISCONNECT');
      }
    }
  }

}
function iequals(a, b) {
  return typeof a === 'string' && typeof b === 'string'
        ? a.localeCompare(b, undefined, {sensitivity: 'accent'}) === 0
        : a === b;
}

function parse(message) {
  // "put:nodes/1/attributes/1?target_value=1"
  if ( message.indexOf(':') === -1 ) {
    // special commands
    if ( iequals(message, 'ping')) {
      return {method: 'ping', commands: '', target: '', parameters: {}};
    }
  }
  let [method, a] = message.split(':');
  method = method.toLowerCase();
  const [commands, parameters] = a.split('?');
  let c;
  const cmds = {};
  let targetCmd;
  for ( const t of commands.split('/')) {
    if ( isNaN(t) ) {
      c = t.toLowerCase();
      continue;
    }
    cmds[c] = t;
    targetCmd = c.toLowerCase();
    c = '';
  }
  if ( c !== '') {
    targetCmd = c;
    cmds[c.toLowerCase()] = 0;
  }
  if ( !targetCmd ) {
    // in case there are no parameter or anything (like get:nodes)
    targetCmd = commands.toLowerCase();
    cmds[commands.toLowerCase()] = 0;
  }
  const searchParams = new URLSearchParams(parameters);

  const paras = {};
  searchParams.forEach(function(value, key) {
    paras[key.toLowerCase()] = value;
  });
  return {method: method, commands: cmds, target: targetCmd, parameters: paras};
}
