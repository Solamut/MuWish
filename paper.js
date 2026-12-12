'use strict';
const WishPaper=(()=>{
  function lettering(ctx,text,x,y,width,height,maxSize,lines){
    const chars=Array.from(text || '');
    if(!chars.length)return;
    let size=maxSize,rows=[];
    for(;size>=2;size-=2){
      ctx.font=size+'px "DFKai-SB","KaiTi","Microsoft JhengHei",serif';rows=[''];
      for(const ch of chars){
        let i=rows.length-1;
        if(ch==='\n'){rows.push('');continue;}
        if(rows[i] && ctx.measureText(rows[i]+ch).width>width){rows.push('');i++;}
        rows[i]+=ch;
      }
      if(rows.length<=lines && rows.length*size*1.28<=height)break;
    }
    ctx.save();ctx.translate(x,y);ctx.fillStyle='#513a32';ctx.textBaseline='top';
    const factor=Math.min(1,height/(Math.max(size,2)*1.28*rows.length));
    ctx.scale(1,factor);
    rows.forEach((line,i)=>ctx.fillText(line,0,i*Math.max(size,2)*1.28,width));ctx.restore();
  }
  class Sheet {
    constructor(canvas){
      this.canvas=canvas;this.ctx=canvas.getContext('2d');
      this.ink=WishScene.canvas(canvas.width,canvas.height);this.pen=this.ink.getContext('2d');
      this.base=WishScene.canvas(canvas.width,canvas.height);this.media=new Map();this.generation=0;this.ready=false;
    }
    async prepare(theme){
      await WishScene.assets();
      const key=JSON.stringify(theme.palette);
      if(this.palette===key)return;
      const [blank,stamp]=await Promise.all([WishScene.decode(WishScene.svgURL(WishScene.blank(theme))),
        WishScene.decode(WishScene.svgURL(WishScene.stamp()))]);
      this.blank=blank;this.seal=stamp;this.palette=key;
    }
    reset(){
      this.generation++;this.ready=false;this.key=null;this.first=this.last=null;this.count=0;
      this.media.clear();this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height);
      this.pen.clearRect(0,0,this.ink.width,this.ink.height);
    }
    compose(){
      if(!this.ready)return;
      const {width:w,height:h}=this.canvas;
      this.ctx.clearRect(0,0,w,h);this.ctx.drawImage(this.base,0,0);this.ctx.drawImage(this.ink,0,0);
      if(this.autoStamp)this.ctx.drawImage(this.seal,.70*w,.834*h,.18*w,.1*h);
    }
    async show(key,draft,wish,theme,client){
      const generation=++this.generation;
      await this.prepare(theme);
      if(generation!==this.generation)return;
      const actions=draft.actions;
      const media=new Set(actions.filter(a=>a.kind==='image').map(a=>a.ref || a.data));
      for(const id of this.media.keys())if(!media.has(id))this.media.delete(id);
      for(const src of media){
        if(!this.media.has(src)){
          const url=src.startsWith('data:image/png;base64,')?src:await client.image(src,false);
          const img=await WishScene.decode(url);
          if(generation!==this.generation)return;
          this.media.set(src,img);
        }
      }
      const {width:w,height:h}=this.canvas;
      const name=wish?(draft.nameMode==='auto'?wish.nickname:''):draft.nickname;
      const text=wish?(draft.showText?wish.wishText:''):draft.wishText;
      const baseKey=JSON.stringify([this.palette,name,text]);
      if(this.baseKey!==baseKey){
        const ctx=this.base.getContext('2d');
        ctx.clearRect(0,0,w,h);ctx.drawImage(this.blank,0,0,w,h);ctx.save();ctx.scale(w/1000,h/1800);
        lettering(ctx,name,120,154,760,164,78,2);lettering(ctx,text,120,320,760,370,58,5);ctx.restore();this.baseKey=baseKey;
      }
      const append=this.ready && key===this.key && actions.length>=this.count &&
        (!this.count || (this.first===actions[0] && this.last===actions[this.count-1]));
      let start=0;
      if(append){
        start=this.count;
        if(this.last?.kind==='stroke')WishBrush.draw(this.pen,this.last,this.lastPoints);
      } else this.pen.clearRect(0,0,w,h);
      for(let i=start;i<actions.length;i++){
        const a=actions[i];
        if(a.kind==='stroke')WishBrush.draw(this.pen,a);
        else if(a.kind==='clear')this.pen.clearRect(0,0,w,h);
        else if(a.kind==='stamp')this.pen.drawImage(this.seal,(a.x-.09)*w,(a.y-.05)*h,.18*w,.1*h);
        else if(a.kind==='image')this.pen.drawImage(this.media.get(a.ref || a.data),0,0,w,h);
      }
      this.key=key;this.first=actions[0];this.last=actions.at(-1);this.count=actions.length;
      this.lastPoints=this.last?.points?.length??0;this.autoStamp=draft.autoStamp;this.ready=true;this.compose();
    }
    local(stroke,from){
      // A later server snapshot replaces all locally painted, unacknowledged points.
      this.generation++;this.key=null;WishBrush.draw(this.pen,stroke,from);
      if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.compose();});
    }
  }
  return {Sheet};
})();

