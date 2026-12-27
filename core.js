'use strict';
const {randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const Layout=require('./layout'),{parseCSV}=require('./csv');
const Brush=require('./brush');
const Timeline=require('./timeline');
const {strokeIndex}=require('./api');
const theme=require('./theme.json');
const strokeReceiptLimit=500;
const defaultSettings={master:.7,float:.5,blessing:.5,hang:.65,finish:.45,mute:false,backdrop:true};
const fail=(code,message,reason)=>{throw Object.assign(Error(message),{code,reason});};
const check=(value,message)=>{if(!value) fail(400,message);};
const need=(value,message,reason)=>{if(!value) fail(409,message,reason);};
const id=v=>typeof v==='string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v);
const unit=v=>Number.isFinite(v) && v>=0 && v<=1;
const wish=(s,wid)=>s.wishes.find(w=>w.wishId===wid);
const active=s=>wish(s,s.activeWishId);
const visible=w=>!!w && !w.deleted && !w.hidden;
const eligible=w=>visible(w) && w.status==='pending';
const upcoming=s=>s.wishes.filter(eligible);
const findCard=(s,cid)=>s.cards.find(c=>c.cardId===cid && !c.deleted);
function fresh(mode='live',eventId=randomUUID()) {
  return {schemaVersion:2,eventId,mode,title:'沐玖・半週年祈願錄',date:new Date().toISOString().slice(0,10),
    theme:structuredClone(theme),themeVersion:theme.version,rev:0,phase:'IDLE',wishes:[],cards:[],activeWishId:null,
    draftVersions:{},receipts:{},strokeReceipts:{},layout:{...theme.rack},slots:[],layoutRevision:0,locked:false,
    animation:null,retrieval:null,autoNext:true,finalizedAt:null,memorial:'半週年祈願留念',
    settings:{...defaultSettings}};
}
function newDraft(w) {
  return {wishId:w.wishId,draftId:w.draftId,draftRevision:0,actions:[],redo:[],nameMode:'handwrite',
    showText:false,autoStamp:false,publicPaused:false,updatedAt:null};
}
function displayed(d) {
  const start=d.actions.findLastIndex(a=>a.kind==='clear')+1;
  return d.actions.slice(start);
}
function inkBounds(d) {
  let l=1,r=0,t=1,b=0;
  function include(left,top,right,bottom){l=Math.min(l,left);r=Math.max(r,right);t=Math.min(t,top);b=Math.max(b,bottom);}
  for(const a of displayed(d)){
    if(a.kind==='image') return {...Layout.full};
    if(a.kind==='stamp') include(a.x-.054,a.y-.062,a.x+.054,a.y+.062);
    if(a.kind==='stroke'){
      const bounds=Brush.bounds(a);
      if(bounds)include(bounds.left,bounds.top,bounds.right,bounds.bottom);
    }
  }
  if(d.nameMode==='auto' || d.showText) include(.6,.33,.94,.93);
  if(d.autoStamp) include(.825,.82,.933,.943);
  return r<l?null:{left:Math.max(0,l),top:Math.max(0,t),right:Math.min(1,r),bottom:Math.min(1,b)};
}
const plannedCount=s=>s.wishes.filter(w=>visible(w) && w.status!=='skipped').length;
function replan(s,count=plannedCount(s)) {
  check(count<=100,'每場最多 100 筆有效投稿');
  s.slots=Layout.plan(count,s.layout,s.eventId);
  s.layoutRevision++;
}
const hungCards=s=>s.cards.filter(c=>c.slot && !c.deleted);
function rehang(s,hung) {
  const placed=[];
  for(const c of hung){
    c.slot=Layout.place(s.slots,placed);
    c.slotId=c.slot?.slotId??null;c.layoutRevision=s.layoutRevision;
    if(c.slot)placed.push(c);
    else {
      c.presentationStatus='pending';
      const w=wish(s,c.wishId);
      if(w?.status==='committed')w.status='pending';
    }
  }
  return placed.length===hung.length;
}
function migrateLayout(s) {
  if(s.layout?.version===Layout.defaults.version && s.theme.version===theme.version)return updatePlan(s);
  // Cards from before v0.6 are portrait images. Take them down and queue their wishes to be written again.
  // Their image files stay in the event folder.
  if(s.animation)settle(s);
  s.retrieval=null;s.theme=structuredClone(theme);s.themeVersion=theme.version;s.layout=Layout.configure();
  for(const c of s.cards)if(!c.deleted){
    c.deleted=true;c.slot=null;c.slotId=null;
    const w=wish(s,c.wishId);
    if(w?.status==='committed')w.status='pending';
  }
  for(const w of s.wishes)if(w.status==='active' && w.wishId!==s.activeWishId)w.status='pending';
  if(active(s)?.status==='pending')active(s).status='active';
  replan(s,Math.min(plannedCount(s),Layout.capacity()));
  if(['WAIT_NEXT','READY_FINISH'].includes(s.phase))idleAfter(s);
  return true;
}
function updatePlan(s) {
  if(s.locked || s.animation)return false;
  // Every place follows the number of wishes. Hung cards keep their place number.
  const hung=hungCards(s),count=Math.max(Math.min(plannedCount(s),Layout.capacity()),...hung.map(c=>c.slot.slotId));
  // A restored backup has another eventId, so each place keeps the tilt it already has.
  const slots=Layout.plan(count,s.layout,s.eventId).map((slot,i)=>({...slot,rotation:s.slots[i]?.rotation ?? slot.rotation}));
  if(isDeepStrictEqual(slots,s.slots))return false;
  s.slots=slots;s.layoutRevision++;
  for(const c of hung){c.slot={...slots[c.slot.slotId-1]};c.layoutRevision=s.layoutRevision;}
  return true;
}
function batchWishes(s,ids){
  check(Array.isArray(ids) && ids.length>0 && ids.length<=100 && ids.every(id) && new Set(ids).size===ids.length,
    '請選取 1 至 100 筆不同的投稿');
  return ids.map(wid=>{const w=wish(s,wid);check(w,'找不到指定投稿');return w;});
}
function rosterChanged(s){
  updatePlan(s);
  if(['READY_FINISH','WAIT_NEXT'].includes(s.phase))idleAfter(s);
}
function migrateV1(s){
  if(s.schemaVersion!==1)return;
  for(const w of s.wishes){
    w.hidden=false;
    delete w.approval;delete w.consent;
    w.flags=(w.flags || []).filter(flag=>flag!=='缺同意欄' && flag!=='同意值不明');
  }
  migrateLayout(s);
  if(['WAIT_NEXT','READY_FINISH'].includes(s.phase))idleAfter(s);
  s.schemaVersion=2;
}
function setActive(s,w) {
  if(active(s)?.status==='active') active(s).status='pending';
  s.activeWishId=w?.wishId ?? null;
  if(w) w.status='active';
}
function animate(s,kind,cardId,nextWishId,now) {
  const t=s.theme.timings;
  const duration=kind==='delivery'?t.exit-t.enter:nextWishId?t.exit:t.still;
  s.animation={animationId:randomUUID(),kind,cardId,nextWishId,start:now,end:now+duration};
  s.phase=kind==='delivery'?'DELIVERY':'FOCUS';
}
function delivery(s,w,now){need(eligible(w),'沒有可送出的投稿');setActive(s,w);animate(s,'delivery',null,w.wishId,now);}
function idleAfter(s) {s.phase=upcoming(s).length?'WAIT_NEXT':'READY_FINISH';}
function finishRetrieve(s) {
  const ctx=s.retrieval;
  s.retrieval=null;s.activeWishId=ctx.activeWishId;s.phase=ctx.phase;
  if(['READY_FINISH','WAIT_NEXT'].includes(s.phase))idleAfter(s);
}
function settle(s) {
  const a=s.animation;
  if(!a) return;
  s.animation=null;
  if(a.kind==='delivery')s.phase='DRAWING';
  else {
    const c=findCard(s,a.cardId);
    if(c?.slot)c.presentationStatus='hung';
    if(s.retrieval)finishRetrieve(s);
    else {
      const next=wish(s,a.nextWishId);
      if(eligible(next)){setActive(s,next);s.phase='DRAWING';}
      else {setActive(s,null);idleAfter(s);}
    }
  }
  updatePlan(s);
}
function tick(s,now) {
  const a=s.animation;
  if(!a) return false;
  const elapsed=now-a.start,t=s.theme.timings;
  if(now>=a.end+t.buffer){settle(s);return true;}
  if(a.kind==='delivery') return false;
  const phase=Timeline.phase(a.kind,elapsed,!!a.nextWishId,t);
  if(s.phase===phase)return false;
  s.phase=phase;return true;
}
function publicDraft(d,w) {
  if(!d || d.publicPaused || !visible(w))return null;
  return {draftRevision:d.draftRevision,actions:displayed(d),autoStamp:d.autoStamp,
    nickname:d.nameMode==='auto'?w.nickname:'',wishText:d.showText?w.wishText:''};
}
function project(s,d,role) {
  const control=role==='control', current=active(s);
  const publicCard=c=>visible(wish(s,c.wishId)) && !c.deleted && c.slot;
  const cards=control?s.cards:s.cards.filter(publicCard).map(c=>({
    cardId:c.cardId,contentVersion:c.contentVersion,thumbRef:c.thumbRef,slot:c.slot}));
  let animation=s.animation;
  if(!control && animation){
    const card=cards.find(c=>c.cardId===animation.cardId),next=wish(s,animation.nextWishId);
    const incoming=!!next && visible(next);
    animation=card || incoming ? {animationId:animation.animationId,kind:animation.kind,cardId:card?.cardId || null,
      incoming,start:animation.start,end:animation.end}:null;
  }
  const base={schemaVersion:s.schemaVersion,eventId:s.eventId,rev:s.rev,phase:s.phase,cards,layout:s.layout,
    layoutRevision:s.layoutRevision,slots:s.slots,theme:s.theme,animation,settings:{...defaultSettings,...s.settings},memorial:s.memorial,
    paused:s.phase==='DRAWING' && !!d?.publicPaused,
    draft:control?d:publicDraft(s.phase==='DRAWING'?d:null,current)};
  if(control) Object.assign(base,{mode:s.mode,wishes:s.wishes,activeWishId:s.activeWishId,autoNext:s.autoNext,
    locked:s.locked,selected:s.selected??null,retrieval:s.retrieval,finalizedAt:s.finalizedAt});
  return base;
}
function edit(d,b,ctx) {
  const push=a=>{need(d.actions.length<4096,'草稿操作已達上限');d.actions.push(a);d.redo=[];};
  switch(b.op){
    case 'strokes': {
      check(id(b.strokeId) && ['pen','eraser'].includes(b.tool) && /^#[0-9a-f]{6}$/i.test(b.color) &&
        Number.isFinite(b.width) && b.width>=.001 && b.width<=.12 && Array.isArray(b.points) && b.points.length>0 &&
        b.points.length<=1024 && b.points.every(p=>p && unit(p.x) && unit(p.y) && unit(p.p)),'筆跡格式錯誤');
      const points=b.points.map(({x,y,p})=>({x,y,p})),stroke=d.actions[strokeIndex(d.actions,b.strokeId)];
      if(stroke){
        check(stroke.points.length+points.length<=100000,'單筆過長');
        stroke.points.push(...points);d.redo=[];
      } else push({kind:'stroke',strokeId:b.strokeId,tool:b.tool,color:b.color,width:b.width,points});
      break;
    }
    case 'clear':push({kind:'clear'});break;
    case 'undo':need(d.actions.length,'沒有可復原的筆畫');d.redo.push(d.actions.pop());break;
    case 'redo':need(d.redo.length,'沒有可重做的筆畫');d.actions.push(d.redo.pop());break;
    case 'stamp':
      if(typeof b.auto==='boolean') d.autoStamp=b.auto;
      else {check(unit(b.x) && unit(b.y),'印章座標錯誤');push({kind:'stamp',x:b.x,y:b.y});}
      break;
    case 'setNameMode':check(['auto','handwrite'].includes(b.nameMode),'暱稱模式錯誤');d.nameMode=b.nameMode;break;
    case 'showText':check(typeof b.value==='boolean','需要顯示設定');d.showText=b.value;break;
    case 'attachImage':{
      check(id(b.uploadId),'附圖識別碼錯誤');
      const ref='media/'+b.uploadId+'.png';
      ctx.effects.push({ref,uploadId:b.uploadId,...Layout.raster});push({kind:'image',ref});break;
    }
    case 'pausePublic':d.publicPaused=true;break;
    case 'resumePublic':need(b.confirm===true,'請先確認公開目前整張草稿');d.publicPaused=false;break;
    default:fail(400,'未知草稿命令');
  }
  d.updatedAt=new Date(ctx.now).toISOString();d.draftRevision++;
}
const edits=new Set(['strokes','undo','redo','clear','stamp','setNameMode','showText','attachImage','pausePublic','resumePublic']);
function apply(s,b,d,now=Date.now()) {
  const ctx={effects:[],result:{},draft:null,now};
  const current=active(s);
  if(edits.has(b.op) || b.op==='commit') {
    need(s.phase==='DRAWING' && current && b.wishId===current.wishId,'這張籤已掛上、跳過或更換，請核對目前投稿','wish');
    // Strokes only add ink, so pages writing at the same time merge. Older batches may have lost their receipt.
    const behind=d.draftRevision-b.draftRevision;
    need(behind===0 || b.op==='strokes' && behind>0 && behind<strokeReceiptLimit,'草稿剛在另一個分頁更新，請核對後再試一次','stale');
  }
  if(edits.has(b.op)){
    edit(d,b,ctx);s.draftVersions[d.wishId]=d.draftRevision;ctx.draft=d;ctx.result.draftRevision=d.draftRevision;return ctx;
  }
  switch(b.op){
    case 'import':{
      need(['IDLE','WAIT_NEXT','READY_FINISH','DRAWING'].includes(s.phase),'目前無法匯入');
      const parsed=parseCSV(b.csv,s.wishes);
      check(parsed.rows.length>0,parsed.errors.join('；') || '沒有可匯入的投稿');
      need(b.confirm===true,'請先預覽並確認匯入');
      check(parsed.rows.length+s.wishes.filter(w=>!w.deleted).length<=100,'每場最多 100 筆未刪除的投稿');
      for(const row of parsed.rows)s.wishes.push({...row,wishId:randomUUID(),draftId:randomUUID(),cardId:randomUUID(),status:'pending',order:s.wishes.length});
      updatePlan(s);
      if(s.phase==='READY_FINISH' && upcoming(s).length)s.phase='WAIT_NEXT';
      ctx.result.imported=parsed.rows.length;ctx.result.skipped=parsed.errors.length;break;
    }
    case 'setHidden':{
      check(typeof b.hidden==='boolean','請指定是否隱藏投稿');
      const rows=batchWishes(s,b.wishIds);
      need(rows.every(w=>!w.deleted),'請先復原已刪除的投稿');
      if(b.hidden){
        need(rows.every(w=>!findCard(s,w.cardId)),'已掛上的卡請用『刪除指定卡』');
        need(rows.every(w=>w!==current && w.status!=='active' && w.wishId!==s.retrieval?.activeWishId),'請先跳過目前投稿');
      }
      for(const w of rows){
        w.hidden=b.hidden;
        if(w.hidden && w.wishId===s.selected)s.selected=null;
      }
      rosterChanged(s);break;
    }
    case 'deleteWishes':case 'restoreWishes':{
      const rows=batchWishes(s,b.wishIds);
      if(b.op==='deleteWishes'){
        need(rows.every(w=>!w.deleted),'選取的投稿包含已刪除項目');
        for(const w of rows){
          need(s.retrieval?.cardId!==w.cardId,'投稿正在取回，請先取消取回，再使用「刪除指定卡」');
          need(w.status!=='active' && w!==current && s.animation?.nextWishId!==w.wishId && s.retrieval?.activeWishId!==w.wishId,
            '投稿正在送籤或書寫，請先結束演出並使用「跳過」');
          need(!findCard(s,w.cardId),'投稿已有卡片，請先使用「刪除指定卡」');
        }
        for(const w of rows){
          w.deleted=true;w.deletedAt=new Date(now).toISOString();
          if(s.selected===w.wishId)s.selected=null;
        }
      }else{
        need(rows.every(w=>w.deleted),'只能復原已刪除的投稿');
        need(s.wishes.filter(w=>!w.deleted).length+rows.length<=100,'復原後會超過 100 筆，請先整理名冊');
        for(const w of rows){w.deleted=false;}
      }
      rosterChanged(s);break;
    }
    case 'reorder':{
      check(Array.isArray(b.ids) && b.ids.length===s.wishes.length && new Set(b.ids).size===b.ids.length,'排序清單錯誤');
      s.wishes=b.ids.map((wid,i)=>{const w=wish(s,wid);check(w,'找不到投稿');w.order=i;return w;});break;
    }
    case 'select':{
      need(['IDLE','WAIT_NEXT','READY_FINISH','DRAWING'].includes(s.phase) && !s.retrieval,'演出中無法選擇');
      const w=wish(s,b.wishId);need(eligible(w),'這筆投稿尚未就緒');
      if(s.phase==='DRAWING')setActive(s,w);
      else s.selected=w.wishId;break;
    }
    case 'start':case 'next':{
      need(b.op==='start'?s.phase==='IDLE':['WAIT_NEXT','READY_FINISH'].includes(s.phase),'目前階段不接受送籤');
      if(!s.slots.length)updatePlan(s);
      const selected=wish(s,b.wishId || s.selected);
      delivery(s,eligible(selected)?selected:upcoming(s)[0],now);s.selected=null;break;
    }
    case 'setAutoNext':check(typeof b.value==='boolean','需要送籤模式');s.autoNext=b.value;break;
    case 'commit':{
      need(current.cardId===b.cardId && visible(current) && !d.publicPaused,'請確認目前卡片並恢復公開後再掛籤');
      const old=s.cards.find(c=>c.cardId===b.cardId);
      need(!old || old.deleted || old.presentationStatus==='pending' || s.retrieval?.cardId===old.cardId,'卡片已掛定');
      check(!b.slotId || Number.isInteger(b.slotId) && s.slots.some(k=>k.slotId===b.slotId),'掛點錯誤');
      const ink=inkBounds(d),used=s.cards.filter(c=>c.slot && !c.deleted && c!==old);
      const preferred=old?.slot?.slotId || b.slotId;
      const slot=old?.slot || Layout.place(s.slots,used,preferred);
      const version=(old?.contentVersion || 0)+1,basename=b.cardId+'-v'+version+'.png';
      const card={cardId:b.cardId,wishId:current.wishId,contentVersion:version,originalRef:'cards/'+basename,
        thumbRef:'thumbs/'+basename,slot,slotId:slot?.slotId??null,inkBounds:ink,draftRevision:d.draftRevision,
        layoutRevision:s.layoutRevision,committedAt:new Date(now).toISOString(),presentationStatus:slot?'animating':'pending'};
      if(old){
        const {history=[],...previous}=old;
        card.history=[...history,previous];
      }
      check(id(b.originalUpload) && id(b.thumbUpload),'缺少原圖或縮圖');
      ctx.effects.push({ref:card.originalRef,uploadId:b.originalUpload,...Layout.raster},
        {ref:card.thumbRef,uploadId:b.thumbUpload,...Layout.thumb});
      ctx.result={cardId:b.cardId,contentVersion:version,pending:!slot};
      if(!slot && old?.slot){need(false,'原卡仍在原位，請確認重排後再掛');}
      if(old)s.cards[s.cards.indexOf(old)]=card;else s.cards.push(card);
      if(!slot)break;
      current.status='committed';s.activeWishId=null;
      const next=s.autoNext && !s.retrieval?upcoming(s)[0]:null;
      animate(s,'hang',card.cardId,next?.wishId??null,now);break;
    }
    case 'abortAnimation':case 'skipAnimation':
      need(s.animation && (!b.animationId || b.animationId===s.animation.animationId),'演出已結束');settle(s);break;
    case 'skip':{
      need(!s.retrieval && !s.animation && s.phase!=='SEALED','目前無法跳過');
      const w=wish(s,b.wishId || s.activeWishId);need(w && !w.deleted && ['pending','active'].includes(w.status),'無法跳過這筆投稿');
      w.status='skipped';if(w===current){s.activeWishId=null;idleAfter(s);if(s.autoNext && upcoming(s).length)delivery(s,upcoming(s)[0],now);}
      updatePlan(s);break;
    }
    case 'restore':{
      const w=wish(s,b.wishId);need(!w?.deleted && w?.status==='skipped','請選擇名冊中已跳過的投稿');w.status='pending';
      rosterChanged(s);break;
    }
    case 'retrieve':{
      const c=findCard(s,b.cardId);need(c?.slot && visible(wish(s,c.wishId)) && !s.animation && !s.retrieval,'無法取回此卡');
      s.retrieval={cardId:c.cardId,activeWishId:s.activeWishId,phase:s.phase,originalDraft:s.draftVersions[c.wishId]??0};
      s.activeWishId=c.wishId;s.phase='DRAWING';break;
    }
    case 'cancelRetrieve':{
      need(s.retrieval && !s.animation,'沒有正在修改的掛籤');
      ctx.restoreDraft={wishId:current.wishId,revision:s.retrieval.originalDraft,next:d.draftRevision+1};
      finishRetrieve(s);break;
    }
    case 'deleteCard':case 'undoLastCard':{
      need(!s.animation && !s.retrieval,'請先結束演出或取回');
      const c=b.op==='deleteCard'?findCard(s,b.cardId):s.cards.filter(c=>!c.deleted).sort((a,z)=>z.committedAt.localeCompare(a.committedAt))[0];
      need(c,'找不到卡片');c.deleted=true;c.deletedAt=new Date(now).toISOString();
      const w=wish(s,c.wishId);w.status=b.op==='undoLastCard'?'pending':'skipped';
      if(s.phase==='READY_FINISH' && upcoming(s).length)s.phase='WAIT_NEXT';
      updatePlan(s);break;
    }
    case 'layout':{
      need(!s.animation,'請先結束演出');
      if(b.config){
        need(!s.locked || b.confirm===true,'掛架已鎖定，請確認重排');
        const hung=hungCards(s);need(!hung.length || b.confirm===true,'重排會移動掛籤，請確認');
        try{s.layout=Layout.configure({...s.layout,...b.config});replan(s);}catch(e){fail(400,e.message);}
        need(rehang(s,hung),'掛點不足，無法放下全部信籤');
      }
      if(b.locked!==undefined){check(typeof b.locked==='boolean','鎖定值錯誤');s.locked=b.locked;updatePlan(s);}break;
    }
    case 'settings':{
      for(const [k,v] of Object.entries(b.settings || {})){
        check(Object.hasOwn(defaultSettings,k) && (typeof defaultSettings[k]==='boolean'?typeof v==='boolean':unit(v)),'設定值錯誤');s.settings[k]=v;
      }
      if(b.memorial!==undefined){check(typeof b.memorial==='string' && [...b.memorial].length<=70,'紀念文字最多 70 字');s.memorial=b.memorial;}
      break;
    }
    case 'finish':case 'seal':
      need(s.phase!=='SEALED' && b.confirm===true,'請確認封存');
      if(s.animation){const c=findCard(s,s.animation.cardId);if(c?.slot)c.presentationStatus='hung';s.animation=null;}
      if(s.retrieval)finishRetrieve(s);
      setActive(s,null);s.phase='SEALED';s.finalizedAt=new Date(now).toISOString();break;
    case 'reopen':need(s.phase==='SEALED','活動尚未封存');s.finalizedAt=null;idleAfter(s);break;
    default:fail(400,'未知命令');
  }
  return ctx;
}
module.exports={strokeReceiptLimit,fresh,migrateV1,migrateLayout,newDraft,apply,tick,project,active,displayed,edits,visible,fail,check,need,id,inkBounds};

