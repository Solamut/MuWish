(function(root,factory){
  if(typeof module==='object' && module.exports)module.exports=factory();
  else root.WishTimeline=factory();
})(globalThis,function(){
  'use strict';
  const clamp=v=>Math.min(1,Math.max(0,v));
  const mix=(a,b,t)=>a+(b-a)*t;
  const progress=(t,a,b)=>clamp((t-a)/Math.max(1,b-a));
  const ease=p=>p*p*(3-2*p);
  const turn=2*Math.PI;
  function phase(kind,elapsed,incoming,t){
    if(kind==='delivery')return 'DELIVERY';
    if(elapsed>=t.still && incoming)return 'HANDOFF';
    if(elapsed>=t.hang)return 'SETTLING';
    return elapsed>=t.fly?'FLYING':'FOCUS';
  }
  // Thickness of a card that faces the viewer.
  const thick=width=>({depth:width*.016,lift:width*.011});
  function bird(t,theme){
    const m=theme.mascot,k=theme.timings;
    const entry=progress(t,k.enter,k.release),leave=progress(t,k.release+300,k.exit);
    const x=mix(-m.width,m.deliveryX,ease(entry))-ease(leave)*(m.deliveryX+m.width);
    const beat=entry<1?entry*4:leave*4;
    const arch=Math.abs(Math.sin(Math.PI*beat)),moving=entry>0 && entry<1 || leave>0 && leave<1;
    const stretch=moving?.05*Math.sin(2*Math.PI*beat):0;
    const footY=m.ground-arch*20; // Higher hops would cover the cards on the lowest beam.
    const scaleX=1-stretch,scaleY=1+stretch;
    return {x,y:footY,scaleX,scaleY,visible:t>=k.enter && t<k.exit,swing:entry<1?5*Math.sin(Math.PI*beat):0,
      mouth:ease(progress(t,k.release-300,k.release)),
      mouthX:x+(m.mouth[0]-m.foot[0])*m.width*scaleX,
      mouthY:footY+(m.mouth[1]-m.foot[1])*m.height*scaleY};
  }
  const fall=.82; // The last part of the flight drops the cord onto its hole.
  function hangCard(t,theme,slot){
    const k=theme.timings,w=theme.writing,f=theme.focus;
    const width=w.width*f.scale,height=w.height*f.scale;
    if(t<k.zoom){
      // No overshoot here: the enlarged card would enter the Live2D reserve.
      const lift=1-(1-progress(t,0,k.zoom))**3,size=mix(w.width,width,lift);
      return {x:mix(w.x,f.x,lift),y:mix(w.y,f.y,lift),width:size,
        height:mix(w.height,height,lift),rotation:0,skew:0,...thick(size),glow:.7*lift,rack:0};
    }
    if(t<k.fly){
      const breath=Math.sin(Math.PI*progress(t,k.zoom,k.fly))**2,pulse=1+.012*breath;
      return {x:f.x,y:f.y-4*breath,width:width*pulse,height:height*pulse,rotation:0,skew:0,...thick(width),glow:.7+.25*breath,rack:0};
    }
    const direction=Math.sign(slot.x-f.x);
    if(t<k.hang){
      const p=progress(t,k.fly,k.hang),pull=ease(clamp(p/.12)),u=clamp((p-.12)/(fall-.12));
      const travel=u<.5?4*u**3:1-4*(1-u)**3,arc=Math.sin(Math.PI*travel);
      const depth=travel+.35*travel*(1-travel),drop=clamp((p-fall)/(1-fall)),from=thick(width);
      return {x:mix(f.x-direction*12*pull,slot.x,travel),y:mix(f.y+10*pull,slot.y-34,travel)-100*arc+34*drop**2,
        width:mix(width,slot.width,depth),height:mix(height,slot.height,depth),
        rotation:slot.rotation*travel+direction*5*arc,skew:slot.skew*travel,depth:mix(from.depth,slot.depth,travel),
        lift:mix(from.lift,slot.lift,travel),glow:.7+.25*p,rack:ease(clamp((travel-.4)/.5))};
    }
    const p=progress(t,k.hang,k.still),swing=p<1?Math.exp(-4*p)*Math.sin(2*turn*p):0;
    const stretch=p<.35?4*Math.sin(Math.PI*p/.35)**2:0;
    return {x:slot.x,y:slot.y+stretch,width:slot.width,height:slot.height,skew:slot.skew,depth:slot.depth,lift:slot.lift,
      rotation:slot.rotation+(-direction || 1)*5*swing,glow:.95*(1-ease(p)),rack:1};
  }
  // Cards on the same beam rock for a moment, starting with the closest.
  function ripple(t,theme,slot,other){
    if(!slot || other.row!==slot.row || other.slotId===slot.slotId)return 0;
    const seconds=(t-theme.timings.hang)/1000-.06*Math.abs(other.t-slot.t);
    return seconds<=0 || seconds>=1?0:1.5*Math.sign(other.t-slot.t)*Math.exp(-3*seconds)*(1-seconds)*Math.sin(2*turn*seconds);
  }
  function sparks(animation,now,theme,slot){
    const k=theme.timings,t=now-animation.start;
    if(animation.kind!=='hang' || !slot)return [];
    const display=t>=k.zoom && t<k.fly,arrival=t>=k.hang && t<k.hang+900;
    if(!display && !arrival)return [];
    let seed=2166136261;
    for(const ch of animation.animationId || '')seed=Math.imul(seed^ch.charCodeAt(0),16777619);
    const random=()=>{
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    };
    const particles=[],gold=theme.palette.spark;
    if(display){
      const card=hangCard(t,theme,slot),p=progress(t,k.zoom,k.fly);
      const fade=ease(clamp(p*8))*ease(clamp((1-p)*8));
      for(let i=0;i<8;i++){
        const life=(random()+p)%1,side=i%2?1:-1;
        const x=card.x+side*(card.width/2+8+random()*12+4*Math.sin(turn*life));
        const y=card.y+card.height*(Math.floor(i/2)+random())/4+16-40*life;
        particles.push({x,y,r:2+2*random(),opacity:.8*fade*Math.sin(Math.PI*life),color:gold,shape:'dot',rotation:0});
      }
      return particles;
    }
    const seconds=(t-k.hang)/1000,drift=-Math.expm1(-1.2*seconds)/1.2,fade=1-ease(seconds/.9);
    for(let i=0;i<16;i++){
      const angle=turn*(i+random()*.8)/16,distance=(65+105*random())*drift,petal=i%2===1;
      const x=slot.x+Math.cos(angle)*distance,y=slot.y+Math.sin(angle)*distance+80*seconds**2;
      particles.push({x,y,r:petal?7+4*random():2.5+2*random(),opacity:fade,
        color:petal?(i%4===1?'#e58a86':'#d9596a'):gold,shape:petal?'petal':'dot',
        rotation:petal?360*random()+(i%4===1?1:-1)*(110+100*random())*seconds:0});
    }
    for(let i=0;i<14;i++){
      const x=slot.x+(random()-.5)*54*drift,y=slot.y+(25+70*random())*seconds+65*seconds**2;
      particles.push({x,y,r:1+1.5*random(),opacity:.8*fade,color:gold,shape:'dot',rotation:0});
    }
    const spread=clamp(seconds/.45);
    if(spread<1)particles.push({x:slot.x,y:slot.y,r:20+70*ease(spread),opacity:.8*(1-spread),color:theme.palette.glow,shape:'ring',rotation:0});
    return particles;
  }
  function sample(animation,now,theme,slot) {
    const k=theme.timings,w=theme.writing;
    const elapsed=now-animation.start,t=elapsed+(animation.kind==='delivery'?k.enter:0);
    const incoming=animation.incoming ?? !!animation.nextWishId;
    const output={phase:phase(animation.kind,elapsed,incoming,k),mascot:null,incoming:null,outgoing:null};
    if(animation.kind==='hang' && slot && t<=k.still)output.outgoing=hangCard(t,theme,slot);
    if(incoming && t>=k.enter){
      const mascot=bird(t,theme),c=theme.carried;output.mascot=mascot;
      if(t<k.release){
        output.incoming={parent:'mouth',x:mascot.mouthX,y:mascot.mouthY,width:c.width*mascot.scaleX,height:c.height*mascot.scaleY,
          rotation:mascot.swing,...thick(c.width)};
      }else{
        const released=bird(k.release,theme),p=ease(progress(t,k.release,k.float));
        const rest=ease(progress(t,k.float,k.positioned)),width=mix(c.width,w.width,p);
        output.incoming={parent:'stage',x:mix(released.mouthX,w.x,p),
          y:mix(released.mouthY,w.y-8,p)+rest*8,width,height:mix(c.height,w.height,p),rotation:0,...thick(width)};
      }
    }
    return output;
  }
  // Same schedule for hosts that ask for reduced motion: cards fade in place and nothing travels.
  function still(animation,now,theme,slot){
    const k=theme.timings,w=theme.writing,output=sample(animation,now,theme,slot);
    const t=now-animation.start+(animation.kind==='delivery'?k.enter:0);
    output.mascot=output.outgoing=output.incoming=null;
    if(animation.kind==='hang' && slot){
      if(t<k.fly)output.outgoing={...hangCard((k.zoom+k.fly)/2,theme,slot),glow:.7,
        opacity:Math.min(progress(t,0,200),1-progress(t,k.fly-300,k.fly))};
      output.settled=progress(t,k.hang,k.hang+300);
    }
    const incoming=animation.incoming ?? !!animation.nextWishId;
    if(incoming && t>=k.float)output.incoming={parent:'stage',x:w.x,y:w.y,width:w.width,height:w.height,rotation:0,
      ...thick(w.width),opacity:progress(t,k.float,k.positioned)};
    return output;
  }
  return {phase,sample,still,ripple,sparks,thick};
});

