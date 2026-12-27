// Editable examples. {topic} is expanded in the editor before validation.
const point=(code,name,type,path='',topic='{topic}',extra={})=>({code,name,type,path,topic,...extra});
const battery=point('battery','Batterie',8,'battery');
const climate=[point('temperature','Temperatur',5,'temperature'),point('humidity','Luftfeuchte',7,'humidity')];
const meter=[
  point('power','Leistung',267,'power'),point('energy','Energie',4,'energy','{topic}',{unit:'kWh'}),
  point('voltage','Spannung',195,'voltage'),point('current','Stromstärke',193,'current')
];
export const mqttTemplates=[
  {id:'climate',title:'Raumklima · JSON',base:'haus/zimmer/status',profile:3001,
    hint:'Eine Nachricht für beide Messwerte, z. B. {"temperature":21.5,"humidity":54}.',points:climate},
  {id:'zigbee-climate',title:'Zigbee2MQTT · Raumklima',base:'zigbee2mqtt/klima',profile:3001,
    hint:'Ersetze klima durch den Gerätenamen. Wähle Batterie ab, falls dein Sensor keinen Ladezustand sendet.',points:[...climate,battery]},
  {id:'zigbee-motion',title:'Zigbee2MQTT · Bewegung',base:'zigbee2mqtt/flur',profile:4011,
    hint:'Der JSON-Pfad occupancy erwartet true oder false. Batterie ist optional.',points:[point('motion','Bewegung',25,'occupancy'),battery]},
  {id:'zigbee-plug',title:'Zigbee2MQTT · Messsteckdose',base:'zigbee2mqtt/steckdose',profile:13,
    hint:'Schaltet über /set. Wähle nur die Messwerte aus, die deine Steckdose sendet.',
    points:[point('state','Steckdose',1,'state','{topic}',{command:'{topic}/set',on:'{"state":"ON"}',off:'{"state":"OFF"}'}),...meter]},
  {id:'energy',title:'Energiezähler · JSON',base:'haus/strom/status',profile:32,
    hint:'Leistung in W, Energie in kWh. Prüfe JSON-Pfade, Einheit und Faktor am Zähler.',points:meter},
  {id:'tasmota-energy',title:'Tasmota · Energie',base:'tele/steckdose/SENSOR',profile:32,
    hint:'Für SENSOR-Nachrichten mit ENERGY-Objekt. Passe das vollständige Statusthema an.',
    points:meter.map((p,i)=>({...p,path:'ENERGY.'+['Power','Total','Voltage','Current'][i]}))},
  {id:'switch',title:'Schalter · Ein Kanal',base:'haus/licht',profile:16,
    hint:'Status auf /status, Befehle auf /set. Ohne Rückmeldung startet die Anzeige mit dem letzten bestätigten Zustand, beim ersten Mal mit Aus.',
    points:[point('switch','Schalter',1,'','{topic}/status',{command:'{topic}/set'})]},
  {id:'dual',title:'Schalter · Zwei Kanäle',base:'haus/relais',profile:18,
    hint:'Zwei Schaltkanäle in einem Gerät mit getrennten Themen und Instanzen.',
    points:[1,2].map(n=>point('channel'+n,'Kanal '+n,1,'','{topic}/'+n+'/status',{command:'{topic}/'+n+'/set'}))}
];
