'use strict';
const WishRoster=(()=>{
  const el=id=>document.getElementById(id);
  const statusNames={pending:'待處理',active:'目前',skipped:'已跳過',committed:'已掛'};
  function create(execute,command,eligible){
    const selected=new Set(),inputs=new Map();
    const all=el('select-all'),deleted=el('show-deleted'),body=el('roster-rows');
    const batches=[
      [el('batch-hide'),'setHidden',{hidden:true}],
      [el('batch-show'),'setHidden',{hidden:false}],
      [el('batch-delete'),'deleteWishes',{}]
    ];
    let state,rows=[],lastWishes,contextKey;
    async function run(control,commandFn){
      await execute(commandFn);
      if(document.activeElement!==document.body)return;
      const key=control.dataset.rosterKey;
      const target=key?inputs.get(key):control;
      if(target && !target.disabled)target.focus();
      else deleted.focus();
    }
    function selection(){
      all.checked=rows.length>0 && selected.size===rows.length;
      all.indeterminate=selected.size>0 && !all.checked;
      all.disabled=!rows.length;
      el('selected-count').textContent='已選 '+selected.size+' 筆';
      for(const [button] of batches)button.disabled=!selected.size;
      for(const [direction,button] of [[-1,el('move-up')],[1,el('move-down')]]){
        button.disabled=!rows.some((w,i)=>selected.has(w.wishId) && rows[i+direction] && !selected.has(rows[i+direction].wishId));
      }
      for(const w of rows)inputs.get(w.wishId+'/select').checked=selected.has(w.wishId);
    }
    all.addEventListener('change',()=>{
      selected.clear();
      if(all.checked)for(const w of rows)selected.add(w.wishId);
      selection();
    });
    for(const [button,op,fields] of batches)button.addEventListener('click',()=>{
      const wishIds=[...selected];
      if(!wishIds.length)return;
      if((state.mode==='live' || op==='deleteWishes') &&
        !window.confirm('對已選的 '+wishIds.length+' 筆投稿執行「'+button.textContent+'」？'))return;
      run(button,()=>command(op,{wishIds,...fields}));
    });
    function move(direction){
      const ids=rows.map(w=>w.wishId);
      for(let i=direction<0?1:ids.length-2;i>=0 && i<ids.length;i-=direction){
        const other=i+direction;
        if(selected.has(ids[i]) && !selected.has(ids[other]))[ids[i],ids[other]]=[ids[other],ids[i]];
      }
      let i=0;
      const order=state.wishes.map(w=>w.deleted?w.wishId:ids[i++]);
      if(state.mode==='live' && !window.confirm('調整已選的 '+selected.size+' 筆投稿順序？'))return;
      run(direction<0?el('move-up'):el('move-down'),()=>command('reorder',{ids:order}));
    }
    el('move-up').addEventListener('click',()=>move(-1));
    el('move-down').addEventListener('click',()=>move(1));
    function makeRow(w,order){
      const tr=document.createElement('tr'),cells=[];
      if(w.hidden)tr.className='wish-hidden';
      for(let i=0;i<7;i++){
        const cell=document.createElement(i===2?'th':'td');
        if(i===2)cell.scope='row';
        cells.push(cell);tr.append(cell);
      }
      const key=field=>w.wishId+'/'+field;
      function register(node,field,label){
        const k=key(field);
        inputs.set(k,node);node.dataset.rosterKey=k;
        node.setAttribute('aria-label',label+'：'+w.nickname);
      }
      function checkbox(column,field,label,value){
        const box=document.createElement('input');box.type='checkbox';box.checked=value;box.disabled=!!w.deleted;
        register(box,field,label);cells[column].append(box);
        box.addEventListener('change',async()=>{
          const next=box.checked;
          if(field==='select'){
            if(next)selected.add(w.wishId);else selected.delete(w.wishId);
            selection();return;
          }
          await run(box,()=>command('setHidden',{wishIds:[w.wishId],hidden:next}));
          const current=state.wishes.find(row=>row.wishId===w.wishId);
          if(inputs.get(key(field))===box && current)box.checked=current.hidden;
        });
      }
      function action(label,field,op,fields,disabled=false){
        const button=document.createElement('button');button.type='button';button.textContent=label;button.disabled=disabled;
        register(button,field,label);cells[6].append(button);
        button.addEventListener('click',()=>{
          if(state.mode==='live' && !window.confirm('對「'+w.nickname+'」執行「'+label+'」？'))return;
          run(button,()=>command(op,fields));
        });
      }
      checkbox(0,'select','選取',selected.has(w.wishId));
      cells[1].textContent=order;cells[2].textContent=w.nickname;cells[3].textContent=w.wishText;
      const flags=[...(w.flags || [])];
      if(w.hidden)flags.push('隱藏');
      if(flags.length){
        const group=document.createElement('div');
        for(const flag of flags){const tag=document.createElement('span');tag.className='roster-flag';tag.textContent=flag;group.append(tag);}
        cells[3].append(group);
      }
      checkbox(4,'hidden','隱藏',w.hidden);
      cells[5].textContent=w.deleted?'已刪除':w.wishId===state.activeWishId || w.wishId===state.selected?'目前':statusNames[w.status];
      if(w.deleted){action('復原','undelete','restoreWishes',{wishIds:[w.wishId]});return tr;}
      action('選為目前投稿','current','select',{wishId:w.wishId},
        !eligible(w) || !!state.retrieval || !['IDLE','WAIT_NEXT','READY_FINISH','DRAWING'].includes(state.phase));
      const skipped=w.status==='skipped';
      action(skipped?'恢復':'跳過','skip',skipped?'restore':'skip',{wishId:w.wishId},
        !skipped && (!!state.animation || !!state.retrieval || state.phase==='SEALED' || !['pending','active'].includes(w.status)));
      return tr;
    }
    function render(s,ready){
      el('roster').disabled=!ready;
      if(!s)return;
      if(s.eventId!==state?.eventId){selected.clear();deleted.checked=false;}
      state=s;
      const key=[s.eventId,s.phase,s.activeWishId,s.selected,s.retrieval?.cardId,deleted.checked].join('|');
      if(lastWishes===s.wishes && contextKey===key)return;
      lastWishes=s.wishes;contextKey=key;
      const focusKey=document.activeElement?.dataset.rosterKey;
      rows=s.wishes.filter(w=>!w.deleted);
      const available=new Set(rows.map(w=>w.wishId));
      for(const id of selected)if(!available.has(id))selected.delete(id);
      inputs.clear();
      let order=0;
      const visible=deleted.checked?s.wishes:rows;
      body.replaceChildren(...visible.map(w=>makeRow(w,w.deleted?'—':String(++order))));
      el('roster-count').textContent=rows.length+' 筆投稿';
      el('roster-empty').hidden=!!visible.length;
      selection();
      if(focusKey)inputs.get(focusKey)?.focus();
    }
    deleted.addEventListener('change',()=>render(state,!el('roster').disabled));
    return {render};
  }
  return {create};
})();
