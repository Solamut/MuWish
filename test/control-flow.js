'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {setTimeout:delay}=require('node:timers/promises');
function browserAPI(root,base,transport=fetch){
  const page=base+'/plugins/com.tian.muwish/control.html';
  const context=vm.createContext({fetch:(url,options)=>transport(new URL(url,page),options),AbortSignal,
    crypto:require('node:crypto').webcrypto,URLSearchParams,TextEncoder,btoa,setTimeout,clearTimeout});
  vm.runInContext(fs.readFileSync(path.join(root,'api.js'),'utf8'),context,{filename:'api.js'});
  return context.WishAPI;
}

// Exercise the page's real listeners against the host-compatible HTTP service. Rasterization is a
// fixture here; pointer events, draft synchronization, uploads and commit are real.
async function controlFlow(root,original,thumb,base){
  class Element {
    constructor(){this.listeners={};this.children=[];this.dataset={};this.files=[];this.elements=[];this.value='';this.checked=false;
      this.classList={toggle(key,value){this[key]=value;}};}
    addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
    fire(type,event={}){for(const fn of this.listeners[type] || [])fn({target:this,preventDefault(){},...event});}
    setAttribute(k,v){this[k]=v;}
    append(...nodes){this.children.push(...nodes);}
    remove(){}
    replaceChildren(...nodes){this.children=nodes;if(nodes.length && 'value' in nodes[0])this.value=nodes[0].value;}
    querySelectorAll(selector){return this.children.flatMap(c=>[c,...c.querySelectorAll(selector)]).filter(c=>(selector.split(',')).includes(c.tag));}
    get firstChild(){return this.children[0];}
    click(){if(!this.disabled)this.fire('click');}
    closest(){return null;}
    getBoundingClientRect(){return {left:0,top:0,width:350,height:630};}
    setPointerCapture(i){this.capture=i;}
    hasPointerCapture(i){return this.capture===i;}
    releasePointerCapture(){this.capture=null;}
    getContext(){return {drawImage(){}};}
  }
  const doc=new Element(),ids=new Map(),buttons=[],html=fs.readFileSync(path.join(root,'control.html'),'utf8');
  for(const match of html.matchAll(/<([\w-]+)\b([^>]*)>/g)){
    const node=new Element(),attrs=match[2];node.tag=match[1];
    node.hidden=/\shidden(?:\s|$)/.test(attrs);node.open=/\sopen(?:\s|$)/.test(attrs);
    if(node.tag==='button')node.textContent=html.slice(match.index+match[0].length).split('<',1)[0];
    for(const attr of attrs.matchAll(/([\w-]+)="([^"]*)"/g))node[attr[1]]=attr[2];
    if(node.id)ids.set(node.id,node);
    if(node['data-act']){node.dataset.act=node['data-act'];buttons.push(node);}
  }
  const el=id=>{assert(ids.has(id),id);return ids.get(id);};
  const act=name=>buttons.find(b=>b.dataset.act===name);
  doc.body=new Element();doc.createElement=tag=>Object.assign(new Element(),{tag});
  doc.getElementById=el;doc.querySelectorAll=()=>buttons;
  el('shrink').value='1';el('color').value='#44352e';el('width').value='12';
  const pngs=[],ops=[],rendered=[],downloads=[];
  let client,offline=true,failCommit=false,storageWarning='';
  const api=browserAPI(root,base,async(url,options)=>{
    if(offline)throw new TypeError('fetch failed');
    if(failCommit && options.body && JSON.parse(options.body).op==='commit')
      return Response.json({code:503,response:{error:'儲存空間不足'}});
    if(storageWarning && url.searchParams.get('op')==='snapshot'){
      const payload=await (await fetch(url,options)).json();
      payload.response.storageWarning=storageWarning;return Response.json(payload);
    }
    return fetch(url,options);
  });
  class LocalClient extends api.Client {
    constructor(...args){super(...args);client=this;}
    async request(method,fields){
      const result=await super.request(method,fields);
      if(method==='POST')ops.push(fields.op);
      return result;
    }
    async poll(draw,onError){
      this.refresh=async()=>{
        try{const change=await this.synchronize();await draw(this.state,change);}
        catch(e){this.state=null;onError(e);}
      };
      await this.refresh();
    }
  }
  class Sheet {
    reset(){this.ready=false;}
    async show(key,draft,wish,theme){assert(theme.palette.paper);rendered.push(key);this.ready=true;}
    local(){assert(this.ready);}
  }
  const scene={assets:async()=>{},svgURL:()=>'',blank:theme=>{assert(theme.palette.paper);return new Element();},
    rack:(layout,slots,theme)=>{assert(layout.width && theme.palette.roof);return new Element();},image:()=>new Element(),
    svg:()=>new Element(),cardImage:()=>{const g=new Element();g.append(new Element());return g;},
    canvas:(width,height)=>Object.assign(new Element(),{width,height})};
  const win=new Element(),prompts=[];win.confirm=msg=>{prompts.push(msg);return true;};
  const location=new URL('/plugins/com.tian.muwish/control.html#test',base);
  const history={replaceState(state,title,url){location.href=new URL(url,location).href;}};
  const context=vm.createContext({document:doc,window:win,location,history,
    crypto:require('node:crypto').webcrypto,Option:class extends Element{constructor(text,value){super();this.value=String(value);}},
    URLSearchParams,Blob,URL:{createObjectURL(blob){downloads.push(blob);return 'blob:test';},revokeObjectURL(){}},structuredClone,
    setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,WishAPI:{...api,Client:LocalClient},WishBrush:require('../brush'),
    WishLayout:require('../layout'),WishSound:class{configure(){}},WishScene:scene,WishPaper:{Sheet},
    WishExport:{png:async canvas=>{pngs.push([canvas.width,canvas.height]);return new Blob([canvas.width===1000?original:thumb]);}}});
  for(const file of ['editor.js','roster.js','control.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  async function until(predicate){
    const limit=Date.now()+6000;
    while(!predicate()){
      if(Date.now()>limit)assert.fail('control timed out: '+el('alert-message').textContent);
      await delay(5);
    }
  }
  async function click(name){
    assert.equal(!!act(name).disabled,false,name+' disabled');act(name).click();
    await until(()=>!act('prepare').disabled);assert(el('control-alert').hidden,el('alert-message').textContent);
  }
  const ready=()=>!!client.state && !el('roster').disabled;
  await until(()=>!el('control-alert').hidden && /無法連線/.test(el('alert-message').textContent));
  assert(!el('reconnect').hidden && el('takeover').hidden);assert(act('commit').disabled);
  offline=false;el('reconnect').click();await until(ready);
  assert(el('control-alert').hidden);
  assert.equal(client.mode,'test');assert.equal(el('obs-link').href,'overlay.html#test');
  await click('resetTest');
  assert(el('csv-panel').open);assert(!el('more-actions').open);
  assert(rendered.includes(client.state.eventId+'/idle'));assert(el('preview').children.length>=2);
  await click('csvTemplate');const template=Buffer.from(await downloads[0].arrayBuffer());
  assert.equal(template.subarray(0,3).toString('hex'),'efbbbf');assert.equal(template.toString('utf8'),'\uFEFF暱稱,願望\r\n');
  assert.equal(act('testCSV').hidden,false);await click('testCSV');await until(()=>!act('import').disabled);
  assert.equal(act('import').textContent,'確認匯入 5 筆');
  assert.equal(el('prepare-start-reason').textContent,'尚未匯入投稿');
  const roster=el('roster-rows'),all=el('select-all');
  function rowControl(index,key){return roster.children[index].querySelectorAll('input,button').find(n=>n.dataset.rosterKey.endsWith('/'+key));}
  async function use(node){node.click();await until(()=>!act('prepare').disabled);assert(el('control-alert').hidden,el('alert-message').textContent);}
  await click('import');
  const choose=rowControl(0,'select');choose.checked=true;choose.fire('change');
  assert(all.indeterminate);all.checked=true;all.fire('change');
  assert.equal(el('selected-count').textContent,'已選 5 筆');
  const confirmations=prompts.length;
  for(const [id,hidden] of [['batch-hide',true],['batch-show',false]]){
    const before=client.state.rev,n=ops.length;await use(el(id));
    assert.equal(client.state.rev,before+1);assert.deepEqual(ops.slice(n),['setHidden']);
    assert.equal(el('prepare-start-reason').textContent,hidden?'全部投稿都已隱藏':'可開始 5 筆');
    assert.equal(act('start').disabled,hidden);assert(client.state.wishes.every(w=>w.hidden===hidden));
  }
  assert.equal(prompts.length,confirmations);
  await click('resetTest');
  el('csv').value='nickname,wish\n控制頁測試,平安\n海桐,相聚\n阿蘭,開花\n缺願望,';
  el('csv').fire('input');assert(act('import').disabled);
  await until(()=>!act('import').disabled);
  assert.equal(act('import').textContent,'確認匯入 3 筆');
  assert.match(el('csv-report').children[1].children[0].textContent,/缺值/);
  const previews=ops.filter(op=>op==='import').length;
  await click('previewCSV');await until(()=>ops.filter(op=>op==='import').length>previews);
  assert.equal(client.state.wishes.length,0);
  await click('import');assert.equal(client.state.wishes.length,3);assert.match(el('import-result').textContent,/略過 1 筆/);
  assert(!el('csv-panel').open);
  assert.equal(roster.children.length,3);assert.match(rowControl(0,'hidden')['aria-label'],/控制頁測試/);
  assert.match(el('current-text').textContent,/啾桃送上第一張/);assert(!act('start').disabled);
  assert.equal(el('prepare-start-reason').textContent,'可開始 3 筆');
  assert.equal(el('live-start-reason').textContent,el('prepare-start-reason').textContent);
  await click('start');assert.equal(client.state.phase,'DELIVERY');
  const viewer=new api.Client('overlay','test');
  assert((await viewer.request('GET',{op:'snapshot'})).animation.incoming);
  assert.equal(el('more-label').textContent,'更多操作');assert(!el('more-actions').open);
  assert(!act('skipAnimation').hidden && act('next').hidden && el('drawing-tools').hidden);
  assert(act('commit').disabled);assert.match(el('commit-status').textContent,/交接/);
  await click('skipAnimation');assert.equal(client.state.phase,'DRAWING');
  assert((await viewer.request('GET',{op:'snapshot'})).draft);
  await click('prepare');
  const third=rowControl(2,'select');third.checked=true;third.fire('change');
  const hide=rowControl(2,'hidden'),beforeEdit=client.state.rev;hide.checked=true;hide.fire('change');
  await until(()=>!act('prepare').disabled);assert.equal(client.state.rev,beforeEdit+1);
  assert(client.state.wishes[2].hidden);assert.equal(roster.children[2].className,'wish-hidden');
  await use(el('batch-delete'));assert.match(prompts.at(-1),/1 筆.*刪除/);
  assert.equal(roster.children.length,2);assert.equal(el('selected-count').textContent,'已選 0 筆');
  el('show-deleted').checked=true;el('show-deleted').fire('change');
  assert.equal(roster.children.length,3);assert(rowControl(2,'select').disabled);
  await use(rowControl(2,'undelete'));assert(!client.state.wishes[2].deleted);
  el('show-deleted').checked=false;el('show-deleted').fire('change');assert.equal(roster.children.length,3);
  assert(rowControl(2,'hidden').checked);
  await click('live');
  assert(!el('drawing-tools').hidden && act('skipAnimation').hidden && !act('commit').disabled);
  el('more-actions').open=true;
  el('auto-next').checked=false;el('auto-next').fire('change');await until(()=>client.state.autoNext===false && !act('prepare').disabled);
  assert(act('next').hidden);
  el('more-actions').open=false;
  await click('prepare');
  const activeHide=rowControl(0,'hidden');activeHide.checked=true;activeHide.fire('change');
  await until(()=>!act('prepare').disabled);assert.match(el('alert-message').textContent,/請先跳過/);
  assert(!rowControl(0,'hidden').checked);
  act('live').click();assert(!el('live').hidden);
  const pointer={pointerId:3,isPrimary:true,button:0,clientX:175,clientY:315,pressure:0};
  el('paper').fire('pointerdown',pointer);assert.equal(el('paper').capture,3);
  el('paper').fire('pointermove',{...pointer,clientX:180});el('paper').fire('pointerup',pointer);
  const shortcut={ctrlKey:true,key:'Enter',target:el('paper')};
  doc.fire('keydown',{...shortcut,isComposing:true});
  doc.fire('keydown',{...shortcut,target:{closest:()=>el('csv')}});
  assert.equal(act('prepare').disabled,false);
  doc.fire('keydown',shortcut);
  await until(()=>!act('prepare').disabled);
  assert.equal(client.state.cards.length,1,el('alert-message').textContent);
  const hung=(await viewer.request('GET',{op:'snapshot'})).cards;
  assert.equal(hung.length,1);assert.equal(hung[0].cardId,client.state.wishes[0].cardId);
  assert.deepEqual(pngs,[[1000,1800],[200,360]]);
  assert(ops.indexOf('strokes')<ops.indexOf('uploadChunk') && ops.indexOf('uploadChunk')<ops.indexOf('commit'));
  await click('skipAnimation');assert.equal(client.state.phase,'WAIT_NEXT');assert(!act('next').hidden);
  await click('next');assert(act('next').hidden && !act('skipAnimation').hidden);
  await click('skipAnimation');el('more-actions').open=true;await click('retrieve');
  const stroke=client.state.draft.actions[0];
  assert.equal(stroke.points.length,2);assert.equal(stroke.points[0].p,.5);
  const rehearsalId=client.state.eventId;
  for(const [mode,fragment] of [['live',''],['test','#test']]){
    el('mode').value=mode;el('mode').fire('change');
    await until(()=>client.mode===mode && ready());
    assert.equal(location.href,base+location.pathname+fragment);
    assert.equal(el('obs-link').href,'overlay.html'+fragment);
    assert.equal(client.state.eventId===rehearsalId,mode==='test');
    if(mode==='live'){
      const confirm=win.confirm,rev=client.state.rev;win.confirm=msg=>{prompts.push(msg);return false;};
      all.checked=true;all.fire('change');el('batch-hide').click();
      assert.match(prompts.at(-1),/100 筆.*批次隱藏/);assert.equal(client.state.rev,rev);
      win.confirm=confirm;
    }
  }
  failCommit=true;act('commit').click();await until(()=>!act('prepare').disabled);
  assert.match(el('alert-message').textContent,/掛籤未獲確認.*儲存空間不足/);
  assert(!el('control-alert').hidden && !el('reconnect').hidden && el('takeover').hidden);
  failCommit=false;storageWarning='儲存檢查點失敗';el('reconnect').click();await until(ready);
  assert.equal(el('alert-message').textContent,storageWarning);
  assert(!el('control-alert').hidden && !el('reconnect').hidden);
  storageWarning='';el('reconnect').click();await until(ready);assert(el('control-alert').hidden);
  const other=new api.Client('control','test');await other.claim(true);
  await client.refresh();
  assert(!el('control-alert').hidden && !el('takeover').hidden && el('reconnect').hidden);
  el('takeover').click();await until(ready);assert(el('control-alert').hidden);
  win.fire('pagehide');
}
async function overlayModes(root,base){
  const api=browserAPI(root,base),win=new EventTarget(),location={hash:'#mode=test'};
  const clients=[];
  class Viewer extends api.Client {
    poll(){this.running=true;this.snapshot=this.synchronize();clients.push(this);}
  }
  const node={toggleAttribute(){},removeAttribute(){},replaceChildren(){},remove(){}};
  const document={addEventListener(){},getElementById:()=>node};
  vm.runInNewContext(fs.readFileSync(path.join(root,'overlay.js'),'utf8'),{
    document,window:win,location,matchMedia:()=>({matches:false}),cancelAnimationFrame(){},
    WishAPI:{...api,Client:Viewer},WishScene:{image:()=>node},WishPaper:{Sheet:class{reset(){}}},
    WishSound:class{silence(){}}
  },{filename:'overlay.js'});
  await clients[0].snapshot;
  assert.equal(clients[0].mode,'test');
  for(const hash of ['#test','','#test']){
    location.hash=hash;win.dispatchEvent(new Event('hashchange'));
    await clients.at(-1).snapshot;
  }
  assert.deepEqual(clients.map(c=>c.mode),['test','live','test']);
  assert.deepEqual(clients.map(c=>c.running),[false,false,true]);
  assert.notEqual(clients[0].state.eventId,clients[1].state.eventId);
  assert.equal(clients[0].state.eventId,clients[2].state.eventId);
  win.dispatchEvent(new Event('pagehide'));
}
module.exports={controlFlow,browserAPI,overlayModes};

