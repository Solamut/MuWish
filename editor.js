'use strict';
class WishEditor {
  constructor(canvas,app) {
    this.canvas=canvas;this.sheet=new WishPaper.Sheet(canvas);this.app=app;
    this.queue=[];this.stroke=null;this.sending=null;this.timer=0;this.failure=null;
    this.tool='pen';this.stampMode=false;this.owner=null;this.revision=0;this.ack=0;this.painted=-1;
    canvas.addEventListener('pointerdown',e=>this.down(e));
    canvas.addEventListener('pointermove',e=>{this.ring(e);this.move(e);});
    canvas.addEventListener('pointerleave',()=>document.getElementById('brush-ring').hidden=true);
    for(const type of ['pointerup','pointercancel','lostpointercapture'])
      canvas.addEventListener(type,e=>{if(this.stroke?.pointer===e.pointerId)this.end();});
  }
  get dirty(){return !!(this.stroke || this.queue.length || this.sending);}
  async render(s){
    if(this.dirty)return;
    const w=s.wishes.find(w=>w.wishId===s.activeWishId),d=s.draft;
    if(!d || s.phase!=='DRAWING'){
      const idle=s.eventId+'/idle';
      if(this.owner!==idle || !this.sheet.ready){
        this.sheet.reset();this.owner=idle;this.painted=-1;this.ack=0;
        await this.sheet.show(idle,{actions:[]},null,s.theme,this.app.client());
      }
      return;
    }
    const key=s.eventId+'/'+w.wishId;
    if(key!==this.owner){
      this.sheet.reset();this.owner=key;this.painted=-1;this.ack=0;
    }
    if(d.draftRevision<this.ack)return;
    this.revision=d.draftRevision;
    if(this.painted===this.revision && this.lastDraft===d && this.sheet.ready)return;
    await this.sheet.show(key,d,w,s.theme,this.app.client());
    if(this.owner===key && !this.dirty){this.painted=d.draftRevision;this.lastDraft=d;}
  }
  down(e){
    const app=this.app,s=app.client().state;
    if(!app.available() || !s || s.phase!=='DRAWING' || this.stroke || this.failure || !this.sheet.ready ||
      this.owner!==s.eventId+'/'+s.activeWishId || !e.isPrimary || e.button!==0)return;
    e.preventDefault();
    const rect=this.canvas.getBoundingClientRect(),p=WishBrush.point(e.clientX,e.clientY,e.pressure,rect,e.pointerType);
    if(this.stampMode){app.stamp(p);return;}
    this.canvas.setPointerCapture(e.pointerId);
    this.stroke={pointer:e.pointerId,eventId:s.eventId,wishId:s.activeWishId,strokeId:crypto.randomUUID(),
      tool:this.tool,color:document.getElementById('color').value,width:Number(document.getElementById('width').value)/1000,
      points:[p],queued:0};
    this.sheet.local(this.stroke,0);this.painted=-1;app.status();this.schedule();this.ring(e);
  }
  // Brush-size ball: follows the pointer and shrinks with pen pressure; a hovering pen shows full width.
  ring(e){
    const r=document.getElementById('brush-ring'),s=this.app.client().state;
    r.hidden=this.stampMode || s?.phase!=='DRAWING' || !this.sheet.ready;
    if(r.hidden)return;
    const rect=this.canvas.getBoundingClientRect(),width=Number(document.getElementById('width').value)/1000;
    const p=e.pointerType==='pen' && !e.buttons?1:WishBrush.point(0,0,e.pressure,rect,e.pointerType).p;
    const d=Math.max(4,WishBrush.diameter({width},{p})*rect.width);
    r.setAttribute('style',`left:${e.clientX}px;top:${e.clientY}px;width:${d}px;height:${d}px`);
  }
  move(e){
    const a=this.stroke;if(!a || a.pointer!==e.pointerId)return;
    const rect=this.canvas.getBoundingClientRect(),samples=e.getCoalescedEvents?.();
    const start=a.points.length;
    for(const p of samples?.length?samples:[e])a.points.push(WishBrush.point(p.clientX,p.clientY,p.pressure,rect,e.pointerType));
    this.sheet.local(a,start);this.schedule();
  }
  schedule(){
    if(!this.timer)this.timer=setTimeout(()=>{
      this.timer=0;this.collect();this.pump().catch(()=>{});
    },40);
  }
  collect(){
    const a=this.stroke;if(!a)return;
    while(a.queued<a.points.length){
      const points=a.points.slice(a.queued,a.queued+1024);a.queued+=points.length;
      this.queue.push({cmdId:crypto.randomUUID(),eventId:a.eventId,wishId:a.wishId,
        strokeId:a.strokeId,color:a.color,width:a.width,tool:a.tool,points});
    }
  }
  end(){
    if(!this.stroke)return;
    this.collect();const pointer=this.stroke.pointer;this.stroke=null;
    if(this.canvas.hasPointerCapture(pointer))this.canvas.releasePointerCapture(pointer);
    clearTimeout(this.timer);this.timer=0;this.pump().catch(()=>{});this.app.status();
  }
  pump(){
    if(this.sending)return this.sending;
    if(this.failure)return Promise.reject(this.failure);
    if(!this.queue.length)return Promise.resolve();
    this.sending=this.send().catch(e=>{this.failure=e;this.app.problem('筆跡尚未送達。'+e.message);throw e;})
      .finally(()=>{this.sending=null;this.app.status();});
    return this.sending;
  }
  async send(){
    while(this.queue.length){
      const b=this.queue[0],client=this.app.client();
      if(!client.state || client.state.eventId!==b.eventId)throw Error('請恢復原活動的連線再重送筆跡');
      b.draftRevision??=this.revision;
      const result=await client.command('strokes',b);
      this.ack=this.revision=result.draftRevision;this.queue.shift();
    }
  }
  async flush(){
    this.end();this.failure=null;
    await this.pump();
    if(this.queue.length)throw Error('請先重送尚未存檔的筆跡');
  }
}

