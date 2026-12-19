'use strict';
const WishScene=(()=>{
  const ns='http://www.w3.org/2000/svg';
  function svg(tag,attrs={},children=[]) {
    const node=document.createElementNS(ns,tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    node.append(...children);return node;
  }
  const path=(d,fill,attrs={})=>svg('path',{d,fill,...attrs});
  const rect=(x,y,width,height,fill,rx=0)=>svg('rect',{x,y,width,height,rx,fill});
  const image=(href,x,y,width,height)=>svg('image',{href,x,y,width,height,preserveAspectRatio:'none'});
  const group=(children,attrs={})=>svg('g',attrs,children);
  const frame=(width,height,children)=>svg('svg',{width,height,viewBox:'0 0 '+width+' '+height},children);
  const urls=new Map();
  const assetNames=['rack/roof','rack/posts','rack/base','rack/shadow','rack/beam','rack/joint','rack/hook',
    'cards/blank','cards/cord','cards/stamp','stamp','mascot/carry',
    ...Array.from({length:34},(_,i)=>'mascot/open-'+(i+1)),'mascot/release'];
  function dataURL(blob){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  let loading;
  function assets(){
    loading??=Promise.all(assetNames.map(async name=>{
      try{
        const response=await fetch('assets/'+name+'.png');
        if(!response.ok)return;
        const blob=await response.blob(),bytes=new Uint8Array(await blob.slice(0,8).arrayBuffer());
        if(![137,80,78,71,13,10,26,10].every((v,i)=>v===bytes[i]))return;
        const url=await dataURL(blob);await decode(url);urls.set(name,url);
      }catch{/* The code-drawn layer is used when its replacement is unavailable. */}
    }));
    return loading;
  }
  function layer(name,box,fallback){
    const url=urls.get(name);
    return url?image(url,...box):group(fallback);
  }
  function blossom(x,y,r,color){
    return group(Array.from({length:5},(_,i)=>svg('ellipse',{cx:0,cy:-r*.6,rx:r*.32,ry:r*.56,fill:color,transform:'rotate('+i*72+')'})),
      {transform:'translate('+x+' '+y+')'});
  }
  function rack(layout,slots,theme){
    const {wood,roof,cord,glow}=theme.palette, timber='#795b48', shade='#684f42', light='#bb9574';
    const posts=[];
    for(const x of [31,623]){
      posts.push(rect(x,99,26,756,wood,3),rect(x+19,104,7,745,timber),
        rect(x-4,146,34,10,timber),rect(x-4,815,34,13,timber),
        path('M '+(x+6)+' 163 q -4 196 0 280 t 0 291','none',{stroke:light,'stroke-width':2}));
    }
    const rafters=[];
    for(let i=1;i<20;i++){
      const x=25+i*31;
      rafters.push(path('M '+(90+i*25)+' 35 Q '+x+' 73 '+x+' 91','none',{stroke:'#b2947e','stroke-width':2,opacity:.7}));
    }
    const roofArt=[path('M 4 61 Q 42 79 79 23 Q 341 4 601 23 Q 638 77 676 61 Q 668 100 610 110 L 69 110 Q 16 99 4 61Z',roof),
      ...rafters,path('M 4 65 Q 34 95 93 89 Q 340 74 587 89 Q 646 96 676 64 L 670 84 Q 643 109 591 105 Q 342 92 88 105 Q 36 112 12 87Z',shade),
      path('M 18 79 Q 45 99 90 97 Q 340 84 590 97 Q 636 101 663 82','none',{stroke:glow,'stroke-width':3}),
      path('M 76 23 Q 339 1 604 23 L 600 32 Q 339 12 80 32Z',light),
      path('M 301 19 Q 326 12 340 2 Q 354 12 380 19 L 371 24 Q 341 19 308 25Z',roof)];
    const baseArt=[rect(16,845,648,21,timber,4),rect(6,866,668,16,wood,5),rect(24,838,632,8,light,2)];
    for(const x of [48,112,568,632])baseArt.push(rect(x,794,9,45,timber,3));
    baseArt.push(rect(44,798,78,9,wood,4),rect(562,798,82,9,wood,4));
    const body=[layer('rack/shadow',[0,832,680,68],[svg('ellipse',{cx:340,cy:878,rx:331,ry:13,fill:'#493a32',opacity:.15})]),
      layer('rack/posts',[22,95,636,770],posts),
      rect(34,109,612,18,timber,4),rect(42,127,596,7,light),
      path('M 36 130 h 63 q -29 7 -43 35 H 36Z M 644 130 h -63 q 29 7 43 35 h 20Z',wood)];
    const area=WishLayout.area(layout);
    const rows=new Map();
    for(const s of slots)if(!rows.has(s.row))rows.set(s.row,(s.y-layout.y)/layout.height*900);
    const count=Math.max(rows.size,layout.rows || (slots.length<=20 && !layout.cols?3:1));
    for(let row=0;row<count;row++){
      const y=(rows.get(row)??((area.y-layout.y+row*area.height/count)/layout.height*900+5))-5;
      body.push(layer('rack/beam',[42,y-6,596,9],[rect(42,y-6,596,10,timber,4),rect(47,y-5,586,3,light,1)]));
      for(const x of [51,625])body.push(layer('rack/joint',[x-7,y-10,16,18],[
        path('M '+(x-4)+' '+(y-7)+' l 4 13 m 1 -13 l 4 13 m 1 -13 l 4 13','none',{stroke:cord,'stroke-width':2})]));
    }
    for(const s of slots){
      const x=(s.x-layout.x)/layout.width*680,y=(s.y-layout.y)/layout.height*900;
      body.push(layer('rack/hook',[x-3,y-10,6,12],[path('M '+(x-2)+' '+(y-9)+' q 4 -3 4 2 l -2 8','none',{stroke:cord,'stroke-width':2})]));
    }
    body.push(layer('rack/base',[3,792,674,94],baseArt),layer('rack/roof',[0,0,680,111],roofArt));
    return group(body,{opacity:.91,transform:'translate('+layout.x+' '+layout.y+') scale('+layout.width/680+' '+layout.height/900+')'});
  }
  function blank(theme){
    const p=theme.palette;
    const paper=layer('cards/blank',[0,0,1000,1800],[
      rect(8,41,984,1750,p.paper,34),svg('rect',{x:25,y:57,width:950,height:1717,rx:25,fill:'none',stroke:'#caa97a','stroke-width':5}),
      svg('rect',{x:42,y:74,width:916,height:1683,rx:20,fill:'none',stroke:'#ddc8a0','stroke-width':2}),
      path('M 65 1632 Q 142 1628 210 1510 M 128 1598 Q 131 1552 112 1534 M 165 1567 Q 204 1559 226 1537','none',{stroke:'#d1b492','stroke-width':5}),
      blossom(113,1535,16,'#d9b7a5'),blossom(207,1516,20,'#dbbcaa'),blossom(221,1538,12,'#d6baa2'),
      svg('circle',{cx:500,cy:86,r:16,fill:'#a67d5e'})]);
    return frame(1000,1800,[paper,layer('cards/cord',[457,0,86,116],[
      path('M500 91 C453 77 481 31 503 5 C518 29 543 63 501 91','none',{stroke:p.cord,'stroke-width':11,'stroke-linecap':'round'}),
      path('M485 89 Q501 80 515 89 L511 98 Q499 92 489 99Z',p.cord)])]);
  }
  function stamp(){
    if(urls.has('cards/stamp') || urls.has('stamp'))return frame(180,180,[image(urls.get('cards/stamp') || urls.get('stamp'),0,0,180,180)]);
    return frame(180,180,[svg('rect',{x:10,y:10,width:160,height:160,rx:9,fill:'none',stroke:'#a53f38','stroke-width':8}),
      svg('rect',{x:21,y:21,width:138,height:138,rx:4,fill:'none',stroke:'#a53f38','stroke-width':3}),
      path('M36 48 l17 10 m-19 13 l16 9 m-13 47 l19 -30 M67 80 h43 m-23 -41 v98 m-1 -53 l-23 36 m25 -34 l22 28 M121 44 q-1 30 -13 48 l11 -3 q18 48 34 46 m-26 -77 h19 q-3 35 -20 50',
        'none',{stroke:'#a53f38','stroke-width':6,'stroke-linecap':'round','stroke-linejoin':'round'})]);
  }
  function svgURL(node){
    return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(node));
  }
  function decode(url){
    return new Promise((resolve,reject)=>{
      const img=new Image();
      img.onload=()=>resolve(img);img.onerror=()=>reject(Error('圖檔解碼失敗'));img.src=url;
    });
  }
  function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
  function transform(s){return 'translate('+s.x+' '+s.y+') rotate('+s.rotation+')';}
  function cardImage(s,href){return group([image(href,-s.width/2,0,s.width,s.height)],{transform:transform(s)});}
  async function drawRack(ctx,layout,slots,theme){
    const root=frame(1920,1080,[rack(layout,slots,theme)]);
    // Rasterize the same vector scene at the actual export resolution.
    root.setAttribute('width',ctx.canvas.width);root.setAttribute('height',ctx.canvas.height);
    ctx.drawImage(await decode(svgURL(root)),0,0,1920,1080);
  }
  return {svg,frame,group,image,rect,rack,blank,stamp,svgURL,decode,dataURL,canvas,transform,cardImage,drawRack,assets,urls};
})();

