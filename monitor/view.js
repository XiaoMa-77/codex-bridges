'use strict';
const $ = id => document.getElementById(id);
const token = location.hash.slice(1) || readSetting('sessionStorage','session');
if (location.hash) {
  writeSetting('sessionStorage','session',token);
  history.replaceState(null, '', '/');
}
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const clock = at => at ? new Date(at).toTimeString().slice(0,8) : '';
const date = at => new Date(at).toLocaleDateString('zh-CN',{month:'2-digit',day:'2-digit'});
const project = path => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
const labels = {working:'执行中',accept:'已通过',revise:'已退回',pending:'待验收',blocked:'有阻碍',untracked:'历史记录',
  failed:'执行失败',interrupted:'已中断',queued:'排队中',starting:'启动中'};
const status = r => labels[r.status] || (r.status==='running' && labels[r.phase]) || labels[r.review] || r.status;
const style = r => ['failed','interrupted'].includes(r.status)||r.review==='blocked'?'bad':
  r.review==='accept'?'ok':r.review==='working'?'working':r.review==='pending'?'pending':'';

const feed=$('feed'), wide=matchMedia('(min-width: 1760px)'), compact=matchMedia('(max-width: 940px)');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let data, requested='', tab='chat', filter='all', allRounds=false, paused=false, connected=false;
let timer, etag='', fetching=false, generation=0, toastTimer;
const pressed=(button,on)=>button.setAttribute('aria-pressed',String(on));
const setText=(node,value)=>{
  if(node.textContent!==String(value)) node.textContent=value;
};
function readSetting(storage,key){
  try {return window[storage].getItem(key);} catch {return null;}
}
function writeSetting(storage,key,value){
  try {window[storage].setItem(key,value);} catch {}
}
function toast(message){
  clearTimeout(toastTimer);
  $('toast').textContent=message;
  $('toast').classList.add('visible');
  toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),1900);
}
function theme(light){
  document.documentElement.dataset.theme=light?'porcelain':'midnight';
  pressed($('theme'),light);
  $('theme').title=(light?'切换至深色':'切换至浅色')+' (T)';
  $('theme').setAttribute('aria-label',light?'深色模式':'浅色模式');
}
theme(readSetting('localStorage','bridges.theme')!=='midnight');
$('theme').onclick=()=>{
  const light=document.documentElement.dataset.theme!=='porcelain';
  theme(light);
  writeSetting('localStorage','bridges.theme',document.documentElement.dataset.theme);
  toast(light?'浅瓷 · Porcelain':'极夜 · Midnight');
};
const copyValues=new WeakMap(), copyTimers=new WeakMap();
function copyButton(label,kind){
  const button=$('copyPath').cloneNode(true);
  button.classList.remove('copied');
  button.querySelector('use').setAttribute('href','#copy-icon');
  button.removeAttribute('id');
  button.classList.add(kind);
  button.title=label;
  button.setAttribute('aria-label',label);
  return button;
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('#copyPath,.copyMessage,.copyCode');
  if(!button)return;
  try {
    const raw=button.id==='copyPath'?$('path').textContent:copyValues.get(button);
    await navigator.clipboard.writeText(raw);
    const icon=button.querySelector('use');
    icon.setAttribute('href','#check-icon');
    button.classList.add('copied');
    clearTimeout(copyTimers.get(button));
    copyTimers.set(button,setTimeout(()=>{
      icon.setAttribute('href','#copy-icon');
      button.classList.remove('copied');
    },1500));
    toast(button.title.replace('复制','已复制'));
  } catch {toast('复制失败，请选择文本手动复制');}
});

