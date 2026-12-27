'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto'),zlib=require('node:zlib'),{setTimeout:delay}=require('node:timers/promises');
const plugin=require('../plugin'),Layout=require('../layout'),{Storage}=require('../storage'),{ringLimit,strokeReceiptLimit}=require('../engine');
const {parseCSV,wishesCSV}=require('../csv'),{crc32}=require('../zip');
const dir=path.resolve(__dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'muwish-qa-'));
const previous=process.env.MUWISH_DATA_DIR;
process.env.MUWISH_DATA_DIR=data;
const fakeStore={store:{},get(k){return this.store[k];},set(k,v){this.store[k]=v;}};
let sessionId,mode='live',groups=0;
const ok=msg=>{console.log('PASS '+msg);groups++;};
const api=async(method,body)=>plugin.request({url:'/api/plugins/com.tian.muwish',method,
  ...(method==='GET'?{params:body}:{body:JSON.stringify(body)})});
async function expect(p,code=200){const r=await p;assert.equal(r.code,code,JSON.stringify(r.response));return r.response;}
async function post(op,fields={},code=200){
  const b={role:'control',sessionId,mode,cmdId:randomUUID(),op,...fields};
  if(!['claimWriter','uploadChunk'].includes(op) && b.draftRevision===undefined && b.expectedRev===undefined)
    b.expectedRev=(await get('delta',{since:0})).rev;
  return expect(api('POST',b),code);
}
const get=(op,fields={},role='control',code=200)=>expect(api('GET',{role,op,sessionId:role==='control'?sessionId:undefined,mode,...fields}),code);
const snap=()=>get('snapshot');
async function claim(){const r=await post('claimWriter');sessionId=r.sessionId;}
function fixturePNG(w,h) {
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
  function chunk(kind,bytes){
    const msg=Buffer.concat([Buffer.from(kind),bytes]),b=Buffer.alloc(msg.length+8);
    b.writeUInt32BE(bytes.length);msg.copy(b,4);b.writeUInt32BE(crc32(msg),4+msg.length);return b;
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',zlib.deflateSync(Buffer.alloc((w*4+1)*h))),chunk('IEND',Buffer.alloc(0))]);
}
const original=fixturePNG(1600,1400),thumb=fixturePNG(480,420);
async function upload(bytes) {
  const uploadId=randomUUID(),data=bytes.toString('base64');
  const step=Math.min(262144,Math.max(4,Math.floor(data.length/8)*4)),parts=[];
  for(let at=0;at<data.length;at+=step)parts.push(data.slice(at,at+step));
  for(let i=0;i<parts.length;i++)await post('uploadChunk',{uploadId,total:parts.length,index:i,data:parts[i]});
  return uploadId;
}
const csvHeader='nickname,wish,hidden';
async function imported(rows){return post('import',{csv:[csvHeader,...rows].join('\n'),confirm:true});}
async function strokes(s,fields={}) {
  return post('strokes',{wishId:s.activeWishId,draftRevision:s.draft.draftRevision,strokeId:randomUUID(),
    tool:'pen',color:'#28140a',width:.012,points:[{x:.4,y:.6,p:.5}],...fields});
}
function commitFields(s,images) {
  return {wishId:s.activeWishId,cardId:s.wishes.find(w=>w.wishId===s.activeWishId).cardId,draftRevision:s.draft.draftRevision,...images};
}
function checkZIP(file) {
  const bytes=fs.readFileSync(file),end=bytes.length-22,names=[];
  assert.equal(bytes.readUInt32LE(end),0x06054b50);
  let pos=bytes.readUInt32LE(end+16);
  for(let i=0;i<bytes.readUInt16LE(end+10);i++){
    assert.equal(bytes.readUInt32LE(pos),0x02014b50);
    const len=bytes.readUInt16LE(pos+28),name=bytes.toString('utf8',pos+46,pos+46+len),offset=bytes.readUInt32LE(pos+42);
    assert.equal(bytes.readUInt32LE(offset),0x04034b50);
    const start=offset+30+bytes.readUInt16LE(offset+26)+bytes.readUInt16LE(offset+28);
    const content=bytes.subarray(start,start+bytes.readUInt32LE(pos+24));
    assert.equal(crc32(content),bytes.readUInt32LE(pos+16));
    names.push(name);pos+=46+len+bytes.readUInt16LE(pos+30)+bytes.readUInt16LE(pos+32);
  }
  assert.equal(pos,end);return names;
}
async function checkRoster(){
  const Core=require('../core'),Export=require('../exporter');
  await imported(['甲,山,0','乙,海,0','丙,川,0']);
  const initial=await snap(),ids=initial.wishes.map(w=>w.wishId),pair=ids.slice(0,2);
  async function once(op,fields){
    const expectedRev=(await snap()).rev,body={...fields,expectedRev,cmdId:randomUUID()};
    const receipt=await post(op,body);
    assert.equal(receipt.rev,expectedRev+1);
    assert.deepEqual(await post(op,body),receipt);
    assert.equal((await snap()).rev,receipt.rev);
  }
  for(const op of ['setHidden','deleteWishes','restoreWishes']){
    for(const wishIds of [[],[ids[0],randomUUID()],['bad'],[ids[0],ids[0]],Array.from({length:101},()=>randomUUID())]){
      await post(op,{wishIds,hidden:true},400);
    }
  }
  assert.equal((await snap()).rev,initial.rev);
  await post('setHidden',{wishIds:pair,hidden:1},400);
  await once('setHidden',{wishIds:pair,hidden:true});
  const hidden=await snap();
  assert.equal(hidden.slots.length,1);
  assert.deepEqual(hidden.wishes.map(w=>w.hidden),[true,true,false]);
  await post('select',{wishId:ids[0]},409);
  const plan=structuredClone(hidden);
  Core.apply(plan,{op:'start'});
  assert.equal(plan.activeWishId,ids[2]);
  await once('setHidden',{wishIds:pair,hidden:false});
  await post('select',{wishId:ids[0]});
  await once('deleteWishes',{wishIds:pair});
  let s=await snap();assert.equal(s.slots.length,1);assert.equal(s.selected,null);
  const persisted=JSON.parse(fs.readFileSync(path.join(data,s.eventId,'manifest.json'),'utf8'));
  assert(persisted.wishes.slice(0,2).every(w=>w.deleted && Date.parse(w.deletedAt)));
  assert.deepEqual(parseCSV(wishesCSV(persisted.wishes)).rows.map(w=>w.nickname),['丙']);
  await post('select',{wishId:ids[0]},409);
  // Stale references must not publish a card, draft or animation for either excluded owner.
  for(const fixture of [s,hidden]){
    const archived=structuredClone(fixture),owner=archived.wishes[0];
    archived.cards=[{cardId:owner.cardId,wishId:owner.wishId,slot:archived.slots[0],originalRef:'private.png'}];
    archived.activeWishId=owner.wishId;archived.phase='DRAWING';archived.animation={cardId:owner.cardId,nextWishId:owner.wishId};
    const publicView=Core.project(archived,Core.newDraft(owner),'overlay');
    assert.equal(publicView.cards.length,0);assert.equal(publicView.draft,null);assert.equal(publicView.animation,null);
    for(const kind of ['archive','wall1080','wall4k'])assert.equal(Export.plan(archived,kind).items.length,0);
    assert.throws(()=>Export.plan(archived,'personal',owner.cardId),/隱藏/);
  }
  await once('restoreWishes',{wishIds:pair});assert.equal((await snap()).slots.length,3);
  await post('deleteWishes',{wishIds:pair});
  await imported(Array.from({length:99},(_,i)=>'新'+i+',平安,1'));
  s=await snap();assert.equal(s.wishes.length,102);assert.equal(s.wishes.filter(w=>!w.deleted).length,100);
  await post('restoreWishes',{wishIds:pair},409);
  await post('import',{csv:csvHeader+'\n超額,平安,0',confirm:true},400);
  await post('start');const delivery=await snap();assert.equal(delivery.activeWishId,ids[2]);
  const mixed=[s.wishes[3].wishId,ids[2]];
  assert.match((await post('deleteWishes',{wishIds:mixed},409)).error,/跳過/);
  assert.equal((await post('setHidden',{wishIds:mixed,hidden:true},409)).error,'請先跳過目前投稿');
  await post('skipAnimation');const drawing=await snap();
  assert.match((await post('deleteWishes',{wishIds:mixed},409)).error,/跳過/);
  assert.equal((await post('setHidden',{wishIds:mixed,hidden:true},409)).error,'請先跳過目前投稿');
  s=await snap();assert.equal(s.rev,drawing.rev);assert(!s.wishes[3].deleted);assert(!s.wishes[2].hidden);
  const images={originalUpload:await upload(original),thumbUpload:await upload(thumb)};
  await post('commit',commitFields(s,images));await post('skipAnimation');
  assert.match((await post('deleteWishes',{wishIds:[ids[2]]},409)).error,/刪除指定卡/);
  assert.equal((await post('setHidden',{wishIds:[ids[2]],hidden:true},409)).error,'已掛上的卡請用『刪除指定卡』');
  assert.equal((await snap()).phase,'READY_FINISH'); // All remaining submissions are hidden.
  const card=(await snap()).cards[0];await post('retrieve',{cardId:card.cardId});
  assert.match((await post('deleteWishes',{wishIds:[ids[2]]},409)).error,/取消取回/);
  await post('cancelRetrieve');await post('deleteCard',{cardId:card.cardId});
  await post('deleteWishes',{wishIds:[ids[2]]});
  await get('image',{ref:card.thumbRef},'overlay',409);
  assert.equal((await get('snapshot',{},'overlay')).cards.length,0);
  await post('resetTest',{confirm:true});
  ok('atomic batch visibility, soft delete and restore, receipt replay, capacity, active/card/retrieval guards and private projections');
}
function checkPlanGrowth(){
  const Core=require('../core'),s=Core.fresh('live');
  const run=(op,fields,draft)=>Core.apply(s,{op,...fields},draft);
  const commit=()=>{
    const w=Core.active(s);
    return run('commit',{wishId:w.wishId,cardId:w.cardId,draftRevision:0,shrink:.6,
      originalUpload:randomUUID(),thumbUpload:randomUUID()},Core.newDraft(w));
  };
  run('import',{csv:csvHeader+'\n甲,山,0\n乙,海,1',confirm:true});
  run('start');run('skipAnimation');commit();
  const first=structuredClone(s.cards[0].slot);
  assert.deepEqual(first,s.slots[0]); // A legacy commit's shrink field cannot change the size.
  const show={op:'setHidden',wishIds:[s.wishes[1].wishId],hidden:false};
  const flying=structuredClone(s);
  Core.apply(flying,show);assert.equal(flying.slots.length,1);
  Core.apply(flying,{op:'skipAnimation'});assert.equal(flying.slots.length,2);
  run('skipAnimation');assert.equal(s.cards[0].presentationStatus,'hung');assert.equal(s.slots.length,1);
  const locked=structuredClone(s);
  Core.apply(locked,{op:'layout',locked:true});Core.apply(locked,show);
  assert.equal(locked.slots.length,1);assert.equal(locked.layoutRevision,s.layoutRevision);
  Core.apply(s,show);assert.equal(s.slots.length,2);assert.equal(s.layoutRevision,locked.layoutRevision+1);
  assert.deepEqual(s.cards[0].slot,first);assert.deepEqual(s.slots[0],first);
  assert.equal(s.cards[0].layoutRevision,s.layoutRevision);
  Core.apply(s,{...show,hidden:true});assert.equal(s.slots.length,1); // Unused places go away with their wish.
  Core.apply(s,show);run('next');run('skipAnimation');assert.equal(commit().result.pending,false);
  run('skipAnimation');
  const second=structuredClone(s.cards[1].slot);
  run('deleteCard',{cardId:s.cards[0].cardId});
  run('import',{csv:csvHeader+'\n丙,川,0\n丁,雲,0',confirm:true});
  assert.equal(s.slots.length,3);assert.equal(second.slotId,2);assert.deepEqual(s.cards[1].slot,second);
  // The rack arranges itself when wishes are added, also with cards already hung.
  const many=n=>csvHeader+'\n'+Array.from({length:n},(_,i)=>'名'+n+'x'+i+',願,0').join('\n');
  Core.apply(s,{op:'import',csv:many(21),confirm:true});assert.equal(s.slots.length,24);assert.equal(new Set(s.slots.map(o=>o.width.toFixed(3))).size,6);
  assert.deepEqual(s.cards[1].slot,second);
  const full=structuredClone(s);Core.apply(full,{op:'layout',locked:true});
  Core.apply(s,{op:'import',csv:many(2),confirm:true});Core.apply(full,{op:'import',csv:many(2),confirm:true});
  assert.deepEqual(s.slots,Layout.plan(26,s.layout,s.eventId));
  assert.deepEqual(s.cards[1].slot,s.slots[1]);assert.notDeepEqual(s.cards[1].slot,second);
  assert.equal(full.slots.length,24);assert.deepEqual(full.cards[1].slot,second);
  Core.apply(full,{op:'layout',locked:false});assert.equal(full.slots.length,26);
  Core.apply(s,{op:'deleteWishes',wishIds:s.wishes.slice(-2).map(w=>w.wishId)});assert.deepEqual(s.cards[1].slot,second);
  // An event from v0.6.3 has 26 places on six columns.
  const older=structuredClone(full);older.slots=older.slots.map(o=>({...o,x:o.x+5,peg:0}));older.cards[1].slot={...older.slots[1]};
  assert.equal(Core.migrateLayout(older),true);assert.deepEqual(older.slots,Layout.plan(26,older.layout,older.eventId));
  assert.deepEqual(older.cards[1].slot,older.slots[1]);assert(!older.cards[1].deleted);assert.equal(Core.migrateLayout(older),false);
  ok('live rack growth respects animation and lock, and keeps cards in place even with a free earlier slot');
}
// OneComme calls init as a plain function. ZIP tools may add a folder level.
async function checkInstall(){
  delete process.env.MUWISH_DATA_DIR;
  const home=path.join(data,'install','onecomme'),store={get(){},set(){}},{init,request,destroy}=plugin;
  const flat=path.join(home,'plugins','MuWish'),deep=path.join(home,'plugins','MuWish-9','MuWish');
  const main=path.join(home,'muwish-data'),stray=path.join(home,'plugins','muwish-data');
  for(const d of [flat,deep]){fs.mkdirSync(d,{recursive:true});fs.copyFileSync(path.join(dir,'plugin.js'),path.join(d,'plugin.js'));}
  const start=async(folder,memory=store)=>{
    await destroy();init({dir:folder,store:memory});sessionId=null;mode='live';await claim();return snap();
  };
  const add=name=>post('import',{csv:csvHeader+'\n'+name+',願,0',confirm:true});
  try{
    let s=await start(flat);assert.equal(s.install.dataFolder,main);assert.equal(s.install.notes.length,1);assert.match(s.install.notes[0],/另一份 MuWish/);
    await add('甲');const {eventId}=await snap();
    s=await start(deep);assert.equal(s.eventId,eventId);assert(!fs.existsSync(stray)); // One level deeper, same data.
    // v0.6.4 made an empty event in plugins, and the host remembers it.
    fs.mkdirSync(path.join(stray,randomUUID()),{recursive:true});fs.writeFileSync(path.join(stray,'events.json'),'{}');
    s=await start(deep,{get:()=>randomUUID(),set(){}});assert.equal(s.eventId,eventId);assert.equal(s.wishes.length,1);
    // Both hold wishes: the one used last is kept, and nothing is deleted.
    await destroy();fs.cpSync(main,stray,{recursive:true});
    const manifest=root=>path.join(root,eventId,'manifest.json'),date=n=>new Date(Date.now()+n);
    fs.utimesSync(manifest(main),date(-9e6),date(-9e6));
    s=await start(flat);assert.equal(s.install.dataFolder,stray);assert.match(s.install.notes.join(),/另一個資料夾也有活動資料/);
    await destroy();fs.utimesSync(manifest(main),date(9e6),date(9e6));
    s=await start(flat);assert.equal(s.install.dataFolder,main);assert(fs.existsSync(manifest(stray)));
    // A failed start says why, and never claims that OneComme runs an old version.
    await destroy();const report=console.error;console.error=()=>{};
    try{init({dir:flat,store:null,get dir(){throw Error('測試故障');}});}finally{console.error=report;}
    const failed=await request({method:'GET',params:{op:'snapshot'}});
    assert.equal(failed.code,503);assert.match(failed.response.error,/啟動失敗：測試故障/);assert.equal(failed.response.protocol,require('../api').protocol);
    assert.equal(failed.response.version,plugin.version);
  }finally{await destroy();process.env.MUWISH_DATA_DIR=data;sessionId=null;}
  ok('detached host calls, extra folder level, misplaced data, duplicate copies and a failed start');
}
async function checkMigration(){
  const Core=require('../core'),root=path.join(data,'upgrade');
  const oldStore={store:{},get:fakeStore.get,set:fakeStore.set},events={};
  process.env.MUWISH_DATA_DIR=root;
  try{
    for(const kind of ['live','test']){
      const legacy=Core.fresh(kind);
      Core.apply(legacy,{op:'import',csv:'暱稱,願望\n舊投稿,平安\n舊刪除,春日\n另一筆,晴天',confirm:true});
      legacy.schemaVersion=1;legacy.rev=8;legacy.slots=[];
      legacy.layout.version=1;
      if(kind==='test'){legacy.layout.rows=1;legacy.layout.cols=1;}
      for(const w of legacy.wishes){
        delete w.hidden;w.approval='rejected';w.consent={read:false,display:false,export:false};
        w.flags=['相同投稿','缺同意欄'];
      }
      legacy.wishes[1].deleted=true;
      const disk=new Storage(root,legacy.eventId);disk.save(legacy,null,true);
      oldStore.set('event_'+kind,legacy.eventId);
      events[kind]={legacy,disk,zip:disk.backup(legacy,randomUUID())};
    }
    plugin.init({dir,store:oldStore});await claim();
    for(const kind of ['live','test']){
      mode=kind;
      const {legacy,disk}=events[kind],s=await snap(),w=s.wishes[0];
      assert.equal(s.eventId,legacy.eventId);assert.equal(s.rev,9);assert.equal(s.schemaVersion,2);
      assert(s.wishes.every(row=>row.hidden===false && !('approval' in row) && !('consent' in row)));
      assert.deepEqual(w.flags,['相同投稿']);assert.equal(w.wishId,legacy.wishes[0].wishId);
      assert.equal(s.slots.length,2);assert(s.wishes[1].deleted);assert.equal(disk.load().schemaVersion,2);
      assert.deepEqual(s.slots,Layout.plan(2,s.layout,s.eventId));assert.equal(s.layout.version,3);
      const other=[s.wishes[2].wishId];
      await post('setHidden',{wishIds:other,hidden:true});await post('setHidden',{wishIds:other,hidden:false});
      await post('start');await post('skipAnimation');assert.equal((await snap()).activeWishId,w.wishId);
      await post('setNameMode',{wishId:w.wishId,draftRevision:0,nameMode:'auto'});
      assert.equal((await get('snapshot',{},'overlay')).draft.nickname,w.nickname);
    }
    const backup=await post('restoreBackup',{uploadId:await upload(fs.readFileSync(events.test.zip)),confirm:true});
    const restored=await snap();assert.notEqual(backup.eventId,events.test.legacy.eventId);
    assert.equal(restored.schemaVersion,2);assert.equal(restored.wishes[0].hidden,false);
    const wishIds=restored.wishes.filter(w=>!w.deleted).map(w=>w.wishId);await post('setHidden',{wishIds,hidden:true});
    await plugin.destroy();plugin.init({dir,store:oldStore});sessionId=null;await claim();
    assert.equal((await snap()).wishes[0].hidden,true);await post('start',{},409);
  }finally{
    await plugin.destroy();process.env.MUWISH_DATA_DIR=data;sessionId=null;mode='live';
  }
  ok('v1 live/test manifests and backup upgrade: formerly private wishes deliver publicly, deleted rows and subsequent hidden choices persist');
}
async function checkRackMigration(drawing){
  const Core=require('../core'),s=Core.fresh('live'),root=path.join(data,drawing?'portrait-drawing':'portrait');
  const disk=new Storage(root,s.eventId),store={...fakeStore,store:{event_live:s.eventId}};
  Core.apply(s,{op:'import',csv:'nickname,wish\nA,1\nB,2\nC,3\nD,4',confirm:true});
  s.layout={x:236,y:520,width:501,height:380,version:2,rows:3,spacing:5,angle:3};
  s.theme.version=1;s.theme.writing={x:960,y:230,width:350,height:630};delete s.theme.carried;
  s.cards=s.wishes.slice(0,3).map((w,i)=>{
    const name=w.cardId+'-v1.png',originalRef='cards/'+name,thumbRef='thumbs/'+name;
    fs.writeFileSync(path.join(disk.dir,originalRef),original);fs.writeFileSync(path.join(disk.dir,thumbRef),thumb);
    w.status='committed';
    return {cardId:w.cardId,wishId:w.wishId,contentVersion:1,originalRef,thumbRef,slot:{...s.slots[i]},slotId:i+1,
      inkBounds:null,presentationStatus:'hung',layoutRevision:s.layoutRevision};
  });
  if(drawing){s.phase='DRAWING';s.activeWishId=s.wishes[3].wishId;s.wishes[3].status='active';}
  else{s.phase='READY_FINISH';s.wishes[3].status='skipped';}
  s.locked=true;disk.save(s,null,true);
  const zip=disk.backup(s,randomUUID());
  function checkRack(state){
    assert.deepEqual(state.layout,Layout.defaults);assert.deepEqual(state.theme,require('../theme.json'));assert(state.locked);
    assert.deepEqual(state.slots,Layout.plan(drawing?4:3,state.layout,s.eventId));
    assert.equal(state.layoutRevision,s.layoutRevision+1);
    assert(state.cards.every(c=>c.deleted && c.slot===null));
    assert(state.wishes.slice(0,3).every(w=>w.status==='pending'));
    assert.equal(state.phase,drawing?'DRAWING':'WAIT_NEXT');
    assert.equal(state.wishes[3].status,drawing?'active':'skipped');
  }
  process.env.MUWISH_DATA_DIR=root;
  try{
    plugin.init({dir,store});await claim();
    const loaded=await snap();checkRack(loaded);assert.equal(loaded.rev,s.rev+1);
    assert.equal((await get('snapshot',{},'overlay')).cards.length,0);
    for(const c of s.cards)assert(fs.existsSync(path.join(disk.dir,c.originalRef)));
    await plugin.destroy();plugin.init({dir,store});sessionId=null;await claim();
    assert.equal((await snap()).rev,loaded.rev);
    // A wish whose portrait card was taken down can be written and hung again as the next version.
    if(drawing){await post('skip');await post('skipAnimation');}else{await post('next');await post('skipAnimation');}
    const live=await snap(),images={originalUpload:await upload(original),thumbUpload:await upload(thumb)};
    assert.equal(live.activeWishId,s.wishes[0].wishId);
    assert.equal((await post('commit',commitFields(live,images))).contentVersion,2);
    assert.equal((await get('snapshot',{},'overlay')).cards[0].slot.slotId,1);
    await post('skipAnimation');
    await post('restoreBackup',{uploadId:await upload(fs.readFileSync(zip)),confirm:true});checkRack(await snap());
  }finally{
    await plugin.destroy();process.env.MUWISH_DATA_DIR=data;sessionId=null;
  }
  ok('portrait cards from v0.5 are taken down once on load and restore, files kept, wishes queued again'+(drawing?' while another wish is being written':''));
}
async function checkHeldRequests(){
  const api=require('../api'),realFetch=globalThis.fetch,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let serial=false,line=Promise.resolve(),count=0;
  // Runs the real client against the plugin. A serial host answers one request at a time.
  globalThis.fetch=async(url,options)=>{
    count++;
    const u=new URL(url,'http://localhost'),req={method:options.method,params:Object.fromEntries(u.searchParams),body:options.body};
    const job=serial?line=line.then(()=>plugin.request(req)):plugin.request(req);
    const result=await Promise.race([job,new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason)))]);
    return {status:200,json:async()=>structuredClone(result)};
  };
  try{
    for(serial of [false,true]){
      const viewer=new api.Client('overlay','test'),seen=new Map();
      viewer.poll(state=>{if(!seen.has(state.rev))seen.set(state.rev,Date.now());},()=>{});
      await pause(800);assert.equal(viewer.held,!serial);
      count=0;await pause(700);assert(serial?count>=2:count===0,'idle requests: '+count);
      const start=Date.now(),{rev}=await post('settings',{settings:{master:serial?.3:.4}});
      assert(Date.now()-start<400,'a held request blocks commands');
      while(!seen.has(rev)){assert(Date.now()-start<1500,'change not delivered');await pause(2);}
      if(!serial)assert(seen.get(rev)-start<200,'change delivered late');
      viewer.stop();await pause(20);const stopped=count;await pause(400);assert.equal(count,stopped);
    }
  }finally{globalThis.fetch=realFetch;}
  ok('held requests deliver changes at once and stay silent when idle, a host that queues requests gets polling');
}
async function checkSharing(){
  const s=await snap(),base=s.draft.draftRevision,a=randomUUID(),b=randomUUID(),point=x=>[{x,y:.5,p:.5}];
  const viewer=structuredClone(await get('snapshot',{},'overlay'));
  const ink=(strokeId,x,draftRevision=base,code)=>post('strokes',{wishId:s.activeWishId,strokeId,tool:'pen',color:'#332211',
    width:.01,draftRevision,points:point(x)},code);
  // Two pages write at once, each knowing only its own revision.
  for(const x of [.1,.2,.3]){await ink(a,x);await ink(b,x+.5);}
  let d=(await snap()).draft;
  for(const [id,xs] of [[a,[.1,.2,.3]],[b,[.6,.7,.8]]])
    assert.deepEqual(d.actions.filter(k=>k.strokeId===id).map(k=>k.points.map(p=>p.x)),[xs]);
  assert.deepEqual(require('../api').applyDelta(viewer,await get('delta',{since:viewer.rev},'overlay')),await get('snapshot',{},'overlay'));
  assert.equal((await post('undo',{wishId:s.activeWishId,draftRevision:base},409)).reason,'stale');
  await ink(a,.4,d.draftRevision+1,409);
  // Ink of another page does not refuse a decision about the event; another decision does.
  await post('settings',{expectedRev:s.rev,settings:{hang:.4}});
  assert.equal((await post('settings',{expectedRev:s.rev,settings:{hang:.6}},409)).reason,'stale');
  await post('clear',{wishId:s.activeWishId,draftRevision:d.draftRevision});await ink(a,.9);
  d=(await snap()).draft;assert.deepEqual(d.actions.slice(-2).map(k=>k.kind),['clear','stroke']);assert.equal(d.actions.at(-1).points.length,1);
  await delay(2300);
  const saved=JSON.parse(fs.readFileSync(path.join(data,s.eventId,'drafts',s.activeWishId+'.json')));
  assert.equal(saved.draftRevision,d.draftRevision); // Written without any page asking for it.
  await plugin.destroy();plugin.init({dir,store:fakeStore});
  assert.equal((await get('snapshot',{},'control',409)).reason,'session');await claim();
  assert.deepEqual((await snap()).draft,d);
  ok('two pages writing at once keep every point, stale decisions are refused with a reason, idle flush and session loss on restart');
}
async function main(){
  const resources=require('./pages').checkPages(dir);
  ok('both HTML entries, local scripts/styles/fonts, resource paths, DOM IDs and labels');
  const parsed=parseCSV('\uFEFF暱稱,願望\r\n"山,海","第一行\n第二行含""字"""\r\n山,一\r\n山,二\r\n山,二');
  assert.deepEqual(parsed.errors,[]);assert.equal(parsed.rows[0].nickname,'山,海');
  assert.equal(parsed.rows[0].wishText,'第一行\n第二行含"字"');
  assert(parsed.rows.every(w=>w.hidden===false));
  assert(!parsed.rows[2].flags.includes('相同投稿'));assert(parsed.rows[3].flags.includes('相同投稿'));
  const long='🌸'.repeat(26),row=parseCSV(csvHeader+'\n'+long+','+long+',0').rows[0];
  assert.equal(row.nickname,long);assert.equal(row.wishText,long);assert.equal(row.hidden,false);assert(row.flags.includes('超長'));
  assert(parseCSV('nickname\nA').errors.length);assert(parseCSV('nickname,wish\n"A,B').errors.length);
  const mixed=parseCSV(csvHeader+'\n錯"引號,願,0\n甲,願,YES\n缺值,,0\n"未閉合');
  assert.equal(mixed.errors.length,3);assert.equal(mixed.rows.length,1);assert.equal(mixed.rows[0].hidden,true);
  const partial=parseCSV('暱稱,願望,public_read,public_display,review_status\n甲,平安,no,no,rejected').rows[0];
  assert.equal(partial.hidden,false);assert.deepEqual(partial.flags,[]);
  assert.deepEqual(parseCSV('暱稱,願望,隱藏\n甲,海,1\n乙,山,no\n丙,川,\n丁,林,未知').rows.map(w=>w.hidden),[true,false,false]);
  assert.deepEqual(parseCSV(wishesCSV([row,mixed.rows[0]])).rows.map(w=>w.hidden),[false,true]);
  ok('CSV BOM, quotes, multiline, optional visibility, ignored legacy columns, duplicates and Unicode length');
  assert.deepEqual(Layout.configure({x:-10,rows:1,cols:-1,spacing:3,version:1}),Layout.defaults);
  assert.deepEqual(Layout.defaults,require('../theme.json').rack);
  assert.throws(()=>Layout.configure({angle:4}));assert.throws(()=>Layout.plan(101),/100/);
  const [px,py,pr,pb]=Layout.card.paper;
  assert.deepEqual([pr-px,pb-py],[1162,770]); // Reference drawing: x 144..1306, y 270..1040.
  // Points along the middle of each beam, measured in rack.png. The cord must reach the beam there.
  const holeX=[275.5,381,480,570.5,654,733],holeY=[[258.5,274.5,289.5,303,316,327.5],[365,379,392.5,404.5,415.5,425.5],
    [494,503,511.5,519.5,527,534],[626,630,633.5,637,639.5,642.5]],zoom=1920/1672;
  for(const [angle,seed] of [[0,'fixed'],[1,'fixed'],[3,21]]){
    const box=s=>Layout.box(Layout.polygon(s,Layout.paper));
    const prefix=(n,m)=>assert.deepEqual(Layout.plan(n,{angle},seed),Layout.plan(m,{angle},seed).slice(0,n));
    for(let n=0;n<=100;n++)prefix(n,n>24?100:24);
    for(const count of [24,28,100]){
      const slots=Layout.plan(count,{angle},seed),n=Layout.columns(count);
      assert.equal(n,count>24?7:6);
      for(const [i,s] of slots.entries()){
        assert.equal(s.slotId,i+1);assert(Math.abs(s.rotation)<=angle && s.depth>2 && s.lift>0);
        const hole=Layout.hole(s),hx=(hole.x-Layout.rack.x)/zoom,k=Math.max(1,holeX.findIndex((x,j)=>j===5 || x>=hx));
        const [x0,x1]=holeX.slice(k-1,k+1),[y0,y1]=holeY[s.row].slice(k-1,k+1);
        assert(Math.abs(hole.y/zoom-y0-(y1-y0)*(hx-x0)/(x1-x0))<3.5,'hole leaves the beam '+i);
        assert(hole.width>5 && hole.width<16 && hole.height<5);
        if(count===24)assert(Math.abs(hx-holeX[i%6])<1.3,'hole x '+i);
        if(i<4*n)assert.equal(s.row,Math.floor(i/n));
      }
      assert.equal(new Set(slots.map(s=>s.row+'/'+s.t)).size,count);assert.equal(new Set(slots.map(s=>s.z)).size,count);
      if(angle<=1)for(const s of slots){
        const b=box(s),below=slots.find(o=>o.row===s.row+1 && Math.abs(o.x-s.x)<8);
        if(below)assert(b.bottom<box(below).top+1,'rows overlap at '+s.slotId);
        assert(b.right<755,'card reaches the writing sheet');
      }
      if(angle<=1)for(let i=1;i<Math.min(count,4*n);i++)if(slots[i].row===slots[i-1].row)assert(box(slots[i-1]).right<box(slots[i]).left);
      // Later cards along a beam lie in front, so the thick left sides stay visible.
      for(const s of slots)for(const o of slots)if(s.row===o.row && s.x<o.x)assert(s.z<o.z);
      const shaded=Layout.overlapping(slots).size;assert(count===100?shaded>90:shaded===0);
      const used=slots.slice(0,5).map(slot=>({slot}));
      assert.equal(Layout.place([...slots].reverse(),used).slotId,6);assert.equal(Layout.place(slots,used,21).slotId,21);
      assert.equal(Layout.place(slots,used,2),null);
    }
  }
  const flat={x:100,y:50,width:120,height:105,rotation:0,skew:.15};
  assert.deepEqual(Layout.polygon(flat).map(p=>p.map(Math.round)),[[40,41],[160,59],[160,164],[40,146]]);
  ok('six or seven columns by count without overlap up to 28, holes on the beams, stable numbering, perspective slope, thickness, stacking order and preferred slots');
  const Timeline=require('../timeline'),theme=require('../theme.json'),slot=Layout.plan(1)[0];
  const anim={start:0,kind:'hang',incoming:true,animationId:'wish-a'},k=theme.timings;
  const carried=Timeline.sample(anim,k.release-.001,theme,slot),released=Timeline.sample(anim,k.release,theme,slot);
  assert.equal(carried.incoming.parent,'mouth');assert.equal(released.incoming.parent,'stage');
  assert(Math.abs(carried.incoming.x-released.incoming.x)<.001 && Math.abs(carried.incoming.y-released.incoming.y)<.001);
  assert.equal(Timeline.sample(anim,k.hang,theme,slot).outgoing.x,slot.x);
  const [flying,landed]=[k.hang-.01,k.hang].map(t=>Timeline.sample(anim,t,theme,slot).outgoing);
  for(const key of ['x','y','width','height','rotation','skew','depth','lift'])assert(Math.abs(flying[key]-landed[key])<.01,key);
  for(let t=0;t<k.fly;t+=20){
    const c=Timeline.sample(anim,t,theme,slot).outgoing;
    assert(c.x+c.width/2<=theme.reserve.x,'focus enters the Live2D reserve at '+t);assert.equal(c.skew,0);assert(c.depth>5);
  }
  const quiet=t=>Timeline.still(anim,t,theme,slot);
  assert.equal(quiet(2000).outgoing.opacity,1);assert.equal(quiet(2000).mascot,null);assert.equal(quiet(k.fly).outgoing,null);
  assert.equal(quiet(k.hang).settled,0);assert.equal(quiet(k.still).settled,1);assert.equal(quiet(k.positioned).incoming.opacity,1);
  const rack=Layout.plan(100);
  assert.equal(Timeline.ripple(k.hang+300,theme,rack[0],rack[6]),0);assert.equal(Timeline.ripple(k.hang+300,theme,rack[0],rack[0]),0);
  assert(Timeline.ripple(k.hang+200,theme,rack[0],rack[1])!==0);
  assert(rack.every(o=>Timeline.ripple(k.hang+1700,theme,rack[0],o)===0));
  const settling=Timeline.sample(anim,k.still-1,theme,slot).outgoing;
  assert(Math.abs(settling.rotation-slot.rotation)<.5);
  assert(Math.abs(settling.x-slot.x)<1 && Math.abs(settling.y-slot.y)<1);
  const still=Timeline.sample(anim,k.still,theme,slot).outgoing;
  for(const key of ['x','y','width','height','rotation','skew','depth','lift'])assert.equal(still[key],slot[key]);
  const sparksAt=t=>Timeline.sparks(anim,t,theme,slot),arrivalSparks=sparksAt(k.hang+100);
  assert.deepEqual(Timeline.sparks({...anim,kind:'delivery'},k.hang+100,theme,slot),[]);
  assert.deepEqual(Timeline.sparks(anim,k.hang+100,theme,null),[]);
  assert.deepEqual(sparksAt(k.zoom-1),[]);assert.deepEqual(sparksAt(k.fly),[]);
  const motes=sparksAt((k.zoom+k.fly)/2);
  assert(motes.length && motes.every(p=>p.shape==='dot' && p.color===theme.palette.spark));
  assert(arrivalSparks.some(p=>p.shape==='dot') && arrivalSparks.some(p=>p.shape==='petal'));
  assert(sparksAt(k.hang).every(p=>p.x===slot.x && p.y===slot.y));
  assert.deepEqual(arrivalSparks,sparksAt(k.hang+100));
  assert.deepEqual(sparksAt(k.hang+900),[]);assert.deepEqual(sparksAt(k.hang+1000),[]);
  const dust=arrivalSparks.slice(16,30),falling=sparksAt(k.hang+600).slice(16,30);
  assert.equal(arrivalSparks[30].shape,'ring');assert.equal(sparksAt(k.hang+600).length,30);
  assert.equal(dust.length,14);
  assert(dust.every((p,i)=>p.shape==='dot' && p.color===theme.palette.spark && p.y>slot.y &&
    falling[i].y>p.y && falling[i].opacity<p.opacity));
  for(let t=0;t<=k.still;t+=50)assert(sparksAt(t).length<=31);
  const [grip,opening,open]=[k.release-400,k.release-150,k.release].map(t=>Timeline.sample(anim,t,theme,slot).mascot.mouth);
  assert(grip===0 && opening>0 && opening<1 && open===1);
  assert.equal(Timeline.sample(anim,k.exit,theme,slot).mascot.visible,false);
  assert.equal(Timeline.sample({...anim,incoming:false},k.release,theme,slot).incoming,null);
  assert.equal(Timeline.sample({...anim,kind:'delivery'},0,theme,slot).outgoing,null);
  ok('timeline branches, cord settle, deterministic limited particles and continuous world-space mouth release');
  checkPlanGrowth();
  await checkInstall();
  await checkMigration();
  await checkRackMigration(true);await checkRackMigration(false);
  plugin.init({dir,store:fakeStore});
  await claim();
  // Any number of control pages may be open. An unknown session is told to get a new one.
  const second=await post('claimWriter',{sessionId:undefined});assert.notEqual(second.sessionId,sessionId);
  await get('snapshot',{sessionId:second.sessionId});await get('snapshot');
  await post('release',{sessionId:second.sessionId,expectedRev:0});
  assert.equal((await get('snapshot',{sessionId:second.sessionId},'control',409)).reason,'session');
  await expect(api('POST',{op:'settings',role:'overlay',sessionId,settings:{mute:true}}),409);
  await get('snapshot',{sessionId:randomUUID()},'control',409);
  await get('image',{ref:'../manifest.json'},'overlay',400);
  await post('start',{},409);
  ok('several control sessions, read-only overlay, control credentials, invalid ref and empty start');
  mode='test';await checkRoster();mode='live';
  const preview=await post('import',{csv:'nickname,wish\n山,海'});
  assert.equal(preview.rows.length,1);assert.equal((await snap()).wishes.length,0);
  await imported(Array.from({length:100},(_,i)=>'來客'+i+',願'+i+',0'));
  let s=await snap();assert.equal(s.wishes.length,100);assert.equal(new Set(s.wishes.map(w=>w.wishId)).size,100);
  await post('start');await post('skipAnimation');s=await snap();
  await strokes(s);const publicView=await get('snapshot',{},'overlay');
  assert.equal(publicView.draft.actions.length,1);assert(!Object.hasOwn(publicView,'wishes'));
  const images={originalUpload:await upload(original),thumbUpload:await upload(thumb)};
  s=await snap();const fields=commitFields(s,images);
  const realSave=Storage.prototype.savePNG;
  try{
    Storage.prototype.savePNG=function(ref,...args){if(ref.startsWith('thumbs/'))throw Error('simulated full disk');return realSave.call(this,ref,...args);};
    await post('commit',fields,503);
  }finally{Storage.prototype.savePNG=realSave;}
  s=await snap();assert.equal(s.phase,'DRAWING');assert.equal(s.cards.length,0);assert.equal(s.draft.actions.length,1);
  ok('100-row import, public draft projection and interrupted commit retains draft and free slot');
  const cmdId=randomUUID();
  const burst=await Promise.all(Array.from({length:10},(_,i)=>api('POST',{
    op:'commit',role:'control',sessionId,mode,cmdId:i===0?cmdId:randomUUID(),...fields
  })));
  assert.equal(burst.filter(r=>r.code===200).length,1);
  assert.equal(burst.filter(r=>r.code===409).length,9);
  const result=burst[0].response;
  assert.deepEqual(await post('commit',{...fields,cmdId}),result);
  await post('commit',fields,409);
  assert.equal((await snap()).cards.length,1);assert.equal((await get('snapshot',{},'overlay')).cards.length,1);
  await get('image',{ref:(await snap()).cards[0].thumbRef},'overlay');
  ok('idempotent commit, 10 rapid repeat clicks and phase guard');
  await post('skipAnimation');s=await snap();
  const before=s.rev;await strokes(s);
  let delta=await get('delta',{since:before},'overlay');assert.equal(delta.events[0].patch.append.points.length,1);
  s=await snap();await post('pausePublic',{wishId:s.activeWishId,draftRevision:s.draft.draftRevision});
  s=await snap();await strokes(s,{points:[{x:.9991,y:.12345,p:.7}]});
  const covered=await get('snapshot',{},'overlay');
  assert.equal(covered.draft,null);assert.equal(covered.paused,true); // Viewers see a blank card, never the content.
  delta=await get('delta',{since:before},'overlay');assert.equal(delta.snapshotRequired,true);assert(!JSON.stringify(delta).includes('.12345'));
  s=await snap();await post('resumePublic',{wishId:s.activeWishId,draftRevision:s.draft.draftRevision,confirm:true});
  assert.equal((await get('snapshot',{},'overlay')).draft.actions.length,2);
  const after=(await snap()).rev;
  for(let i=0;i<ringLimit+2;i++)await post('settings',{settings:{master:i%2?.5:.6}});
  assert.equal((await get('delta',{since:after})).snapshotRequired,true);
  s=await snap();delta=await get('delta',{since:s.rev-3});
  assert.deepEqual(delta.events.map(e=>e.rev),[s.rev-2,s.rev-1,s.rev]);
  ok('batched public deltas, pause/resume privacy barriers, ordered delta ring and snapshot on gap');
  await post('setAutoNext',{value:false});
  for(let i=1;i<100;i++){
    s=await snap();assert.equal(s.phase,'DRAWING');await strokes(s);s=await snap();
    await post('commit',commitFields(s,images));await post('skipAnimation');
    s=await snap();assert.equal(s.cards.length,i+1);
    if(i<99){assert.equal(s.phase,'WAIT_NEXT');await post('next');await post('skipAnimation');}
  }
  assert.equal(s.phase,'READY_FINISH');
  await post('layout',{config:{angle:2,spacing:40,cols:1},confirm:true});s=await snap();
  assert.deepEqual(s.layout,{...Layout.defaults,angle:2});assert.deepEqual(s.cards.map(c=>c.slot),s.slots);
  await post('seal',{confirm:true});s=await snap();assert.equal(s.phase,'SEALED');
  assert.equal(new Set(s.cards.map(c=>c.slotId)).size,100);
  const last=s.cards[99];await post('retrieve',{cardId:last.cardId});s=await snap();
  await strokes(s);s=await snap();await post('commit',commitFields(s,images));await post('skipAnimation');s=await snap();
  assert.equal(s.phase,'SEALED');assert.equal(s.cards.length,100);assert.equal(s.cards[99].contentVersion,2);assert.deepEqual(s.cards[99].slot,last.slot);
  const audio=fs.readFileSync(path.join(dir,'audio.js'),'utf8');assert.doesNotMatch(audio,/Oscillator/);
  for(const name of ['blessing','fly','hang','float','finish'])
    assert.equal(fs.readFileSync(path.join(dir,'assets/sounds',name+'.ogg')).toString('latin1',0,4),'OggS');
  ok('100 complete deliveries, strokes, commits, manual next, seal and retrieve #100 in original slot at v2');
  const live=s,root=path.join(data,live.eventId);
  await plugin.destroy();plugin.init({dir,store:fakeStore});sessionId=null;await claim();
  s=await snap();assert.deepEqual(s.cards,live.cards);assert.deepEqual(s.slots,live.slots);assert.equal(s.layoutRevision,live.layoutRevision);
  assert.deepEqual(await post('commit',{...fields,cmdId}),result);
  await plugin.destroy();fs.writeFileSync(path.join(root,'manifest.json'),'{broken');
  plugin.init({dir,store:fakeStore});sessionId=null;await claim();s=await snap();
  assert(s.storageWarning);assert.deepEqual(s.cards,live.cards);assert.deepEqual(s.slots,live.slots);
  ok('restart, persisted receipt, transforms and recovery from corrupt manifest');
  const backup=await post('backup');const names=checkZIP(backup.location);
  for(const n of ['manifest.json','theme-snapshot/theme.json','LICENSES.md','wishes.csv',last.originalRef,s.cards[99].originalRef])assert(names.includes(n),n);
  assert(names.includes('drafts/'+last.wishId+'.json'));assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);
  const liveManifest=fs.readFileSync(path.join(root,'manifest.json'));
  mode='test';const first=(await snap()).eventId;await imported(['彩排,平安,0']);
  await post('resetTest',{confirm:true});s=await snap();assert.notEqual(s.eventId,first);assert.equal(s.wishes.length,0);
  const restored=await post('restoreBackup',{uploadId:await upload(fs.readFileSync(backup.location)),confirm:true});
  assert.notEqual(restored.eventId,live.eventId);s=await snap();assert.equal(s.mode,'test');assert.deepEqual(s.cards,live.cards);
  assert.deepEqual(fs.readFileSync(path.join(root,'manifest.json')),liveManifest);mode='live';assert.equal((await snap()).eventId,live.eventId);
  ok('ZIP central directory and CRCs, restore into new test event, rehearsal reset isolates live data');
  mode='test';assert.equal((await get('snapshot',{},'overlay')).settings.backdrop,true);
  await post('settings',{settings:{backdrop:.5}},400);await post('settings',{settings:{backdrop:false}});
  await post('resetTest',{confirm:true}); // A new rehearsal keeps the streamer's settings.
  assert.equal((await get('snapshot',{},'overlay')).settings.backdrop,false);await post('settings',{settings:{backdrop:true}});
  await imported(['甲,春日,0','乙,夏夜,0']);
  await post('start');
  s=await snap();
  await delay(s.animation.end-Date.now()+s.theme.timings.buffer+200);
  s=await snap();assert.equal(s.phase,'DRAWING');
  for(let n=0;n<31;n++){await strokes(s);s=await snap();}
  const {applyDelta}=require('../api');
  const initial=structuredClone(await get('snapshot',{},'overlay'));
  const rev=initial.rev,id0=s.draft.actions.at(-1).strokeId;
  await strokes(s,{strokeId:id0});
  assert.deepEqual(applyDelta(initial,await get('delta',{since:rev},'overlay')),await get('snapshot',{},'overlay'));
  for(let n=0;n<30;n++){
    s=await snap();await post('undo',{wishId:s.activeWishId,draftRevision:s.draft.draftRevision});
  }
  for(let n=0;n<30;n++){
    s=await snap();await post('redo',{wishId:s.activeWishId,draftRevision:s.draft.draftRevision});
  }
  s=await snap();assert.equal(s.draft.actions.length,31);
  await post('clear',{wishId:s.activeWishId,draftRevision:s.draft.draftRevision});
  assert.equal((await get('snapshot',{},'overlay')).draft.actions.length,0);
  s=await snap();await post('undo',{wishId:s.activeWishId,draftRevision:s.draft.draftRevision});
  await post('finish',{confirm:true});await post('reopen');
  await post('next');await post('skipAnimation');s=await snap();assert.equal(s.draft.actions.length,31);
  ok('timed settle without overlay, delta reconstruction, 30 undo/redo, undoable clear and early finish/reopen');
  await checkSharing();await checkHeldRequests();s=await snap();
  const retainedCmd=randomUUID(),retained=await post('settings',{cmdId:retainedCmd,settings:{hang:.35}});
  const batched={wishId:s.activeWishId,strokeId:randomUUID(),tool:'pen',color:'#332211',width:.011,
    points:[{x:.45,y:.55,p:.4}]};
  const oldest={...batched,cmdId:randomUUID(),draftRevision:s.draft.draftRevision};
  let receipt=await post('strokes',oldest),newest;
  for(let i=0;i<strokeReceiptLimit;i++){
    newest={...batched,cmdId:randomUUID(),draftRevision:receipt.draftRevision};
    receipt=await post('strokes',newest);
  }
  await plugin.destroy();plugin.init({dir,store:fakeStore});sessionId=null;await claim();
  const bounded=JSON.parse(fs.readFileSync(path.join(data,s.eventId,'manifest.json'),'utf8'));
  assert.equal(Object.keys(bounded.strokeReceipts).length,strokeReceiptLimit);
  assert(!Object.hasOwn(bounded.receipts,oldest.cmdId) && !Object.hasOwn(bounded.strokeReceipts,oldest.cmdId));
  assert.deepEqual(bounded.receipts[retainedCmd],retained);
  const beforeRetry=await snap();
  await post('strokes',oldest,409);assert.deepEqual(await post('strokes',newest),receipt);
  assert.deepEqual(await post('settings',{cmdId:retainedCmd,settings:{hang:.35}}),retained);
  const afterRetry=await snap();assert.equal(afterRetry.rev,beforeRetry.rev);
  assert.equal(afterRetry.draft.actions.at(-1).points.length,strokeReceiptLimit+1);
  ok('500 persisted stroke receipts, stale replay rejected after restart, non-stroke receipt retained');
  mode='live';
  const Export=require('../exporter'),Brush=require('../brush');
  assert.deepEqual(Brush.point(35,65,0,{left:10,top:20,width:50,height:90}),{x:.5,y:.5,p:.5});
  assert.equal(Brush.point(35,65,0,{left:10,top:20,width:50,height:90},'pen').p,0);
  const exportState=structuredClone(live);exportState.wishes[2].hidden=true;
  assert.equal(Export.plan(exportState,'wall4k').items.length,99);
  assert.throws(()=>Export.plan(exportState,'personal',live.cards[2].cardId),/隱藏/);
  assert.equal(Export.plan(exportState,'archive').items.length,99);
  let opened=0,drawn=0;
  const ctx={scale(){},translate(){},rotate(){},save(){},restore(){},strokeText(){},fillText(){},
    drawImage(){assert.equal(opened,1);drawn++;}};
  const output=await Export.render(exportState,{kind:'wall4k'},{
    canvas:(width,height)=>({width,height,getContext:()=>ctx}),rack:(target,backdrop,slots)=>{assert.equal(backdrop,exportState.settings.backdrop);assert.equal(slots,exportState.slots);},memorial:async()=>'memorial',
    board:(target,img,slot)=>{if(img==='memorial')assert.equal(slot.x,exportState.theme.writing.x);else{assert(slot.skew && slot.depth);drawn++;}},
    decode:async()=>{assert.equal(opened++,0);return {close(){opened--;}};}
  });
  assert.deepEqual([output.width,output.height,drawn,opened],[3840,2160,99,0]);
  const saved=await post('saveExport',{uploadId:images.originalUpload,width:1600,height:1400});
  assert.deepEqual(fs.readFileSync(saved.location),original);
  ok('public export visibility, 4K dimensions, sequential image release and server-side PNG save');
  await plugin.destroy();
  const blocker=require('node:net').createServer();
  await new Promise((resolve,reject)=>blocker.once('error',reject).listen(0,'127.0.0.1',resolve));
  const occupiedPort=blocker.address().port;
  let dev;
  try {
    dev=await require('../dev-server').start(occupiedPort);
    assert.notEqual(dev.server.address().port,occupiedPort);
    ok('occupied preferred port falls back to an OS-assigned loopback port');
    const {controlFlow,browserAPI,overlayModes,replacedEngine}=require('./control-flow');
    const endpoint=dev.base+'/api/plugins/'+plugin.uid;
    const res=await fetch(endpoint+'?op=bogus&role=overlay'),wrapped=await res.json();
    assert.equal(res.status,200);assert.equal(wrapped.code,400);assert.equal(wrapped.response.error,'未知讀取操作');
    const browser=browserAPI(dir,dev.base),overlay=new browser.Client('overlay');
    await overlay.synchronize();assert.deepEqual(overlay.state.theme.palette,theme.palette);
    assert.deepEqual(overlay.state.layout,live.layout);assert.equal(overlay.state.cards.length,100);
    await assert.rejects(overlay.request('GET',{op:'bogus'}),e=>e.status===400 && e.message===wrapped.response.error);
    const noType=await fetch(endpoint,{method:'POST',body:Buffer.from('{"op":"heartbeat"}')});
    assert.equal(noType.status,415);assert.equal((await noType.json()).code,'FST_ERR_CTP_INVALID_MEDIA_TYPE');
    const tooBig=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify('字'.repeat(350000))});
    assert.equal(tooBig.status,413);assert.equal((await tooBig.json()).statusCode,413);
    ok('VM client unwraps OneComme HTTP 200 success/error envelopes; transport rejects missing JSON type and bodies over 1 MiB');
    // Model an older snapshot response while still fetching both resources over HTTP.
    const legacy=browserAPI(dir,dev.base,async(url,options)=>{
      const response=await fetch(url,options);
      if(url.searchParams.get('op')!=='snapshot')return response;
      const payload=(await response.json()).response;delete payload.theme;delete payload.layout;
      return Response.json(payload);
    });
    const fallback=new legacy.Client('overlay');await fallback.synchronize();
    assert.deepEqual(fallback.state.theme,theme);assert.equal(fallback.state.layout.width,theme.rack.width);
    ok('raw payload compatibility and same-origin theme.json fallback for missing theme/layout');
    const pages=await Promise.all(['control','overlay'].map(async name=>{
      const r=await fetch(dev.base+'/plugins/'+plugin.uid+'/'+name+'.html');
      return {name,status:r.status,zh:/lang="zh-TW"/.test(await r.text())};
    }));
    assert(pages.every(p=>p.status===200 && p.zh),JSON.stringify(pages));
    const staticPath='/plugins/'+plugin.uid+'/';
    for(const [file,query] of [['overlay.html','mode=test'],['control.html','x=1'],['theme.json','v=1']]){
      const requestPath=staticPath+file+'?'+query;
      const missing=await fetch(dev.base+requestPath);
      assert.equal(missing.status,404);
      assert.deepEqual(await missing.json(),{message:'Route GET:'+requestPath+' not found',error:'Not Found',statusCode:404});
    }
    const rehearsal=await fetch(dev.base+staticPath+'overlay.html#test');
    assert.equal(rehearsal.status,200);await rehearsal.text();
    await overlayModes(dir,dev.base);await replacedEngine(dir,dev.base);
    ok('static paths accept fragments, reject queries with HTTP 404, and overlay hash changes load distinct event snapshots');
    for(const name of [...resources,'assets/rack/rack.png','assets/rack/front.png']){
      const r=await fetch(dev.base+'/plugins/'+plugin.uid+'/'+name);
      if(name.endsWith('.mp4'))assert.equal(r.headers.get('content-type'),'video/mp4');
      if(name.endsWith('.webm'))assert.equal(r.headers.get('content-type'),'video/webm');
      assert.equal(r.status,200,name);await r.arrayBuffer();
    }
    await controlFlow(dir,original,thumb,dev.base);
    ok('control page over HTTP: immediately eligible two-column CSV, individual/batch visibility, start reasons, delete/restore, checkbox rollback, delivery and commit');
    const writer=new browser.Client('control','test');await writer.claim(true);await writer.synchronize();
    const csv='暱稱,願望\n春,平安\n夏,\n秋,相聚';
    const report=await writer.command('import',{csv});
    assert.equal(report.rows.length,2);assert.equal(report.errors.length,1);
    const duplicate='暱稱,願望\n控制頁測試,平安\n缺值,';
    assert((await writer.command('import',{csv:duplicate})).rows[0].flags.includes('相同投稿'));
    const kept=await writer.command('import',{csv:duplicate,confirm:true});
    assert.equal(kept.imported,1);assert.equal(kept.skipped,1);
    await assert.rejects(writer.command('import',{csv:'願'.repeat(240000)}),e=>e.status===413 && /700 KiB/.test(e.message));
    await assert.rejects(writer.command('import',{csv:'"'.repeat(550000)}),e=>e.status===413 && /編碼後/.test(e.message));
    const refused=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      role:'control',mode:'test',sessionId:writer.sessionId,cmdId:randomUUID(),op:'import',csv:'a'.repeat(700*1024+1)})});
    assert.equal(refused.status,200);assert.equal((await refused.json()).code,400);
    ok('CSV preview exposes rows/errors and UTF-8 / escaped-JSON limits protect both direct and browser requests');
  }finally{
    try{if(dev)await dev.close();}finally{await new Promise(resolve=>blocker.close(resolve));}
  }
  ok('loopback HTTP on ephemeral port: both pages and public API snapshot');
  console.log(groups+' groups passed');
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{
  await plugin.destroy();
  if(previous===undefined)delete process.env.MUWISH_DATA_DIR;else process.env.MUWISH_DATA_DIR=previous;
  // data was created by mkdtemp above and is never taken from configuration.
  fs.rmSync(data,{recursive:true,force:true});
});

