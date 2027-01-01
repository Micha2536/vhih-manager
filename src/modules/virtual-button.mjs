import {setTimeout as wait} from 'node:timers/promises';

// One physical gesture in the automation graph. HiH also gets a read-only
// press/release pair for Homeegrams which observe button states.
export default {
  id:'virtual_button',
  discover:devices=>devices.map(device=>({
    device,profile:43,image:'nodeicon_remote',
    attributes:[
      {name:'Drücken',type:304,max:1,writable:true},
      {name:'Tastenzustand',type:40,min:1,max:2,initial:2}
    ]
  })),
  async handleCommand(ctx){
    if(ctx.value!==1)return;
    // The device queue serializes presses, including the release.
    try{
      ctx.emit(304,1);
      ctx.emit(40,1);
      await wait(500);
    }finally{
      ctx.emit(304,0);
      ctx.emit(40,2);
    }
  }
};
