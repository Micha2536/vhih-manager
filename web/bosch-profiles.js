// The editor and server use the same rules, based only on published attributes.
export function boschType(p){
  if(p.service==='ValveTappet'&&p.key==='position')return 18;
  if(p.service==='ShutterContact'&&p.key==='value')return 14;
  return p.type;
}
export function matchingProfiles(types){
  const has=t=>types.includes(t);
  const choices=[];
  const add=(id,name)=>choices.push({id,name});
  if(has(6)){
    if(has(18)||!has(5))add(3006,'Heizkörperthermostat');
    if(has(5))add(3003,'Raumthermostat');
    if(has(5)&&!has(18))add(3006,'Heizkörperthermostat');
  }else if(has(14)){
    if(has(5))add(2003,'Kontakt mit Temperatur');
    add(2000,'Tür- und Fensterkontakt');
  }else if(has(1)){
    if(types.filter(t=>t===1).length>1)add(18,'Doppelschalter');
    if(has(3)||has(4)){
      add(13,'Messsteckdose');
      add(12,'Schalter mit Verbrauchsmessung');
    }
    if(has(2))add(15,'Dimmschalter');
    add(16,'Schalter');
    add(10,'Steckdose');
  }else if(has(15))add(2002,'Rollladen');
  else if(has(5)||has(7)){
    if(has(5)&&has(7))add(3001,'Temperatur und Luftfeuchte');
    if(has(5))add(3009,'Temperatursensor');
    if(has(7))add(3010,'Luftfeuchtesensor');
  }else if(has(3)||has(4))add(32,'Energiezähler');
  else add(0,'Ohne Profil');
  return choices;
}
