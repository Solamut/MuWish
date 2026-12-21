'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const show=(node,value)=>node.toggleAttribute('hidden',!value);
  let client;
  const sound=new WishSound(),sheet=new WishPaper.Sheet(el('live-paper')),hung=new Map();
  const incoming=WishScene.image('',0,0,1,1),outgoing=el('outgoing'),fly=el('flying-image');
  const sparkPool={dot:[],petal:[]};
  const mouthFrames=['carry',...Array.from({length:34},(_,i)=>'open-'+(i+1)),'release'];
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const backdrop=el('backdrop'),dust=el('dust');
  let dustPulse;
  let state,run,frame=0,suppressed,layoutKey,paperKey,lastDraft,previousPhase,fetching=false,epoch=0,blankUrl;
  function cancel(){
    cancelAnimationFrame(frame);frame=0;run=null;sound.silence();incoming.remove();
    show(el('mascot'),false);show(outgoing,false);fly.removeAttribute('href');
    drawSparks([]);
    for(const entry of hung.values())show(entry.node,true);
  }
  function clear(){
    epoch++;cancel();sheet.reset();paperKey=null;state=null;layoutKey=null;previousPhase=null;
    el('hung').replaceChildren();hung.clear();client.images.clear();el('rack').replaceChildren();
    show(el('writing'),false);show(el('memorial'),false);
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
          entry.node.firstChild.setAttribute('href',url);entry.loaded=true;
          if(run?.cardId===entry.id && !run.original)fly.setAttribute('href',url);
        }catch{entry.retry=Date.now()+1200;}
      }
    }finally{fetching=false;}
  }
  function cards(){
    const valid=new Set(state.cards.map(c=>c.cardId));
    for(const [id,entry] of hung)if(!valid.has(id)){
      entry.node.remove();hung.delete(id);client.images.delete(entry.ref);
    }
    const ordered=[...state.cards].sort((a,b)=>a.slot.z-b.slot.z);
    ordered.forEach((card,i)=>{
      const s=card.slot;
      let entry=hung.get(card.cardId);
      if(entry?.ref!==card.thumbRef){
        if(entry){entry.node.remove();client.images.delete(entry.ref);}
        entry={id:card.cardId,ref:card.thumbRef,node:WishScene.cardImage(s,blankUrl)};
        hung.set(entry.id,entry);
      }
      const img=entry.node.firstChild;
      img.setAttribute('x',-s.width/2);img.setAttribute('width',s.width);img.setAttribute('height',s.height);
      entry.node.setAttribute('transform',WishScene.transform(s));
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
    if(t-threshold<600){
      soundAt(name);
      if(name==='hang')dustPulse=dust.animate([{opacity:.35},{opacity:.75,offset:.2},{opacity:.35}],{duration:2000,easing:'ease-out'});
    }
  }
  function drawSparks(particles){
    const used={dot:0,petal:0};
    for(const p of particles){
      const pool=sparkPool[p.shape],index=used[p.shape]++;
      let node=pool[index];
      if(!node){
        node=p.shape==='dot'?WishScene.svg('circle',{r:1}):WishScene.svg('ellipse',{rx:1,ry:.48});
        pool.push(node);el('sparks').append(node);
      }
      if(node.getAttribute('fill')!==p.color)node.setAttribute('fill',p.color);
      node.setAttribute('transform','translate('+p.x+' '+p.y+') rotate('+p.rotation+') scale('+p.r+')');
      node.setAttribute('opacity',p.opacity);show(node,true);
    }
    for(const shape of ['dot','petal']){
      const pool=sparkPool[shape];
      for(let i=used[shape];i<pool.length;i++)show(pool[i],false);
    }
  }
  function drawFrame(){
    if(!run || !state)return;
    const a=run.animation,theme=state.theme,k=theme.timings,now=Date.now();
    const current=WishTimeline.sample(a,now,theme,run.slot),t=now-a.start+(a.kind==='delivery'?k.fly:0);
    const moving=t<k.still && current.outgoing;
    show(outgoing,!!moving);
    if(moving){
      fly.setAttribute('x',-moving.width/2);fly.setAttribute('width',moving.width);fly.setAttribute('height',moving.height);
      outgoing.style.transform='translate('+moving.x+'px,'+moving.y+'px) rotate('+moving.rotation+'deg)';
      outgoing.style.filter='drop-shadow(0 0 '+(moving.glow*15)+'px '+theme.palette.glow+')';
    }
    if(run.cardId && hung.has(run.cardId))show(hung.get(run.cardId).node,!moving);
    const particles=WishTimeline.sparks(a,now,theme,run.slot);
    drawSparks(particles);
    const card=current.incoming,carried=card?.parent==='mouth';
    if(current.mascot)bird(current.mascot,theme);else show(el('mascot'),false);
    if(card){
      const parent=el(carried?'mouth':'floating');
      if(incoming.parentNode!==parent)parent.append(incoming);
      const width=carried?75:card.width,height=carried?135:card.height;
      incoming.setAttribute('width',width);incoming.setAttribute('height',height);
      incoming.setAttribute('x',(carried?0:card.x)-width/2);incoming.setAttribute('y',carried?0:card.y);
    }else incoming.remove();
    cue('blessing',k.zoom,t,!!run.cardId);cue('hang',k.hang,t,!!run.cardId);cue('float',k.release,t,!!a.incoming);
    if(now<a.end || particles.length)frame=requestAnimationFrame(drawFrame);
    if(now>=a.end && !run.acked){
      run.acked=true;
      client.command('ack',{animationId:a.animationId,rev:state.rev}).catch(()=>{});
    }
  }
  function begin(a){
    cancel();
    if(motion.matches || document.hidden || !sound.active || !sound.visible || a.end<=Date.now()){suppressed=a.animationId;return;}
    const c=state.cards.find(card=>card.cardId===a.cardId);
    const current={animation:a,cardId:c?.cardId,slot:c?.slot,sounds:new Set()};
    run=current;incoming.setAttribute('href',blankUrl);
    if(c){
      const initial=hung.get(c.cardId)?.node.firstChild.getAttribute('href');
      fly.setAttribute('href',initial || blankUrl);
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
    await WishScene.assets();
    if(epoch!==generation)return;
    const key=s.eventId+'/'+s.layoutRevision;
    if(layoutKey!==key){
      blankUrl=WishScene.svgURL(WishScene.blank(s.theme));
      el('rack').replaceChildren(WishScene.rack());layoutKey=key;
    }
    const cardKey=s.cards.map(c=>c.cardId+'/'+c.contentVersion+'/'+c.slot.slotId).join('|')+'@'+key;
    if(change.snapshot || el('hung').dataset.key!==cardKey){
      el('hung').dataset.key=cardKey;cards();
    }
    const w=s.theme.writing,writing=el('writing');
    for(const [key,v] of Object.entries({x:w.x-w.width/2,y:w.y,width:w.width,height:w.height}))writing.setAttribute(key,v);
    if(s.draft && s.phase==='DRAWING'){
      if(paperKey!==s.draft.draftRevision || lastDraft!==s.draft || change.snapshot){
        await sheet.show(s.eventId,s.draft,null,s.theme,client);
        if(epoch!==generation)return;
        paperKey=s.draft.draftRevision;lastDraft=s.draft;
      }
      show(writing,true);
    }else{if(paperKey!==null)sheet.reset();paperKey=null;show(writing,false);}
    if(s.animation && s.animation.animationId!==suppressed){
      if(run?.animation.animationId!==s.animation.animationId)begin(s.animation);
    }else if(run)cancel();
    const sealed=s.phase==='SEALED',memorial=el('memorial');
    show(memorial,sealed);
    if(sealed){
      memorial.textContent=s.memorial;
      memorial.removeAttribute('textLength');
      if(memorial.getComputedTextLength()>1220) {memorial.setAttribute('textLength',1220);memorial.setAttribute('lengthAdjust','spacingAndGlyphs');}
      if(previousPhase && previousPhase!=='SEALED' && !change.snapshot){sound.silence();soundAt('finish');}
    }
    previousPhase=s.phase;
  }
  function leave(){
    if(run)suppressed=run.animation.animationId;
    dustPulse?.cancel();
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

