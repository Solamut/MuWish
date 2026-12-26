'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const show=(node,value)=>node.toggleAttribute('hidden',!value);
  let client;
  const sound=new WishSound(),sheet=new WishPaper.Sheet(el('live-paper')),hung=new Map();
  const outgoing=el('outgoing'),fly=WishScene.image('',0,0,1,1),flyRack=WishScene.image('',0,0,1,1);
  const incoming=WishScene.group([WishScene.image('',0,0,1,1)]);
  outgoing.append(fly,flyRack);
  const sparkPool={dot:[],petal:[],ring:[]};
  const mouthFrames=['carry',...Array.from({length:34},(_,i)=>'open-'+(i+1)),'release'];
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const backdrop=el('backdrop'),dust=el('dust');
  let state,run,frame=0,suppressed,layoutKey,paperKey,lastDraft,fetching=false,epoch=0,blankUrl,rackUrl,latest,previousPhase;
  function cancel(){
    cancelAnimationFrame(frame);frame=0;run=null;sound.silence();incoming.remove();
    show(el('mascot'),false);show(outgoing,false);fly.removeAttribute('href');flyRack.removeAttribute('href');
    drawSparks([]);
    for(const entry of hung.values()){
      show(entry.node,true);entry.node.removeAttribute('opacity');
      if(entry.moved)settle(entry,0);
    }
  }
  function settle(entry,rotation){
    WishScene.pose(entry.node,{...entry.slot,rotation:entry.slot.rotation+rotation},state.theme.palette);entry.moved=!!rotation;
  }
  function clear(){
    epoch++;cancel();sheet.reset();paperKey=null;state=null;delete el('hung').dataset.key;layoutKey=null;latest=previousPhase=null;
    el('hung').replaceChildren();hung.clear();client.images.clear();el('rack').replaceChildren();
    show(el('writing'),false);
  }
  function soundAt(name){
    if(document.hidden || !sound.active || !sound.visible)return;
    sound.play(name).catch(()=>{});
  }
  async function loadThumbs(){
    if(fetching)return;fetching=true;
    try{
      while(true){
        const entry=[...hung.values()].find(item=>!item.loaded && (!item.retry || item.retry<Date.now()));
        if(!entry)break;
        try{
          const url=await client.image(entry.ref);
          if(hung.get(entry.id)!==entry)continue;
          entry.image.setAttribute('href',url);entry.loaded=true;
          if(run?.cardId===entry.id){flyRack.setAttribute('href',url);if(!run.original)fly.setAttribute('href',url);}
        }catch{entry.retry=Date.now()+1200;}
      }
    }finally{fetching=false;}
  }
  function cards(){
    const valid=new Set(state.cards.map(c=>c.cardId));
    for(const [id,entry] of hung)if(!valid.has(id)){
      entry.node.remove();hung.delete(id);client.images.delete(entry.ref);
    }
    // The newest card stays in front of its neighbours until the next one takes the stage.
    const order=c=>c.cardId===latest?Infinity:c.slot.z;
    const ordered=[...state.cards].sort((a,b)=>order(a)-order(b));
    const shaded=WishLayout.overlapping(state.cards.map(c=>c.slot));
    ordered.forEach((card,i)=>{
      const slot={...card.slot,shade:shaded.has(card.slot.slotId)},palette=state.theme.palette;
      let entry=hung.get(card.cardId);
      if(entry?.ref!==card.thumbRef){
        if(entry){entry.node.remove();client.images.delete(entry.ref);}
        const node=WishScene.board(slot,rackUrl,palette);
        entry={id:card.cardId,ref:card.thumbRef,node,image:node.querySelector('image')};
        hung.set(entry.id,entry);
      }
      entry.slot=slot;WishScene.pose(entry.node,slot,palette);
      const position=el('hung').children[i];
      if(position!==entry.node)el('hung').insertBefore(entry.node,position || null);
    });
    loadThumbs();
  }
  function bird(p,theme){
    const m=theme.mascot,w=m.width,h=m.height,node=el('mascot');
    show(node,p.visible);
    node.style.transform='translate('+p.x+'px,'+p.y+'px) scale('+p.scaleX+','+p.scaleY+')';
    const left=-m.foot[0]*w,top=-m.foot[1]*h;
    el('bird-art').setAttribute('transform','translate('+left+' '+top+') scale('+w/150+' '+h/144+')');
    el('mouth').setAttribute('transform','translate('+(left+m.mouth[0]*w)+' '+(top+m.mouth[1]*h)+')');
    const open=p.mouth>=.5,urls=WishScene.urls;
    const png=urls.get('mascot/'+mouthFrames[Math.round(p.mouth*(mouthFrames.length-1))]) || urls.get(open?'mascot/release':'mascot/carry');
    show(el('chick'),!png);show(el('bird-png'),!!png);
    if(png)el('bird-png').setAttribute('href',png);
    show(el('beak-release'),open);show(el('beak-carry'),!open);
  }
  function cue(name,threshold,t,enabled){
    if(t<threshold || !enabled || run.sounds.has(name))return;
    run.sounds.add(name);
    if(t-threshold<600)soundAt(name);
  }
  function drawSparks(particles){
    const used={dot:0,petal:0,ring:0};
    for(const p of particles){
      const pool=sparkPool[p.shape],index=used[p.shape]++;
      let node=pool[index];
      if(!node){
        node=p.shape==='petal'?WishScene.svg('ellipse',{rx:1,ry:.48}):WishScene.svg('circle',{r:1});
        if(p.shape==='ring')for(const [k,v] of [['fill','none'],['stroke',p.color],['stroke-width',5],['vector-effect','non-scaling-stroke']])node.setAttribute(k,v);
        pool.push(node);el('sparks').append(node);
      }
      if(p.shape!=='ring' && node.getAttribute('fill')!==p.color)node.setAttribute('fill',p.color);
      node.setAttribute('transform','translate('+p.x+' '+p.y+') rotate('+p.rotation+') scale('+p.r+')');
      node.setAttribute('opacity',p.opacity);show(node,true);
    }
    for(const shape of Object.keys(used)){
      const pool=sparkPool[shape];
      for(let i=used[shape];i<pool.length;i++)show(pool[i],false);
    }
  }
  function drawFrame(){
    if(!run || !state)return;
    const a=run.animation,theme=state.theme,k=theme.timings,now=Date.now();
    const current=WishTimeline[run.still?'still':'sample'](a,now,theme,run.slot),t=now-a.start+(a.kind==='delivery'?k.enter:0);
    const moving=t<k.still?current.outgoing:null;
    show(outgoing,!!moving);
    if(moving){
      WishScene.pose(outgoing,moving,theme.palette);
      outgoing.setAttribute('opacity',moving.opacity??1);flyRack.setAttribute('opacity',moving.rack);
      const near=1-moving.rack;
      outgoing.style.filter='drop-shadow('+(-10*near)+'px '+(16*near)+'px '+(14*near)+'px rgb(90 53 34 / .28)) drop-shadow(0 0 '+(moving.glow*15)+'px '+theme.palette.glow+')';
    }
    const own=hung.get(run.cardId);
    if(own){
      show(own.node,run.still?t>=k.hang:!moving);
      if(run.still)own.node.setAttribute('opacity',current.settled);
    }
    if(!run.still && run.slot && t>=k.hang && t<k.hang+1700)for(const entry of hung.values()){
      const turn=WishTimeline.ripple(t,theme,run.slot,entry.slot);
      if(turn || entry.moved)settle(entry,turn);
    }
    const particles=run.still?[]:WishTimeline.sparks(a,now,theme,run.slot);
    drawSparks(particles);
    const card=current.incoming,carried=card?.parent==='mouth';
    if(current.mascot)bird(current.mascot,theme);else show(el('mascot'),false);
    if(card){
      const parent=el(carried?'mouth':'floating');
      if(incoming.parentNode!==parent)parent.append(incoming);
      // The mascot group already carries its own position and stretch.
      const place=carried?{...card,x:0,y:0,...theme.carried}:card;
      WishScene.pose(incoming,place,theme.palette);incoming.setAttribute('opacity',card.opacity??1);
    }else incoming.remove();
    cue('blessing',k.zoom,t,!!run.cardId);cue('hang',k.hang,t,!!run.cardId);cue('float',run.still?k.float:k.release,t,!!a.incoming);
    if(now<a.end || particles.length)frame=requestAnimationFrame(drawFrame);
    if(now>=a.end && !run.acked){
      run.acked=true;
      client.command('ack',{animationId:a.animationId,rev:state.rev}).catch(()=>{});
    }
  }
  function begin(a,ready){
    cancel();
    if(document.hidden || !sound.active || !sound.visible || a.end<=Date.now()){suppressed=a.animationId;return;}
    const c=state.cards.find(card=>card.cardId===a.cardId);
    const current={animation:a,cardId:c?.cardId,slot:c?.slot,still:motion.matches,sounds:new Set()};
    run=current;incoming.querySelector('image').setAttribute('href',blankUrl);
    if(latest!==c?.cardId && a.kind==='hang'){latest=c?.cardId;cards();}
    if(c){
      const entry=hung.get(c.cardId);
      fly.setAttribute('href',blankUrl);flyRack.setAttribute('href',entry?.loaded?entry.image.getAttribute('href'):rackUrl);
      // The sheet just written is still on the canvas; use it until the stored original arrives.
      if(ready)fly.setAttribute('href',ready);
      client.image(c.thumbRef.replace(/^thumbs\//,'cards/'),false).then(url=>{
        if(run===current){run.original=true;fly.setAttribute('href',url);}
      }).catch(()=>{});
    }
    drawFrame();
  }
  async function update(s,change){
    if(change.snapshot){clear();suppressed=s.animation?.animationId;}
    const generation=epoch;state=s;sound.configure(s.settings);
    if(!change.changed){loadThumbs();return;}
    const [book,small]=await Promise.all([WishScene.face(),WishScene.face(true)]);
    if(epoch!==generation)return;
    const key=s.eventId+'/'+s.layoutRevision;
    if(layoutKey!==key){
      blankUrl=book.url;rackUrl=small.url;
      el('rack').replaceChildren(WishScene.rack());layoutKey=key;
    }
    const cardKey=s.cards.map(c=>c.cardId+'/'+c.contentVersion+'/'+c.slot.slotId).join('|')+'@'+key;
    if(change.snapshot || el('hung').dataset.key!==cardKey){
      el('hung').dataset.key=cardKey;cards();
    }
    const w=s.theme.writing,writing=el('writing'),sealed=s.phase==='SEALED';
    const face={...w,...WishTimeline.thick(w.width)};
    for(const [key,v] of Object.entries({x:w.x-w.width/2,y:w.y,width:w.width,height:w.height}))el('writing-ink').setAttribute(key,v);
    if(!el('writing-board').firstChild)el('writing-board').append(WishScene.image(blankUrl,0,0,1,1));
    WishScene.pose(el('writing-board'),face,s.theme.palette);
    el('paused').setAttribute('x',w.x+w.width*.22);el('paused').setAttribute('y',w.y+w.height*.62);
    // Keep the last drawn sheet for the start of the hanging animation.
    const ready=paperKey!==null && paperKey!=='sealed' && s.animation?.kind==='hang' && run?.animation.animationId!==s.animation.animationId?
      sheet.canvas.toDataURL('image/png'):null;
    const draft=sealed && s.memorial.trim()?WishPaper.memorialDraft(s):s.phase==='DRAWING'?s.draft:null;
    if(draft){
      const revision=sealed?'sealed':draft.draftRevision;
      if(paperKey!==revision || sealed || lastDraft!==draft || change.snapshot){
        await sheet.show(s.eventId+(sealed?'/sealed':''),draft,null,s.theme,client);
        if(epoch!==generation)return;
        paperKey=revision;lastDraft=draft;
      }
    }else{if(paperKey!==null)sheet.reset();paperKey=null;}
    writing.classList.toggle('sealed',sealed);
    show(el('writing-ink'),!!draft);show(el('paused'),!!s.paused);show(writing,!!draft || !!s.paused);
    if(s.animation && s.animation.animationId!==suppressed){
      if(run?.animation.animationId!==s.animation.animationId)begin(s.animation,ready);
    }else if(run)cancel();
    if(sealed && previousPhase && previousPhase!=='SEALED' && !change.snapshot){sound.silence();soundAt('finish');}
    previousPhase=s.phase;
  }
  function leave(){
    if(run)suppressed=run.animation.animationId;
    cancel();
  }
  function syncMotion(){
    for(const video of [backdrop,dust]){
      video.autoplay=!motion.matches;
      if(motion.matches)video.pause();else video.play().catch(()=>{});
    }
    if(motion.matches)leave();
  }
  function followMode(){
    const mode=WishAPI.modeFromHash(location.hash);
    if(client?.mode===mode)return;
    if(client){client.stop();clear();}
    const next=new WishAPI.Client('overlay',mode);
    client=next;
    next.poll(update,()=>{if(client===next)clear();});
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();});
  for(const event of ['obsSourceVisibleChanged','obsSourceActiveChanged'])window.addEventListener(event,e=>{
    if(e.detail?.visible===false || e.detail?.active===false)leave();
  });
  window.addEventListener('pagehide',()=>{client.stop();clear();});
  window.addEventListener('hashchange',followMode);
  motion.addEventListener('change',syncMotion);
  syncMotion();
  followMode();
})();

