(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WishLayout = factory();
})(globalThis, function () {
  'use strict';
  // Card art units. The paper keeps the 1162:770 proportion of the reference drawing; the cord rises above it.
  const card={width:1200,height:1050,paper:[19,265,1181,1035],hole:26};
  const raster={width:1600,height:1400},thumb={width:480,height:420};
  // rack.png is 1672 px wide and fills the 1920 px stage.
  const zoom=1920/1672;
  const rack={x:-130,y:0,width:1672*zoom,height:941*zoom};
  // Perspective fit of the beams in rack.png: x along a beam, then one line per beam. The horizon is near y=861.
  const q=.0426119,beams=[[216.8,.1509],[328.28,.1333],[469.78,.0877],[615.78,.0369]];
  const lifts=[3.4,2.8,2.1,1.3]; // Visible underside; the lowest beam is almost level with the eye.
  // Up to 24 cards hang six to a beam. More cards are smaller and hang seven to a beam.
  const columns=count=>count>24?7:6;
  // Cards 29 to 100 go between the others: halves first, then quarters.
  const between=[[.5,1.5,2.5,3.5,4.5,5.5],[2.25,4.75,.75,3.25,5.75,1.75,4.25,.25,2.75,5.25,1.25,3.75]];
  const defaults={version:3,rows:4,angle:1};
  const limits={angle:[0,3]};
  function configure(input = {}) {
    const o={...defaults};
    for(const [k,[lo,hi]] of Object.entries(limits)){
      if(input[k]===undefined)continue;
      if(!Number.isFinite(input[k]) || input[k]<lo || input[k]>hi)throw Error('掛架參數超出範圍');
      o[k]=input[k];
    }
    return o;
  }
  function capacity(){return 100;}
  // A beam is six units long, from t=-.5 to 5.5, and is shared equally by its columns.
  function hang(row,column,count,level=0){
    const size=6/count,t=(column+.5)*size-.5,f=1+q*t,ox=(275.183+122.5783*t)/f,[a,m]=beams[row];
    // Widths shrink faster than heights on a receding plane.
    const width=117.1*size/f**2,height=92.4*size/f;
    return {row,t,x:rack.x+zoom*ox,y:rack.y+zoom*(a+m*ox)+1-height*card.hole/card.height,width,height,skew:m,
      // Tightly packed cards show thinner sides, which keeps more of each neighbour visible.
      depth:(7.4-.3*t)*size*[1,.8,.55][level],lift:lifts[row]*size,
      // Along a beam each card overlaps the one to its left, which leaves the peaches and the thick left sides in view.
      z:10000*row+Math.round(1000*t)};
  }
  function angleFor(seed, index) {
    let hash=2166136261;
    for(const ch of String(seed)+'/'+index)hash=Math.imul(hash^ch.charCodeAt(0),16777619);
    hash^=hash>>>16;
    return ((Math.imul(hash,2246822507)>>>0)/4294967295)*2-1;
  }
  function plan(count, input, seed = 'muwish') {
    const o=configure(input);
    if(!Number.isInteger(count) || count<0 || count>100)throw Error('掛點數應為 0 至 100');
    const points=[],n=columns(count);
    for(let row=0;row<o.rows;row++)for(let column=0;column<n;column++)points.push([row,column,n]);
    between.forEach((list,i)=>{for(const column of list)for(let row=0;row<o.rows;row++)points.push([row,column,n,i+1]);});
    return points.slice(0,count).map((point,i)=>({slotId:i+1,...hang(...point),rotation:angleFor(seed,i)*o.angle}));
  }
  // The hole in the beam behind each cord.
  const hole=s=>({x:s.x,y:s.y+s.height*card.hole/card.height,width:.12*s.width,height:.046*s.height,skew:s.skew});
  const full={left:0,top:0,right:1,bottom:1};
  const paper={left:card.paper[0]/card.width,top:card.paper[1]/card.height,right:card.paper[2]/card.width,bottom:card.paper[3]/card.height};
  // The blank part of the paper, to the right of the peach.
  const safe={left:.55,top:.33,right:.95,bottom:.95};
  // Slot transform: hang from (x,y), swing by the rotation, then follow the slope of the beam.
  function matrix(s){
    const r=(s.rotation || 0)*Math.PI/180,c=Math.cos(r),v=Math.sin(r),k=s.skew || 0;
    return [c-v*k,v+c*k,-v,c,s.x,s.y];
  }
  function polygon(s,b = full) {
    const [m,n,p,q,x,y]=matrix(s);
    return [[b.left,b.top],[b.right,b.top],[b.right,b.bottom],[b.left,b.bottom]].map(([u,v])=>{
      const dx=(u-.5)*s.width,dy=v*s.height;
      return [x+dx*m+dy*p,y+dx*n+dy*q];
    });
  }
  function box(poly) {
    const x=poly.map(p=>p[0]),y=poly.map(p=>p[1]);
    return {left:Math.min(...x),right:Math.max(...x),top:Math.min(...y),bottom:Math.max(...y)};
  }
  // Slots whose left edge lies on another card and casts a contact shadow on it.
  function overlapping(slots){
    return new Set(slots.filter(s=>slots.some(o=>o.row===s.row && o.x<s.x && s.x-o.x<(o.width+s.width)*.485)).map(s=>s.slotId));
  }
  function place(slots,used,preferred) {
    const taken=new Set(used.map(c=>c.slot.slotId));
    return slots.filter(s=>(!preferred || s.slotId===preferred) && !taken.has(s.slotId))
      .reduce((a,b)=>!a || b.slotId<a.slotId?b:a,null);
  }
  return {card,raster,thumb,rack,defaults,configure,capacity,columns,plan,hole,matrix,polygon,box,place,overlapping,full,paper,safe};
});
