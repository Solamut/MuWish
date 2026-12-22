(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WishLayout = factory();
})(globalThis, function () {
  'use strict';
  // Bottom edges in rack.png, measured at x=230 and x=710.
  const beams=[[384,442],[512,550],[644,659]];
  function hangY(row,x){
    const [left,right]=beams[row];
    return 139+left+(right-left)*(x-230)/480-3;
  }
  const cardHeight=Math.min(hangY(1,737)-hangY(0,737),hangY(2,737)-hangY(1,737))-4;
  // Round out the first anchor at the left post and the last tilted corner at the right.
  function area(){return {x:236,y:520,width:501,height:380};}
  const defaults = {...area(),rows:3,cols:0,spacing:3,angle:3,overlap:0.08};
  const limits = {cols:[0,100],spacing:[0,40],angle:[0,3],overlap:[0,.12]};
  function configure(input = {}) {
    const o = {...defaults};
    for (const [k,[lo,hi]] of Object.entries(limits)) {
      if (input[k] === undefined) continue;
      if (!Number.isFinite(input[k]) || input[k]<lo || input[k]>hi) throw Error('掛架參數超出範圍');
      o[k] = input[k];
    }
    if (!Number.isInteger(o.cols)) throw Error('欄數必須是整數');
    return o;
  }
  function capacity(o){return o.cols?Math.min(100,3*o.cols):100;}
  function angleFor(seed, index) {
    let hash = 2166136261;
    for (const ch of String(seed) + '/' + index) hash = Math.imul(hash ^ ch.charCodeAt(0),16777619);
    hash ^= hash >>> 16;
    return ((Math.imul(hash,2246822507) >>> 0) / 4294967295)*2-1;
  }
  function plan(count, input, seed = 'muwish') {
    const o = configure(input);
    if (!Number.isInteger(count) || count<0 || count>100) throw Error('掛點數應為 0 至 100');
    if (!count) return [];
    const radians = o.angle*Math.PI/180, ex = 1+3.6*Math.sin(radians);
    if (count>capacity(o)) throw Error('行列容量不足');
    const cols=o.cols || Math.ceil(count/o.rows),baseWidth=cardHeight/1.8;
    const baseStep=(ex-o.overlap)*baseWidth+o.spacing;
    const scale=Math.min(1,o.width/(baseWidth*ex+(cols-1)*baseStep));
    const width=baseWidth*scale,step=baseStep*scale;
    const slots=Array.from({length:count},(_,i)=>{
      const row=Math.floor(i/cols), col=i%cols, length=Math.min(cols,count-row*cols);
      const x=o.x+o.width/2+(col-(length-1)/2)*step;
      return {slotId:i+1,row,col,z:i+1,x,y:hangY(row,x),width,height:width*1.8,
        rotation:angleFor(seed,i)*o.angle,scale:width/1000,anchor:[.5,0]};
    });
    // Staggered or overlapping columns can bring tilted corners on adjacent beams together.
    const bounds=slots.map(s=>box([...polygon(s),[s.x-width/2,s.y],[s.x+width/2,s.y+s.height]]));
    for(let i=cols;i<count;i++){
      const lower=slots[i],above=lower.row*cols;
      for(let j=above-cols;j<above;j++){
        const a=bounds[j],b=bounds[i];
        if(a.bottom>b.top && a.right>b.left && a.left<b.right)slots[j].rotation=lower.rotation=0;
      }
    }
    return slots;
  }
  const full = {left:0,top:0,right:1,bottom:1};
  const safe = {left:.12,top:0,right:.88,bottom:1};
  function polygon(s,b = full) {
    const r=s.rotation*Math.PI/180,c=Math.cos(r),v=Math.sin(r);
    return [[b.left,b.top],[b.right,b.top],[b.right,b.bottom],[b.left,b.bottom]].map(([x,y])=>{
      const dx=(x-.5)*s.width,dy=y*s.height;
      return [s.x+dx*c-dy*v,s.y+dx*v+dy*c];
    });
  }
  function box(poly) {
    const x=poly.map(p=>p[0]),y=poly.map(p=>p[1]);
    return {left:Math.min(...x),right:Math.max(...x),top:Math.min(...y),bottom:Math.max(...y)};
  }
  function intersects(p,q) {
    const a=box(p),b=box(q),eps=.000001;
    if (a.right<=b.left+eps || b.right<=a.left+eps || a.bottom<=b.top+eps || b.bottom<=a.top+eps) return false;
    for (const shape of [p,q]) for(let i=0;i<shape.length;i++){
      const v=shape[i],w=shape[(i+1)%shape.length],nx=v[1]-w[1],ny=w[0]-v[0];
      const proj=points=>points.map(pt=>nx*pt[0]+ny*pt[1]);
      const u=proj(p),t=proj(q);
      if(Math.max(...u)<=Math.min(...t)+eps || Math.max(...t)<=Math.min(...u)+eps) return false;
    }
    return true;
  }
  function fits(slot,ink,others,o) {
    const a=area(),outline=polygon(slot),b=box(outline);
    if(b.left<a.x-.001 || b.right>a.x+a.width+.001 || b.top<a.y-.001 || b.bottom>a.y+a.height+.001) return false;
    return others.every(({slot:s,inkBounds})=>{
      const shape=polygon(s),other=box(shape);
      if (other.bottom<=b.top || other.top>=b.bottom || other.left>=b.right || other.right<=b.left) return true;
      if (s.row!==slot.row || Math.min(b.right,other.right)-Math.max(b.left,other.left)>.12*Math.min(s.width,slot.width)+.001) return false;
      return ![safe,ink].filter(Boolean).some(r=>intersects(polygon(slot,r),shape)) &&
             ![safe,inkBounds].filter(Boolean).some(r=>intersects(polygon(s,r),outline));
    });
  }
  function place(slots,used,ink,o,preferred,shrink=1) {
    const candidates=slots.filter(s=>(!preferred || s.slotId===preferred) && !used.some(c=>c.slot.slotId===s.slotId));
    for (const base of candidates) for (const rotation of [base.rotation,0]) for(const shift of [0,-.04,.04]) {
      const x=base.x+base.width*shift;
      const s={...base,x,y:hangY(base.row,x),rotation,width:base.width*shrink,height:base.height*shrink,scale:base.scale*shrink};
      if (fits(s,ink,used,o)) return s;
    }
    return null;
  }
  return {defaults,configure,area,hangY,capacity,plan,polygon,box,intersects,fits,place,full,safe};
});

