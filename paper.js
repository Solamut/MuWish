'use strict';
const WishPaper=(()=>{
  const font='"DFKai-SB","KaiTi","BiauKai","Microsoft JhengHei",serif';
  const seal={x:990,y:860,size:130};
  // Vertical type sizes in card units: [size, pitch, characters per column, column pitch, columns].
  const tiers=[[92,100,5,118,2],[72,80,6,92,4]];
  const corner=new Set('，。、；：！？,.!?'),turned=new Set('「」『』（）()〈〉《》【】—…～~-ー–');
  function columns(chars,rows){
    const list=[[]];
    for(const ch of chars){
      if(ch==='\n'){if(list.at(-1).length)list.push([]);continue;}
      // Closing punctuation stays with the previous character.
      if(list.at(-1).length>=rows && !(corner.has(ch) && list.at(-1).length===rows))list.push([]);
      list.at(-1).push(ch);
    }
    return list;
  }
  // Long wishes, and wishes with Latin words or numbers, do not fit vertical columns.
  function vertical(text){
    const chars=Array.from(text.trim());
    if(/[A-Za-z0-9]{3,}/.test(text))return null;
    for(const [size,pitch,rows,gap,limit] of tiers){
      let list=columns(chars,rows);
      // Avoid leaving a single character in the last column.
      if(list.length>1 && list.at(-1).length===1){
        const shorter=columns(chars,rows-1);
        if(shorter.length===list.length)list=shorter;
      }
      if(list.length<=limit)return {size,pitch,gap,list};
    }
    return null;
  }
  // Use the blank side of the paper when the text fits there, otherwise the full width over a paler peach.
  function horizontal(ctx,text){
    const words=text.trim().match(/[A-Za-z0-9_'.@-]+|\n|[^]/gu);
    for(const [left,min] of [[700,72],[95,16]])for(let size=72;size>=min;size-=4){
      const rows=[''],width=1110-left;
      ctx.font=size+'px '+font;
      for(const word of words){
        if(word==='\n'){rows.push('');continue;}
        const whole=ctx.measureText(word).width<=width;
        for(const part of whole?[word]:Array.from(word)){
          if(rows.at(-1) && ctx.measureText(rows.at(-1)+part).width>width)rows.push('');
          rows[rows.length-1]+=part;
        }
      }
      if(rows.length*size*1.33<=495 || (left===95 && size-4<min))return {left,size,rows};
    }
  }
  function letters(ctx,text,ink){
    if(!text.trim())return;
    ctx.save();ctx.fillStyle=ink;
    const plan=vertical(text);
    if(plan){
      ctx.font=plan.size+'px '+font;ctx.textAlign='center';ctx.textBaseline='middle';
      plan.list.forEach((column,c)=>column.forEach((ch,i)=>{
        ctx.save();ctx.translate(1068-c*plan.gap,352+plan.size/2+i*plan.pitch);
        if(corner.has(ch))ctx.translate(plan.size*.55,-plan.size*.5);
        if(turned.has(ch))ctx.rotate(Math.PI/2);
        ctx.fillText(ch,0,0);ctx.restore();
      }));
    }else{
      const {left,size,rows}=horizontal(ctx,text),pitch=Math.min(size*1.33,495/rows.length);
      ctx.font=size+'px '+font;ctx.textBaseline='top';
      rows.forEach((row,i)=>ctx.fillText(row,left,356+i*pitch,1110-left));
    }
    ctx.restore();
  }
  function signature(ctx,text,right,ink,halo){
    if(!text)return;
    ctx.save();ctx.textAlign='right';ctx.textBaseline='alphabetic';ctx.lineJoin='round';
    let size=72;
    do ctx.font=size+'px '+font;while(ctx.measureText(text).width>right-90 && (size-=4)>24);
    ctx.lineWidth=12;ctx.strokeStyle=halo;ctx.globalAlpha=.75;ctx.strokeText(text,right,965,right-90);
    ctx.globalAlpha=1;ctx.fillStyle=ink;ctx.fillText(text,right,965,right-90);ctx.restore();
  }
  const empty=()=>({left:1,top:1,right:0,bottom:0});
  class Sheet {
    constructor(canvas){
      this.canvas=canvas;this.ctx=canvas.getContext('2d');
      this.ink=WishScene.canvas(canvas.width,canvas.height);this.pen=this.ink.getContext('2d');
      this.base=WishScene.canvas(canvas.width,canvas.height);this.media=new Map();this.generation=0;this.ready=false;
    }
    async prepare(){
      if(this.seal)return;
      const [book,pale,small]=await Promise.all([WishScene.face(),WishScene.face('pale'),WishScene.face(true)]);
      this.faces={book:book.canvas,pale:pale.canvas,small:small.canvas};
      this.seal=await WishScene.decode(WishScene.svgURL(WishScene.stamp()));
    }
    reset(){
      this.generation++;this.ready=false;this.key=null;this.first=this.last=null;this.count=0;
      this.media.clear();this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height);
      this.pen.clearRect(0,0,this.ink.width,this.ink.height);
    }
    paint(ctx,face,region){
      const {width:w,height:h}=ctx.canvas;
      ctx.save();
      if(region){
        const x=Math.floor(region.left*w)-2,y=Math.floor(region.top*h)-2;
        ctx.beginPath();ctx.rect(x,y,Math.ceil(region.right*w)+2-x,Math.ceil(region.bottom*h)+2-y);ctx.clip();
      }
      ctx.clearRect(0,0,w,h);ctx.drawImage(face,0,0,w,h);
      // Ink exists only where there is card.
      ctx.globalCompositeOperation='source-atop';
      ctx.drawImage(this.base,0,0,w,h);ctx.drawImage(this.ink,0,0,w,h);
      ctx.globalCompositeOperation='source-over';
      if(this.autoStamp)ctx.drawImage(this.seal,seal.x*w/1200,seal.y*h/1050,seal.size*w/1200,seal.size*h/1050);
      ctx.restore();
    }
    compose(region){if(this.ready)this.paint(this.ctx,this.faces[this.pale?'pale':'book'],region);}
    // Draw a stroke from the given point on and add its area to the region.
    trace(stroke,from,region){
      WishBrush.draw(this.pen,stroke,from);
      const b=region && WishBrush.bounds({...stroke,tool:'pen',points:stroke.points.slice(Math.max(0,from-1))});
      if(b){
        region.left=Math.min(region.left,b.left);region.top=Math.min(region.top,b.top);
        region.right=Math.max(region.right,b.right);region.bottom=Math.max(region.bottom,b.bottom);
      }
    }
    // The same card with bolder artwork, for display on the rack.
    thumbnail(canvas){
      const ctx=canvas.getContext('2d');ctx.imageSmoothingQuality='high';
      this.paint(ctx,this.faces.small);return canvas;
    }
    async show(key,draft,wish,theme,client){
      const generation=++this.generation;
      await this.prepare();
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
      const text=(wish?draft.showText && wish.wishText:draft.wishText) || '';
      const baseKey=JSON.stringify([theme.palette,name,text,draft.autoStamp]);
      const rebuilt=this.baseKey!==baseKey || this.autoStamp!==draft.autoStamp;
      if(this.baseKey!==baseKey){
        const ctx=this.base.getContext('2d');
        ctx.clearRect(0,0,w,h);ctx.save();ctx.scale(w/1200,h/1050);
        const ink=theme.palette.ink;
        letters(ctx,text,ink);signature(ctx,name,draft.autoStamp?970:1110,ink,theme.palette.paper);
        ctx.restore();this.pale=!!text.trim() && !vertical(text) && horizontal(ctx,text).left<700;this.baseKey=baseKey;
      }
      const append=this.ready && key===this.key && actions.length>=this.count &&
        (!this.count || (this.first===actions[0] && this.last===actions[this.count-1]));
      let start=0,region=append && !rebuilt?empty():null;
      if(append){
        start=this.count;
        if(this.last?.kind==='stroke')this.trace(this.last,this.lastPoints,region);
      } else this.pen.clearRect(0,0,w,h);
      for(let i=start;i<actions.length;i++){
        const a=actions[i];
        if(a.kind==='stroke'){this.trace(a,0,region);continue;}
        region=null;
        if(a.kind==='clear')this.pen.clearRect(0,0,w,h);
        else if(a.kind==='stamp')this.pen.drawImage(this.seal,a.x*w-seal.size*w/2400,a.y*h-seal.size*h/2100,seal.size*w/1200,seal.size*h/1050);
        else if(a.kind==='image')this.pen.drawImage(this.media.get(a.ref || a.data),0,0,w,h);
      }
      this.key=key;this.first=actions[0];this.last=actions.at(-1);this.count=actions.length;
      this.lastPoints=this.last?.points?.length??0;this.autoStamp=draft.autoStamp;this.ready=true;
      if(!region)this.compose();else if(region.left<region.right)this.compose(region);
    }
    local(stroke,from){
      // A later server snapshot replaces all locally painted, unacknowledged points.
      this.generation++;this.key=null;this.trace(stroke,from,this.region??=empty());
      if(!this.frame)this.frame=requestAnimationFrame(()=>{const r=this.region;this.frame=0;this.region=null;this.compose(r);});
    }
  }
  // Card shown at the end of the event, in the live view and in exported walls.
  async function memorial(state){
    const {width,height}=WishLayout.raster,sheet=new Sheet(WishScene.canvas(width,height));
    await sheet.show('memorial',memorialDraft(state),null,state.theme);return sheet.canvas;
  }
  const memorialDraft=state=>({actions:[],nickname:'',wishText:state.memorial,autoStamp:true});
  return {Sheet,memorial,memorialDraft};
})();

