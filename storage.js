'use strict';
const fs=require('node:fs'), path=require('node:path'), {randomUUID}=require('node:crypto');
const {crc32,writeZip,readZip}=require('./zip');
const {wishesCSV}=require('./csv');
const {migrateV1,migrateLayout}=require('./core');
const uuidPattern='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuid=new RegExp('^'+uuidPattern+'$','i');
const imageRef=new RegExp('^(cards|thumbs)/('+uuidPattern+')-v([1-9][0-9]{0,8})\\.png$');
const draftRef=new RegExp('^drafts/('+uuidPattern+')-r(0|[1-9][0-9]{0,8})\\.json$');
const mediaRef=new RegExp('^media/('+uuidPattern+')\\.png$');
const isId=id=>typeof id==='string' && uuid.test(id);
function bad(msg) {throw Object.assign(Error(msg),{code:400});}
function json(file) {return JSON.parse(fs.readFileSync(file,'utf8'));}
// Files that can be rebuilt or uploaded again skip the slow flush to disk.
function writeFile(file,data,sync=true) {
  const temp=file+'.'+randomUUID()+'.tmp';
  const fd=fs.openSync(temp,'wx');
  try {fs.writeFileSync(fd,data); if(sync)fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
  try {fs.renameSync(temp,file);} finally {fs.rmSync(temp,{force:true});}
}
function png(bytes,width,height) {
  if(bytes.length<45 || !bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) bad('需要 PNG 檔案');
  let pos=8, hasData=false, ended=false;
  while(pos+12<=bytes.length){
    const len=bytes.readUInt32BE(pos),end=pos+8+len;
    if(end+4>bytes.length || crc32(bytes.subarray(pos+4,end))!==bytes.readUInt32BE(end)) bad('PNG 校驗失敗');
    const kind=bytes.toString('ascii',pos+4,pos+8);
    if(pos===8 && (kind!=='IHDR' || len!==13 || bytes.readUInt32BE(pos+8)!==width || bytes.readUInt32BE(pos+12)!==height)) bad('PNG 像素尺寸不符');
    if(kind==='IDAT' && len) hasData=true;
    pos=end+4;
    if(kind==='IEND'){ended=len===0 && pos===bytes.length;break;}
  }
  if(!ended || !hasData) bad('PNG 資料不完整');
}
function validateState(s,folder) {
  if(![1,2].includes(s?.schemaVersion) || !isId(s.eventId) || !['test','live'].includes(s.mode) ||
    !Number.isSafeInteger(s.rev) || !Array.isArray(s.wishes) || !Array.isArray(s.cards) ||
    !s.receipts || !Array.isArray(s.slots) || !s.draftVersions || !s.theme) throw Error('活動格式錯誤');
  for(const w of s.wishes) if(!isId(w.wishId) || !isId(w.cardId) || !isId(w.draftId)) throw Error('投稿識別碼錯誤');
  if(s.schemaVersion===2 && s.wishes.some(w=>typeof w.hidden!=='boolean'))throw Error('投稿隱藏設定錯誤');
  for(const [id,r] of Object.entries(s.draftVersions)) {
    if(!isId(id) || !Number.isSafeInteger(r) || r<0) throw Error('草稿索引錯誤');
    const d=json(path.join(folder,'drafts',id+'-r'+r+'.json'));
    if(d.wishId!==id || d.draftRevision!==r || !Array.isArray(d.actions) || !Array.isArray(d.redo)) throw Error('草稿損毀');
    for(const a of [...d.actions,...d.redo]) if(a.kind==='image' && (!mediaRef.test(a.ref) || !fs.existsSync(path.join(folder,a.ref)))) throw Error('草稿附圖錯誤');
  }
  for(const c of s.cards) {
    if(!isId(c.cardId) || !isId(c.wishId) || !Number.isSafeInteger(c.contentVersion) || c.contentVersion<1) throw Error('卡片識別碼錯誤');
    for(const [key,dir] of [['originalRef','cards'],['thumbRef','thumbs']]) {
      const ref=c[key];
      if(!imageRef.test(ref) || ref!==dir+'/'+c.cardId+'-v'+c.contentVersion+'.png' || !fs.statSync(path.join(folder,ref)).isFile()) throw Error('卡片圖檔缺失');
    }
  }
  return s;
}
class Storage {
  constructor(root,id) {
    if(!isId(id)) throw Error('活動識別碼錯誤');
    this.dir=path.join(root,id);
    for(const name of ['drafts','cards','thumbs','media','checkpoints','exports','uploads','backups']) fs.mkdirSync(path.join(this.dir,name),{recursive:true});
  }
  load() {
    const s=this.readManifest();
    if(s.schemaVersion===2 && migrateLayout(s)){
      this.layoutUpgrade=true;
      // An outstanding stroke must replay at its original revision before the upgrade is saved.
      if(!this.journal().some(entry=>entry.rev>s.rev))this.save(s,null,true);
    }
    return s;
  }
  readManifest() {
    const file=path.join(this.dir,'manifest.json');
    for(const name of ['manifest.json','checkpoints/latest.json','checkpoints/previous.json']){
      try {
        const s=validateState(json(path.join(this.dir,name)),this.dir);
        if(name!=='manifest.json') {
          if(fs.existsSync(file)) fs.copyFileSync(file,path.join(this.dir,'checkpoints','damaged-'+randomUUID()+'.json'));
          writeFile(file,JSON.stringify(s)); this.recovered=true;
        }
        return s;
      } catch(e) {if(e.code!=='ENOENT') this.loadError=e;}
    }
    throw this.loadError || Error('找不到可用的活動檢查點');
  }
  save(s,draft,checkpoint) {
    if(this.layoutUpgrade){s.rev++;checkpoint=true;this.layoutUpgrade=false;}
    if(draft) {
      const body=JSON.stringify(draft), base=path.join(this.dir,'drafts',draft.wishId);
      writeFile(base+'-r'+draft.draftRevision+'.json',body);
      writeFile(base+'.json',body,false);
    }
    const file=path.join(this.dir,'manifest.json'),body=JSON.stringify(s);
    const previous=checkpoint && fs.existsSync(file)?fs.readFileSync(file):null;
    if(previous)writeFile(path.join(this.dir,'checkpoints/previous.json'),previous,false);
    writeFile(file,body);
    try{
      if(json(file).rev!==s.rev)throw Error('活動回讀失敗');
    }catch(e){
      if(previous)writeFile(file,previous);
      throw e;
    }
    // The manifest is already committed. A redundant checkpoint failure cannot roll it back.
    if(checkpoint) try {writeFile(path.join(this.dir,'checkpoints/latest.json'),body,false);} catch {this.checkpointWarning=true;}
  }
  appendStroke(entry) {
    const fd=fs.openSync(path.join(this.dir,'draft-journal.ndjson'),'a');
    try {fs.writeFileSync(fd,JSON.stringify(entry)+'\n');fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
  }
  journal() {
    const file=path.join(this.dir,'draft-journal.ndjson');
    if(!fs.existsSync(file))return [];
    const lines=fs.readFileSync(file,'utf8').split('\n');
    // A torn tail never represents an acknowledged stroke.
    lines.pop();
    return lines.filter(Boolean).map(line=>JSON.parse(line));
  }
  clearJournal() {writeFile(path.join(this.dir,'draft-journal.ndjson'),'',false);}
  draft(id,r) {return json(path.join(this.dir,'drafts',id+'-r'+r+'.json'));}
  chunk(b) {
    if(!isId(b.uploadId) || !Number.isInteger(b.index) || !Number.isInteger(b.total) || b.total<1 || b.total>16384 ||
      b.index<0 || b.index>=b.total || typeof b.data!=='string' || !b.data.length || b.data.length>262144 || b.data.length%4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(b.data)) bad('分段上傳格式錯誤');
    const dir=path.join(this.dir,'uploads',b.uploadId);
    fs.mkdirSync(dir,{recursive:true});
    const meta=path.join(dir,'meta.json');
    if(!fs.existsSync(meta)) writeFile(meta,JSON.stringify({total:b.total}),false);
    if(json(meta).total!==b.total) bad('分段總數不符');
    const file=path.join(dir,String(b.index)), bytes=Buffer.from(b.data,'base64');
    if(fs.existsSync(file)) {
      if(!fs.readFileSync(file).equals(bytes)) bad('分段內容衝突');
    } else writeFile(file,bytes,false);
  }
  *parts(id,max) {
    if(!isId(id)) bad('上傳識別碼錯誤');
    const dir=path.join(this.dir,'uploads',id);
    if(!fs.existsSync(path.join(dir,'meta.json'))) bad('查無上傳檔案');
    const {total}=json(path.join(dir,'meta.json'));
    let size=0;
    for(let i=0;i<total;i++) {
      const f=path.join(dir,String(i));
      if(!fs.existsSync(f)) bad('尚有分段未送達');
      size+=fs.statSync(f).size;
      if(size>max) bad('圖檔過大');
      yield fs.readFileSync(f);
    }
  }
  assemble(id,max=16*1024*1024) {return Buffer.concat([...this.parts(id,max)]);}
  uploadedBackup(id) {
    if(!isId(id))bad('缺少備份檔');
    const file=path.join(this.dir,'uploads',id,'restore.zip');
    const fd=fs.openSync(file,'w');
    try{for(const part of this.parts(id,3*1024**3))fs.writeFileSync(fd,part);fs.fsyncSync(fd);}
    finally{fs.closeSync(fd);}
    return file;
  }
  image(ref) {
    if(!imageRef.test(ref) && !mediaRef.test(ref)) bad('圖檔參照錯誤');
    return 'data:image/png;base64,'+fs.readFileSync(path.join(this.dir,ref)).toString('base64');
  }
  versionAvailable(id,version,original,thumb) {
    return [['cards',original],['thumbs',thumb]].every(([dir,upload])=>{
      const f=path.join(this.dir,dir,id+'-v'+version+'.png');
      return !fs.existsSync(f) || fs.readFileSync(f).equals(this.assemble(upload));
    });
  }
  savePNG(ref,uploadId,w,h) {
    if(!imageRef.test(ref) && !mediaRef.test(ref) && !new RegExp('^exports/'+uuidPattern+'\\.png$').test(ref)) bad('輸出路徑錯誤');
    const bytes=this.assemble(uploadId,ref.startsWith('exports/')?64*1024*1024:16*1024*1024);
    png(bytes,w,h);
    const file=path.join(this.dir,ref);
    if(fs.existsSync(file)){
      if(fs.readFileSync(file).equals(bytes))return;
      bad('檔案識別碼已使用');
    }
    writeFile(file,bytes);
    if(!fs.readFileSync(file).equals(bytes)) throw Error('圖檔回讀失敗');
  }
  backup(s,id) {
    const entries=[{name:'manifest.json',data:Buffer.from(JSON.stringify(s))},
      {name:'wishes.csv',data:Buffer.from(wishesCSV(s.wishes))},
      {name:'theme-snapshot/theme.json',data:Buffer.from(JSON.stringify(s.theme))},
      {name:'LICENSES.md',path:path.join(__dirname,'assets','LICENSES.md')}];
    for(const dir of ['drafts','cards','thumbs','media','exports']){
      for(const f of fs.readdirSync(path.join(this.dir,dir))){
        if(!f.endsWith('.json') && !f.endsWith('.png')) continue;
        entries.push({name:dir+'/'+f,path:path.join(this.dir,dir,f)});
      }
    }
    const dest=path.join(this.dir,'backups',id+'.zip'),temp=dest+'.'+randomUUID()+'.tmp';
    writeZip(temp,entries);
    fs.renameSync(temp,dest);
    return dest;
  }
  restore(file,newId,mode) {
    const next=new Storage(path.dirname(this.dir),newId);
    let state;
    const draftFile=new RegExp('^drafts/'+uuidPattern+'\\.json$'), exp=new RegExp('^exports/'+uuidPattern+'\\.png$');
    readZip(file,(name,bytes)=>{
      if(name==='manifest.json') {state=JSON.parse(bytes);return;}
      if(['wishes.csv','LICENSES.md','theme-snapshot/theme.json'].includes(name)) return;
      if(!imageRef.test(name) && !draftRef.test(name) && !mediaRef.test(name) && !draftFile.test(name) && !exp.test(name)) bad('備份含不支援的檔名');
      writeFile(path.join(next.dir,name),bytes);
    });
    validateState(state,next.dir);
    migrateV1(state);
    migrateLayout(state);
    state.eventId=newId; state.mode=mode; state.receipts={}; state.strokeReceipts={}; state.rev++;
    next.save(state,null,true);
    return next;
  }
}
module.exports={Storage,isId,imageRef,mediaRef,writeFile,bad,png};

