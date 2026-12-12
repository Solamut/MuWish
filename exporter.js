(function(root,factory){
  if(typeof module==='object' && module.exports)module.exports=factory();
  else root.WishExport=factory();
})(globalThis,function(){
  'use strict';
  function plan(state,kind,cardId) {
    const eligible=new Set(state.wishes.filter(w=>!w.deleted && !w.hidden).map(w=>w.wishId));
    const cards=state.cards.filter(c=>!c.deleted && c.slot && eligible.has(c.wishId)).sort((a,b)=>a.slot.z-b.slot.z);
    if(kind==='personal'){
      const c=cards.find(item=>item.cardId===cardId);
      if(!c)throw Error('此籤尚未掛定、已隱藏或已刪除');
      return {width:1000,height:1800,items:[{ref:c.originalRef,x:500,y:0,width:1000,height:1800,rotation:0}]};
    }
    if(kind==='archive'){
      const columns=Math.max(1,Math.ceil(Math.sqrt(cards.length*1.8))),rows=Math.max(1,Math.ceil(cards.length/columns));
      const border=48,gap=18,width=3840,cardWidth=Math.min(720,(width-2*border-gap*(columns-1))/columns);
      const height=Math.ceil(180+rows*(1.8*cardWidth+gap)+border);
      const items=cards.map((c,i)=>{
        const row=Math.floor(i/columns),inRow=Math.min(columns,cards.length-columns*row);
        return {ref:c.originalRef,x:width/2+(i%columns-(inRow-1)/2)*(cardWidth+gap),y:180+row*(1.8*cardWidth+gap),
          width:cardWidth,height:1.8*cardWidth,rotation:0};
      });
      return {width,height,items};
    }
    if(!['wall1080','wall4k'].includes(kind))throw Error('匯出種類錯誤');
    const scale=kind==='wall4k'?2:1;
    return {width:1920*scale,height:1080*scale,scale,items:cards.map(c=>({ref:c.originalRef,...c.slot}))};
  }
  async function render(state,options,surface) {
    const {kind,cardId,background}=options, sheet=plan(state,kind,cardId);
    const canvas=surface.canvas(sheet.width,sheet.height),ctx=canvas.getContext('2d');
    if(background){ctx.fillStyle=background;ctx.fillRect(0,0,canvas.width,canvas.height);}
    if(sheet.scale){
      ctx.scale(sheet.scale,sheet.scale);
      await surface.rack(ctx,state.layout,state.slots,state.theme);
    }
    for(const item of sheet.items){
      const img=await surface.decode(item.ref);
      try{
        ctx.save();ctx.translate(item.x,item.y);ctx.rotate(item.rotation*Math.PI/180);
        ctx.drawImage(img,-item.width/2,0,item.width,item.height);ctx.restore();
      }finally{img.close?.();}
    }
    if(kind==='archive' || sheet.scale){
      const archive=kind==='archive';
      ctx.fillStyle='#482c27';ctx.strokeStyle='#f5e6c7';ctx.lineWidth=archive?9:6;ctx.lineJoin='round';
      ctx.font=(archive?'64':'42')+'px serif';ctx.textAlign='center';
      const x=archive?sheet.width/2:740,y=archive?110:1040,max=archive?sheet.width-96:1220;
      ctx.strokeText(state.memorial,x,y,max);ctx.fillText(state.memorial,x,y,max);
    }
    return canvas;
  }
  async function png(canvas){
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw Error('PNG 編碼失敗');return blob;
  }
  return {plan,render,png};
});

