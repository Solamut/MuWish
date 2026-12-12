'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const buttons=Array.from(document.querySelectorAll('button[data-act]'));
  const phaseNames={IDLE:'待機',DELIVERY:'演出中 · 送籤',DRAWING:'書寫中',COMMITTING:'存檔中',FOCUS:'演出中 · 祝福',
    FLYING:'演出中 · 飛入',SETTLING:'演出中 · 掛定',HANDOFF:'演出中 · 交接',WAIT_NEXT:'等待送籤',READY_FINISH:'可完成儀式',SEALED:'已封存'};
  const soundNames={master:'主音量',float:'浮籤',blessing:'祝福',hang:'掛定風鈴',finish:'封存'};
  const csvHeader='暱稱,願望';
  const rehearsalCSV=[csvHeader,'星芽,願家人安好','月棠,一起看海','小栗,新工作順利','晴禾,完成畫冊','冬柚,明年再見'].join('\r\n');
  const sound=new WishSound(),form=el('layout-form');
  const modeHash=mode=>mode==='test'?'#test':'';
  let client=new WishAPI.Client('control',WishAPI.modeFromHash(location.hash));
  let state,connected=false,busy=false,live=false,csvPreview,previewKey,previewGeneration=0,layoutDirty=false;
  let lastLayout,lastCards,lastSettings,lastSlots,lastMemorial,reconnectTimer,lastCSVEvent,hadWishes;
  let connectionMessage='',writerConflict=false,operationError='',retryable=false;
  let csvTimer,csvGeneration=0;
  const editor=new WishEditor(el('paper'),{client:()=>client,available:()=>live && connected && !busy,
    status:status,problem:msg=>notice(msg,true),stamp:p=>execute(()=>edit('stamp',p))});
  const currentWish=()=>state?.wishes.find(w=>w.wishId===state.activeWishId);
  const isLiveEvent=()=>live || (state && state.phase!=='IDLE');
  const eligible=w=>!w.deleted && !w.hidden && w.status==='pending';
  const roster=WishRoster.create(execute,command,eligible);
  const ask=(message,always=false)=>!(always || isLiveEvent()) || window.confirm(message);
  function notice(message='',error=false,retry=false){
    operationError=error?message:'';
    retryable=error && retry;
    el('notice').textContent=error?'':message;
    status();
  }
  function fill(select,items){
    const chosen=select.value;
    select.replaceChildren(...items.map(([value,label])=>new Option(label,value)));
    if(items.some(([v])=>String(v)===chosen))select.value=chosen;
  }
  function status(){
    const s=state;
    const message=connectionMessage || (editor.failure && '筆跡尚未存檔。'+editor.failure.message) || operationError || s?.storageWarning || '';
    el('control-alert').hidden=!message;
    if(el('alert-message').textContent!==message)el('alert-message').textContent=message;
    el('takeover').hidden=!writerConflict;
    el('reconnect').hidden=writerConflict || !(connectionMessage || editor.failure || retryable || (!operationError && s?.storageWarning));
    const canCommit=connected && !busy && !editor.failure && s?.phase==='DRAWING' && !!s.draft && !s.draft.publicPaused;
    el('commit-button').disabled=!canCommit;
    let reason='Ctrl + Enter 掛籤';
    if(!connected)reason=writerConflict?'取得控制權後才能掛籤':'等待連線後才能掛籤';
    else if(editor.failure)reason='請先重送未存檔的筆跡';
    else if(busy)reason='正在處理操作';
    else if(s?.draft?.publicPaused)reason='請在「更多操作」恢復公開後掛籤';
    else if(!canCommit)reason=s?.animation?'等啾桃完成交接後即可書寫':({
      IDLE:'開始祈福後才能掛籤',WAIT_NEXT:'請先送下一張',READY_FINISH:'投稿已處理完畢',SEALED:'活動已封存'
    }[s?.phase] || '等候書寫中的投稿');
    el('commit-status').textContent=reason;
  }
  function modeView(value){
    if(live!==value)el('more-actions').open=false;
    live=value;el('prepare').hidden=live;el('live').hidden=!live;document.body.classList.toggle('live-mode',live);
    el('live-options').hidden=!live;el('more-label').textContent=live?'更多操作':'匯出與備份';
    for(const b of buttons.filter(b=>['prepare','live'].includes(b.dataset.act)))b.setAttribute('aria-pressed',String((b.dataset.act==='live')===live));
  }
  function controls(){
    const s=state,drawing=s?.phase==='DRAWING',ready=connected && !busy && !!s;
    const cards=s?.cards.filter(c=>!c.deleted && (c.slot || c.wishId!==s.activeWishId)) || [];
    const chosenCard=cards.find(c=>c.cardId===el('card-list').value);
    const valid=s?.wishes.filter(eligible).length || 0,anim=!!s?.animation;
    const reason=startReason(s,valid);
    el('prepare-start-reason').textContent=reason;el('live-start-reason').textContent=reason;
    roster.render(s,ready);
    const enabled={
      start:s?.phase==='IDLE' && valid,import:csvPreview?.rows.length>0,
      undo:drawing && (s?.draft?.actions?.length || editor.dirty),
      redo:drawing && s?.draft?.redo?.length,clear:drawing && (s?.draft?.actions?.length || editor.dirty),eraser:drawing,manualStamp:drawing,pause:drawing,
      skip:drawing && !s?.retrieval,next:['WAIT_NEXT','READY_FINISH'].includes(s?.phase) && valid,skipAnimation:anim,
      finish:!!s,retrieve:!!chosenCard?.slot && !anim && !s?.retrieval,deleteCard:!!chosenCard && !anim && !s?.retrieval,
      undoLast:cards.length && !anim && !s?.retrieval,cancelRetrieve:!!s?.retrieval && !anim,applyLayout:!anim,lock:!anim,
      resetTest:client.mode==='test',restoreBackup:!!el('zip-file').files.length,
      export:el('export-kind').value!=='personal' || !!el('personal-card').value
    };
    for(const b of buttons){
      const act=b.dataset.act;
      if(['prepare','live','connect','takeover','csvTemplate'].includes(act)){b.disabled=busy;continue;}
      b.disabled=!ready || (Object.hasOwn(enabled,act) && !enabled[act]);
      if(['next','skipAnimation','pause','skip','clear','retrieve','undoLast','deleteCard','cancelRetrieve','restoreBackup','applyLayout','lock'].includes(act))b.hidden=!enabled[act];
    }
    el('live-start').hidden=s?.phase!=='IDLE';
    el('live-start-button').hidden=!enabled.start;
    el('drawing-tools').hidden=!drawing;el('drawing-options').hidden=!drawing;
    el('card-options').hidden=!cards.length || anim || !!s?.retrieval;
    el('mode').disabled=busy;
    for(const id of ['name-mode','full-text','auto-stamp','image-file','color','width'])el(id).disabled=!ready || !drawing;
    for(const id of ['auto-next','sound-mute'])el(id).disabled=!ready;
    for(const input of el('volumes').querySelectorAll('button,input'))input.disabled=!ready;
    for(const b of buttons){
      const label={lock:s?.locked?'解鎖掛架':'鎖定掛架',pause:s?.draft?.publicPaused?'恢復公開':'暫停公開',
        mute:s?.settings.mute?'解除靜音':'靜音',finish:s?.phase==='SEALED'?'重新開啟活動':'完成儀式'}[b.dataset.act];
      if(label)b.textContent=label;
      if(b.dataset.act==='import')b.textContent=csvPreview?'確認匯入 '+csvPreview.rows.length+' 筆':'確認匯入';
      if(['resetTest','testCSV'].includes(b.dataset.act))b.hidden=client.mode!=='test';
    }
    status();
  }
  function startReason(s,count){
    if(!connected)return '等待連線及控制權';
    if(busy)return '正在處理操作';
    if(!s)return '正在讀取名冊';
    if(s.phase!=='IDLE')return '目前階段：'+phaseNames[s.phase];
    const rows=s.wishes.filter(w=>!w.deleted);
    if(!rows.length)return '尚未匯入投稿';
    if(rows.every(w=>w.hidden))return '全部投稿都已隱藏';
    return '可開始 '+count+' 筆';
  }
  function layoutForm(){
    if(!state)return;
    for(const input of form.elements)if(input.name)input.value=state.layout[input.name]*(input.name==='overlap'?100:1);
    layoutDirty=false;previewKey=null;
  }
  function layoutValues(){
    const config={};
    for(const input of form.elements)if(input.name){
      if(!input.validity.valid)throw Error('請檢查掛架數值範圍');
      config[input.name]=Number(input.value)/(input.name==='overlap'?100:1);
    }
    return WishLayout.configure(config);
  }
  async function preview(){
    const s=state;if(!s || live)return;
    const draft=layoutDirty,mask=el('protect').checked;
    const values=Array.from(form.elements).filter(i=>i.name).map(i=>i.value);
    const key=JSON.stringify([s.eventId,s.layoutRevision,s.locked,s.cards.map(c=>[c.cardId,c.contentVersion,c.deleted]),values,mask,draft]);
    if(key===previewKey)return;
    previewKey=key;const generation=++previewGeneration;
    try{
      const config=draft?layoutValues():s.layout;
      const slots=draft?WishLayout.plan(s.wishes.filter(w=>!w.deleted && !w.hidden && w.status!=='skipped').length,config,s.eventId):s.slots;
      const placed=s.cards.filter(c=>!c.deleted && c.slot),bySlot=new Map();
      if(draft){
        const moved=[];
        for(const c of placed){
          const slot=WishLayout.place(slots,moved,c.inkBounds,config,null);
          if(!slot)throw Error('此布局無法容納全部筆跡，請增加掛區或間距');
          moved.push({...c,slot});bySlot.set(slot.slotId,{...c,slot});
        }
      }else for(const c of placed)bySlot.set(c.slotId,c);
      await WishScene.assets();if(generation!==previewGeneration)return;
      const blank=WishScene.svgURL(WishScene.blank(s.theme)),w=s.theme.writing;
      const children=[WishScene.rack(config,slots,s.theme),WishScene.image(blank,w.x-w.width/2,w.y,w.width,w.height)];
      for(const slot of [...slots].sort((a,b)=>a.z-b.z)){
        const c=bySlot.get(slot.slotId),actual=c?.slot || slot,node=WishScene.cardImage(actual,blank);
        children.push(node);
        if(c)client.image(c.thumbRef).then(url=>{if(generation===previewGeneration)node.firstChild.setAttribute('href',url);}).catch(()=>{});
        if(mask)for(const r of [WishLayout.safe,c?.inkBounds].filter(Boolean))
          children.push(WishScene.svg('polygon',{points:WishLayout.polygon(actual,r).map(p=>p.join(',')).join(' '),
            fill:'none',stroke:r===WishLayout.safe?'#407562':'#903a36','stroke-width':2,'stroke-dasharray':r===WishLayout.safe?'5 3':'none'}));
      }
      el('preview').replaceChildren(...children);
      el('layout-info').textContent=slots.length+' 個掛點 · '+(draft?'預覽中，尚未套用':s.locked?'掛架已鎖定':'掛架可編輯')+(mask?' · 虛線為保護區，紅線為筆跡範圍':'');
    }catch(e){if(generation===previewGeneration)el('layout-info').textContent=e.message;}
  }
  async function render(s){
    state=s;
    const hasWishes=s.wishes.some(w=>!w.deleted);
    if(s.eventId!==lastCSVEvent || hasWishes!==hadWishes){
      if(s.eventId!==lastCSVEvent)el('import-result').textContent='';
      el('csv-panel').open=!hasWishes;
      lastCSVEvent=s.eventId;hadWishes=hasWishes;
    }
    if(lastLayout!==s.eventId+'/'+s.layoutRevision){
      lastLayout=s.eventId+'/'+s.layoutRevision;layoutForm();
    }
    const current=currentWish(),upcoming=s.wishes.filter(eligible),next=upcoming.find(w=>w.wishId===(s.animation?.nextWishId || s.selected)) || upcoming[0];
    const cards=s.cards.filter(c=>!c.deleted && (c.slot || c.wishId!==s.activeWishId));
    const placed=cards.filter(c=>c.slot);
    el('current-name').textContent=current?.nickname || (s.phase==='SEALED'?'活動已封存':'尚未送籤');
    el('current-text').textContent=current?.wishText || (s.phase==='IDLE'?'按「開始祈福」後由啾桃送上第一張。':'');
    el('next-wish').textContent=next?next.nickname+'　'+next.wishText:'無待處理投稿';
    const remaining=upcoming.length+(current && !s.retrieval?1:0);
    el('progress').textContent='已掛 '+placed.length+' 張 · 剩餘 '+remaining+' 筆 · 約 '+Math.ceil(remaining*57/60)+' 分鐘';
    const cardKey=JSON.stringify(cards.map(c=>{
      const owner=s.wishes.find(w=>w.wishId===c.wishId);
      return [c.cardId,c.contentVersion,c.slotId,owner?.hidden,!!owner?.deleted];
    }));
    if(lastCards!==cardKey){
      const rows=cards.map(c=>[c.cardId,(c.slot?'掛點 '+c.slotId:'待掛稿')+'　'+s.wishes.find(w=>w.wishId===c.wishId)?.nickname+'　v'+c.contentVersion]);
      fill(el('card-list'),rows);
      fill(el('personal-card'),rows.filter(([id])=>placed.some(c=>c.cardId===id) && s.wishes.some(w=>!w.deleted && w.cardId===id && !w.hidden)));
      lastCards=cardKey;
    }
    const slotKey=JSON.stringify([s.eventId,s.layoutRevision,placed.map(c=>c.slotId),s.retrieval?.cardId]);
    if(slotKey!==lastSlots){
      const used=new Set(placed.filter(c=>c.cardId!==s.retrieval?.cardId).map(c=>c.slotId));
      fill(el('slot'),[['','自動選擇'],...s.slots.filter(slot=>!used.has(slot.slotId)).map(slot=>[slot.slotId,'掛點 '+slot.slotId])]);
      lastSlots=slotKey;
    }
    el('auto-next').checked=s.autoNext;el('auto-stamp').checked=!!s.draft?.autoStamp;
    el('full-text').checked=!!s.draft?.showText;el('name-mode').value=s.draft?.nameMode || 'handwrite';
    if(lastMemorial!==s.memorial){el('memorial-text').value=s.memorial;lastMemorial=s.memorial;}
    const settings=JSON.stringify(s.settings);
    if(settings!==lastSettings){
      lastSettings=settings;sound.configure(s.settings);el('sound-mute').checked=s.settings.mute;
      for(const field of el('volumes').querySelectorAll('input'))field.value=Math.round(100*s.settings[field.dataset.sound]);
    }
    el('paper-message').hidden=s.phase==='DRAWING';
    el('paper-message').textContent=s.phase==='SEALED'?'活動已封存':s.animation?'正在交接信籤':'送籤後可書寫';
    controls();await Promise.all([preview(),editor.render(s)]);
  }
  async function sync(minRev=0){
    const current=client;
    await current.synchronize();
    if(current.state && current.state.rev<minRev)await current.synchronize();
    if(client===current && current.state)await render(current.state);
  }
  async function execute(fn){
    if(busy || !connected || !client.state)return;
    const original=client.state.eventId,active=client.state.activeWishId;
    busy=true;notice();controls();
    try{
      await editor.flush();await sync();
      if(original!==state.eventId || active!==state.activeWishId)throw Error('活動或目前投稿已更換，請核對後重試');
      await fn();
    }catch(e){
      if(e.status===409 && /控制權|另一控制頁/.test(e.message)){
        client.stop();connectionFailed(e);
      }else notice((fn===commit?'掛籤未獲確認。':'')+e.message,true,fn===commit || e.status===503 || e.name==='TypeError');
    }
    finally{busy=false;controls();}
  }
  async function command(op,fields={}){
    const result=await client.command(op,fields);
    await sync(result.rev);return result;
  }
  function edit(op,fields={}){
    if(state.phase!=='DRAWING' || !state.draft)throw Error('請先送籤並等待書寫開始');
    return command(op,{...fields,wishId:state.activeWishId,draftRevision:state.draft.draftRevision});
  }
  function viewChanged(value){
    modeView(value);if(state){previewKey=null;render(state).catch(e=>notice(e.message,true));}
  }
  function csvChanged(){
    clearTimeout(csvTimer);csvGeneration++;csvPreview=null;
    el('csv-report').replaceChildren();controls();
    if(connected && el('csv').value.trim())csvTimer=setTimeout(checkCSV,300);
  }
  async function checkCSV(){
    clearTimeout(csvTimer);
    const csv=el('csv').value,generation=++csvGeneration,mine=client,eventId=state?.eventId;
    const current=()=>generation===csvGeneration && mine===client && eventId===state?.eventId && csv===el('csv').value;
    if(!connected || !csv.trim())return;
    let result;
    try{result=await mine.command('import',{csv});}
    catch(e){
      if(current()){csvPreview=null;el('csv-report').textContent=e.message;controls();}
      return;
    }
    if(!current())return;
    csvPreview={...result,csv};
    const title=document.createElement('p'),list=document.createElement('ol');
    title.textContent='可匯入 '+result.rows.length+' 筆'+(result.errors.length?'。以下錯誤不會匯入。':'。');
    for(const message of [...result.errors,...result.rows.map(w=>[w.nickname,w.wishText,...(w.hidden?['隱藏']:[]),...w.flags].join('　'))]){
      const li=document.createElement('li');li.textContent=message;list.append(li);
    }
    el('csv-report').replaceChildren(title,list);controls();
  }
  async function commit(){
    const s=state,w=currentWish(),d=s.draft;
    if(!w || s.phase!=='DRAWING' || !d || d.publicPaused)throw Error('目前無法掛籤');
    const fields={wishId:w.wishId,cardId:w.cardId,draftRevision:d.draftRevision,shrink:Number(el('shrink').value)};
    if(el('slot').value)fields.slotId=Number(el('slot').value);
    const original=WishScene.canvas(1000,1800),sheet=new WishPaper.Sheet(original);
    await sheet.show(d.draftId,d,w,s.theme,client);
    const thumb=WishScene.canvas(200,360);thumb.getContext('2d').drawImage(original,0,0,200,360);
    notice('正在保存原圖與縮圖…');
    fields.originalUpload=await client.upload(await WishExport.png(original));
    fields.thumbUpload=await client.upload(await WishExport.png(thumb));
    const result=await command('commit',fields);
    el('shrink').value='1';el('slot').value='';
    if(result.pending){el('more-actions').open=true;el('slot').focus();}
    notice(result.pending?'已保存待掛稿。請縮小、指定空位或確認重新排版後再掛。':'信籤已存檔。',result.pending);
  }
  async function importImage(file){
    if(!file || !['image/png','image/jpeg'].includes(file.type))throw Error('請選擇 PNG 或 JPEG');
    if(file.size>24*1024*1024)throw Error('圖片上限為 24 MiB');
    const bitmap=await createImageBitmap(file),surface=WishScene.canvas(1000,1800);
    try{
      const scale=Math.min(surface.width/bitmap.width,surface.height/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;
      surface.getContext('2d').drawImage(bitmap,(1000-w)/2,(1800-h)/2,w,h);
    }finally{bitmap.close();}
    const uploadId=await client.upload(await WishExport.png(surface));await edit('attachImage',{uploadId});
  }
  async function exportPNG(){
    const frozen=structuredClone(state),kind=el('export-kind').value;
    const options={kind,cardId:el('personal-card').value,background:el('transparent').checked?null:el('bg').value};
    notice('正在逐張合成紀念圖…');
    const surface=await WishExport.render(frozen,options,{canvas:WishScene.canvas,rack:WishScene.drawRack,
      decode:async ref=>{const url=await client.image(ref,false);return createImageBitmap(await (await fetch(url)).blob());}});
    const blob=await WishExport.png(surface),uploadId=await client.upload(blob);
    const result=await command('saveExport',{uploadId,width:surface.width,height:surface.height,expectedRev:frozen.rev});
    download(blob,'MuWish-'+kind+'.png');
    el('output-path').textContent='紀念圖已儲存於 '+result.location;notice('紀念圖已存檔並送交下載。');
  }
  function download(blob,filename){
    const link=document.createElement('a'),url=URL.createObjectURL(blob);
    link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  const actions={
    start:async()=>{if(ask('開始送出第一張信籤？')){await command('start');viewChanged(true);}},
    testCSV:()=>{
      if(client.mode==='test' && (!el('csv').value || ask('以五筆虛構彩排投稿取代輸入框內的 CSV？',true))){
        el('csv').value=rehearsalCSV;csvChanged();
      }
    },
    import:async()=>{
      if(!csvPreview?.rows.length || csvPreview.csv!==el('csv').value)throw Error('請先預覽至少一筆有效投稿');
      const source=csvPreview.csv;
      if(!ask('確認將 '+csvPreview.rows.length+' 筆有效投稿加入名冊？',true))return;
      const result=await command('import',{csv:source,confirm:true});
      if(el('csv').value===source)el('csv').value='';
      const summary='已匯入 '+result.imported+' 筆投稿'+(result.skipped?'，略過 '+result.skipped+' 筆錯誤資料':'')+'。';
      csvChanged();el('import-result').textContent=summary;notice(summary);
    },
    applyLayout:async()=>{
      const config=layoutValues(),confirm=state.locked || state.cards.some(c=>c.slot && !c.deleted) || isLiveEvent();
      if(confirm && !ask('套用此排版會重新配置掛點及已掛卡片。確認套用？',true))return;
      await command('layout',{config,confirm});layoutForm();await preview();
    },
    resetLayout:()=>{layoutForm();return preview();},
    lock:async()=>{if(!state.locked || ask('解除掛架鎖定？',true))await command('layout',{locked:!state.locked});},
    memorial:()=>command('settings',{memorial:el('memorial-text').value}),
    resetTest:async()=>{if(client.mode==='test' && ask('建立全新的彩排活動？',true))await newEvent('resetTest',{});},
    undo:()=>edit('undo'),redo:()=>edit('redo'),clear:async()=>{if(ask('清除目前畫面？可用復原筆畫取回。',true))await edit('clear');},
    eraser:()=>toolsMode(editor.tool==='eraser'?'pen':'eraser',false),
    manualStamp:()=>toolsMode('pen',!editor.stampMode),
    commit,pause:async()=>{
      const resume=state.draft.publicPaused;
      if(ask(resume?'將整張目前草稿重新公開？':'暫停公開目前草稿？',true))
        await edit(resume?'resumePublic':'pausePublic',{confirm:resume});
    },
    skip:async()=>{if(ask('跳過目前投稿並保留草稿？',true))await command('skip',{wishId:state.activeWishId});},
    next:()=>command('next'),skipAnimation:async()=>{if(ask('立即完成目前交接？'))await command('skipAnimation',{animationId:state.animation.animationId});},
    mute:()=>command('settings',{settings:{mute:!state.settings.mute}}),
    finish:async()=>{const sealed=state.phase==='SEALED';if(ask(sealed?'重新開啟封存活動？':'結束送籤並封存？未處理投稿與草稿會保留。',true))await command(sealed?'reopen':'finish',{confirm:true});},
    retrieve:async()=>{if(ask('取回所選信籤修改？原卡會保留到重新掛定。',true))await command('retrieve',{cardId:el('card-list').value});},
    cancelRetrieve:async()=>{if(ask('放棄這次取回的修改並恢復原卡？',true))await command('cancelRetrieve');},
    undoLast:async()=>{if(ask('撤銷最近掛定的信籤，將投稿放回待處理？',true))await command('undoLastCard');},
    deleteCard:async()=>{if(ask('從掛架移除所選信籤？原始檔將保留。',true))await command('deleteCard',{cardId:el('card-list').value});},
    export:exportPNG,
    backup:async()=>{const result=await command('backup');el('output-path').textContent='私有 ZIP 已儲存於 '+result.location;notice('完整活動備份已存檔。');},
    restoreBackup:async()=>{
      const file=el('zip-file').files[0];
      if(file && ask('從此 ZIP 建立新活動並切換？目前活動資料夾會保留。',true)){
        await newEvent('restoreBackup',{uploadId:await client.upload(file)});el('zip-file').value='';
      }
    }
  };
  function toolsMode(tool,stamp){
    editor.tool=tool;editor.stampMode=stamp;
    for(const b of buttons){
      if(b.dataset.act==='eraser')b.setAttribute('aria-pressed',String(tool==='eraser'));
      if(b.dataset.act==='manualStamp')b.setAttribute('aria-pressed',String(stamp));
    }
    if(stamp)notice('點選信籤上的位置蓋章。');
  }
  async function newEvent(op,fields){
    await client.command(op,{...fields,confirm:true});client.state=null;client.images.clear();
    csvChanged();lastCards=lastSlots=lastMemorial=null;
    el('output-path').textContent='';await sync();notice('已切換至新活動。');
  }
  function connectionFailed(error){
    connected=false;
    writerConflict=error.status===409;
    connectionMessage=writerConflict?'另一個控制頁持有寫入權。接管後即可操作。':'無法連線到 OneComme，正在重試。'+error.message;
    controls();
  }
  async function connect(takeover=false,mode=client.mode){
    if(takeover && !ask('接管後另一個控制頁將失去寫入權。確認接管？',true))return;
    clearTimeout(reconnectTimer);
    const prior=client;prior.stop();client=new WishAPI.Client('control',mode);client.sessionId=prior.sessionId;
    const mine=client;
    if(connectionMessage || operationError || state?.storageWarning || takeover)connectionMessage='正在重新連線到 OneComme…';
    writerConflict=false;connected=false;controls();el('mode').value=mode;el('obs-link').href='overlay.html'+modeHash(mode);
    try{
      await mine.claim(takeover);
      if(client!==mine)return;
      await mine.poll(async(s,change)=>{
        if(client!==mine)return;
        const recovered=!connected;connected=true;connectionMessage='';writerConflict=false;
        if(recovered)notice();
        if(recovered || change.changed || (s.phase==='DRAWING' && editor.painted!==s.draft?.draftRevision))await render(s);
        else status();
        if(recovered && el('csv').value.trim())csvChanged();
      },e=>{
        if(client!==mine)return;
        connectionFailed(e);
        if(writerConflict)mine.stop();
      });
    }catch(e){
      if(client!==mine)return;
      connectionFailed(e);
      if(e.status!==409)reconnectTimer=setTimeout(()=>connect(false,mode),1500);
    }
  }
  for(const b of buttons)b.addEventListener('click',()=>{
    const act=b.dataset.act;
    if(act==='csvTemplate'){download(new Blob(['\uFEFF',csvHeader,'\r\n'],{type:'text/csv;charset=utf-8'}),'祈願投稿範本.csv');return;}
    if(act==='previewCSV'){checkCSV();return;}
    if(act==='prepare' || act==='live'){viewChanged(act==='live');return;}
    if(act==='connect' || act==='takeover'){
      if(connected && editor.failure && act==='connect'){execute(()=>notice('筆跡已重送。'));return;}
      connect(act==='takeover');return;
    }
    execute(actions[act]);
  });
  el('csv').addEventListener('input',csvChanged);
  el('csv-file').addEventListener('change',async e=>{
    try{const file=e.target.files[0];if(!file)return;if(file.size>WishAPI.maxCSVBytes)throw Error('CSV 上限為 700 KiB，請分批匯入');
      el('csv').value=await file.text();csvChanged();await checkCSV();
    }catch(error){notice(error.message,true);}finally{e.target.value='';}
  });
  form.addEventListener('input',()=>{layoutDirty=true;preview();});
  form.addEventListener('submit',e=>{e.preventDefault();execute(actions.applyLayout);});
  el('protect').addEventListener('change',preview);
  el('mode').addEventListener('change',async e=>{
    const next=e.target.value;e.target.value=client.mode;
    if(busy || !ask('切換活動？已存的正式與彩排資料會各自保留。',true))return;
    busy=true;controls();
    try{await editor.flush();
      if(editor.dirty)throw Error('尚有未送達筆跡');
      state=null;lastCards=lastSlots=lastMemorial=null;el('output-path').textContent='';
      el('csv').value='';csvChanged();toolsMode('pen',false);editor.sheet.reset();editor.owner=null;
      history.replaceState(null,'',location.pathname+modeHash(next));
      connect(false,next);
    }catch(err){notice(err.message,true);}finally{busy=false;controls();}
  });
  function settingChange(id,fn){
    el(id).addEventListener('change',e=>{
      const input=e.target,value=input.type==='checkbox'?input.checked:input.value;
      execute(()=>fn(value));
    });
  }
  settingChange('auto-next',value=>command('setAutoNext',{value}));
  settingChange('sound-mute',mute=>command('settings',{settings:{mute}}));
  settingChange('name-mode',nameMode=>edit('setNameMode',{nameMode}));
  settingChange('full-text',value=>edit('showText',{value}));
  settingChange('auto-stamp',auto=>edit('stamp',{auto}));
  el('image-file').addEventListener('change',e=>{const file=e.target.files[0];e.target.value='';if(file)execute(()=>importImage(file));});
  document.addEventListener('paste',e=>{
    const file=Array.from(e.clipboardData?.files || []).find(f=>['image/png','image/jpeg'].includes(f.type));
    if(live && !busy && state?.phase==='DRAWING' && file){e.preventDefault();execute(()=>importImage(file));}
  });
  let composing=false;
  document.addEventListener('compositionstart',()=>{composing=true;});
  document.addEventListener('compositionend',()=>{composing=false;});
  document.addEventListener('keydown',e=>{
    if(!live || !e.ctrlKey || e.key!=='Enter' || e.repeat || composing || e.isComposing || e.keyCode===229 ||
      e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;
    const button=buttons.find(b=>b.dataset.act==='commit');
    if(!button.disabled){e.preventDefault();button.click();}
  });
  el('export-kind').addEventListener('change',()=>{el('personal-label').hidden=el('export-kind').value!=='personal';controls();});
  el('personal-card').addEventListener('change',controls);
  el('card-list').addEventListener('change',controls);
  el('transparent').addEventListener('change',()=>{el('bg').disabled=el('transparent').checked;});
  el('zip-file').addEventListener('change',controls);
  for(const [key,label] of Object.entries(soundNames)){
    const row=document.createElement('div'),name=document.createElement('label'),input=document.createElement('input');
    row.className='volume-row';input.id='volume-'+key;input.dataset.sound=key;input.type='range';input.min='0';input.max='100';
    name.htmlFor=input.id;name.textContent=label;row.append(name,input);
    input.addEventListener('change',()=>{const value=Number(input.value)/100;execute(()=>command('settings',{settings:{[key]:value}}));});
    if(key!=='master'){
      const test=document.createElement('button');test.textContent='試播';test.setAttribute('aria-label','試播'+label);
      test.addEventListener('click',()=>sound.play(key).catch(e=>notice(e.message,true)));row.append(test);
    }
    el('volumes').append(row);
  }
  window.addEventListener('beforeunload',e=>{if(editor.dirty || busy){e.preventDefault();e.returnValue='';}});
  window.addEventListener('pagehide',()=>{clearTimeout(reconnectTimer);clearTimeout(csvTimer);csvGeneration++;client.stop();});
  controls();connect();
})();

