'use strict';
const fs=require('node:fs'),path=require('node:path');
const same=(a,b)=>path.relative(a,b)==='';
// The nearest folder called plugins, however deep an unpacked ZIP put this plugin inside it.
function pluginsFolder(dir){
  for(let at=path.resolve(dir);path.dirname(at)!==at;at=path.dirname(at))
    if(path.basename(path.dirname(at)).toLowerCase()==='plugins')return path.dirname(at);
  return null;
}
// Time of the last change to an event that has wishes, or 0.
function lastUsed(root){
  let latest=0;
  try{
    const index=JSON.parse(fs.readFileSync(path.join(root,'events.json'),'utf8'));
    for(const mode of ['live','test'])try{
      const file=path.join(root,index[mode],'manifest.json');
      if(JSON.parse(fs.readFileSync(file,'utf8')).wishes.length)latest=Math.max(latest,fs.statSync(file).mtimeMs);
    }catch{}
  }catch{}
  return latest;
}
// Event data belongs beside the plugins folder. Up to v0.6.5 it was two levels above the plugin, so a plugin
// unpacked one folder too deep kept its data inside plugins. Whichever was used last goes on being used.
function dataFolder(dir){
  if(process.env.MUWISH_DATA_DIR)return {root:path.resolve(process.env.MUWISH_DATA_DIR),others:[]};
  const plugins=pluginsFolder(dir),relative=path.resolve(dir,'..','..','muwish-data');
  if(!plugins)return {root:relative,others:[]};
  const places=[path.join(path.dirname(plugins),'muwish-data'),path.join(plugins,'muwish-data'),relative]
    .filter((p,i,all)=>all.findIndex(o=>same(o,p))===i).map(root=>({root,used:lastUsed(root)}));
  const best=places.reduce((a,b)=>b.used>a.used?b:a);
  return {root:best.root,others:places.filter(p=>p!==best && p.used).map(p=>p.root)};
}
// Other copies of this plugin that OneComme may load instead.
function copies(dir){
  const plugins=pluginsFolder(dir),found=[];
  function look(folder,depth){
    try{
      for(const entry of fs.readdirSync(folder,{withFileTypes:true}))if(entry.isDirectory() && entry.name!=='node_modules'){
        const at=path.join(folder,entry.name);
        try{if(!same(at,dir) && fs.readFileSync(path.join(at,'plugin.js'),'utf8').includes("uid:'com.tian.muwish'"))found.push(at);}catch{}
        if(depth)look(at,depth-1);
      }
    }catch{}
  }
  if(plugins)look(plugins,1);
  return found;
}
module.exports={dataFolder,copies};
