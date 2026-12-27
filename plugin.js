'use strict';
const {Engine}=require('./engine');
let engine;
module.exports={
  name:'MuWish',uid:'com.tian.muwish',version:'0.6.5-alpha',author:'Tian',
  url:'http://localhost:11180/plugins/com.tian.muwish/control.html',permissions:[],defaultState:{},
  init(context,initialData){if(engine)engine.close();engine=new Engine(context,this.version);},
  async destroy(){const previous=engine;engine=null;if(previous)await previous.close();},
  async request(req){return engine?engine.handle(req):{code:503,response:{error:'活動尚未載入'}};}
};

