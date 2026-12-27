'use strict';
const {Engine}=require('./engine'),{protocol}=require('./api');
const version='0.6.6-alpha';
let engine,failure='';
// The host may call these without the plugin object, so they must not use this.
module.exports={
  name:'MuWish',uid:'com.tian.muwish',version,author:'Tian',
  url:'http://localhost:11180/plugins/com.tian.muwish/control.html',permissions:[],defaultState:{},
  init(context,initialData){
    if(engine)engine.close();
    engine=null;failure='';
    // The pages show why the plugin did not start.
    try{engine=new Engine(context,version);}catch(e){failure=e.message;console.error('MuWish',e);}
  },
  async destroy(){const previous=engine;engine=null;if(previous)await previous.close();},
  async request(req){
    return engine?engine.handle(req):{code:503,response:{error:failure?'插件啟動失敗：'+failure:'活動尚未載入',protocol,version}};
  }
};
