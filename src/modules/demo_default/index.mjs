// Adapted from the hihmodul demo contract. No automatic changes to the light.
export default {
  id:'demo_default',
  discover(devices){
    return devices.map(device=>({
      profile:1004, device,
      attributes:[
        {name:'Ein/Aus',type:1,max:1,writable:true},
        {name:'Helligkeit',type:2,max:100,initial:50,unit:'%25',writable:true}
      ]
    }));
  },
  async handleCommand({attribute,value,emit}){
    if(attribute.type===2)emit(1,1);
    emit(attribute.type,value);
  }
};
