(function(root) {
  'use strict';
  // Each recording and the volume setting it uses.
  const clips={float:'float',fly:'float',blessing:'blessing',hang:'hang',finish:'finish'};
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
    prepare() {this.open();this.ctx.suspend().catch(()=>{});for(const name of Object.keys(clips))this.load(name);}
    async play(name) {
      if(!Object.hasOwn(clips,name) || !this.visible || !this.active || this.settings.mute || !this.settings.master)return;
      const generation=this.generation;
      this.open();
      await this.ctx.resume();
      const clip=await this.load(name);
      if(generation!==this.generation || !this.visible || !this.active || this.settings.mute)return;
      if(!clip)return;
      const node=this.ctx.createBufferSource(),gain=this.ctx.createGain();
      node.buffer=clip;gain.gain.value=this.settings[clips[name]];node.connect(gain);gain.connect(this.master);this.voices.add(node);
      node.onended=()=>{this.voices.delete(node);node.disconnect();gain.disconnect();};
      node.start();
    }
  }
  root.WishSound=Sound;
})(globalThis);

