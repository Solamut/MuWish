(function(root,factory){
  if(typeof module==='object' && module.exports)module.exports=factory();
  else root.WishAPI=factory();
})(globalThis,function(){
  'use strict';
  const endpoint='/api/plugins/com.tian.muwish';
  const maxCSVBytes=700*1024;
  const maxRequestBytes=900*1024;
  const protocol=5; // Raise when pages and engine from different versions cannot work together.
  const outdated='插件檔案已更新，但 OneComme 仍在執行舊版。請完全關閉 OneComme（包含系統匣圖示）後重新開啟。若重開後仍出現，請確認 plugins 內只有一個 MuWish 資料夾';
  // OneComme was restarted with another version of the plugin. The page fetches the new files past the browser
  // cache and starts again with them.
  const page={beforeReload:()=>true};
  let running,reloading;
  function replaced({protocol:theirs,version}){
    if(theirs===undefined)return false;
    const before=running;running??=version;
    return theirs>protocol || !!before && !!version && version!==before;
  }
  async function reload({protocol:theirs,version}){
    const {location,document,sessionStorage,performance}=globalThis;
    if(!location?.reload)return;
    // Reload once per version, or a page that stays old would do so forever.
    if(theirs>protocol){
      if(sessionStorage.getItem('muwish-reloaded')===version+'/'+theirs)throw Error('這個分頁仍是舊版，請清除瀏覽器快取後重新整理');
    }
    const folder=new URL('.',location.href).href,files=new Set([location.href.split('#')[0]]);
    for(const script of document.querySelectorAll('script[src]'))files.add(script.src);
    for(const {name} of performance.getEntriesByType('resource'))if(name.startsWith(folder) && /\.(js|json|png|ogg|wav)$/.test(name))files.add(name);
    for(const response of await Promise.all([...files].map(url=>fetch(url,{cache:'reload'}))))
      if(!response.ok && /\.(js|html)$/.test(response.url))throw Error('新版檔案尚未就緒');
    if(!page.beforeReload())return;
    if(theirs>protocol)sessionStorage.setItem('muwish-reloaded',version+'/'+theirs);
    location.reload();
  }
  function modeFromHash(hash){
    if(hash==='#follow')return 'follow';
    return hash==='#test' || hash==='#mode=test'?'test':'live';
  }
  function exceedsBytes(text,limit){
    return text.length>limit || (text.length*3>limit && new TextEncoder().encode(text).length>limit);
  }
  // A stroke continues where it is, even after another page drew. Ink before the last clear stays cleared.
  function strokeIndex(actions,strokeId){
    for(let i=actions.length-1;i>=0 && actions[i].kind!=='clear';i--)if(actions[i].strokeId===strokeId)return i;
    return -1;
  }
  function applyDelta(state,message) {
    if(!state || message.snapshotRequired || message.eventId!==state.eventId || !Array.isArray(message.events))return null;
    let rev=state.rev;
    for(const e of message.events)if(e.rev!==++rev)return null;
    if(message.rev!==rev)return null;
    for(const {patch,rev:version} of message.events){
      const {append,...fields}=patch;
      Object.assign(state,fields);
      if(append) {
        if(!state.draft)return null;
        const {draftRevision,updatedAt,...stroke}=append;
        const actions=state.draft.actions,i=strokeIndex(actions,stroke.strokeId),last=actions.length-1;
        if(i>=0){
          actions[i].points.push(...stroke.points);
          // A sheet appends only to the last action it knows. A new object there makes it repaint everything.
          if(i<last)actions[last]={...actions[last]};
        }else actions.push({kind:'stroke',...stroke});
        state.draft.draftRevision=draftRevision;
        if(updatedAt)state.draft.updatedAt=updatedAt;
        if(state.draft.redo)state.draft.redo=[];
      }
      state.rev=version;
    }
    return state;
  }
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  class Client {
    constructor(role,mode='live'){
      this.role=role;this.mode=mode;this.sessionId=null;this.state=null;this.lastAck=0;
      this.images=new Map();this.running=false;this.reads=new Set();
    }
    async request(method,fields) {
      try{return await this.send(method,fields);}
      catch(e){
        // OneComme restarted, so this page needs a new session.
        if(e.reason!=='session')throw e;
        await (this.renewing??=this.claim().finally(()=>{this.renewing=null;}));
        return this.send(method,fields);
      }
    }
    async send(method,fields) {
      const data={...fields,role:this.role,mode:this.mode};
      if(this.sessionId)data.sessionId=this.sessionId;
      const get=method==='GET';
      let body;
      if(!get){
        if(data.op==='import' && typeof data.csv==='string' && exceedsBytes(data.csv,maxCSVBytes))
          throw Object.assign(Error('CSV 上限為 700 KiB，請分批匯入'),{status:413});
        body=JSON.stringify(data);
        if(exceedsBytes(body,maxRequestBytes))
          throw Object.assign(Error(data.op==='import'?'CSV 編碼後超過請求上限，請分批匯入':'請求內容過大，請分段傳送'),{status:413});
      }
      const aborter=new AbortController(),timer=setTimeout(()=>aborter.abort(Error('連線逾時')),10000);
      let response,result;
      if(get){aborter.op=data.op;this.reads.add(aborter);}
      try{
        response=await fetch(endpoint+(get?'?'+new URLSearchParams(data):''),{
          method,cache:'no-store',referrerPolicy:'no-referrer',signal:aborter.signal,
          ...(get?{}:{headers:{'Content-Type':'application/json'},body})});
        result=await response.json();
      }finally{clearTimeout(timer);this.reads.delete(aborter);}
      const wrapped=typeof result?.code==='number' && Object.hasOwn(result,'response');
      const status=wrapped?result.code:response.status;
      const payload=wrapped?result.response:result;
      if(payload && replaced(payload)){
        await (reloading??=reload(payload).finally(()=>{reloading=null;}));
        throw Object.assign(Error('插件已更新，正在載入新版畫面'),{status:503,reason:'replaced'});
      }
      if(status>=400 || payload?.error){
        if(wrapped && payload?.error && payload.protocol!==protocol)throw Object.assign(Error(outdated),{status:503});
        throw Object.assign(Error(payload?.error || payload?.message || '連線失敗'),{status,reason:payload?.reason});
      }
      return payload;
    }
    async command(op,fields={}) {
      const body={cmdId:crypto.randomUUID(),op,...fields};
      if(this.state){
        body.eventId=this.state.eventId;
        if(body.expectedRev===undefined && body.draftRevision===undefined && !(op==='import' && !body.confirm) && !['uploadChunk','claimWriter','follow','heartbeat','ack'].includes(op))
          body.expectedRev=this.state.rev;
      }
      for(let attempt=0;;attempt++){
        try{return await this.request('POST',body);}
        catch(e){if(attempt || e.status && e.status!==503)throw e;await sleep(160);}
      }
    }
    async claim() {
      const result=await this.command('claimWriter');
      this.sessionId=result.sessionId;return result;
    }
    async upload(blob) {
      const uploadId=crypto.randomUUID(),step=192*1024,total=Math.ceil(blob.size/step);
      if(!total || total>16384)throw Error('檔案大小超出上傳範圍');
      for(let index=0;index<total;index++){
        const part=new Uint8Array(await blob.slice(index*step,(index+1)*step).arrayBuffer());
        let data='';
        for(let i=0;i<part.length;i+=8192)data+=String.fromCharCode(...part.subarray(i,i+8192));
        await this.command('uploadChunk',{uploadId,index,total,data:btoa(data)});
      }
      return uploadId;
    }
    async image(ref,cache=true) {
      if(cache && this.images.has(ref))return this.images.get(ref);
      const loading=this.request('GET',{op:'image',ref}).then(r=>r.dataUrl);
      if(cache)this.images.set(ref,loading);
      try{return await loading;}catch(e){this.images.delete(ref);throw e;}
    }
    async synchronize(){
      if(this.pending)return this.pending;
      this.pending=this.readChanges().finally(()=>{this.pending=null;});
      return this.pending;
    }
    async readChanges(){
      let delta;
      if(this.state)delta=await this.request('GET',{op:'delta',since:this.state.rev,eventId:this.state.eventId});
      if(!delta || !applyDelta(this.state,delta)){
        this.images.clear();
        const snapshot=await this.request('GET',{op:'snapshot'});
        if(!snapshot.theme){
          if(!this.defaultTheme){
            const response=await fetch('theme.json',{signal:AbortSignal.timeout(10000)});
            if(!response.ok)throw Error('無法載入預設主題 theme.json');
            this.defaultTheme=await response.json();
          }
          snapshot.theme=this.defaultTheme;
        }
        snapshot.layout??={...snapshot.theme.rack};
        // OneComme keeps the old plugin code in memory until it restarts, while pages load the new files at once.
        const expected=globalThis.WishLayout?.defaults.version;
        if(snapshot.protocol!==protocol || expected && snapshot.layout.version!==expected)throw Error(outdated);
        this.state=snapshot;
        return {snapshot:true,changed:true};
      }
      return {snapshot:false,changed:delta.events.length>0};
    }
    async poll(onChange,onError){
      if(this.running)return;
      this.running=true;
      let backoff=0;
      while(this.running){
        try{
          const change=await this.synchronize();
          if(!this.running)break;
          await onChange(this.state,change);
          if(this.running && this.role==='overlay' && Date.now()-this.lastAck>2000){
            await this.request('POST',{op:'heartbeat',rev:this.state.rev,animationId:this.state.animation?.animationId??null});
            this.lastAck=Date.now();
          }
          backoff=0;
        }catch(e){
          if(!this.running)break;
          this.state=null;
          backoff=Math.min(2000,Math.max(200,backoff*2));
          onError(e);
        }
        if(this.running && !this.woken)await this.pause(backoff);
        this.woken=false;
      }
    }
    // Waits for the next change. The engine holds the request and answers at once when something happens.
    // Hidden pages poll instead, because a browser allows only six open requests per site.
    async pause(backoff){
      const rest=ms=>new Promise(resolve=>{this.rouse=resolve;setTimeout(resolve,ms);});
      const interval=this.state?.phase==='DRAWING'?65:300;
      if(backoff || !this.state || this.held===false || globalThis.document?.hidden)return rest(backoff || interval);
      const {rev:since,eventId}=this.state,started=Date.now();
      const wait=ms=>this.request('GET',{op:'wait',since,eventId,wait:ms});
      try{
        if(!this.held){
          // Make sure the host answers other requests while one is held.
          let answered=false;
          const probe=wait(500).then(r=>{answered=true;return r;});
          probe.catch(()=>{});
          await this.request('GET',{op:'wait',since,eventId,wait:0});
          const parallel=!answered,result=await probe;
          if(!result.changed)this.held=parallel;
          return;
        }
        await Promise.race([wait(8000),new Promise(resolve=>{this.rouse=resolve;})]);
        if(Date.now()-started<10)await rest(10);
      }catch{if(this.running){this.held=false;await rest(interval);}}
      finally{for(const read of this.reads)if(read.op==='wait')read.abort();}
    }
    // Read changes now instead of at the next poll.
    wake(){this.woken=true;this.rouse?.();}
    stop(){
      this.running=false;this.rouse?.();
      for(const read of this.reads)read.abort(Error('連線已關閉'));
    }
    // The page is closing. Losing this message is harmless.
    release(){
      if(!this.sessionId)return;
      const body=JSON.stringify({op:'release',role:this.role,mode:this.mode,sessionId:this.sessionId});
      this.sessionId=null;
      globalThis.navigator?.sendBeacon?.(endpoint,new Blob([body],{type:'application/json'}));
    }
  }
  return {Client,page,applyDelta,strokeIndex,protocol,maxCSVBytes,modeFromHash};
});

