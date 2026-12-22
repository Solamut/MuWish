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
const original=fixturePNG(1000,1800),thumb=fixturePNG(200,360);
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
  const show={op:'setHidden',wishIds:[s.wishes[1].wishId],hidden:false};
  const flying=structuredClone(s);
  Core.apply(flying,show);assert.equal(flying.slots.length,1);
  Core.apply(flying,{op:'skipAnimation'});assert.equal(flying.slots.length,2);
  run('skipAnimation');assert.equal(s.cards[0].presentationStatus,'hung');assert.equal(s.slots.length,1);
  const locked=structuredClone(s);
  Core.apply(locked,{op:'layout',locked:true});Core.apply(locked,show);
  assert.equal(locked.slots.length,1);assert.equal(locked.layoutRevision,s.layoutRevision);
  Core.apply(s,show);assert.equal(s.slots.length,2);assert.equal(s.layoutRevision,locked.layoutRevision+1);
  const card=s.cards[0],base=s.slots.find(slot=>slot.slotId===card.slotId);
  assert(base);assert.equal(card.slot.slotId,base.slotId);assert.equal(card.slot.scale,base.scale*.6);
  assert.equal(card.layoutRevision,s.layoutRevision);
  Core.apply(s,{...show,hidden:true});assert.equal(s.slots.length,2);
  Core.apply(s,show);run('next');run('skipAnimation');assert.equal(commit().result.pending,false);
  run('skipAnimation');
  const before=structuredClone(s),place=Layout.place;
  try{
    Layout.place=(slots,used,...args)=>used.length?null:place(slots,used,...args);
    run('import',{csv:csvHeader+'\n丙,川,0',confirm:true});
  }finally{Layout.place=place;}
  assert.equal(s.wishes.length,3);assert.deepEqual(s.slots,before.slots);
  assert.deepEqual(s.cards,before.cards);assert.equal(s.layoutRevision,before.layoutRevision);
  ok('live rack growth preserves shrink, respects animation and lock, and rolls back failed placement');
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
      if(kind==='test')assert.deepEqual(s.slots.map(slot=>slot.row),[0,1]);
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
async function checkRackMigration(){
  const Core=require('../core'),s=Core.fresh('live'),root=path.join(data,'old-rack');
  const disk=new Storage(root,s.eventId),store={...fakeStore,store:{event_live:s.eventId}};
  Core.apply(s,{op:'import',csv:'nickname,wish\nA,1\nB,2\nC,3\nD,4',confirm:true});
  Object.assign(s.layout,{x:60,y:100,width:680,height:900,rows:4,cols:1,spacing:5});
  const ink={left:.1,top:.2,right:.85,bottom:.95};
  s.cards=s.wishes.map((w,i)=>{
    const slot=s.slots[i]={...s.slots[i],x:400,y:140+i*160,row:i};
    const name=w.cardId+'-v1.png',originalRef='cards/'+name,thumbRef='thumbs/'+name;
    fs.writeFileSync(path.join(disk.dir,originalRef),original);fs.writeFileSync(path.join(disk.dir,thumbRef),thumb);
    w.status='committed';
    return {cardId:w.cardId,wishId:w.wishId,contentVersion:1,originalRef,thumbRef,slot,slotId:slot.slotId,
      inkBounds:ink,presentationStatus:'hung',layoutRevision:s.layoutRevision};
  });
  s.phase='READY_FINISH';s.locked=true;
  disk.save(s,null,true);
  const zip=disk.backup(s,randomUUID());
  function checkRack(state){
    assert.deepEqual(state.layout,{...Layout.defaults,cols:1,spacing:5});assert(state.locked);
    assert.equal(state.slots.length,3);assert.equal(state.layoutRevision,s.layoutRevision+1);
    const used=[];
    for(const [i,c] of state.cards.entries()){
      assert.deepEqual(c.inkBounds,ink);assert.equal(c.cardId,s.cards[i].cardId);
      assert.equal(c.layoutRevision,state.layoutRevision);
      if(i<3){
        const slot=state.slots[i];
        assert.equal(slot.y,Layout.hangY(i,slot.x));
        assert.deepEqual(c.slot,Layout.place(state.slots,used,ink,state.layout));assert.equal(c.slotId,slot.slotId);
        assert.equal(c.presentationStatus,'hung');used.push(c);
      }else{
        assert.equal(c.slot,null);assert.equal(c.slotId,null);assert.equal(c.presentationStatus,'pending');
        assert.equal(state.wishes[i].status,'pending');assert.equal(state.phase,'WAIT_NEXT');
      }
    }
  }
  process.env.MUWISH_DATA_DIR=root;
  try{
    plugin.init({dir,store});await claim();
    const loaded=await snap();checkRack(loaded);assert.equal(loaded.rev,s.rev+1);
    assert.deepEqual(disk.load().cards,loaded.cards);
    await plugin.destroy();plugin.init({dir,store});sessionId=null;await claim();
    const reopened=await snap();assert.equal(reopened.rev,loaded.rev);assert.deepEqual(reopened.cards,loaded.cards);
    await post('restoreBackup',{uploadId:await upload(fs.readFileSync(zip)),confirm:true});checkRack(await snap());
  }finally{
    await plugin.destroy();process.env.MUWISH_DATA_DIR=data;sessionId=null;
  }
  ok('old rack on load and restore: beam placement, ink bounds, pending overflow and stable reopen');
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
  const a=Layout.area();
  assert.deepEqual([a.x,a.x+a.width],[236,737]);
  assert.equal(a.y,Math.floor(Layout.hangY(0,a.x)));
  assert.deepEqual([0,1,2].map(row=>[Layout.hangY(row,230),Layout.hangY(row,710)]),
    [[520,578],[648,686],[780,795]]);
  const height=Layout.plan(1)[0].height;
  assert.equal(height,Layout.hangY(1,737)-Layout.hangY(0,737)-4);
  assert(Math.abs(a.y+a.height-Layout.hangY(2,a.x+a.width)-height)<2);
  const legacy=Layout.configure({x:-10,y:0,width:680,height:900,rows:1,cols:1});
  assert.deepEqual(legacy,{...Layout.defaults,...a,rows:3,cols:1});
  assert.deepEqual(Layout.defaults,require('../theme.json').rack);
  assert.equal(Layout.capacity(legacy),3);assert.throws(()=>Layout.plan(4,legacy),/容量/);
  assert.equal(Layout.capacity(Layout.defaults),100);assert.equal(Layout.capacity({cols:40}),100);
  const edge=Layout.plan(1,{angle:0})[0];
  edge.x=a.x+a.width-edge.width*.48;edge.y=Layout.hangY(0,edge.x);
  const shifted=Layout.place([edge],[],Layout.full,Layout.defaults);
  assert.equal(shifted.x,edge.x-edge.width*.04);assert(Math.abs(shifted.y-Layout.hangY(0,shifted.x))<.01);
  for(const seed of ['fixed',21])for(let n=1;n<=100;n++){
    const o=Layout.defaults,slots=Layout.plan(n,o,seed),used=[];
    assert.deepEqual(slots,Layout.plan(n,o,seed));assert.equal(slots.length,n);
    const ink={left:.11,top:.05,right:.9,bottom:.91};
    for(const s of slots){
      assert(s.row>=0 && s.row<3);
      assert(Math.abs(s.y-Layout.hangY(s.row,s.x))<.01);
      const outline=Layout.polygon(s),b=Layout.box(outline);
      if(s.row<2)assert(b.bottom<Layout.hangY(s.row+1,s.x));
      assert(b.left>=a.x-.0001 && b.right<=a.x+a.width+.0001 && b.top>=a.y-.0001 && b.bottom<=a.y+a.height+.0001);
      assert(Math.abs(s.rotation)<=3);assert(Math.abs(s.width/s.height-5/9)<1e-9);
      for(const u of used){
        const other=Layout.box(Layout.polygon(u.slot));
        const overlap=Math.min(b.right,other.right)-Math.max(b.left,other.left);
        if(u.slot.row===s.row)assert(overlap<=s.width*.12+.001);
        else if(overlap>0)assert(other.bottom<=b.top+.001);
        assert(!Layout.intersects(Layout.polygon(s,ink),Layout.polygon(u.slot,ink)));
      }
      assert(Layout.fits(s,ink,used,o));used.push({slot:s,inkBounds:ink});
    }
    const last=slots.filter(s=>s.row===slots.at(-1).row);
    assert(Math.abs((last[0].x+last.at(-1).x)/2-a.x-a.width/2)<1e-6);
  }
  ok('all layouts 1..100, rotated bounds, overlap limits, SAT, last row and deterministic transforms');
  const Timeline=require('../timeline'),theme=require('../theme.json'),slot=Layout.plan(1)[0];
  const anim={start:0,kind:'hang',incoming:true,animationId:'wish-a'},k=theme.timings;
  const carried=Timeline.sample(anim,4499.999,theme,slot),released=Timeline.sample(anim,4500,theme,slot);
  assert.equal(carried.incoming.parent,'mouth');assert.equal(released.incoming.parent,'stage');
  assert(Math.abs(carried.incoming.x-released.incoming.x)<.001 && Math.abs(carried.incoming.y-released.incoming.y)<.001);
  assert.equal(Timeline.sample(anim,4000,theme,slot).outgoing.x,slot.x);
  const settling=Timeline.sample(anim,k.still-1,theme,slot).outgoing;
  assert(Math.abs(settling.rotation-slot.rotation)<.5);
  assert(Math.abs(settling.x-slot.x)<1 && Math.abs(settling.y-slot.y)<1);
  const still=Timeline.sample(anim,k.still,theme,slot).outgoing;
  for(const key of ['x','y','width','height','rotation'])assert.equal(still[key],slot[key]);
  const sparksAt=t=>Timeline.sparks(anim,t,theme,slot),arrivalSparks=sparksAt(k.hang+100);
  assert.deepEqual(Timeline.sparks({...anim,kind:'delivery'},k.hang+100,theme,slot),[]);
  assert.deepEqual(Timeline.sparks(anim,k.hang+100,theme,null),[]);
  assert.deepEqual(sparksAt(k.zoom-1),[]);assert.deepEqual(sparksAt(k.fly),[]);
  const motes=sparksAt((k.zoom+k.fly)/2);
  assert(motes.length && motes.every(p=>p.shape==='dot' && p.color===theme.palette.glow));
  assert(arrivalSparks.some(p=>p.shape==='dot') && arrivalSparks.some(p=>p.shape==='petal'));
  assert(sparksAt(k.hang).every(p=>p.x===slot.x && p.y===slot.y));
  assert.deepEqual(arrivalSparks,sparksAt(k.hang+100));
  assert.deepEqual(sparksAt(k.hang+900),[]);assert.deepEqual(sparksAt(k.hang+1000),[]);
  const dust=arrivalSparks.slice(16),falling=sparksAt(k.hang+600).slice(16);
  assert.equal(dust.length,14);
  assert(dust.every((p,i)=>p.shape==='dot' && p.color===theme.palette.glow && p.y>slot.y &&
    falling[i].y>p.y && falling[i].opacity<p.opacity));
  for(let t=0;t<=k.still;t+=50)assert(sparksAt(t).length<=30);
  const [grip,opening,open]=[k.release-400,k.release-150,k.release].map(t=>Timeline.sample(anim,t,theme,slot).mascot.mouth);
  assert(grip===0 && opening>0 && opening<1 && open===1);
  assert.equal(Timeline.sample(anim,7200,theme,slot).mascot.visible,false);
  assert.equal(Timeline.sample({...anim,incoming:false},4500,theme,slot).incoming,null);
  assert.equal(Timeline.sample({...anim,kind:'delivery'},0,theme,slot).outgoing,null);
  ok('timeline branches, cord settle, deterministic limited particles and continuous world-space mouth release');
  checkPlanGrowth();
  await checkMigration();
  await checkRackMigration();
  plugin.init({dir,store:fakeStore});
  await claim();await post('claimWriter',{sessionId:undefined},409);
  await expect(api('POST',{op:'settings',role:'overlay',sessionId,settings:{mute:true}}),409);
  await get('snapshot',{sessionId:randomUUID()},'control',409);
  await get('image',{ref:'../manifest.json'},'overlay',400);
  await post('start',{},409);
  ok('single writer, read-only overlay, control credentials, invalid ref and empty start');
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
  assert.equal((await get('snapshot',{},'overlay')).draft,null);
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
  assert.equal(s.phase,'READY_FINISH');await post('seal',{confirm:true});s=await snap();assert.equal(s.phase,'SEALED');
  assert.equal(new Set(s.cards.map(c=>c.slotId)).size,100);
  const last=s.cards[99];await post('retrieve',{cardId:last.cardId});s=await snap();
  await strokes(s);s=await snap();await post('commit',commitFields(s,images));await post('skipAnimation');s=await snap();
  assert.equal(s.phase,'SEALED');assert.equal(s.cards.length,100);assert.equal(s.cards[99].contentVersion,2);assert.deepEqual(s.cards[99].slot,last.slot);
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
  mode='test';await post('resetTest',{confirm:true});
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
    canvas:(width,height)=>({width,height,getContext:()=>ctx}),rack:()=>{},
    decode:async()=>{assert.equal(opened++,0);return {close(){opened--;}};}
  });
  assert.deepEqual([output.width,output.height,drawn,opened],[3840,2160,99,0]);
  const saved=await post('saveExport',{uploadId:images.originalUpload,width:1000,height:1800});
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
    const {controlFlow,browserAPI,overlayModes}=require('./control-flow');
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
    await overlayModes(dir,dev.base);
    ok('static paths accept fragments, reject queries with HTTP 404, and overlay hash changes load distinct event snapshots');
    for(const name of [...resources,'assets/rack/rack.png']){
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

