'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const show=(node,value)=>node.toggleAttribute('hidden',!value);
  let client;
  const sound=new WishSound(),sheet=new WishPaper.Sheet(el('live-paper')),hung=new Map();
  // Everything that moves is drawn on one canvas above the still layers.
  const actors=el('actors'),stage=actors.getContext('2d');
  // Canvas pictures shrink cleanly only by half, so each comes in several sizes.
  const sizes=()=>[1200,600,300,150].map(w=>WishScene.canvas(w,Math.round(w*.875))),flying=sizes(),blank=sizes();
  function fill(list,source){
    list.forEach((c,i)=>{
      const ctx=c.getContext('2d');ctx.imageSmoothingQuality='high';
      ctx.clearRect(0,0,c.width,c.height);ctx.drawImage(i?list[i-1]:source,0,0,c.width,c.height);
    });
  }
  const motion=matchMedia('(prefers-reduced-motion: reduce)'),backdrop=el('backdrop');
  let scenic,rackKey,state,run,frame=0,last=0,layoutKey,paperKey,lastDraft,fetching=false,epoch=0,book,small,latest,previousPhase,flyingRef,lost=0;
  let mouths=[],halos=[],shadow,glides=[],glideFrame=0;
  const awake=()=>!document.hidden && sound.visible && sound.active;
  function cancel(){
    cancelAnimationFrame(frame);frame=0;run=null;sound.silence();show(actors,false);
    for(const entry of hung.values()){
      show(entry.node,true);entry.node.removeAttribute('opacity');
      if(entry.moved)turn(entry,0);
    }
  }
  function turn(entry,rotation){
    entry.node.setAttribute('transform','matrix('+WishLayout.matrix({...entry.slot,rotation:entry.slot.rotation+rotation}).join(' ')+')');
    entry.moved=!!rotation;
  }
  // Cards slide to their new places when the number of wishes changes the arrangement.
  function glide(time=performance.now()){
    glideFrame=0;
    glides=glides.filter(({entry,from,start})=>{
      if(hung.get(entry.id)!==entry)return false;
      const p=Math.min(1,Math.max(0,(time-start)/700)),e=p*p*(3-2*p),to=entry.slot,at={...to};
      if(p<1)for(const k of ['x','y','width','height','rotation','skew','depth','lift'])at[k]=from[k]+(to[k]-from[k])*e;
      WishScene.pose(entry.node,at,state.theme.palette);return p<1;
    });
    if(glides.length)glideFrame=requestAnimationFrame(glide);
  }
  function endGlide(){cancelAnimationFrame(glideFrame);glide(Infinity);}
  function clear(){
    clearTimeout(lost);lost=0;
    epoch++;cancel();cancelAnimationFrame(glideFrame);glides=[];sheet.reset();paperKey=null;state=null;rackKey=layoutKey=latest=previousPhase=flyingRef=null;delete el('hung').dataset.key;
    el('hung').replaceChildren();el('holes').replaceChildren();hung.clear();client?.images.clear();show(el('rack'),false);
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
          const url=await client.image(entry.ref),picture=await WishScene.decode(url);
          if(hung.get(entry.id)!==entry)continue;
          entry.image.setAttribute('href',url);entry.loaded=true;entry.picture=picture;
        }catch{entry.retry=Date.now()+1200;}
      }
    }finally{fetching=false;}
  }
  function cards(still){
    endGlide();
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
        const node=WishScene.board(slot,small.url,palette);
        entry={id:card.cardId,ref:card.thumbRef,node,image:node.querySelector('image')};
        hung.set(entry.id,entry);
      }
      const key=JSON.stringify(slot);
      if(entry.key!==key){
        if(!still && entry.slot && entry.slot.x!==slot.x)glides.push({entry,from:entry.slot,start:performance.now()});
        else WishScene.pose(entry.node,slot,palette);
        entry.key=key;entry.slot=slot;
      }
      const position=el('hung').children[i];
      if(position!==entry.node)el('hung').insertBefore(entry.node,position || null);
    });
    if(glides.length)glideFrame=requestAnimationFrame(glide);
    loadThumbs();
  }
  // Mascot frames, from closed to open beak, painted once with the opacity correction applied.
  async function prepareMascot(){
    const names=['carry',...Array.from({length:34},(_,i)=>'open-'+(i+1)),'release'],pictures=[];
    for(const name of names){
      const blob=await WishScene.png('mascot/'+name);
      pictures.push(blob?await createImageBitmap(blob).catch(()=>null):null);
    }
    const chick=async open=>{
      const art=el('chick').cloneNode(true);art.querySelector(open?'#beak-carry':'#beak-release').remove();
      art.querySelector('[hidden]')?.removeAttribute('hidden');
      return WishScene.decode(WishScene.svgURL(WishScene.frame(150,144,[art])));
    };
    const ends=[pictures[0] || await chick(false),pictures.at(-1) || await chick(true)];
    mouths=pictures.map((picture,i)=>{
      const c=WishScene.canvas(300,288),ctx=c.getContext('2d'),open=i>=names.length/2;
      ctx.drawImage(picture || ends[+open],0,0,300,288);
      if(picture || pictures[open?names.length-1:0]){
        const pixels=ctx.getImageData(0,0,300,288),d=pixels.data;
        for(let k=3;k<d.length;k+=4)d[k]*=1.3;
        ctx.putImageData(pixels,0,0);
      }
      return c;
    });
    mouths=await Promise.all(mouths.map(c=>createImageBitmap(c)));
  }
  // Shadows and glow around a card, blurred once per size. The card itself is cut out.
  function halo(width,filter){
    const w=state.theme.writing,height=width*w.height/w.width,m=70,c=WishScene.canvas(Math.ceil(width+2*m),Math.ceil(height+2*m)),ctx=c.getContext('2d');
    const plain=WishScene.canvas(c.width,c.height);
    WishScene.drawBoard(plain.getContext('2d'),book.canvas,{x:m+width/2,y:m,width,height,rotation:0,...WishTimeline.thick(width)},state.theme.palette);
    ctx.filter=filter;ctx.drawImage(plain,0,0);ctx.filter='none';
    ctx.globalCompositeOperation='destination-out';ctx.drawImage(plain,0,0);
    return {canvas:c,width,height,m};
  }
  function drawHalo(h,s,alpha){
    if(alpha<=0)return;
    const sx=s.width/h.width,sy=s.height/h.height;
    stage.save();stage.transform(...WishLayout.matrix(s));stage.globalAlpha=Math.min(1,alpha);
    stage.drawImage(h.canvas,-(h.width/2+h.m)*sx,-h.m*sy,h.canvas.width*sx,h.canvas.height*sy);stage.restore();
  }
  function drawCard(s,list){
    const width=s.width*actors.width/1920;
    WishScene.drawBoard(stage,list.findLast(c=>c.width>=width) || list[0],s,state.theme.palette,'medium');
  }
  function drawOutgoing(s){
    drawHalo(shadow,s,1-s.rack);
    const at=Math.max(0,Math.min(halos.length-1,Math.log2(halos[0].width/s.width))),i=Math.floor(at),glow=s.glow/.8;
    drawHalo(halos[i],s,glow*(1-at+i));if(halos[i+1])drawHalo(halos[i+1],s,glow*(at-i));
    drawCard(s,flying);
    if(s.rack>0){
      stage.save();stage.transform(...WishLayout.matrix(s));stage.globalAlpha=s.rack;stage.imageSmoothingQuality='medium';
      stage.drawImage(hung.get(run?.cardId)?.picture || small.canvas,-s.width/2,0,s.width,s.height);stage.restore();
    }
  }
  function drawMascot(p,card){
    const m=state.theme.mascot,picture=mouths[Math.round(p.mouth*(mouths.length-1))];
    if(!p.visible)return;
    stage.save();stage.translate(p.x,p.y);stage.scale(p.scaleX,p.scaleY);
    stage.translate(-m.foot[0]*m.width,-m.foot[1]*m.height);
    if(picture)stage.drawImage(picture,0,0,m.width,m.height);
    // The mascot already carries its own position and stretch.
    if(card){stage.translate(m.mouth[0]*m.width,m.mouth[1]*m.height);drawCard({...card,x:0,y:0,...state.theme.carried},blank);}
    stage.restore();
  }
  function cue(name,threshold,t,enabled){
    if(t<threshold || !enabled || run.sounds.has(name))return;
    run.sounds.add(name);
    if(t-threshold<600)soundAt(name);
  }
  function drawSparks(particles){
    for(const p of particles){
      stage.globalAlpha=Math.max(0,p.opacity);stage.beginPath();
      if(p.shape==='petal')stage.ellipse(p.x,p.y,p.r,p.r*.48,p.rotation*Math.PI/180,0,2*Math.PI);
      else stage.arc(p.x,p.y,p.r,0,2*Math.PI);
      if(p.shape==='ring'){stage.strokeStyle=p.color;stage.lineWidth=5;stage.stroke();}
      else{stage.fillStyle=p.color;stage.fill();}
    }
    stage.globalAlpha=1;
  }
  function drawFrame(time=performance.now()){
    if(!run || !state)return;
    // Screens above 90 Hz gain nothing here; draw every other frame.
    if(time-last<9 && time>last){frame=requestAnimationFrame(drawFrame);return;}
    last=time;
    const a=run.animation,theme=state.theme,k=theme.timings,now=Date.now();
    const current=WishTimeline[run.still?'still':'sample'](a,now,theme,run.slot),t=now-a.start+(a.kind==='delivery'?k.enter:0);
    const moving=t<k.still?current.outgoing:null,own=hung.get(run.cardId),card=current.incoming;
    if(own){
      show(own.node,run.still?t>=k.hang:!moving);
      if(run.still)own.node.setAttribute('opacity',current.settled);
    }
    if(!run.still && run.slot && t>=k.hang && t<k.hang+1700)for(const entry of hung.values()){
      const angle=WishTimeline.ripple(t,theme,run.slot,entry.slot);
      if(angle || entry.moved)turn(entry,angle);
    }
    const particles=run.still?[]:WishTimeline.sparks(a,now,theme,run.slot);
    stage.setTransform(1,0,0,1,0,0);stage.clearRect(0,0,actors.width,actors.height);
    stage.scale(actors.width/1920,actors.width/1920);
    if(moving)drawOutgoing(moving);
    drawSparks(particles);
    if(card?.parent==='stage')drawCard(card,blank);
    if(current.mascot)drawMascot(current.mascot,card?.parent==='mouth'?card:null);
    actors.style.opacity=(moving || card)?.opacity??1;
    show(actors,true);
    cue('blessing',0,t,!!run.cardId);cue('fly',k.fly,t,!!run.cardId && !run.still);cue('hang',k.hang,t,!!run.cardId);cue('float',run.still?k.float:k.release,t,!!a.incoming);
    if(now<a.end || particles.length)frame=requestAnimationFrame(drawFrame);
    if(now>=a.end && !run.acked){
      run.acked=true;
      client.command('ack',{animationId:a.animationId,rev:state.rev}).catch(()=>{});
    }
  }
  function sizeStage(){
    const width=Math.min(2560,Math.round(actors.parentNode.clientWidth*devicePixelRatio)) || 1920;
    if(actors.width!==width){actors.width=width;actors.height=Math.round(width*9/16);}
  }
  // The first use of each picture and shape uploads it to the GPU. Do that while nothing is moving.
  function warmUp(){
    if(run || !state || !halos.length)return;
    sizeStage();
    const f=state.theme.focus,w=state.theme.writing,card={x:f.x,y:f.y,width:w.width,height:w.height,rotation:1,skew:.1,depth:5,lift:4,glow:.8,rack:.5};
    for(const size of [1,.3])drawOutgoing({...card,width:w.width*size,height:w.height*size});
    drawSparks(['dot','petal','ring'].map(shape=>({x:900,y:500,r:8,opacity:.5,color:'#fff',shape,rotation:20})));
    for(const picture of mouths)stage.drawImage(picture,0,0,170,169);
    createImageBitmap(actors).then(copy=>{copy.close();if(!run)stage.clearRect(0,0,actors.width,actors.height);}).catch(()=>{});
  }
  function copyCard(source,ref){fill(flying,source);flyingRef=ref;}
  // The animation follows the clock, so it can also be joined halfway.
  function begin(a){
    cancel();endGlide();
    if(!awake() || a.end<=Date.now())return;
    const c=state.cards.find(card=>card.cardId===a.cardId);
    const current=run={animation:a,cardId:c?.cardId,slot:c?.slot,still:motion.matches,sounds:new Set()};
    sizeStage();
    if(c && flyingRef!==c.thumbRef){
      const drawn=flyingRef==='sheet/'+a.cardId;
      if(!drawn)copyCard(book.canvas,null);
      // Decoded off the main thread; the sheet just written stands in until then.
      (drawn?new Promise(done=>setTimeout(done,700)):Promise.resolve())
        .then(()=>run===current?client.image(c.thumbRef.replace(/^thumbs\//,'cards/'),false):Promise.reject())
        .then(url=>fetch(url)).then(r=>r.blob())
        .then(blob=>createImageBitmap(blob))
        .then(picture=>{if(run===current)copyCard(picture,c.thumbRef);picture.close();}).catch(()=>{});
    }
    drawFrame();
  }
  async function update(s,change){
    clearTimeout(lost);lost=0;
    if(change.snapshot && state?.eventId!==s.eventId)clear();
    const generation=epoch;state=s;sound.configure(s.settings);
    // The streamer may put the rack on another scene. Nothing is shown before the choice is known.
    if(scenic!==s.settings.backdrop){scenic=s.settings.backdrop;show(backdrop,scenic);playBackdrop();}
    if(!change.changed){loadThumbs();return;}
    [book,small]=await Promise.all([WishScene.face(),WishScene.face(true)]);
    if(epoch!==generation)return;
    const name=WishScene.rackName(scenic);
    if(rackKey!==name){
      const rack=el('rack'),url=WishScene.urls.get(name),r=WishLayout.rack;
      if(url)rack.src=url;
      Object.assign(rack.style,{left:r.x/19.2+'%',top:r.y/10.8+'%',width:r.width/19.2+'%',height:r.height/10.8+'%'});
      show(rack,!!url);rackKey=name;
    }
    const key=s.eventId+'/'+s.layoutRevision;
    if(layoutKey!==key){
      layoutKey=key;el('holes').replaceChildren(...WishScene.holes(s.slots));
      const w=s.theme.writing.width*s.theme.focus.scale;
      shadow=halo(w,'drop-shadow(-10px 16px 14px rgb(90 53 34 / .28))');
      halos=[w,w/2,w/4,w/8].map(size=>halo(size,'drop-shadow(0 0 12.5px '+s.theme.palette.glow+')'));
      fill(blank,book.canvas);copyCard(book.canvas,null);warmUp();
    }
    // The newest card stays in front until the next one takes the stage.
    if(s.animation?.kind==='hang')latest=s.animation.cardId;
    const cardKey=s.cards.map(c=>c.cardId+'/'+c.contentVersion+'/'+c.slot.slotId).join('|')+'@'+key+'/'+latest;
    if(el('hung').dataset.key!==cardKey){
      el('hung').dataset.key=cardKey;cards(change.snapshot || motion.matches || !awake());
    }
    const w=s.theme.writing,writing=el('writing'),sealed=s.phase==='SEALED';
    const face={...w,...WishTimeline.thick(w.width)};
    Object.assign(sheet.canvas.style,{left:(w.x-w.width/2)/19.2+'%',top:w.y/10.8+'%',width:w.width/19.2+'%',height:w.height/10.8+'%'});
    if(!el('writing-board').firstChild)el('writing-board').append(WishScene.image(book.url,0,0,1,1));
    WishScene.pose(el('writing-board'),face,s.theme.palette);
    el('paused').setAttribute('x',w.x+w.width*.22);el('paused').setAttribute('y',w.y+w.height*.62);
    // Keep the last drawn sheet for the start of the hanging animation.
    if(paperKey!=null && paperKey!=='sealed' && s.animation?.kind==='hang' && run?.animation.animationId!==s.animation.animationId)copyCard(sheet.canvas,'sheet/'+s.animation.cardId);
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
    show(sheet.canvas,!!draft);show(el('paused'),!!s.paused);show(writing,!!draft || !!s.paused);
    if(!s.animation){if(run)cancel();}else if(run?.animation.animationId!==s.animation.animationId)begin(s.animation);
    if(sealed && previousPhase && previousPhase!=='SEALED' && !change.snapshot){sound.silence();soundAt('finish');}
    previousPhase=s.phase;
  }
  // Hidden pages stop drawing; visible ones rejoin at the current moment.
  function playBackdrop(){
    const play=awake() && !motion.matches && scenic!==false;
    backdrop.autoplay=play;
    if(play)backdrop.play().catch(()=>{});else backdrop.pause();
  }
  function follow(){
    playBackdrop();
    if(!awake())return cancel();
    client?.wake?.();
    if(state?.animation && book && (!run || run.still!==motion.matches))begin(state.animation);
  }
  function followMode(){
    const mode=WishAPI.modeFromHash(location.hash);
    if(client?.mode===mode)return;
    if(client){client.stop();clear();}
    const next=new WishAPI.Client('overlay',mode);
    client=next;
    // A short interruption keeps the picture; hidden content must not stay for long.
    next.poll(update,()=>{if(client===next && state)lost ||= setTimeout(clear,3000);});
  }
  document.addEventListener('visibilitychange',follow);
  // OBS may not change document.hidden. WishSound has already recorded these events.
  for(const event of ['obsSourceVisibleChanged','obsSourceActiveChanged'])window.addEventListener(event,follow);
  window.addEventListener('pagehide',()=>{client?.stop();clear();client=null;backdrop.pause();});
  window.addEventListener('pageshow',e=>{if(e.persisted){followMode();follow();}});
  window.addEventListener('hashchange',followMode);
  motion.addEventListener('change',follow);
  follow();
  followMode();
  prepareMascot().then(()=>{warmUp();sound.prepare();}).catch(()=>{});
})();