function inline(node,text){
  let offset=0;
  for(const match of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g)){
    node.append(text.slice(offset,match.index),match[1]!==undefined?el('code','',match[1]):el('strong','',match[2]));
    offset=match.index+match[0].length;
  }
  node.append(text.slice(offset));
  return node;
}
function cells(line){
  if(!line?.includes('|'))return [];
  return line.trim().replace(/^\||(?<!\\)\|$/g,'').split(/(?<!\\)\|/).map(value=>value.trim().replaceAll('\\|','|'));
}
function tableAlign(rows,index){
  const dividers=cells(rows[index+1]);
  if(!dividers.length || !dividers.every(value=>/^:?-{3,}:?$/.test(value)) || cells(rows[index]).length!==dividers.length)return null;
  return dividers.map(value=>value.startsWith(':') && value.endsWith(':')?'align-center':value.endsWith(':')?'align-right':'');
}
function tableStart(rows,index){
  return !!tableAlign(rows,index);
}
const fence=/^\s*(`{3,}|~{3,})(.*)$/;
const listItem=/^\s*([-*+]|\d+[.)])\s+(.+)$/;
const heading=/^\s*(#{1,6})\s+(.+)/;
const divider=/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
function rich(node,source){
  const rows=source.replace(/\r\n?/g,'\n').split('\n');
  const fragment=document.createDocumentFragment();
  let index=0;
  while(index<rows.length){
    const line=rows[index++];
    if(!line.trim())continue;
    const start=line.match(fence), title=line.match(heading), item=line.match(listItem);
    if(start){
      const code=el('div','snippet'), bar=el('div','snippetBar');
      const copy=copyButton('复制代码','copyCode'), pre=el('pre');
      const first=index;
      while(index<rows.length){
        const end=rows[index].trim();
        if(end.startsWith(start[1]) && !end.replaceAll(start[1][0],''))break;
        index++;
      }
      const raw=rows.slice(first,index).join('\n');
      if(index<rows.length)index++;
      copyValues.set(copy,raw);
      bar.append(el('span','',start[2].trim().split(/\s/)[0]||'text'),copy);
      pre.append(el('code','',raw));
      code.append(bar,pre);
      fragment.append(code);
    } else if(title){
      fragment.append(inline(el('h'+Math.min(6,title[1].length+2)),title[2]));
    } else if(divider.test(line)){
      fragment.append(el('hr'));
    } else if(tableStart(rows,index-1)){
      const aligns=tableAlign(rows,index-1);
      const box=el('div','tableBox'), table=el('table');
      const head=table.createTHead().insertRow(), body=table.createTBody();
      cells(line).forEach((value,col)=>{
        const th=el('th',aligns[col]||'');
        head.append(inline(th,value));
      });
      index++;
      while(index<rows.length && rows[index].includes('|') && !fence.test(rows[index])){
        const row=body.insertRow(), values=cells(rows[index++]);
        for(let col=0;col<aligns.length;col++){
          const td=row.insertCell();
          if(aligns[col])td.className=aligns[col];
          inline(td,values[col]??'');
        }
      }
      box.append(table);
      fragment.append(box);
    } else if(item){
      const ordered=/^\d/.test(item[1]), list=el(ordered?'ol':'ul');
      if(ordered)list.start=parseInt(item[1],10);
      list.append(inline(el('li'),item[2]));
      while(index<rows.length){
        const next=rows[index].match(listItem);
        if(!next || /^\d/.test(next[1])!==ordered)break;
        list.append(inline(el('li'),next[2]));
        index++;
      }
      fragment.append(list);
    } else if(/^\s*>/.test(line)){
      const quote=[line];
      while(index<rows.length && /^\s*>/.test(rows[index]))quote.push(rows[index++]);
      fragment.append(inline(el('blockquote'),quote.map(value=>value.replace(/^\s*> ?/,'')).join('\n')));
    } else {
      const paragraph=[line];
      while(index<rows.length){
        const next=rows[index];
        if(!next.trim() || fence.test(next) || heading.test(next) || listItem.test(next) || divider.test(next) || /^\s*>/.test(next) || tableStart(rows,index))break;
        paragraph.push(next);
        index++;
      }
      fragment.append(inline(el('p'),paragraph.join('\n')));
    }
  }
  node.replaceChildren(fragment);
}

const folded=new Map(), lastRows=new WeakMap();
let deferred=false, following=true, unread=0, viewKey='', jumping=false;
function protectedNode(node){
  if(!node.isConnected)return false;
  const selection=getSelection();
  return node.contains(document.activeElement) || (!selection.isCollapsed && selection.containsNode(node,true));
}
function reconcile(container,rows,render){
  const old=new Map(Array.from(container.children,node=>[node.dataset.key,node]));
  const keep=new Set(rows.map(row=>row.key));
  if(Array.from(old).some(([key,node])=>!keep.has(key) && protectedNode(node))){
    deferred=true;
    return;
  }
  for(const [key,node] of old){
    if(keep.has(key))continue;
    node.remove();
  }
  let cursor=container.firstElementChild;
  for(const row of rows){
    const node=old.get(row.key) || render(row);
    const previous=lastRows.get(node);
    if(!previous)node.dataset.key=row.key;
    if(!previous || Object.keys(row).some(field=>row[field]!==previous[field])){
      if(previous && protectedNode(node) && (container!==$('list') || !getSelection().isCollapsed))deferred=true;
      else {
        render(row,node,previous);
        lastRows.set(node,row);
      }
    }
    if(node!==cursor){
      if(node.isConnected && protectedNode(node)){deferred=true;continue;}
      container.insertBefore(node,cursor);
    }
    cursor=node.nextElementSibling;
  }
}
function anchor(container){
  const top=container.getBoundingClientRect().top;
  const saved=container.scrollTop;
  const nodes=container.children;
  let low=0,high=nodes.length;
  while(low<high){
    const mid=(low+high)>>1;
    if(nodes[mid].getBoundingClientRect().bottom<=top)low=mid+1;
    else high=mid;
  }
  const node=nodes[low];
  const offset=node?.getBoundingClientRect().top;
  return ()=>{
    container.scrollTop=node?.parentElement===container?
      container.scrollTop+node.getBoundingClientRect().top-offset:saved;
  };
}
function showList(){
  const search=$('search').value.toLowerCase().trim();
  const byThread=new Map();
  for(const task of data.tasks){
    if(!byThread.has(task.conversation))byThread.set(task.conversation,{...task,first:task.preview});
    else byThread.get(task.conversation).first=task.preview;
  }
  const counts={all:0,working:0,pending:0}, rows=[];
  for(const task of byThread.values()){
    if(!(task.project+' '+task.first+' '+task.preview).toLowerCase().includes(search))continue;
    const state=style(task);
    counts.all++;
    if(state==='working' || state==='pending')counts[state]++;
    if(filter!=='all' && state!==filter)continue;
    rows.push({key:'thread:'+task.conversation,id:task.id,state,label:status(task),project:task.project,
      first:task.first,created:task.created,selected:data.rounds.some(round=>round.id===task.id)});
  }
  for(const button of $('filters').children)setText(button.firstElementChild,counts[button.dataset.filter]);
  setText($('count'),rows.length);
  pressed($('latest'),!requested);
  const restore=anchor($('list'));
  reconcile($('list'),rows.length?rows:[{key:'blank'}],(row,node)=>{
    if(row.key==='blank')return node || el('p','blank','没有匹配的会话');
    if(!node){
      const button=el('button','session');
      button.append(el('b'),el('small'),el('p'),el('time'));
      return button;
    }
    node.dataset.id=row.id;
    node.className='session '+row.state;
    node.setAttribute('aria-current',String(row.selected));
    node.title=row.project+'\n'+(row.first||'');
    const [name,badge,preview,when]=node.children;
    setText(name,project(row.project));
    setText(badge,row.label);
    setText(preview,row.first?.replaceAll(row.project,'当前项目').replace(/(当前项目目录|当前项目)\s*当前项目/g,'当前项目')||date(row.created));
    setText(when,date(row.created)+'  '+clock(row.created).slice(0,5));
  });
  restore();
}
function chatRows(rounds){
  const rows=[];
  for(const [index,round] of rounds.entries()){
    rows.push(roundRow(round,index));
    let chain=0;
    function add(key,who,label,text,at,raw=text){
      const continuation=who==='Codex' && chain%3!==0;
      chain=who==='Codex'?chain+1:0;
      rows.push({key:round.id+':'+key,who,label,text,at,raw,continuation});
    }
    if(round.parent)add('assignment','桥接','返工','沿用上一轮的项目、权限和验收条件。',round.created);
    else add('assignment','Antigravity',round.summaryOnly?'派单摘要':'派单',
      (round.assignment||'未保存指令')+(round.summaryOnly && round.assignment?.length===160?'…':''),round.created,round.assignment||'未保存指令');
    let previous;
    for(const [position,message] of round.messages.entries()){
      const steer=message.kind==='steer';
      add('message:'+position,steer?'Antigravity':'Codex',steer?'补充指令':'进度',message.body,message.at);
      if(message.kind==='progress')previous=message.body;
    }
    if(round.status==='running' && round.live && round.live!==previous)add('live','Codex','实时输出',round.live,null);
    if(round.result && round.result!==previous)add('result','Codex',round.status==='completed'?'执行结果':'最后输出',
      round.result+(round.truncated?'\n[输出已截断]':''),round.finished,round.result);
    if(round.error || round.status==='interrupted')add('error','桥接',status(round),round.error||'任务已停止，已写入的文件会保留。',round.finished);
    if(round.evidence)add('review','Antigravity',status(round),round.evidence+(round.feedback?'\n\n修改要求\n'+round.feedback:''),round.reviewed);
    if(round.status==='running' && !round.live && !round.messages.length)rows.push({key:round.id+':waiting',text:'正在等待 Codex 返回进度…'});
    if(round.review==='pending')rows.push({key:round.id+':pending',text:'Codex 已返回结果，等待 Antigravity 独立验收。'});
  }
  return rows;
}
function roundRow(round,index){
  return {key:round.id+':round',round:true,text:date(round.created)+'　 第 '+(index+1)+' 轮'+(round.parent?' · 返工':'')};
}
function expandEntry(node,closed){
  node.classList.toggle('folded',closed);
  const button=node.querySelector('.expand');
  button.setAttribute('aria-expanded',String(!closed));
  setText(button,closed?'展开全文':'收起');
}
function renderRow(row,node,previous){
  if(row.event)return eventNode(row,node);
  if(!row.who){
    if(!node)return el('div',row.round?'round':'blank');
    setText(node,row.text);
    return;
  }
  if(!node){
    const entry=el('div','entry'), head=el('div','who'), body=el('div','body markdown');
    const avatar=el('i','avatar');
    avatar.setAttribute('aria-hidden','true');
    head.append(el('b'),el('small'),el('time'),copyButton('复制消息','copyMessage'));
    if(row.label==='实时输出'){
      const dots=el('span','typing');
      dots.append(el('i'),el('i'),el('i'));
      head.insertBefore(dots,head.children[2]);
    }
    entry.append(avatar,head,body,el('button','expand'));
    return entry;
  }
  const kind=row.who==='Codex'?'worker':row.who==='Antigravity'?'lead':'system';
  node.className='entry '+kind+(row.continuation?' continuation':'')+(row.label==='实时输出'?' streaming':'');
  const [avatar,head,body,toggle]=node.children;
  avatar.className='avatar '+kind;
  setText(head.firstChild,row.who);
  setText(head.children[1],row.label);
  setText(head.querySelector('time'),clock(row.at));
  copyValues.set(head.lastChild,row.raw);
  if(previous?.text===row.text){expandEntry(node,!toggle.hidden && (folded.get(row.key)??true));return;}
  const scrollers=Array.from(body.querySelectorAll('pre,.tableBox'),box=>box.scrollLeft);
  rich(body,row.text);
  if(scrollers.length)body.querySelectorAll('pre,.tableBox').forEach((box,index)=>{
    if(scrollers[index])box.scrollLeft=scrollers[index];
  });
  toggle.hidden=row.text.length<=640 && row.text.split('\n').length<=15;
  expandEntry(node,!toggle.hidden && (folded.get(row.key)??(kind!=='system' && !node.classList.contains('streaming'))));
}
function setFollow(on){
  following=on;
  if(on)unread=0;
  else jumping=false;
  pressed($('follow'),on);
  $('jump').hidden=on;
  setText($('jump').lastChild,unread?unread+' 条新消息':'回到最新');
}
const atBottom=area=>area.scrollHeight-area.scrollTop-area.clientHeight<32;
let known=new Set();
function renderFeed(){
  const key=tab+':'+data.rounds[0].id;
  const reset=key!==viewKey;
  if(reset){
    jumping=false;
    viewKey=key;
    feed.replaceChildren();
    setFollow(true);
  }
  const restore=following?null:anchor(feed);
  const rows=tab==='chat'?chatRows(data.rounds):eventRows(data.rounds,true);
  const next=new Set();
  const arrivals=new Set();
  for(const row of rows){
    if(!row.who && !row.event)continue;
    next.add(row.key);
    if(!reset && !known.has(row.key))arrivals.add(row.key);
  }
  known=next;
  reconcile(feed,rows,(row,node,previous)=>{
    const result=renderRow(row,node,previous);
    if(!node && arrivals.has(row.key))result.dataset.arrival='new';
    return result;
  });
  if(following){
    if(!jumping && feed.scrollTop+feed.clientHeight<feed.scrollHeight)feed.scrollTop=feed.scrollHeight;
  } else {
    restore();
    unread+=arrivals.size;
    setFollow(false);
  }
}
feed.addEventListener('animationend',event=>{
  if(event.animationName==='arrive')delete event.target.dataset.arrival;
});
feed.addEventListener('click',event=>{
  const button=event.target.closest('.expand');
  if(!button)return;
  const entry=button.closest('.entry'), closing=!entry.classList.contains('folded');
  setFollow(false);
  folded.set(entry.dataset.key,closing);
  expandEntry(entry,closing);
  if(closing && entry.getBoundingClientRect().top<feed.getBoundingClientRect().top)entry.scrollIntoView({block:'start'});
});
feed.addEventListener('scroll',()=>{
  if(!getSelection().isCollapsed && getSelection().containsNode(feed,true))return;
  if(atBottom(feed)){
    if(jumping || !following){jumping=false;setFollow(true);}
  } else if(following && !jumping)setFollow(false);
});
feed.addEventListener('wheel',event=>{if(event.deltaY<0 && feed.scrollHeight>feed.clientHeight)setFollow(false);},{passive:true});
feed.addEventListener('scrollend',()=>{if(jumping){jumping=false;feed.scrollTop=feed.scrollHeight;}});
function jump(){
  setFollow(true);
  jumping=!reduced.matches && !atBottom(feed);
  feed.scrollTo({top:feed.scrollHeight,behavior:jumping?'smooth':'instant'});
}
$('jump').onclick=jump;
$('follow').onclick=()=>following?setFollow(false):jump();

const pad=n=>String(n).padStart(2,'0');
const fullTime=at=>at?new Date(at).toLocaleString('zh-CN',{hour12:false})+'.'+String(at%1000).padStart(3,'0'):'未记录';
function elapsed(ms){
  if(ms==null || !Number.isFinite(ms) || ms<0)return '—';
  if(ms<1000)return Math.round(ms)+' ms';
  if(ms<60000)return (ms/1000).toFixed(2)+' 秒';
  const sec=Math.floor(ms/1000);
  return (sec>=3600?Math.floor(sec/3600)+' 时 ':'')+pad(Math.floor(sec/60)%60)+' 分 '+pad(sec%60)+' 秒';
}
function duration(a,b){
  return a && b ? elapsed(b-a) : '—';
}
const metrics=Array.from($('timings').querySelectorAll('.metric b'));
function drawTimings(round,now){
  const {created,launching,started,firstOutput,finished,reviewed,phase}=round;
  const end=finished || (round.status==='running'?now:null);
  const queueEnd=launching || (phase==='queued'?end:null);
  const startEnd=started || (phase==='starting'?end:null);
  const values=[duration(created,end),duration(created,queueEnd),duration(launching,startEnd),
    duration(started,firstOutput),duration(started,end),round.review==='pending'?'待验收':duration(finished,reviewed)];
  $('timings').classList.toggle('running',round.status==='running');
  values.forEach((value,index)=>setText(metrics[index],value));
  const track=$('track');
  function position(time){
    return created && end>created && time>=created && time<=end?(time-created)/(end-created)*100:null;
  }
  for(const [segment,from,to] of [[0,created,queueEnd],[1,launching,startEnd],[2,started,end]]){
    const left=position(from),right=position(to),bar=track.children[segment];
    bar.hidden=left==null || right==null || right<=left;
    if(!bar.hidden){
      bar.style.setProperty('--left',left+'%');
      bar.style.setProperty('--width',(right-left)+'%');
    }
  }
  const mark=track.lastElementChild;
  mark.hidden=position(firstOutput)==null || !started || firstOutput<started;
  if(!mark.hidden)mark.style.setProperty('--left',position(firstOutput)+'%');
}
function eventRows(rounds,group){
  const rows=[];
  const actions={read:'读取文件',listFiles:'列出文件',search:'搜索项目'};
  rounds.forEach((round,index)=>{
    if(group)rows.push(roundRow(round,index));
    if(!round.activity.length)rows.push({key:round.id+':empty',text:'本轮暂时没有命令或文件变更。'});
    const ordered=[...round.activity].sort((first,second)=>(first.startedAt||first.at)-(second.startedAt||second.at));
    for(const [position,action] of ordered.entries()){
      const running=action.status==='inProgress' && round.status==='running';
      const success=action.status==='completed' && (action.exitCode==null || action.exitCode===0);
      const failure=['failed','declined'].includes(action.status) || (action.exitCode!=null && action.exitCode!==0);
      rows.push({key:round.id+':event:'+(action.id??position), event:true,
        state:failure?'failed':success?'ok':running?'working':'unknown',
        label:action.type==='fileChange'?'变更文件':action.label || actions[action.actions?.[0]] || '执行命令',
        start:action.startedAt,end:action.endedAt || (action.status!=='inProgress'?action.at:null),
        cost:action.durationMs,exit:action.exitCode,files:action.paths?.join('\n')||''});
    }
  });
  return rows;
}
function eventNode(row,node){
  if(!node){
    const entry=el('div','event'),head=el('div','eventHead'), interval=el('div','interval');
    head.append(el('b'),el('span'));
    interval.append(el('time'),el('strong','cost'));
    entry.append(head,interval,el('p','files'),el('small'));
    return entry;
  }
  const [head,interval,files,exit]=node.children;
  const running=row.state==='working', cost=interval.lastChild;
  node.className='event '+row.state;
  setText(head.firstChild,row.label);
  setText(head.lastChild,{failed:'失败',ok:'完成',working:'执行中',unknown:'未确认'}[row.state]);
  setText(interval.firstChild,(row.start?clock(row.start)+' – ':'')+(running?'现在':clock(row.end)||'未记录'));
  interval.title='开始 '+fullTime(row.start)+' · 结束 '+fullTime(row.end);
  setText(cost,row.start?duration(row.start,row.end):elapsed(row.cost));
  cost.title=row.start?'含调度在内的事件总耗时':'执行器报告的运行耗时，缺失时显示 —';
  if(running && row.start)cost.dataset.start=row.start;
  else delete cost.dataset.start;
  files.hidden=!row.files;
  setText(files,row.files);
  exit.hidden=row.exit==null;
  if(!exit.hidden)setText(exit,'退出码 '+row.exit+(row.cost!=null?'  ·  进程用时 '+elapsed(row.cost):''));
}
function timeline(reset=false){
  if(!wide.matches || !data?.rounds.length)return;
  const area=$('activity'), rounds=allRounds?data.rounds:data.rounds.slice(-1);
  const bottom=reset || atBottom(area) && !protectedNode(area);
  const restore=bottom?null:anchor(area);
  const rows=eventRows(rounds,allRounds);
  setText($('eventCount'),rows.filter(row=>row.event).length);
  reconcile(area,rows,renderRow);
  if(bottom)area.scrollTop=area.scrollHeight;
  else restore();
}
const stepNodes=Array.from({length:4},()=>{
  const node=el('li','step');
  node.append(el('i'),el('span'),el('time'));
  $('steps').append(node);
  return node;
});
const metaNodes=['执行模型','文件权限','会话轮次','派单时间','结束时间'].map(label=>{
  const value=el('dd');
  $('metadata').querySelector('dl').append(el('dt','',label),value);
  return value;
});
const hints={pending:'Codex 已交付，等待 Antigravity 核验。',blocked:'验收遇到阻碍，请查看反馈。',untracked:'早期任务没有验收记录。',incomplete:'本轮未完成，请检查执行事件和错误。'};
function showDetails(round){
  const badge=$('badge');
  badge.className=style(round);
  setText(badge,status(round));
  const steps=[['已派发任务',round.created],[round.started?'Codex 已启动':'启动 Codex',round.started],
    [round.status==='completed'?'已返回结果':round.status==='running'?'执行任务':'执行结束',round.finished],
    [round.reviewed?({accept:'验收通过',revise:'退回修改',blocked:'验收受阻'}[round.review]||'已验收'):'独立验收',round.reviewed]];
  const active=round.status==='running'?(round.started?2:1):round.review==='pending'?3:-1;
  steps.forEach(([label,at],index)=>{
    const node=stepNodes[index];
    const failed=index===2 && ['failed','interrupted'].includes(round.status) || index===3 && round.review==='blocked';
    node.className='step '+(failed?'failed':index===3 && round.review==='revise'?'pending':at?'ok':index===active?'current':'');
    setText(node.children[0],failed?'!':at?'✓':'');
    setText(node.children[1],failed?status(round):label);
    setText(node.children[2],clock(at)||(index===active?(index===3?'待处理':'进行中'):'—'));
    node.title=at?fullTime(at):'';
  });
  $('hint').hidden=!hints[round.review];
  setText($('hint'),hints[round.review]||'');
  [round.model||'等待启动',round.mode==='read-only'?'只读':'工作区可写','第 '+data.rounds.length+' 轮',
    round.created?fullTime(round.created).split('.')[0]:'—',
    round.finished?fullTime(round.finished).split('.')[0]:(round.status==='running'?'进行中':'—')].forEach((value,index)=>setText(metaNodes[index],value));
  criteria(round);
}
let lastCriteria;
function criteria(round){
  if(lastCriteria?.id===round.id && lastCriteria.text===round.criteria)return;
  const container=$('requirements');
  if(protectedNode(container)){deferred=true;return;}
  lastCriteria={id:round.id,text:round.criteria};
  const chunks=[];
  let marker='';
  for(const line of (round.criteria||'').trim().split('\n')){
    if(!chunks.length || (!marker && /^\s*\d+[.、)]\s*/.test(line)))chunks.push([]);
    chunks.at(-1).push(line);
    if(!marker)marker=line.match(fence)?.[1]||'';
    else if(line.trim().startsWith(marker) && !line.trim().replaceAll(marker[0],''))marker='';
  }
  container.replaceChildren();
  if(!round.criteria){container.append(el('p','blank','未单独指定验收条件'));return;}
  chunks.forEach((lines,index)=>{
    const text=lines.join('\n').replace(/^\s*\d+[.、)]\s*/,'');
    const title=text.split(/[\n：。；，(（]|:\s/)[0].replace(/[*#`]/g,'').trim();
    const item=el('div','criterion'),button=el('button'),clip=el('div','clip'),body=el('div','markdown');
    button.append(el('span','index',pad(index+1)),el('b','',title.length>25?title.slice(0,25)+'…':title||'验收要求'));
    rich(body,text);
    clip.append(body);
    clip.id='criterion-'+index;
    button.setAttribute('aria-controls',clip.id);
    const key=round.id+':criterion:'+index;
    const setOpen=open=>{
      button.setAttribute('aria-expanded',String(open));
      clip.inert=!open;
    };
    setOpen(!(folded.get(key)??(chunks.length>1 && (index!==0 || text.length>=175))));
    button.onclick=()=>{folded.set(key,!clip.inert);setOpen(clip.inert);};
    item.append(button,clip);
    container.append(item);
  });
}

