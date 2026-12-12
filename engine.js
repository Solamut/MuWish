'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const Core=require('./core'),{Storage,isId,imageRef,mediaRef,writeFile}=require('./storage'),{parseCSV}=require('./csv');
const {check,need}=Core, ringLimit=64;
const strokeReceiptLimit=500;
function recordStroke(state,cmdId,receipt){
  state.strokeReceipts[cmdId]=receipt;
  const ids=Object.keys(state.strokeReceipts);
  for(let i=0;i<ids.length-strokeReceiptLimit;i++)delete state.strokeReceipts[ids[i]];
}
function upgradeReceipts(state){
  if(state.strokeReceipts)return;
  state.strokeReceipts={};
  // Earlier versions used the same response for strokes and other draft edits.
  // Retain a larger window for those ambiguous entries, and all other commands.
  const draftIds=Object.keys(state.receipts).filter(id=>Number.isSafeInteger(state.receipts[id].draftRevision));
  for(const id of draftIds.slice(0,Math.max(0,draftIds.length-4096)))delete state.receipts[id];
}
const privateChanges=new Set(['setHidden','deleteWishes','restoreWishes','pausePublic','resumePublic','deleteCard','undoLastCard','clear','undo','cancelRetrieve']);
function diff(before,after) {
  const patch={};
  for(const key of Object.keys(after)){
    if(key==='rev')continue;
    if(JSON.stringify(before[key])!==JSON.stringify(after[key]))patch[key]=after[key];
  }
  return patch;
}
class Engine {
  constructor({dir,store}) {
    this.root=path.resolve(process.env.MUWISH_DATA_DIR || path.resolve(dir,'..','..','muwish-data'));
    const rel=path.relative(dir,this.root);
    if(!rel || (!rel.startsWith('..'+path.sep) && rel!=='..' && !path.isAbsolute(rel))) throw Error('活動資料夾必須位於插件目錄之外');
    fs.mkdirSync(this.root,{recursive:true});
    this.store=store;this.events=new Map();this.writer=null;this.queue=Promise.resolve();
    this.indexPath=path.join(this.root,'events.json');
    this.index=fs.existsSync(this.indexPath)?JSON.parse(fs.readFileSync(this.indexPath,'utf8')):{};
    this.event('live');
    this.timer=setInterval(()=>this.enqueue(()=>{
      for(const ev of this.events.values()){
        if(ev.flushAt && Date.now()>=ev.flushAt)this.flush(ev);
        if(ev.s.animation)this.advance(ev);
      }
    }).catch(e=>{this.warning=e.message;}),100);
    this.timer.unref();
  }
  enqueue(fn) {
    const job=this.queue.then(fn);
    this.queue=job.catch(()=>{});return job;
  }
  close(){
    clearInterval(this.timer);
    return this.enqueue(()=>{for(const ev of this.events.values())this.flush(ev);});
  }
  flush(ev) {
    if(!ev.flushAt)return;
    ev.disk.save(ev.s,this.draft(ev),false);
    ev.disk.clearJournal();ev.flushAt=0;
  }
  point(mode,box) {
    const index={...this.index,[mode]:box.s.eventId};
    writeFile(this.indexPath,JSON.stringify(index));this.index=index;this.events.set(mode,box);
    try{this.store?.set('event_'+mode,box.s.eventId);}catch{this.warning='宿主指標未更新，活動索引已寫入';}
  }
  event(mode){
    check(['live','test'].includes(mode),'活動模式錯誤');
    if(this.events.has(mode)) return this.events.get(mode);
    const existing=this.index[mode] || this.store?.get('event_'+mode);
    const disk=new Storage(this.root,existing || randomUUID());
    const s=existing?disk.load():Core.fresh(mode,path.basename(disk.dir));
    upgradeReceipts(s);
    if(s.mode!==mode || s.eventId!==path.basename(disk.dir))throw Error('活動索引不符');
    if(!existing)disk.save(s,null,true);
    const ev={disk,s,ring:[],draftCache:null};
    for(const entry of disk.journal()){
      if(entry.rev<=s.rev)continue;
      if(entry.rev!==s.rev+1 || entry.b.op!=='strokes' || !isId(entry.b.cmdId))throw Error('草稿日誌版本不連續');
      const changes=Core.apply(s,entry.b,structuredClone(this.draft(ev)),entry.now);
      s.rev=entry.rev;recordStroke(s,entry.b.cmdId,{...changes.result,rev:s.rev});
      ev.draftCache=changes.draft;ev.flushAt=1;
    }
    if(s.schemaVersion===1){
      Core.migrateV1(s);s.rev++;
      disk.save(s,ev.flushAt?ev.draftCache:null,true);
      if(ev.flushAt){disk.clearJournal();ev.flushAt=0;}
    }else this.flush(ev);
    this.point(mode,ev);this.advance(ev);return ev;
  }
  draft(ev) {
    const w=Core.active(ev.s);if(!w)return null;
    const r=ev.s.draftVersions[w.wishId]??0;
    if(ev.draftCache?.wishId===w.wishId && ev.draftCache.draftRevision===r)return ev.draftCache;
    ev.draftCache=r?ev.disk.draft(w.wishId,r):Core.newDraft(w);
    return ev.draftCache;
  }
  view(ev,role){
    const v=Core.project(ev.s,this.draft(ev),role);
    if(role==='overlay' && v.draft?.actions.some(a=>a.kind==='image'))
      v.draft.actions=v.draft.actions.map(a=>a.kind==='image'?{kind:'image',data:ev.disk.image(a.ref)}:a);
    return v;
  }
  advance(ev){
    if(!ev.s.animation)return;
    const now=Date.now();
    const next={...ev.s,animation:{...ev.s.animation}};
    if(now>=next.animation.end+next.theme.timings.buffer){next.wishes=structuredClone(next.wishes);next.cards=structuredClone(next.cards);}
    if(Core.tick(next,now))this.publish(ev,next,null,'tick');
  }
  publish(ev,next,draft,op,b) {
    const old=op==='strokes'?null:{control:this.view(ev,'control'),overlay:this.view(ev,'overlay')};
    next.rev=ev.s.rev+1;
    if(op==='strokes'){
      ev.disk.appendStroke({rev:next.rev,b:{op,cmdId:b.cmdId,wishId:b.wishId,draftRevision:b.draftRevision,
        strokeId:b.strokeId,tool:b.tool,color:b.color,width:b.width,points:b.points},now:Date.parse(draft.updatedAt)});
      ev.flushAt ||= Date.now()+190;
    } else ev.disk.save(next,draft,!Core.edits.has(op) && op!=='uploadChunk');
    ev.s=next;
    if(draft)ev.draftCache=draft;
    if(privateChanges.has(op)){ev.ring=[];return;}
    const event={rev:next.rev};
    if(op==='strokes'){
      const append={strokeId:b.strokeId,tool:b.tool,color:b.color,width:b.width,
        points:b.points.map(({x,y,p})=>({x,y,p})),draftRevision:draft.draftRevision};
      event.control={append:{...append,updatedAt:draft.updatedAt}};
      event.overlay=Core.visible(Core.active(next)) && !draft.publicPaused?{append}:{};
    } else for(const role of ['control','overlay'])event[role]=diff(old[role],this.view(ev,role));
    ev.ring.push(event);if(ev.ring.length>ringLimit)ev.ring.shift();
  }
  handle(req) {
    return this.enqueue(()=>{
      try {
        const v=this.route(req);
        return {code:200,response:v};
      }catch(e){
        const code=[400,409,503].includes(e.code)?e.code:503;
        return {code,response:{error:code===503?'儲存或讀取失敗，請檢查資料夾與磁碟空間':e.message}};
      }
    });
  }
  route(req) {
    const get=req.method==='GET';check(get || req.method==='POST','不支援此方法');
    let b=get?req.params:req.body;
    if(typeof b==='string'){
      check(Buffer.byteLength(b)<=2*1024*1024,'請求過大');
      try{b=JSON.parse(b);}catch{Core.fail(400,'JSON 格式錯誤');}
    }
    check(b && typeof b==='object' && !Array.isArray(b) && JSON.stringify(b).length<=2*1024*1024,'請求格式或大小不符');
    const mode=b.mode??'live',role=b.role??(get?'overlay':'control');
    check(['live','test'].includes(mode) && ['overlay','control'].includes(role),'模式或角色錯誤');
    if(!get && b.op==='claimWriter'){
      need(role==='control','公開端僅供讀取');check(isId(b.cmdId),'命令識別碼錯誤');
      if(this.writer && (b.sessionId===this.writer.sessionId || b.cmdId===this.writer.cmdId))return this.writer.result;
      need(!this.writer || b.takeover===true,'另一控制頁正在操作，可明確接管');
      const sessionId=randomUUID(),result={sessionId,rev:this.event(mode).s.rev};
      this.writer={sessionId,cmdId:b.cmdId,result};return result;
    }
    if(role==='control')need(this.writer && b.sessionId===this.writer.sessionId,'請先取得控制權');
    if(!get && role==='overlay')need(['ack','heartbeat'].includes(b.op),'公開端僅供讀取');
    const ev=this.event(mode),s=ev.s;
    if(get){
      if(b.op==='snapshot'){
        const v=this.view(ev,role);
        if(role==='control')v.storageWarning=ev.disk.recovered?'活動已從檢查點復原，請核對最後一張卡':this.warning || (ev.disk.checkpointWarning?'檢查點備份寫入失敗':'');
        return v;
      }
      if(b.op==='delta'){
        const since=Number(b.since);
        check(b.since!==undefined && Number.isSafeInteger(since) && since>=0,'版本錯誤');
        const gap=(b.eventId && b.eventId!==s.eventId) || since>s.rev || (since<s.rev && (!ev.ring.length || since<ev.ring[0].rev-1));
        return gap?{eventId:s.eventId,rev:s.rev,snapshotRequired:true}:{eventId:s.eventId,rev:s.rev,events:ev.ring.filter(e=>e.rev>since).map(e=>({rev:e.rev,patch:e[role]}))};
      }
      if(b.op==='image'){
        check(typeof b.ref==='string' && (imageRef.test(b.ref) || mediaRef.test(b.ref)),'圖檔參照錯誤');
        const card=s.cards.find(c=>!c.deleted && [c.thumbRef,c.originalRef].includes(b.ref));
        need(role==='control'?(card || mediaRef.test(b.ref)):(card?.slot && Core.visible(s.wishes.find(w=>w.wishId===card.wishId))),'無權讀取這張圖');
        return {rev:s.rev,dataUrl:ev.disk.image(b.ref)};
      }
      Core.fail(400,'未知讀取操作');
    }
    if(['ack','heartbeat'].includes(b.op)){ev.heartbeat={time:Date.now(),rev:b.rev,animationId:b.animationId};return {rev:s.rev};}
    check(isId(b.cmdId),'命令識別碼錯誤');
    for(const key of ['wishId','cardId','eventId','animationId','strokeId','uploadId','backupId']){
      if(b[key]!==undefined)check(isId(b[key]),'識別碼格式錯誤');
    }
    if(s.receipts[b.cmdId])return s.receipts[b.cmdId];
    if(s.strokeReceipts[b.cmdId])return s.strokeReceipts[b.cmdId];
    if(b.op!=='strokes')this.flush(ev);
    if(b.eventId)need(b.eventId===s.eventId,'活動已切換');
    if(b.expectedRev!==undefined)need(b.expectedRev===s.rev,'活動版本有變動，請重新確認');
    if(b.op==='import' && !b.confirm){
      return {...parseCSV(b.csv,s.wishes),rev:s.rev};
    }
    if(b.op==='resetTest' || b.op==='restoreBackup'){
      need(b.confirm===true,'請確認建立新活動');
      let disk,next;
      const eventId=randomUUID();
      if(b.op==='resetTest'){need(mode==='test','只能重設彩排活動');disk=new Storage(this.root,eventId);next=Core.fresh('test',eventId);}
      else {
        let file;
        if(b.backupId){check(isId(b.backupId),'備份識別碼錯誤');file=path.join(ev.disk.dir,'backups',b.backupId+'.zip');}
        else {
          check(isId(b.uploadId),'缺少備份檔');
          file=ev.disk.uploadedBackup(b.uploadId);
        }
        try{disk=ev.disk.restore(file,eventId,mode);next=disk.load();}
        catch(e){if(e.code && e.code!==400)throw e;Core.fail(400,'備份校驗失敗：'+e.message);}
      }
      const result={eventId,rev:next.rev};
      next.receipts[b.cmdId]=result;disk.save(next,null,true);this.point(mode,{s:next,disk,ring:[],draftCache:null});return result;
    }
    if(b.op==='uploadChunk'){
      ev.disk.chunk(b);
      // Independent of event revision, so in-flight uploads never invalidate a drawing.
      const receipt=path.join(ev.disk.dir,'uploads',b.uploadId,b.cmdId+'.receipt');
      if(fs.existsSync(receipt)) return JSON.parse(fs.readFileSync(receipt,'utf8'));
      const result={rev:s.rev,received:b.index};writeFile(receipt,JSON.stringify(result));return result;
    }
    check(Number.isSafeInteger(b.expectedRev) || Number.isSafeInteger(b.draftRevision),'缺少活動或草稿版本');
    let changes={result:{},effects:[],draft:null};
    const next={...s};
    if(b.op==='strokes')next.strokeReceipts={...s.strokeReceipts};
    else next.receipts={...s.receipts};
    if(b.op==='backup') {
      const location=ev.disk.backup(s,b.cmdId);changes.result={backupId:b.cmdId,location};
    } else if(b.op==='saveExport') {
      check(Number.isInteger(b.width) && Number.isInteger(b.height) && b.width>0 && b.height>0 &&
        b.width*b.height<=40*1024*1024,'輸出尺寸錯誤');
      const ref='exports/'+b.cmdId+'.png';
      ev.disk.savePNG(ref,b.uploadId,b.width,b.height);
      changes.result={location:path.join(ev.disk.dir,ref)};
    } else {
      // Stage all mutable objects privately until PNGs and manifest are readable.
      const mutable=Core.edits.has(b.op)?['draftVersions']:['wishes','cards','draftVersions','settings','slots','retrieval','animation'];
      for(const k of mutable)next[k]=structuredClone(s[k]);
      let d=this.draft(ev);
      if(b.op==='strokes' && d){
        const actions=d.actions.slice(),last=actions.at(-1);
        if(last?.strokeId===b.strokeId)actions[actions.length-1]={...last,points:[...last.points]};
        d={...d,actions};
      }else if(Core.edits.has(b.op))d=structuredClone(d);
      changes=Core.apply(next,b,d);
      if(changes.restoreDraft) {
        const {wishId,revision,next:r}=changes.restoreDraft;
        changes.draft=revision?ev.disk.draft(wishId,revision):Core.newDraft(s.wishes.find(w=>w.wishId===wishId));
        changes.draft.draftRevision=r;changes.draft.updatedAt=new Date().toISOString();
        next.draftVersions[wishId]=r;
      }
      if(b.op==='commit'){
        const card=next.cards.find(c=>c.cardId===b.cardId);
        let version=card.contentVersion;
        while(!ev.disk.versionAvailable(card.cardId,version,b.originalUpload,b.thumbUpload))version++;
        if(version!==card.contentVersion){
          card.contentVersion=version;changes.result.contentVersion=version;
          const basename=card.cardId+'-v'+version+'.png';
          changes.effects[0].ref=card.originalRef='cards/'+basename;
          changes.effects[1].ref=card.thumbRef='thumbs/'+basename;
        }
      }
      const stablePhase=s.phase;
      if(b.op==='commit')s.phase='COMMITTING';
      try{
        for(const e of changes.effects)ev.disk.savePNG(e.ref,e.uploadId,e.width,e.height);
      } finally {s.phase=stablePhase;}
    }
    const result={...changes.result,rev:s.rev+1};
    if(b.op==='strokes')recordStroke(next,b.cmdId,result);
    else next.receipts[b.cmdId]=result;
    this.publish(ev,next,changes.draft,b.op,b);return result;
  }
}
module.exports={Engine,ringLimit,strokeReceiptLimit};

