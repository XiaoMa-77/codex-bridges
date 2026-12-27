'use strict';
// Progressive select enhancement: the native select remains the source of truth.
(() => {
  const targets='#recipient,#modelWorker,#codexModel,#codexEffort,#antigravityModel,#antigravityEffort';
  const records=new WeakMap(),liveRecords=new Set();
  let opened=null,uid=0;
  function node(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
  function enabled(rec){return Array.from(rec.select.options).map((o,i)=>({o,i})).filter(x=>!x.o.disabled&&!x.o.hidden);}
  function close(rec,focus=false){
    if(!rec||opened!==rec)return;
    rec.menu.hidden=true;rec.button.setAttribute('aria-expanded','false');
    rec.button.removeAttribute('aria-activedescendant');rec.wrapper.classList.remove('is-open');opened=null;
    if(focus&&rec.button.isConnected&&!rec.button.disabled)rec.button.focus();
  }
  function paint(rec){
    const options=Array.from(rec.select.options),key=JSON.stringify(options.map(o=>[o.value,o.textContent,o.disabled,o.hidden]));
    if(key!==rec.key){
      rec.key=key;rec.menu.replaceChildren();
      for(const [i,o] of options.entries()){
        if(o.hidden)continue;
        const item=node('div','oneOption');
        item.id=rec.menu.id+'-opt-'+i;item.setAttribute('role','option');item.dataset.index=i;
        item.setAttribute('aria-disabled',String(o.disabled));
        item.append(node('span','oneOptionText',o.textContent),node('span','oneOptionCheck','✓'));
        item.addEventListener('pointerdown',e=>e.preventDefault());
        item.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();if(!o.disabled)commit(rec,i);});
        item.addEventListener('pointerenter',()=>{if(!o.disabled&&opened===rec)activate(rec,i,false);});
        rec.menu.append(item);
      }
    }
    const selected=rec.select.selectedIndex,option=options[selected];
    rec.value.textContent=option?.textContent||'请选择';
    rec.button.setAttribute('aria-label',(rec.label||'选择')+'：'+rec.value.textContent);
    rec.button.disabled=rec.select.disabled||!enabled(rec).length;
    for(const item of rec.menu.children)item.setAttribute('aria-selected',String(Number(item.dataset.index)===selected));
    if(rec.button.disabled)close(rec);
  }
  function activate(rec,index,scroll=true){
    if(!enabled(rec).some(x=>x.i===index))return;
    rec.active=index;
    for(const item of rec.menu.children)item.classList.toggle('is-active',Number(item.dataset.index)===index);
    const opt=rec.menu.querySelector('[data-index="'+index+'"]');
    if(opt){rec.button.setAttribute('aria-activedescendant',opt.id);if(scroll)opt.scrollIntoView({block:'nearest'});}
  }
  function position(rec){
    const box=rec.button.getBoundingClientRect(),dialog=rec.button.closest('dialog')?.getBoundingClientRect();
    const low=Math.min(window.innerHeight-12,dialog?dialog.bottom-12:window.innerHeight-12);
    const high=Math.max(12,dialog?dialog.top+12:12);
    const desired=Math.min(240,rec.menu.scrollHeight+2),below=low-box.bottom-6,above=box.top-high-6;
    const flip=below<desired&&above>below;
    rec.wrapper.classList.toggle('opens-up',flip);
    rec.menu.style.maxHeight=Math.max(72,Math.min(240,flip?above:below))+'px';
    // A compact composer control may open a wider menu while staying inside the viewport.
    const leftBound=Math.max(12,dialog?dialog.left+12:12);
    const rightBound=Math.min(window.innerWidth-12,dialog?dialog.right-12:window.innerWidth-12);
    const menuWidth=Math.min(rightBound-leftBound,Math.max(box.width,255));
    rec.menu.style.width=menuWidth+'px';
    rec.menu.style.left=(Math.max(leftBound,Math.min(box.left,rightBound-menuWidth))-box.left)+'px';
  }
  function open(rec,direction=1){
    paint(rec);if(rec.button.disabled)return;
    if(opened&&opened!==rec)close(opened);
    opened=rec;rec.menu.hidden=false;rec.button.setAttribute('aria-expanded','true');rec.wrapper.classList.add('is-open');
    position(rec);
    const list=enabled(rec);
    const selected=rec.select.selectedIndex;
    activate(rec,list.some(x=>x.i===selected)?selected:list[direction===1?0:list.length-1].i);
  }
  function commit(rec,index){
    if(!enabled(rec).some(x=>x.i===index))return;
    const changed=rec.select.selectedIndex!==index;
    rec.select.selectedIndex=index;
    close(rec,true);
    paint(rec);
    if(changed){rec.select.dispatchEvent(new Event('input',{bubbles:true}));rec.select.dispatchEvent(new Event('change',{bubbles:true}));}
  }
  function step(rec,dir){
    if(opened!==rec){open(rec,dir);return;}
    const list=enabled(rec),i=list.findIndex(x=>x.i===rec.active);
    if(list.length)activate(rec,list[(i+dir+list.length)%list.length].i);
  }
  function install(select){
    if(records.has(select))return records.get(select);
    const wrapper=node('div','oneSelect'+(select.id==='recipient'?' recipientSelect':''));
    const button=node('button','oneSelectTrigger');button.type='button';button.id=select.id+'-trigger';
    button.setAttribute('role','combobox');button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');
    const value=node('span','oneSelectValue'),caret=node('span','oneSelectCaret');caret.setAttribute('aria-hidden','true');
    button.append(value,caret);
    const menu=node('div','oneSelectMenu');menu.id='one-select-menu-'+(++uid);menu.hidden=true;menu.setAttribute('role','listbox');menu.setAttribute('aria-label',select.getAttribute('aria-label')||'选项');
    button.setAttribute('aria-controls',menu.id);
    wrapper.append(button,menu);select.insertAdjacentElement('afterend',wrapper);
    select.classList.add('oneNativeSelect');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
    const rec={select,wrapper,button,value,menu,label:select.getAttribute('aria-label')||'选择',active:-1,key:null,type:'',lastKey:0};
    records.set(select,rec);liveRecords.add(rec);
    button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();opened===rec?close(rec):open(rec);});
    button.addEventListener('keydown',event=>{
      const k=event.key;
      if(k==='Tab'){close(rec);return;}
      if(k==='Escape'&&opened===rec){event.preventDefault();event.stopPropagation();close(rec,true);return;}
      if(['ArrowDown','ArrowUp','Enter',' ','Home','End'].includes(k)){
        event.preventDefault();event.stopPropagation();
        if(k==='ArrowDown'||k==='ArrowUp')return step(rec,k==='ArrowDown'?1:-1);
        if(k==='Enter'||k===' ')return opened===rec?commit(rec,rec.active):open(rec);
        if(opened!==rec)open(rec);const list=enabled(rec);if(list.length)activate(rec,list[k==='Home'?0:list.length-1].i);return;
      }
      if(k.length===1&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
        event.preventDefault();event.stopPropagation();
        if(opened!==rec)open(rec);
        const now=Date.now();rec.type=(now-rec.lastKey>650?'':rec.type)+k.toLowerCase();rec.lastKey=now;
        const list=enabled(rec),match=list.find(x=>x.o.textContent.trim().toLowerCase().startsWith(rec.type));if(match)activate(rec,match.i);
      }
    });
    select.addEventListener('change',()=>paint(rec));
    const observer=new MutationObserver(()=>{if(!select.isConnected){observer.disconnect();close(rec);return;}paint(rec);});
    rec.observer=observer;
    observer.observe(select,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled','label','selected','hidden','value']});
    paint(rec);return rec;
  }
  function scan(root){if(root.matches?.(targets))install(root);for(const s of root.querySelectorAll?.(targets)||[])install(s);}
  document.addEventListener('pointerdown',event=>{if(opened&&(!opened.wrapper.isConnected||!opened.wrapper.contains(event.target)))close(opened);},true);
  document.addEventListener('focusin',event=>{if(opened&&!opened.wrapper.contains(event.target))close(opened);});
  window.addEventListener('resize',()=>{if(opened)position(opened);});
  window.AgentSelect={sync(select){if(select?.matches(targets))paint(install(select));},close(){if(opened)close(opened);}};
  document.addEventListener('DOMContentLoaded',()=>{
    scan(document);
    const observer=new MutationObserver(changes=>{
      for(const change of changes)for(const item of change.addedNodes)if(item.nodeType===1)scan(item);
      for(const rec of liveRecords)if(!rec.select.isConnected){rec.observer.disconnect();close(rec);liveRecords.delete(rec);}
      if(opened&&(!opened.wrapper.isConnected||!opened.button.getClientRects().length))close(opened);
    });
    observer.observe(document.body,{childList:true,subtree:true});
    for(const dialog of document.querySelectorAll('dialog'))dialog.addEventListener('close',()=>{if(opened&&dialog.contains(opened.wrapper))close(opened);});
  });
})();
