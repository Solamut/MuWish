'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
function checkPages(root){
  const resources=new Set();
  for(const name of ['control.js','overlay.js','control.html']){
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
    const tags=[];
    for(const tag of html.matchAll(/<([a-z][\w:-]*)\b([^>]*?)\/?>/gi)){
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
      for(const id of ['connection','saved','draft-state','phase'])assert(!ids.has(id),'obsolete status chip '+id);
      assert.equal(tags.filter(([,a])=>a.role==='alert' && a.id==='control-alert').length,1);
      assert.deepEqual(tags.filter(([tag,a])=>tag==='button' && a.class?.split(/\s+/).includes('primary')).map(([,a])=>a['data-act']),['start','commit']);
      const more=html.match(/<details id="more-actions"[^>]*>([\s\S]*?)<\/details>/);
      assert(more && !/\sopen\b/.test(more[0].split('>')[0]));
      for(const act of ['pause','skip','mute','finish','retrieve','cancelRetrieve','undoLast','deleteCard','manualStamp','clear','export','backup'])
        assert(more[1].includes('data-act="'+act+'"'),'missing from more actions: '+act);
      assert(tags.some(([tag,a])=>tag==='tbody' && a.id==='roster-rows'));
      assert(tags.some(([tag,a])=>tag==='input' && a.id==='select-all' && a.type==='checkbox' && a['aria-label']));
      assert.equal(tags.filter(([tag,a])=>tag==='button' && a['data-act']==='start' && a['aria-describedby']).length,2);
    }
    for(const style of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))css(style[1],root);
    assert(scripts.includes(path.join(root,page.replace('.html','.js'))),page+' missing entry script');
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

