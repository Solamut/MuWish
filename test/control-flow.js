'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {setTimeout:delay}=require('node:timers/promises'),{randomUUID}=require('node:crypto');
function browserAPI(root,base,transport=fetch,WishLayout=require('../layout'),globals={}){
  const page=base+'/plugins/com.tian.muwish/control.html';
  const context=vm.createContext({WishLayout,fetch:(url,options)=>transport(new URL(url,page),options),AbortSignal,
    crypto:require('node:crypto').webcrypto,URLSearchParams,TextEncoder,btoa,setTimeout,clearTimeout,AbortController,Blob,URL,...globals});
  vm.runInContext(fs.readFileSync(path.join(root,'api.js'),'utf8'),context,{filename:'api.js'});
  return context.WishAPI;
}

// Only rasterization, pointer capture and the clock driving each poll are fixtures.
async function controlFlow(root,original,thumb,base){
  const {Controller,importTemplate}=await import('../ui/src/controller.js');
  const {Editor,commitShortcut}=await import('../ui/src/editor.js');
  const {cardImages,previewScene}=await import('../ui/src/media.js');
  const {rosterRow}=await import('../ui/src/roster.js');
  const pngs=[],ops=[],rendered=[],prompts=[];
  let offline=true,failCommit=false,pendingCommit=false,lastCommit,storageWarning='',allow=true;
  const api=browserAPI(root,base,async(url,options)=>{
    if(offline)throw new TypeError('fetch failed');
    const body=options.body && JSON.parse(options.body);
    if(body?.op==='commit'){
      lastCommit=body;
      if(failCommit)return Response.json({code:503,response:{error:'儲存空間不足',protocol:api.protocol}});
      if(pendingCommit)return Response.json({code:200,response:{pending:true}});
    }
    if(storageWarning && url.searchParams.get('op')==='snapshot'){
      const payload=await (await fetch(url,options)).json();
      payload.response.storageWarning=storageWarning;return Response.json(payload);
    }
    return fetch(url,options);
  });
  class Client extends api.Client {
    async request(method,fields){
      const result=await super.request(method,fields);
      if(method==='POST')ops.push(fields.op);
      return result;
    }
    async poll(draw,onError){
      this.refresh=async()=>{
        try{const changes=await this.synchronize();await draw(this.state,changes);}
        catch(e){this.state=null;onError(e);}
      };
      await this.refresh();
    }
  }
  const Layout=globalThis.WishLayout=require('../layout'); // A page global in the browser.
  class Sheet {
    thumbnail(canvas){return canvas;}
    reset(){this.ready=false;}
    async show(key,draft,wish,theme){assert(theme.palette.paper);rendered.push(key);this.ready=true;}
    local(){assert(this.ready);}
  }
  const scene={canvas:(width,height)=>({width,height,getContext:()=>({drawImage(){}})}),
    face:async()=>({url:''}),rack:()=>({}),image:()=>({}),board:slot=>{assert(slot.width && slot.depth);return {};},svg:()=>({})};
  const exporter={png:async canvas=>{pngs.push([canvas.width,canvas.height]);return new Blob([canvas.width===Layout.raster.width?original:thumb]);}};
  const location=new URL('/plugins/com.tian.muwish/control.html#test',base);
  const app=new Controller({newClient:mode=>new Client('control',mode),
    confirm:msg=>{prompts.push(msg);return allow;},replaceHash:hash=>{location.hash=hash;},
    cardImages:(s,w,c)=>cardImages(s,w,c,scene,{Sheet},exporter)},api.modeFromHash(location.hash));
  const canvas={getBoundingClientRect:()=>({left:0,top:0,width:350,height:630}),
    setPointerCapture(id){this.capture=id;},hasPointerCapture(id){return this.capture===id;},releasePointerCapture(){this.capture=null;}};
  let cursor;
  const editor=app.editor=new Editor(app,canvas,new Sheet(),require('../brush'),v=>{cursor=v;});
  async function until(predicate){
    const limit=Date.now()+6000;
    while(!predicate()){if(Date.now()>limit)assert.fail('control timed out: '+app.alert);await delay(5);}
  }
  async function ok(operation){await operation;assert.equal(app.alert,'');assert(app.ready);}
  // A second control page on the same event.
  async function sharedPages(){
    const services={...app.services,newClient:mode=>new Client('control',mode)},page=new Controller(services,'test');
    const pad={...canvas},pen=page.editor=new Editor(page,pad,new Sheet(),require('../brush'),()=>{});
    const draw=(target,x)=>{target.down({...pointer,clientX:x});target.move({...pointer,clientX:x+9});target.end(3);};
    const pointer={pointerId:3,isPrimary:true,button:0,clientX:0,clientY:315,pressure:0,preventDefault(){}};
    const settled=()=>until(()=>!editor.dirty && !pen.dirty);
    try{
      await page.connect();await app.client.refresh();page.view(true);app.view(true);
      assert.equal(page.alert,'');assert(page.ready && app.ready);
      if(!app.drawing){await app.perform('next');if(app.state.animation)await app.skipAnimation();await page.client.refresh();}
      const count=app.state.draft.actions.length;
      draw(editor,20);draw(pen,200);draw(editor,60);draw(pen,240);await settled();
      await app.client.refresh();await page.client.refresh();
      assert.equal(app.state.draft.actions.length,count+4);assert.deepEqual(page.state.draft,app.state.draft);
      // Each page edits with an outdated revision and still succeeds.
      await ok(app.edit('undo').then(()=>app.run(()=>{})));
      await page.run(()=>page.edit('showText',{value:true}));assert.equal(page.alert,'');
      // A new version: ink that was not sent yet moves to the reloaded page.
      const inked=app.state.draft.actions.length;
      pen.pump=async()=>{};draw(pen,150);delete pen.pump;page.csv='暱稱,願望';
      const left=JSON.parse(JSON.stringify(page.leave()));assert(left.live && left.ink.length && !pen.dirty);
      page.live=false;page.csv='';page.arrive(left);assert(page.live);assert.equal(page.csv,'暱稱,願望');page.csv='';
      await page.resendInk();await page.sync();assert.equal(page.alert,'');assert.equal(page.state.draft.actions.length,inked+1);
      page.busy=true;assert.equal(page.leave(),undefined);page.busy=false;await app.client.refresh();
      draw(pen,100);await settled();await app.run(()=>app.edit('stamp',{auto:true}));assert.equal(app.alert,'');
      // The card is put away elsewhere while this page still has ink to send.
      pen.down({...pointer,clientX:120});
      await app.run(()=>app.command('cancelRetrieve'));assert.equal(app.alert,'');
      pen.move({...pointer,clientX:140});pen.end(3);await until(()=>!pen.dirty);
      assert.match(page.alert,/另一個分頁/);assert(!pen.failure);await page.client.refresh();
      // A lost session is renewed without a message.
      app.client.sessionId=randomUUID();await ok(app.perform('settings',{settings:{hang:.3}}));
    }finally{page.stop();}
  }
  try{
    await app.connect();assert.match(app.alert,/無法連線/);assert(app.showReconnect && !app.canCommit);
    offline=false;await ok(app.reconnect());
    assert.equal(app.mode,'test');assert.equal(app.obsLink,'overlay.html#follow');
    await ok(app.resetTest());assert(app.csvOpen && !app.moreOpen);
    assert(rendered.includes(app.state.eventId+'/idle'));
    const preview=await previewScene(app.state,app.state.layout,false,true,app.client,scene,require('../layout'));
    assert(preview.nodes.length>=2);
    const template=Buffer.from(await importTemplate().arrayBuffer());
    assert.equal(template.subarray(0,3).toString('hex'),'efbbbf');assert.equal(template.toString('utf8'),'\uFEFF暱稱,願望\r\n');
    app.testCSV();await until(()=>app.preview);
    assert.equal(app.importLabel,'確認匯入 5 筆');assert.equal(app.startReason,'尚未匯入投稿');
    await ok(app.importCSV());
    app.roster.select(app.roster.rows[0].wishId,true);assert.equal(app.roster.allChecked,'indeterminate');
    app.roster.selectAll(true);assert.equal(app.roster.selected.size,5);
    const confirmations=prompts.length;
    for(const [label,hidden] of [['批次隱藏',true],['取消隱藏',false]]){
      const before=app.state.rev,n=ops.length;await ok(app.batch('setHidden',{hidden},label));
      assert.equal(app.state.rev,before+1);assert.deepEqual(ops.slice(n),['setHidden']);
      assert.equal(app.startReason,hidden?'全部投稿都已隱藏':'可開始 5 筆');
      assert.equal(app.canStart,!hidden);assert(app.state.wishes.every(w=>w.hidden===hidden));
    }
    assert.equal(prompts.length,confirmations);
    await ok(app.resetTest());
    app.setCSV('nickname,wish\n控制頁測試,平安\n海桐,相聚\n阿蘭,開花\n缺願望,');
    assert(!app.preview);await until(()=>app.preview);
    assert.equal(app.importLabel,'確認匯入 3 筆');assert.match(app.preview.errors[0],/缺值/);
    const previews=ops.filter(op=>op==='import').length;await app.checkCSV();
    assert(ops.filter(op=>op==='import').length>previews);assert.equal(app.state.wishes.length,0);
    await ok(app.importCSV());assert.equal(app.state.wishes.length,3);assert.match(app.importResult,/略過 1 筆/);
    assert(!app.csvOpen);assert.equal(app.roster.visible.length,3);
    assert.match(rosterRow(app.roster.rows[0],app.state).hiddenLabel,/控制頁測試/);
    assert.match(app.currentText,/啾桃送上第一張/);assert(app.canStart);assert.equal(app.startReason,'可開始 3 筆');
    await ok(app.start());assert.equal(app.state.phase,'DELIVERY');assert(app.live);
    const viewer=new api.Client('overlay','test'),publicState=()=>viewer.request('GET',{op:'snapshot'});
    assert((await publicState()).animation.incoming);assert.equal(app.moreLabel,'更多操作');assert(!app.moreOpen);
    assert(app.state.animation && !app.showNext && !app.drawing && !app.canCommit);assert.match(app.commitReason,/交接/);
    await ok(app.skipAnimation());assert.equal(app.state.phase,'DRAWING');assert((await publicState()).draft);
    app.view(false);
    const third=app.roster.rows[2].wishId,beforeEdit=app.state.rev;app.roster.select(third,true);
    await ok(app.perform('setHidden',{wishIds:[third],hidden:true}));assert.equal(app.state.rev,beforeEdit+1);
    assert(app.roster.visible[2].hidden);
    await ok(app.batch('deleteWishes',{},'刪除'));assert.match(prompts.at(-1),/1 筆.*刪除/);
    assert.equal(app.roster.visible.length,2);assert.equal(app.roster.selected.size,0);
    app.roster.showDeleted=true;assert.equal(app.roster.visible.length,3);assert(app.roster.visible[2].deleted);
    await ok(app.rowAction(app.roster.visible[2],'復原','restoreWishes',{wishIds:[third]}));assert(!app.roster.visible[2].deleted);
    app.roster.showDeleted=false;assert.equal(app.roster.visible.length,3);assert(app.roster.visible[2].hidden);
    app.view(true);assert(app.drawing && !app.state.animation && app.canCommit);
    app.moreOpen=true;await ok(app.perform('setAutoNext',{value:false}));assert(!app.state.autoNext && !app.showNext);
    app.view(false);assert(!app.moreOpen);
    await app.perform('setHidden',{wishIds:[app.roster.rows[0].wishId],hidden:true});
    assert.match(app.alert,/請先跳過/);assert(!app.roster.rows[0].hidden);
    app.view(true);assert(app.live);
    const pointer={pointerId:3,isPrimary:true,button:0,clientX:175,clientY:315,pressure:0,preventDefault(){}};
    editor.down(pointer);assert.equal(canvas.capture,3);assert(cursor.diameter>0);
    editor.move({...pointer,clientX:180});editor.end(3);assert.equal(canvas.capture,null);
    const shortcut={ctrlKey:true,key:'Enter',target:{closest:()=>null},preventDefault(){}};
    commitShortcut({...shortcut,isComposing:true},false,app);
    for(const field of ['input','textarea','[role=checkbox]','[role=combobox]','[role=listbox]']){
      const target={closest:selector=>selector.split(',').includes(field)?target:null};
      assert.equal(commitShortcut({...shortcut,target},false,app),undefined,'editing '+field+' must not commit');
    }
    assert(!app.busy);await ok(commitShortcut(shortcut,false,app));
    assert.equal(app.state.cards.length,1);assert(!Object.hasOwn(lastCommit,'slotId'));
    const hung=(await publicState()).cards;assert.equal(hung.length,1);assert.equal(hung[0].cardId,app.roster.rows[0].cardId);
    assert.deepEqual(hung[0].slot,app.state.slots[0]);assert(!Object.hasOwn(lastCommit,'shrink'));
    assert.deepEqual(pngs,[[1600,1400],[480,420]]);
    assert(ops.indexOf('strokes')<ops.indexOf('uploadChunk') && ops.indexOf('uploadChunk')<ops.indexOf('commit'));
    await ok(app.skipAnimation());assert.equal(app.state.phase,'WAIT_NEXT');assert(app.showNext);
    await ok(app.perform('next'));assert(!app.showNext && app.state.animation);
    await ok(app.skipAnimation());app.moreOpen=true;await ok(app.retrieve());
    const stroke=app.state.draft.actions[0];assert.equal(stroke.points.length,2);assert.equal(stroke.points[0].p,.5);
    const rehearsalId=app.state.eventId,linked=new api.Client('overlay',api.modeFromHash('#follow'));
    await linked.synchronize();assert.equal(linked.state.eventId,rehearsalId);
    for(const [mode,fragment] of [['live',''],['test','#test']]){
      await app.switchMode(mode);await until(()=>app.mode===mode && app.ready);
      assert.equal(location.href,base+location.pathname+fragment);
      await linked.synchronize();assert.equal(linked.state.eventId,app.state.eventId);
      assert.equal(app.state.eventId===rehearsalId,mode==='test');
      if(mode==='live'){
        allow=false;const rev=app.state.rev;app.roster.selectAll(true);
        await ok(app.batch('setHidden',{hidden:true},'批次隱藏'));
        assert.match(prompts.at(-1),/100 筆.*批次隱藏/);assert.equal(app.state.rev,rev);allow=true;
      }
    }
    failCommit=true;await app.commit();assert.match(app.alert,/掛籤未獲確認.*儲存空間不足/);
    assert(app.showReconnect);
    failCommit=false;storageWarning='儲存檢查點失敗';await app.reconnect();
    assert.equal(app.alert,storageWarning);assert(app.ready && app.showReconnect);
    storageWarning='';await ok(app.reconnect());
    const slot=app.slots[0].slotId;
    app.slot=String(slot);app.moreOpen=false;pendingCommit=true;
    await app.commit();assert.equal(lastCommit.slotId,slot);
    assert(app.moreOpen && app.focusSlot);assert.equal(app.slot,'');
    pendingCommit=false;
    await sharedPages();
  }finally{app.stop();}
}
// OneComme comes back with another version of the plugin while pages are open.
async function replacedEngine(root,base){
  const script=base+'/plugins/com.tian.muwish/api.js',href=base+'/plugins/com.tian.muwish/overlay.html';
  let answer={},reloads=0,fetched=[],kept=new Map(),free=true;
  const open=()=>{
    const api=browserAPI(root,base,async(url,options)=>{
      if(options.cache==='reload'){fetched.push(String(url));return fetch(url,options);}
      const result=await (await fetch(url,options)).json();Object.assign(result.response,answer);return Response.json(result);
    },undefined,{location:{href:href+'#test',reload(){reloads++;}},document:{querySelectorAll:()=>[{src:script}]},
      performance:{getEntriesByType:()=>[]},sessionStorage:{getItem:k=>kept.get(k)??null,setItem:(k,v)=>kept.set(k,v)}});
    api.page.beforeReload=()=>free;return new api.Client('overlay','test');
  };
  const viewer=open();await viewer.synchronize();await viewer.synchronize();assert.equal(reloads,0);
  answer={version:'9.9.9'};free=false;
  await assert.rejects(viewer.synchronize(),/載入新版/);assert.equal(reloads,0); // Unsent work holds the page back.
  free=true;await assert.rejects(viewer.synchronize(),/載入新版/);
  assert.equal(reloads,1);assert.deepEqual(new Set(fetched),new Set([href,script]));
  await open().synchronize();assert.equal(reloads,1);
  answer={version:'10',protocol:99};
  await assert.rejects(open().synchronize(),/載入新版/);assert.equal(reloads,2);
  await assert.rejects(open().synchronize(),/清除瀏覽器快取/);assert.equal(reloads,2);
  answer={version:'0.6.3-alpha',protocol:4};
  await assert.rejects(open().synchronize(),/重新開啟/);assert.equal(reloads,2);
}
async function overlayModes(root,base){
  const html=fs.readFileSync(path.join(root,'overlay.html'),'utf8'),source=fs.readFileSync(path.join(root,'overlay.js'),'utf8');
  // Still layers first, then the sheet, then the one canvas that moves.
  assert.match(html,/<video id="backdrop"[^]*<img id="rack"[^]*<svg id="stage"[^]*id="live-paper"[^]*<canvas id="actors"/);
  assert.equal(html.match(/<video/g).length,1);assert.doesNotMatch(source,/toDataURL/);
  const api=browserAPI(root,base),win=new EventTarget(),location={hash:'#mode=test'};
  const clients=[];
  class Viewer extends api.Client {
    poll(){this.running=true;this.snapshot=this.synchronize();clients.push(this);}
  }
  const node={dataset:{},style:{},getContext:()=>node,append(){},toggleAttribute(){},removeAttribute(){},replaceChildren(){},remove(){}};
  const motion=new EventTarget();motion.matches=true;
  const video=()=>({paused:false,pause(){this.paused=true;},async play(){this.paused=false;}});
  const videos={backdrop:video()};
  const sound={visible:true,active:true,silence(){}};
  const document={hidden:false,addEventListener(){},getElementById:id=>videos[id] || node};
  vm.runInNewContext(source,{
    document,window:win,location,matchMedia:()=>motion,cancelAnimationFrame(){},
    WishAPI:{...api,Client:Viewer},setTimeout,clearTimeout,WishScene:{canvas:()=>node,png:async()=>null},WishPaper:{Sheet:class{reset(){}}},
    WishSound:function(){return sound;}
  },{filename:'overlay.js'});
  await clients[0].snapshot;
  for(const v of Object.values(videos)){assert.equal(v.autoplay,false);assert(v.paused);}
  for(const reduced of [false,true]){
    motion.matches=reduced;motion.dispatchEvent(new Event('change'));
    for(const v of Object.values(videos)){assert.equal(v.autoplay,!reduced);assert.equal(v.paused,reduced);}
  }
  assert.equal(clients[0].mode,'test');
  // New pages served by an older plugin still in memory must refuse to draw.
  const newer=browserAPI(root,base,fetch,{defaults:{version:require('../layout').defaults.version+1}});
  const stale=new newer.Client('overlay','test');
  await assert.rejects(stale.synchronize(),/重新開啟/);assert.equal(stale.state,null);
  for(const hash of ['#test','','#test']){
    location.hash=hash;win.dispatchEvent(new Event('hashchange'));
    await clients.at(-1).snapshot;
  }
  assert.deepEqual(clients.map(c=>c.mode),['test','live','test']);
  assert.deepEqual(clients.map(c=>c.running),[false,false,true]);
  assert.notEqual(clients[0].state.eventId,clients[1].state.eventId);
  assert.equal(clients[0].state.eventId,clients[2].state.eventId);
  const {backdrop}=videos,obs=visible=>{
    sound.visible=visible;win.dispatchEvent(Object.assign(new Event('obsSourceVisibleChanged'),{detail:{visible}}));
  };
  motion.matches=false;motion.dispatchEvent(new Event('change'));assert(!backdrop.paused);
  obs(false);assert(backdrop.paused);obs(true);assert(!backdrop.paused);
  win.dispatchEvent(new Event('pagehide'));
  assert(backdrop.paused);assert(clients.every(c=>!c.running));
  win.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
  assert(!backdrop.paused);assert.equal(clients.length,4);assert(clients[3].running);await clients[3].snapshot;
  win.dispatchEvent(new Event('pagehide'));
}
module.exports={controlFlow,browserAPI,overlayModes,replacedEngine};

