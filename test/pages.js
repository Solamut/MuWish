'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
function checkPages(root){
  const resources=new Set();
  for(const name of ['overlay.js','control.html']){
    assert.doesNotMatch(fs.readFileSync(path.join(root,name),'utf8'),/\.html\?/i,name+' contains a static page query');
  }
  for(const page of ['control.html','overlay.html']){
    const html=fs.readFileSync(path.join(root,page),'utf8').replace(/<!--[\s\S]*?-->/g,'');
    const ids=new Set(),scripts=[],styles=new Set();
    function resource(raw,base){
      const name=raw.trim();
      if(name.startsWith('#')){assert(ids.has(name.slice(1)),page+' missing target '+name);return null;}
      assert(name && !/^(?:[a-z][a-z\d+.-]*:|[/\\])/i.test(name),page+' must use a relative local resource: '+name);
      const file=path.resolve(base,decodeURIComponent(name.split(/[?#]/)[0]));
      assert(file.startsWith(root+path.sep) && fs.statSync(file).isFile(),page+' missing local file '+name);
      resources.add(path.relative(root,file).split(path.sep).join('/'));return file;
    }
    function css(source,base){
      const clean=source.replace(/\/\*[\s\S]*?\*\//g,'');
      for(const m of clean.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^'"\s);]+))/gi)){
        const file=resource(m[1] || m[2] || m[3],base);
        if(file && !styles.has(file)){styles.add(file);css(fs.readFileSync(file,'utf8'),path.dirname(file));}
      }
      for(const m of clean.matchAll(/\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi))resource(m[1] || m[2] || m[3],base);
    }
    // Inline bundles contain HTML strings and comparison operators of their own.
    const markup=html.replace(/<(script|style)\b([^>]*)>[\s\S]*?<\/\1>/gi,'<$1$2></$1>');
    const tags=[];
    for(const tag of markup.matchAll(/<([a-z][\w:-]*)\b([^>]*?)\/?>/gi)){
      const attrs={};
      for(const a of tag[2].matchAll(/(?:^|\s)([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))attrs[a[1].toLowerCase()]=a[2]??a[3]??a[4];
      if(attrs.id){assert(!ids.has(attrs.id),page+' duplicate ID '+attrs.id);ids.add(attrs.id);}
      tags.push([tag[1].toLowerCase(),attrs]);
    }
    for(const [tag,a] of tags){
      for(const attr of ['src','href','xlink:href'])if(Object.hasOwn(a,attr)){
        const file=resource(a[attr],root);
        if(tag==='script' && attr==='src')scripts.push(file);
        if(tag==='link' && a.rel==='stylesheet'){styles.add(file);css(fs.readFileSync(file,'utf8'),path.dirname(file));}
      }
      if(a.style)css(a.style,root);
      if(a.for)assert(ids.has(a.for),page+' missing label target '+a.for);
      for(const id of (a['aria-describedby'] || '').split(/\s+/).filter(Boolean))assert(ids.has(id),page+' missing description '+id);
    }
    if(page==='control.html'){
      assert.deepEqual(tags.filter(([,a])=>a.role==='alert').map(([,a])=>a.id),['control-alert']);
      assert(ids.has('control-root') && ids.has('masthead') && ids.has('main'));
      const entries=[...html.matchAll(/<script\b[^>]*\bid="control-entry"[^>]*>([\s\S]*?)<\/script>/gi)];
      assert.equal(entries.length,1,'expected one inline control entry');
      assert(/getElementById\([`"']control-root[`"']\)/.test(entries[0][1]),'control entry must mount the app');
      for(const label of ['prepare-start-reason','live-start-reason','commit-status','roster-rows','select-all',
        '選取所有未刪除投稿','更多操作','暫停公開','跳過投稿','解除靜音','完成儀式','取回修改','取消取回',
        '撤銷上一張','刪除指定卡','手動蓋章','清除畫面','儲存並下載 PNG','建立私有 ZIP']){
        assert(entries[0][1].includes(label),'missing control in the generated app: '+label);
      }
      for(const slot of ['tabs-list','tabs-trigger','tabs-content','select-trigger','select-item','select-content',
        'collapsible-trigger','collapsible-content','toggle']){
        assert(entries[0][1].includes(slot),'missing shadcn component in the generated app: '+slot);
      }
      const controlIds=new Set(Array.from(entries[0][1].matchAll(/\bid:\s*([`"'])([\w-]+)\1/g),m=>m[2]));
      assert(!controlIds.has('shrink'));
      for(const id of ['mode','name-mode','slot','card-list','export-kind','personal-card','more-actions']){
        assert(controlIds.has(id),'missing control ID: '+id);
      }
      assert.equal(scripts.length,0,'control scripts must be inlined');
      assert(!tags.some(([tag,a])=>tag==='link' && a.rel==='stylesheet'),'control CSS must be inlined');
      assert.match(html,/<style>[^<]*--primary:/);
    }else{
      assert(scripts.includes(path.join(root,'overlay.js')),page+' missing entry script');
      // The semi-transparent mascot frames are corrected once while loading, not with a live filter.
      assert.doesNotMatch(html,/<filter\b/);assert.match(fs.readFileSync(path.join(root,'overlay.js'),'utf8'),/d\[k\]\*=1\.3/);
    }
    for(const style of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))css(style[1],root);
    for(const file of scripts){
      const js=fs.readFileSync(file,'utf8'),name=path.basename(file);
      const needs=id=>assert(ids.has(id),page+' missing #'+id+' referenced by '+name);
      // el() and settingChange() both resolve a literal ID via getElementById.
      for(const m of js.matchAll(/\b(?:el|getElementById|settingChange)\(\s*(['"])([^'"]+)\1/g))needs(m[2]);
      for(const m of js.matchAll(/\bquerySelector(?:All)?\(\s*(['"])#([\w-]+)/g))needs(m[2]);
      for(const m of js.matchAll(/\bel\(\s*\w+\s*\?\s*'([^']+)'\s*:\s*'([^']+)'\s*\)/g)){needs(m[1]);needs(m[2]);}
      assert(!/\binnerHTML\s*=/.test(js),name+' should construct DOM nodes or use textContent');
    }
  }
  return [...resources];
}
module.exports={checkPages};

