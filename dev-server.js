'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const plugin=require('./plugin');
const prefix='/plugins/'+plugin.uid+'/',api='/api/plugins/'+plugin.uid;
async function start(port=11180) {
  process.env.MUWISH_DATA_DIR ||= path.join(os.tmpdir(),'muwish-dev');
  const {init}=plugin; // OneComme may call it without the plugin object.
  init({dir:__dirname,store:{get(){},set(){}}});
  const server=http.createServer(async(req,res)=>{
    const send=(code,type,data)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(data);};
    const json=(code,data)=>send(code,'application/json; charset=utf-8',JSON.stringify(data));
    try{
      const host=req.headers.host || '';
      if(!/^(localhost|127\.0\.0\.1):\d+$/.test(host))return send(400,'text/plain','localhost only');
      const u=new URL(req.url,'http://'+host);
      if(u.pathname===api){
        if(req.method!=='GET' && req.headers.origin && req.headers.origin!==u.origin)return send(403,'text/plain','origin');
        const type=(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if(req.method==='POST' && type!=='application/json')
          return json(415,{statusCode:415,code:'FST_ERR_CTP_INVALID_MEDIA_TYPE',error:'Unsupported Media Type',message:'Expected application/json'});
        const tooLarge=()=>json(413,{statusCode:413,code:'FST_ERR_CTP_BODY_TOO_LARGE',error:'Payload Too Large',message:'Request body is too large'});
        const limit=1024*1024;
        if(Number(req.headers['content-length'])>limit)return tooLarge();
        let size=0;
        const parts=[];
        for await(const chunk of req){
          size+=chunk.length;
          if(size>limit)return tooLarge();
          parts.push(chunk);
        }
        const result=await plugin.request({url:req.url,method:req.method,params:Object.fromEntries(u.searchParams),body:Buffer.concat(parts).toString()});
        return json(200,result);
      }
      if(u.pathname.startsWith('/plugins/') && req.url.includes('?'))
        return json(404,{message:'Route '+req.method+':'+req.url+' not found',error:'Not Found',statusCode:404});
      const name=decodeURIComponent(u.pathname.slice(prefix.length));
      if(!u.pathname.startsWith(prefix) || req.method!=='GET' || !/^(?:[\w-]+\.(?:js|json|html|css)|assets\/(?:[\w-]+\/)*[\w-]+\.(?:png|ogg|wav|mp4|webm|md))$/i.test(name))return send(404,'text/plain','404');
      const file=path.join(__dirname,name);
      if(!fs.existsSync(file))return send(404,'text/plain','404');
      const type={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',json:'application/json',css:'text/css',png:'image/png',wav:'audio/wav',ogg:'audio/ogg',mp4:'video/mp4',webm:'video/webm',md:'text/plain; charset=utf-8'};
      send(200,type[path.extname(name).slice(1)],fs.readFileSync(file));
    }catch{if(!res.headersSent)send(500,'text/plain','讀取失敗');}
  });
  const listen=p=>new Promise((resolve,reject)=>{
    const err=e=>{server.off('listening',ready);reject(e);},ready=()=>{server.off('error',err);resolve();};
    server.once('error',err);server.once('listening',ready);server.listen(p,'127.0.0.1');
  });
  try{await listen(port);}catch(e){
    if(e.code==='EADDRINUSE' && port!==0){try{await listen(0);}catch(f){await plugin.destroy();throw f;}}
    else{await plugin.destroy();throw e;}
  }
  const base='http://localhost:'+server.address().port;
  console.log(base+prefix+'control.html\n'+base+prefix+'overlay.html');
  return {server,base,async close(){await new Promise(resolve=>server.close(resolve));await plugin.destroy();}};
}
if(require.main===module)start().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={start};