function draw(){
  const round=data.rounds.at(-1);
  if(viewKey && viewKey!==tab+':'+data.rounds[0]?.id && !getSelection().isCollapsed && getSelection().containsNode(feed,true)){
    deferred=true;
    return;
  }
  $('empty').hidden=!!round;
  $('workspace').hidden=!round;
  showList();
  if(!round){viewKey='';return;}
  const task=data.tasks.find(task=>task.id===data.selected);
  setText($('title'),project(task.project));
  setText($('path'),task.project);
  $('path').title=task.project;
  $('native').hidden=!round.thread;
  if(round.thread)$('native').href='codex://threads/'+round.thread;
  else $('native').removeAttribute('href');
  showDetails(round);
  timeline(viewKey!==tab+':'+data.rounds[0].id);
  renderFeed();
}
function tick(){
  const round=data?.rounds.at(-1), now=Date.now();
  if(!round)return;
  drawTimings(round,now);
  document.querySelectorAll('.cost[data-start]').forEach(node=>setText(node,duration(Number(node.dataset.start),now)));
  if(round.status==='running' && now-round.updated>90000 && !paused){
    $('notice').hidden=false;
    setText($('notice'),'执行器长时间没有心跳，请通过 Antigravity 查询任务状态。');
  }
}
function motion(){
  document.body.classList.toggle('still',document.hidden || paused || !connected || reduced.matches);
}
document.addEventListener('visibilitychange',motion);
reduced.addEventListener('change',motion);
function connection(online,message){
  connected=online;
  document.body.classList.toggle('connected',online);
  $('sync').classList.toggle('online',online);
  setText($('sync'),message);
  motion();
}
async function poll(){
  clearTimeout(timer);
  if(fetching || paused)return;
  const version=generation;
  fetching=true;
  try {
    const response=await fetch('/api?task='+encodeURIComponent(requested),{
      headers:{Authorization:'Bearer '+token,...(etag?{'If-None-Match':etag}:{})},signal:AbortSignal.timeout(5000)});
    if(version!==generation)return;
    if(response.status!==304 && !response.ok)throw new Error(response.status===401?'请从本机启动器重新打开监看页。':'连接失败');
    if(response.status!==304){
      const incoming=await response.json();
      if(version!==generation)return;
      data=incoming;
      draw();
      etag=response.headers.get('ETag');
    }
    $('notice').hidden=true;
    connection(true,'已连接');
    setText($('time'),clock(Date.now()));
    tick();
  } catch(error){
    if(version!==generation)return;
    connection(false,'连接中断');
    $('notice').hidden=false;
    setText($('notice'),error.message.startsWith('请从')?error.message:'监看服务未连接，正在重试。若长时间未恢复，请重新打开启动器。');
  } finally {
    fetching=false;
    if(!paused)timer=setTimeout(poll,version!==generation?0:1000);
  }
}
function pause(on){
  generation++;
  paused=on;
  pressed($('pause'),on);
  setText($('pause').lastChild,on?'恢复刷新':'暂停刷新');
  if(on)connection(false,'已暂停');
  else poll();
}
$('pause').onclick=()=>pause(!paused);
function drawer(open){
  const wasOpen=document.body.classList.contains('open');
  document.body.classList.toggle('open',open);
  $('menu').setAttribute('aria-expanded',String(open));
  $('sidebar').inert=compact.matches && !open;
  document.querySelector('main').inert=open;
  if(open)$('search').focus();
  else if(wasOpen && compact.matches)$('menu').focus();
}
$('menu').onclick=()=>drawer(true);
$('shade').onclick=()=>drawer(false);
compact.addEventListener('change',()=>drawer(false));
$('sidebar').inert=compact.matches;
function choose(button){
  const group=button.parentNode;
  for(const child of group.children)pressed(child,child===button);
  group.style.setProperty('--slot',Array.from(group.children).indexOf(button));
}
function selectTask(id){
  if(!id){
    $('search').value='';
    filter='all';
    choose($('filters').firstElementChild);
  }
  drawer(false);
  requested=id;
  etag='';
  setFollow(true);
  pause(false);
}
$('list').onclick=event=>{
  const button=event.target.closest('button[data-id]');
  if(button)selectTask(button.dataset.id);
};
$('latest').onclick=()=>selectTask('');
$('filters').onclick=event=>{
  const button=event.target.closest('button[data-filter]');
  if(!button)return;
  filter=button.dataset.filter;
  choose(button);
  if(data)showList();
};
$('search').oninput=()=>{if(data)showList();};
$('scope').onclick=event=>{
  const button=event.target.closest('button');
  if(!button)return;
  choose(button);
  allRounds=button===$('scope').lastElementChild;
  timeline(true);
};
for(const name of ['chat','events'])$(name).onclick=()=>{
  if(tab===name)return;
  tab=name;
  choose($(name));
  if(data?.rounds.length){renderFeed();tick();}
};
wide.addEventListener('change',()=>{
  if(wide.matches){$('chat').click();timeline(true);}
});
document.addEventListener('keydown',event=>{
  if(event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat)return;
  const key=event.key.toLowerCase();
  if(key==='escape'){
    if($('search').value){$('search').value='';if(data)showList();}
    else if(document.body.classList.contains('open'))drawer(false);
    else $('search').blur();
    return;
  }
  if(event.target.matches('input,textarea,select') || event.target.isContentEditable)return;
  if(key==='/'){
    event.preventDefault();
    if(compact.matches)drawer(true);
    $('search').focus();
  } else if(key==='t')$('theme').click();
  else if(key==='p')$('pause').click();
});
function flush(){
  if(!deferred || !data)return;
  deferred=false;
  draw();
  if(!paused)tick();
}
document.addEventListener('selectionchange',()=>{
  if(!getSelection().isCollapsed && getSelection().containsNode(feed,true))setFollow(false);
  else flush();
});
document.addEventListener('focusout',()=>queueMicrotask(flush));
const fine=matchMedia('(hover: hover) and (pointer: fine)');
let glowFrame,point,lit;
function clearGlow(){
  if(lit)lit.classList.remove('lit');
  lit=null;
}
document.addEventListener('pointermove',event=>{
  if(!fine.matches || reduced.matches || document.hidden)return;
  point=event;
  if(glowFrame)return;
  glowFrame=requestAnimationFrame(()=>{
    glowFrame=0;
    const target=point.target.closest('.panel,.session');
    if(target!==lit)clearGlow();
    if(!target)return;
    const rect=target.getBoundingClientRect();
    lit=target;
    target.style.setProperty('--mx',point.clientX-rect.left+'px');
    target.style.setProperty('--my',point.clientY-rect.top+'px');
    target.classList.add('lit');
  });
},{passive:true});
document.documentElement.addEventListener('pointerleave',clearGlow);
poll();
