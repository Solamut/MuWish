(function(root) {
  'use strict';
  const tones={float:[523,784],blessing:[392,494,587],hang:[1568,2093,2637],finish:[392,523,659,784]};
  class Sound {
    constructor() {
      this.settings={master:.7,float:.5,blessing:.5,hang:.65,finish:.45,mute:false};
      this.cache=new Map();this.voices=new Set();this.visible=!document.hidden;this.active=true;
      const visibility=value=>{this.visible=value;if(!value)this.silence();};
      document.addEventListener('visibilitychange',()=>visibility(!document.hidden));
      window.addEventListener('pagehide',()=>this.silence());
      if(window.obsstudio){
        window.addEventListener('obsSourceVisibleChanged',e=>visibility(e.detail?.visible!==false));
        window.addEventListener('obsSourceActiveChanged',e=>{this.active=e.detail?.active!==false;if(!this.active)this.silence();});
      }
      this.generation=0;
    }
    configure(settings) {
      this.settings={...settings};
      if(this.master)this.master.gain.value=settings.mute?0:settings.master;
      if(settings.mute)this.silence();
    }
    silence() {
      this.generation++;
      for(const voice of this.voices)try{voice.stop();}catch{}
      this.voices.clear();this.ctx?.suspend().catch(()=>{});
    }
    async load(name) {
      if(!this.cache.has(name))this.cache.set(name,(async()=>{
        for(const ext of ['wav','ogg'])try{
          const r=await fetch('assets/sounds/'+name+'.'+ext);
          if(r.ok)return await this.ctx.decodeAudioData(await r.arrayBuffer());
        }catch{}
        return null;
      })());
      return this.cache.get(name);
    }
    // Opening the audio device blocks the page for up to 0.2 s, so the viewer page does it while loading.
    open() {
      if(this.ctx)return;
      this.ctx=new (window.AudioContext || window.webkitAudioContext)();
      this.master=this.ctx.createGain();this.master.gain.value=this.settings.mute?0:this.settings.master;this.master.connect(this.ctx.destination);
    }
    prepare() {this.open();this.ctx.suspend().catch(()=>{});for(const name of Object.keys(tones))this.load(name);}
    async play(name) {
      if(!Object.hasOwn(tones,name) || !this.visible || !this.active || this.settings.mute || !this.settings.master)return;
      const generation=this.generation;
      this.open();
      await this.ctx.resume();
      const clip=await this.load(name);
      if(generation!==this.generation || !this.visible || !this.active || this.settings.mute)return;
      const at=this.ctx.currentTime,volume=this.settings[name];
      const connect=(node,gain,start,end)=>{
        node.connect(gain);gain.connect(this.master);this.voices.add(node);
        node.onended=()=>{this.voices.delete(node);node.disconnect();gain.disconnect();};
        node.start(start);if(end)node.stop(end);
      };
      if(clip){
        const node=this.ctx.createBufferSource(),gain=this.ctx.createGain();
        node.buffer=clip;gain.gain.value=volume;connect(node,gain,at);return;
      }
      tones[name].forEach((hz,i)=>{
        const node=this.ctx.createOscillator(),gain=this.ctx.createGain(),start=at+i*.095;
        node.frequency.value=hz;node.type='sine';gain.gain.setValueAtTime(.0001,start);
        gain.gain.exponentialRampToValueAtTime(Math.max(.00011,volume*.075),start+.018);
        gain.gain.exponentialRampToValueAtTime(.0001,start+.85);connect(node,gain,start,start+.87);
      });
    }
  }
  root.WishSound=Sound;
})(globalThis);

