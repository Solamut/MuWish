(function(root,factory){
  if(typeof module==='object' && module.exports)module.exports=factory(require('./layout'));
  else root.WishExport=factory(root.WishLayout);
})(globalThis,function(Layout){
  'use strict';
  const {width:cardW,height:cardH}=Layout.raster,ratio=cardH/cardW;
  function plan(state,kind,cardId) {
    const eligible=new Set(state.wishes.filter(w=>!w.deleted && !w.hidden).map(w=>w.wishId));
    const cards=state.cards.filter(c=>!c.deleted && c.slot && eligible.has(c.wishId)).sort((a,b)=>a.slot.z-b.slot.z);
    if(kind==='personal'){
      const c=cards.find(item=>item.cardId===cardId);
      if(!c)throw Error('此籤尚未掛定、已隱藏或已刪除');
      return {width:cardW,height:cardH,items:[{ref:c.originalRef,x:cardW/2,y:0,width:cardW,height:cardH,rotation:0}]};
    }
    if(kind==='archive'){
      const columns=Math.max(1,Math.ceil(Math.sqrt(cards.length*ratio))),rows=Math.max(1,Math.ceil(cards.length/columns));
      const border=48,gap=18,width=3840,cardWidth=Math.min(960,(width-2*border-gap*(columns-1))/columns);
      const height=Math.ceil(180+rows*(ratio*cardWidth+gap)+border);
      const items=cards.map((c,i)=>{
        const row=Math.floor(i/columns),inRow=Math.min(columns,cards.length-columns*row);
        return {ref:c.originalRef,x:width/2+(i%columns-(inRow-1)/2)*(cardWidth+gap),y:180+row*(ratio*cardWidth+gap),
          width:cardWidth,height:ratio*cardWidth,rotation:0};
      });
      return {width,height,items};
    }
    if(!['wall1080','wall4k'].includes(kind))throw Error('匯出種類錯誤');
    const scale=kind==='wall4k'?2:1;
    const shade=Layout.overlapping(cards.map(c=>c.slot));
    // The rack shows the bolder thumbnail face; at 4K a card is about 230 px wide.
    return {width:1920*scale,height:1080*scale,scale,items:cards.map(c=>({ref:c.thumbRef,...c.slot,shade:shade.has(c.slot.slotId)}))};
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
        if(sheet.scale)surface.board(ctx,img,item,state.theme.palette);
        else ctx.drawImage(img,item.x-item.width/2,item.y,item.width,item.height);
      }finally{img.close?.();}
    }
    if(sheet.scale && state.memorial.trim()){
      const w=state.theme.writing;
      surface.board(ctx,await surface.memorial(state),{...w,depth:8,lift:5},state.theme.palette);
    }else if(kind==='archive'){
      ctx.fillStyle='#482c27';ctx.strokeStyle='#f5e6c7';ctx.lineWidth=9;ctx.lineJoin='round';
      ctx.font='64px serif';ctx.textAlign='center';
      const x=sheet.width/2,max=sheet.width-96;
      ctx.strokeText(state.memorial,x,110,max);ctx.fillText(state.memorial,x,110,max);
    }
    return canvas;
  }
  async function png(canvas){
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw Error('PNG 編碼失敗');return blob;
  }
  return {plan,render,png};
});

