import test from 'node:test';
import assert from 'node:assert/strict';
import {templates} from '../src/modules/modbus-profiles.mjs';
import {normalize,describe} from '../src/modules/sources.mjs';
import {decodeRegister} from '../src/modules/modbus.mjs';
import {changeDevice,renameHue} from '../src/catalog.mjs';
import {combine} from '../src/modules/index.mjs';
import {discovery} from '../src/outputs/discovery.mjs';

const settings=t=>({...t,template:t.id,host:'192.168.1.25',port:502,interval:15});
const add=t=>changeDevice({},{action:'add',module:'modbus',name:t.title,source:settings(t)});
test('SHB · Vorlagen, Register, Instanzen, Einheiten und rein lesende Ausgabe',()=>{
  assert.deepEqual(templates.map(t=>t.points.length),[22,13,11,31,17]);
  for(const t of templates){
    const cfg=add(t);
    const row=combine(null,cfg,()=>{},{record(){}}).model.entries[0];
    const attrs=row.node.attributes;
    assert.equal(row.node.profile,t.profile);
    assert.equal(new Set(attrs.map(a=>a.type+':'+a.instance)).size,t.points.length);
    assert.equal(new Set(attrs.map(a=>a.id)).size,t.points.length);
    const mqtt=discovery(row,{},'test',true);
    assert.deepEqual(mqtt.commands,[]);
    for(const [i,a] of attrs.entries()){
      assert.equal(a.editable,0);
      assert.equal(a.unit,t.points[i].unit);
      assert.equal(mqtt.config.components['a'+a.id].unit_of_measurement,a.unit||undefined);
    }
  }
});
test('Profilwechsel, Ausdünnen, Hinzufügen und Neustart erhalten die übrigen IDs',()=>{
  const cfg=add(templates[0]);
  const d=structuredClone(cfg.devices[0]);
  const before=describe(d).attributes;
  d.source.profile=0;
  const [first,second]=d.source.points;
  d.source.points=[{...second,name:'Ladestrom',offset:-1},{...first,slot:undefined,type:222}];
  const next=changeDevice(cfg,{...d,action:'edit'}).devices[0];
  const {attributes,profile}=describe(JSON.parse(JSON.stringify(next)));
  assert.equal(profile,0);
  assert.equal(attributes[0].aid,before[1].aid);
  assert.equal(attributes[0].instance,before[1].instance);
  assert.ok(attributes[1].aid>before.at(-1).aid);
  assert.equal(attributes[0].offset,-1);
});
test('Grenzen, Mindestintervall und ungültige Zuordnungen',()=>{
  const s=settings(templates[2]);
  const p=s.points[0];
  for(const patch of [{interval:9},{profile:999},{points:[]},{points:Array(65).fill(p)},
    ...[{format:'u64',address:65533},{min:4,max:1},{offset:Infinity},{factor:0},{step:0},{code:'invalid'}].map(v=>({points:[{...p,...v}]}))]){
    assert.throws(()=>normalize('modbus',{...s,...patch}));
  }
});
test('64 Bit, vertauschte Wörter, Offset und SMA-Ausfallwerte',()=>{
  const read=(hex,format,options={})=>decodeRegister(Buffer.from(hex,'hex'),{format,factor:1,...options});
  assert.equal(read('0000000100000001','u64'),4294967297);
  assert.equal(read('0001000200030000','u64',{swap:true}),0x300020001);
  assert.equal(read('fffffffffffffffe','i64',{factor:2,offset:1}),-3);
  assert.equal(read('3ff8000000000000','f64'),1.5);
  assert.equal(read('00fffffd','u32',{sma:true}),null);
  assert.equal(read('80000000','i32',{sma:true}),null);
  assert.equal(read('ffffffff','u32'),4294967295);
  assert.throws(()=>read('ffffffffffffffff','u64'));
});
test('Hue-Anzeigename nur für das passende Gerät und ohne Änderung der Zuordnung',()=>{
  const row={id:100,rid:'lamp',kind:'light',name:'Test'};
  const snapshot={devices:[row]};
  assert.throws(()=>renameHue({},{...row,rid:'other'},snapshot));
  assert.equal(renameHue({},{...row,name:'Neu'},snapshot).hueNames[100].name,'Neu');
  assert.equal(row.name,'Test');
});
