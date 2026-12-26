(function(root,factory){
  if(typeof module==='object' && module.exports)module.exports=factory();
  else root.WishBrush=factory();
})(globalThis,function(){
  'use strict';
  const ratio=.875; // Card height over width.
  function point(x,y,pressure,rect,type) {
    const clamp=v=>Math.max(0,Math.min(1,v));
    // A pen reports 0 at first contact; only devices without pressure need the 0.5 fallback.
    const pen=type==='pen' && Number.isFinite(pressure);
    return {x:clamp((x-rect.left)/rect.width),y:clamp((y-rect.top)/rect.height),
      p:pen || (Number.isFinite(pressure) && pressure>0)?clamp(pressure):.5};
  }
  function diameter(stroke,p){return stroke.width*(.28+.72*p.p);}
  // Draw into the transparent ink plane. The eraser should leave the paper intact.
  function draw(ctx,stroke,from=0) {
    const pts=stroke.points,w=ctx.canvas.width,h=ctx.canvas.height;
    if(!pts.length || from>=pts.length)return;
    ctx.save();ctx.globalCompositeOperation=stroke.tool==='eraser'?'destination-out':'source-over';
    ctx.fillStyle=stroke.color;ctx.strokeStyle=stroke.color;ctx.lineCap='round';ctx.lineJoin='round';
    if(from===0){
      const p=pts[0];
      ctx.beginPath();ctx.arc(p.x*w,p.y*h,diameter(stroke,p)*w/2,0,2*Math.PI);ctx.fill();
    }
    for(let i=Math.max(1,from);i<pts.length;i++){
      const prev=pts[i-1],p=pts[i];
      ctx.lineWidth=(diameter(stroke,prev)+diameter(stroke,p))*w/2;
      ctx.beginPath();ctx.moveTo(prev.x*w,prev.y*h);ctx.lineTo(p.x*w,p.y*h);ctx.stroke();
    }
    ctx.restore();
  }
  function bounds(stroke) {
    if(stroke.tool==='eraser' || !stroke.points.length)return null;
    let left=1,right=0,top=1,bottom=0;
    // Adjacent segments interpolate pressure. The tool's maximum radius covers both endpoints.
    const radius=stroke.width/2+.002;
    for(const p of stroke.points){
      left=Math.min(left,p.x-radius);right=Math.max(right,p.x+radius);
      top=Math.min(top,p.y-radius/ratio);bottom=Math.max(bottom,p.y+radius/ratio);
    }
    return {left:Math.max(left,0),right:Math.min(right,1),top:Math.max(top,0),bottom:Math.min(bottom,1)};
  }
  return {point,diameter,draw,bounds};
});

