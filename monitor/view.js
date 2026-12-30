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
const labels = {team:'等待消息',branch:'讨论分支',working:'执行中',accept:'已通过',revise:'已退回',pending:'待复核',awaiting_user:'等你确认',blocked:'有阻碍',untracked:'历史记录',
  failed:'执行失败',interrupted:'已中断',queued:'排队中',starting:'启动中'};
const needsInput=r=>r.review==='awaiting_user' && (r.needsInput || r.proposal?.kind==='blocked');
const currentDiscussion=r=>r.consults?.find(c=>c.stage==='working'&&c.planning!==1)||
  r.consults?.find(c=>c.stage==='queued'&&c.planning!==1)||(r.teamKind==='room'?r.consults?.at(-1):null);
const consultState=r=>currentDiscussion(r)?.stage||r.consult||r.consults?.at(-1)?.stage;
const discussing=r=>r.teamKind&&['working','queued'].includes(consultState(r));
const status = r => r.teamKind&&currentDiscussion(r)&&discussing(r)?'讨论中':r.teamKind&&r.gate==='retry'?'待补充':r.teamKind&&['plan','planning'].includes(r.gate)?'规划中':discussing(r)?'讨论中':
  r.teamKind==='room'&&consultState(r)?(consultState(r)==='failed'?'讨论中断':'已回复'):r.choosing?'待选模型':r.reviewing?'复核中':needsInput(r)?'需要意见':labels[r.status] || (r.status==='running' && labels[r.phase]) || labels[r.review] || r.status;
const style = r => r.teamKind&&currentDiscussion(r)&&discussing(r)?'working':r.teamKind&&r.gate==='retry'?'pending':discussing(r)?'working':['failed','interrupted'].includes(r.status)||r.review==='blocked'?'bad':
  r.review==='accept'?'ok':r.review==='working'?'working':['pending','awaiting_user'].includes(r.review)?'pending':'';

const feed=$('feed'), compact=matchMedia('(max-width: 940px)');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let data, requested='', tab='chat', filter='all', allRounds=true, paused=false, connected=false;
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
  const html=document.documentElement;
  html.classList.add('theme-switching');
  html.dataset.theme=light?'porcelain':'midnight';
  pressed($('theme'),light);
  $('theme').title=(light?'切换至深色':'切换至浅色')+' (T)';
  $('theme').setAttribute('aria-label',light?'深色模式':'浅色模式');

  requestAnimationFrame(()=>requestAnimationFrame(()=>html.classList.remove('theme-switching')));
}
theme(readSetting('localStorage','bridges.theme')==='porcelain');
const inspectorToggle=$('inspectorToggle');
$('composerModel').onclick=()=>$('modelBtn').click();
inspectorToggle.onclick=()=>{
  const collapsed=document.body.classList.toggle('inspector-collapsed');
  inspectorToggle.setAttribute('aria-expanded',String(!collapsed));
};
$('theme').onclick=()=>{
  const light=document.documentElement.dataset.theme!=='porcelain';
  theme(light);
  writeSetting('localStorage','bridges.theme',document.documentElement.dataset.theme);
  toast(light?'浅色 · Light':'深色 · Dark');
};
const copyValues=new WeakMap(), copyTimers=new WeakMap();
function copyButton(label,kind){
  const button=$('copyPath').cloneNode(true);
  button.classList.remove('copied','menuAction');button.classList.add('icon');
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
  if(Array.from(old).some(([key,node])=>!keep.has(key) && protectedNode(node) && (container!==$('list')||!getSelection().isCollapsed))){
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
      if(node.isConnected && protectedNode(node) && (container!==$('list')||!getSelection().isCollapsed)){deferred=true;continue;}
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
  Room.binCount();
  const search=$('search').value.toLowerCase().trim();
  const byThread=new Map();
  for(const task of data.tasks){
    if(!byThread.has(task.conversation))byThread.set(task.conversation,{...task,first:task.preview});
    else byThread.get(task.conversation).first=task.preview;
  }
  const counts={all:0,working:0,pending:0}, rows=[];
  const waiting=[...byThread.values()].filter(t=>t.attention&&!t.room?.archived).length;
  setText($('collection').querySelector('[value=attention]'),'等我处理 · '+waiting);
  for(const task of [...byThread.values()].sort((a,b)=>(b.room?.pinned||0)-(a.room?.pinned||0))){
    if(!Room.include(task,search))continue;
    const state=style(task);
    counts.all++;
    if(state==='working' || state==='pending')counts[state]++;
    if(filter!=='all' && state!==filter)continue;
    rows.push({key:'thread:'+task.conversation,id:task.id,state,label:$('collection').value==='attention'?task.attention||status(task):status(task),project:task.project,title:task.title,
      empty:task.teamKind==='room'&&!task.consult&&task.title===project(task.project),
      batchEligible:task.status!=='running'&&!task.reviewing&&!discussing(task),mark:task.room?.pinned?'↑ ':task.room?.starred?'★ ':'',first:task.first,created:task.created,selected:data.rounds.some(round=>round.id===task.id)});
  }
  for(const button of $('filters').children)setText(button.firstElementChild,counts[button.dataset.filter]);
  setText($('count'),rows.length);
  pressed($('latest'),!requested);
  const restore=anchor($('list'));
  reconcile($('list'),rows.length?rows:[{key:'blank'}],(row,node)=>{
    if(row.key==='blank')return node || el('p','blank','没有匹配的会话');
    if(!node){
      const wrap=el('div','sessionRow'),button=el('button','session'),more=el('button','sessionMore','⋯');
      more.setAttribute('aria-haspopup','dialog');
      button.append(el('b'),el('small'),el('p'),el('time'));
      const check=el('input','batchCheck');check.type='checkbox';check.hidden=true;
      wrap.append(button,check,more);
      return wrap;
    }
    const more=node.lastElementChild;
    more.dataset.session=row.id;
    more.title='管理会话';
    more.setAttribute('aria-label','管理会话 '+(row.title||project(row.project)));
    const check=node.querySelector('.batchCheck');check.dataset.id=row.id;check.disabled=!row.batchEligible;
    check.setAttribute('aria-label','选择 '+(row.title||project(row.project)));
    node=node.firstElementChild;
    node.dataset.id=row.id;
    node.className='session '+row.state;
    node.setAttribute('aria-current',String(row.selected));
    node.title=row.project+'\n'+(row.first||'');
    const [name,badge,preview,when]=node.children;
    setText(name,row.mark+(row.title||project(row.project)));
    setText(badge,row.label);
    setText(preview,row.empty?'Team · 等待第一条消息':row.first===row.title?project(row.project):row.first?.replaceAll(row.project,'当前项目').replace(/(当前项目目录|当前项目)\s*当前项目/g,'当前项目')||date(row.created));
    setText(when,date(row.created)+'  '+clock(row.created).slice(0,5));
  });
  restore();
  Room.drawBatch(rows);
}
function fileCards(row){
  const group=el('div','fileGrid');
  for(const file of row.files){
    const name=file.path.split(/[\\/]/).at(-1);
    const ext=name.includes('.')?name.split('.').at(-1).toUpperCase():'FILE';
    const icon=({DOCX:'W',DOC:'W',XLSX:'X',XLS:'X',PPTX:'P',PPT:'P'})[ext]||ext.slice(0,4);
    const button=el('button','fileCard'),info=el('span','fileInfo');
    button.disabled=file.archived===false;
    button.title=[file.path,file.sha256?'SHA-256 '+file.sha256:'',button.disabled?'未归档':'下载副本'].filter(Boolean).join('\n');
    button.setAttribute('aria-label',(button.disabled?'未归档 ':'下载 ')+name);
    const badge=el('span','fileType',icon);
    badge.dataset.ext=icon;
    const size=file.bytes<1024?file.bytes+' B':file.bytes<1048576?(file.bytes/1024).toFixed(1)+' KB':(file.bytes/1048576).toFixed(1)+' MB';
    info.append(el('b','',name),el('small','',ext+'  ·  '+size+(file.delivery?' · '+file.delivery:'')+(button.disabled?' · 未归档':'')));
    const arrow=$('copyPath').querySelector('svg').cloneNode(true);
    arrow.querySelector('use').setAttribute('href','#download-icon');
    button.append(badge,info,arrow);
    button.onclick=async()=>{
      try{
        const response=await fetch('/files/'+row.task+'/'+row.section+'/'+file.index+(row.batch?'?batch='+row.batch:''),{headers:{Authorization:'Bearer '+token}});
        if(!response.ok || !response.headers.get('Content-Type')?.includes('octet-stream'))throw Error();
        const link=el('a');
        link.href=URL.createObjectURL(await response.blob());
        link.download=name;
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      }catch{toast('未找到文件副本，请检查任务归档');}
    };
    group.append(button);
  }
  return group;
}
function activityRows(rows,start,round){
  const actions=[...round.activity];
  for(const c of round.consults){
    for(const tool of c.progress?.tools||[])actions.push({...tool,id:c.id+'-'+tool.id});
    for(const note of c.progress?.notes||[])actions.push({...note,note:true});
  }
  // Place each group between the paragraphs it accompanied, including after reload.
  for(const a of actions.sort((a,b)=>(a.startedAt||a.at)-(b.startedAt||b.at))){
    const at=a.startedAt||a.at;
    const owner=a.assistant||round.worker;
    let pos=start;
    while(pos<rows.length&&(!rows[pos].at||rows[pos].at<=at)&&rows[pos].label!=='实时输出')pos++;
    if(a.note){
      rows.splice(pos,0,{key:round.id+':note:'+owner+':'+at,who:agentName(owner),label:'进度',text:a.text,raw:a.text,
        role:owner===round.worker?'worker':'lead',roundId:round.id,at});
      continue;
    }
    const group=rows[pos-1];
    const tool={...a,running:a.status==='inProgress'&&(a.assistant?round.reviewing||Room.busy(round):round.status==='running')};
    if(group?.actions&&group.owner===owner)group.actions.push(tool);
    else rows.splice(pos,0,{key:round.id+':tools:'+owner+':'+(a.id??at),actions:[tool],owner,at});
  }
}
function toolGroup(row,node){
  if(!node){
    const details=el('details','toolGroup'),summary=el('summary');
    summary.append(el('i'),el('span'),el('small'));
    details.append(summary,el('div','toolList'));
    details.addEventListener('toggle',()=>{if(details.open)setFollow(false);});
    return details;
  }
  const [summary,list]=node.children;
  const running=row.actions.find(a=>a.running);
  const count=row.actions.length,commands=row.actions.filter(a=>a.type==='commandExecution').length;
  const failed=row.actions.filter(a=>a.status==='failed'||a.exitCode!=null&&a.exitCode!==0).length;
  node.classList.toggle('active',!!running);
  const label=commands===count?'已运行 '+count+' 条命令':'已调用 '+count+' 次工具';
  setText(summary.children[1],agentName(row.owner)+' · '+(running?'正在'+(running.label||'执行命令'):label));
  setText(summary.lastChild,failed?failed+' 次失败':'');
  reconcile(list,row.actions.map((a,i)=>({
    key:String(a.id??i),label:a.label||({fileChange:'变更文件',commandExecution:'执行命令'})[a.type]||'调用工具',
    state:a.running?'working':a.status==='completed'&&(!a.exitCode)?'ok':a.status==='inProgress'?'unknown':'failed',
    start:a.startedAt,end:a.endedAt,cost:a.durationMs,exit:a.exitCode,files:a.paths?.join('\n')||''
  })),eventNode);
}
function chatRows(rounds){
  const rows=[];
  for(const [index,round] of rounds.entries()){
    rows.push(roundRow(round,index));
    const start=rows.length;
    const reverse=round.worker==='antigravity';
    const worker=reverse?'Antigravity':'Codex',lead=reverse?'Codex':'Antigravity';
    let chain=0,steerIndex=0;
    const replyLabels=Team.replyLabels(round);
    const inputs=(round.attachments||[]).map((file,index)=>({...file,index}));
    function attach(files,section){
      if(!files.length)return;
      const row=rows.at(-1);
      Object.assign(row,{files,section,task:round.id});
      // Older builds included a generated file list in the assignment body.
      row.text=row.text.replace(/\n\n已提供附件\n(?:• [^\n]+(?:\n|$))+$/,'');
      if(section==='inputs')row.raw=row.text;
    }
    function add(key,who,label,text,at,raw=text){
      const continuation=who===worker && chain%3!==0;
      chain=who===worker?chain+1:0;
      const position=Number(key.split(':')[1]);
      const message=round.messages[position];
      const point=message?(!/^(ask|reply):(?!all:)|^(inbox|undelivered)$/.test(message.kind)?message.seq:null):
        ['assignment','result','proposal'].includes(key)&&round.review!=='branch'?key:null;
      rows.push({key:round.id+':'+key,point,roundId:round.id,who,role:who==='我'?'human':who===worker?'worker':who===lead?'lead':'system',label,text,at,raw,continuation});
    }
    if(round.sourceTaskId)rows.push({key:round.id+':handoff',source:round.sourceTaskId,sourceMode:round.sourceTeam?'team':'bridge',text:'已接续上下文 · 查看来源对话 ↗'});
    if(round.teamKind){
      if(round.teamKind==='room'&&round.sourceTaskId)add('assignment','Agent One','共享记录',round.assignment,round.created);
      else if(round.resumedFrom)add('assignment','Agent One','断点续作','已从中断的位置继续，已保留原项目，执行权限以本轮设置为准。',round.created);
    }else if(round.resumedFrom)add('assignment','桥接','断点续作',round.assignment,round.created);
    else if(round.review==='branch')add('assignment','桥接','只读分支','以下是分支创建时保留的共享文字。当前项目文件仍为实时版本。\n\n'+round.assignment,round.created);
    else if(round.parent)add('assignment','桥接','返工','沿用上一轮的项目、权限和验收条件。',round.created);
    else if(round.assignment?.startsWith('User joined the discussion. Respond to their message within the same scope and permissions:'))add('assignment','桥接','继续讨论','已在原会话开启新一轮。',round.created);
    else add('assignment',lead,round.summaryOnly?'派单摘要':'派单',
      (round.assignment||'未保存指令')+(round.summaryOnly && round.assignment?.length===160?'…':''),round.created,round.assignment||'未保存指令');
    attach(inputs.filter(f=>!f.steer),'inputs');
    let previous;
    const lastProgress=round.messages.findLastIndex(m=>m.kind==='progress');
    // Antigravity can return its entire transcript as the final result.
    // Keep the original for copy/export, but display each paragraph once.
    let displayed=round.result;
    if(reverse&&displayed&&lastProgress>=0){
      const parts=round.messages.filter(m=>m.kind==='progress').map(m=>m.body.trim());
      if(parts.join('\n')===displayed.trim())displayed=parts.at(-1);
    }
    const later=[];
    for(const [position,message] of round.messages.entries()){
      const custom=Room.message(message);
      if(custom){
        const show=()=>{
          add('forum:'+position,round.teamKind&&custom.who==='桥接'?'Agent One':custom.who,replyLabels.get(message.seq)||custom.label,message.body,message.at);
          Room.attach(rows.at(-1),round,custom.batch);
        };
        if(round.finished && message.at>=round.finished)later.push(show);else show();
        continue;
      }
      if(['user','inbox','confirmed','undelivered','proposal','revision'].includes(message.kind)){
        const show=()=>{add('participant:'+position,['proposal','revision'].includes(message.kind)?lead:'我',
          ({user:round.teamKind?'消息':'参与讨论',revision:'派发返工',inbox:'投递中',confirmed:'验收',undelivered:'未确认投递',proposal:'复核意见'})[message.kind],message.body,message.at);
          Room.attach(rows.at(-1),round,message.request);
        };
        if(round.finished && message.at>=round.finished)later.push(show);else show();
        continue;
      }
      if(message.kind==='progress' && reverse && position===lastProgress && displayed?.trim()===message.body.trim())continue;
      if(['read','change','citation'].includes(message.kind)){
        add('message:'+position,worker,({read:'读取记录',change:'文件变更',citation:'来源说明'})[message.kind],message.body,message.at);
        continue;
      }
      const steer=message.kind==='steer';
      add('message:'+position,steer?lead:worker,steer?'补充指令':'进度',message.body,message.at);
      if(steer) {steerIndex++;attach(inputs.filter(f=>f.steer===steerIndex),'inputs');}
      if(message.kind==='progress')previous=message.body;
    }
    if(round.status==='running' && round.live && round.live!==previous)add('live',worker,'实时输出',round.live,null);
    const answer=displayed?.replace(/^BRIDGE_(?:READ|FILE):[ \t]*.*$/gm,'').trim() || round.result;
    if(answer && (round.result!==previous || reverse))add('result',worker,round.status==='completed'?'执行结果':'最后输出',
      answer+(round.truncated?'\n[输出已截断]':''),round.finished,round.result);
    if(round.outputs?.length){
      add('files',worker,'成果文件','',round.finished,round.outputs.map(f=>f.path).join('\n'));
      attach(round.outputs.map((file,index)=>({...file,index})),'outputs');
    }
    if(round.error || round.status==='interrupted')add('error',round.teamKind?'Agent One':'桥接',status(round),round.error||'任务已停止，已写入的文件会保留。',round.finished);
    if(round.proposal){
      const direct=round.proposal.source==='direct',revision=round.proposal.source==='revision';
      add('proposal',direct?'Agent One':lead,direct?'单助手 · 结果确认':revision?'复核 · 建议返工':(round.proposal.source==='cli'?'自动复核 · ':'')+(round.proposal.kind==='ready'?'申请验收':'需要你的意见'),round.proposal.evidence+
      (!revision&&round.review==='awaiting_user'?'\n\n'+(round.proposal.kind==='ready'?'你觉得可以验收了吗？':'接下来你希望怎么处理？'):''),round.proposal.at);
      rows.at(-1).proposalId=round.proposal.id;
    }
    for(const show of later)show();
    for(const c of round.consults||[]){
      if(c.stage!=='working')continue;
      for(const [agent,body] of Object.entries(c.streams||{})){
        if(body)add('stream-'+c.id+'-'+agent,agentName(agent),'实时输出',body,c.created);
      }
    }
    if(!round.teamKind && round.evidence && !round.proposal && round.evidence!=='用户提出了新的讨论意见。')add('review',lead,status(round),round.evidence+(round.feedback?'\n\n修改要求\n'+round.feedback:''),round.reviewed);
    activityRows(rows,start,round);
    if(round.choosing)rows.push({key:round.id+':choose',text:'等待你选择两位助手的模型、思考强度和角色。关闭窗口不会自动开始。'});
    else if(round.teamKind&&round.gate==='retry')rows.push({key:round.id+':retry',text:'等待你补充资料，发送后由 '+lead+' 重新规划。'});
    else if(round.teamKind&&Room.busy(round))rows.push({key:round.id+':active',text:round.gate==='planning'?lead+' 正在拟定方案…':'正在收集只读意见…'});
    else if(round.status==='running'&&!round.gate&&!round.live&&!round.activity.some(a=>a.status==='inProgress')){
      const phase=({thinking:'正在思考',starting:'正在启动',queued:'正在排队'})[round.phase]||'正在处理';
      rows.push({key:round.id+':waiting',text:worker+' '+phase+'…'});
    }
    if(round.review==='pending')rows.push({key:round.id+':pending',text:round.teamKind===round.worker?'正在整理单助手结果…':round.reviewing?lead+' 正在独立会话中只读复核。':worker+' 已返回结果，等待 '+lead+' 复核，你可以继续提意见。'});
  }
  return rows;
}
function roundRow(round,index){
  if(round.teamKind){
    const label=round.teamKind==='room'?'Team 会话':round.teamKind==='team'?(round.worker==='codex'?'Antigravity → Codex':'Codex → Antigravity'):'@'+agentName(round.worker);
    return {key:round.id+':round',round:true,text:date(round.created)+'　'+(round.teamKind==='room'?'':'第 '+index+' 轮 · ')+label+(round.teamRetry?' · 返工 '+round.teamRetry:'')};
  }
  return {key:round.id+':round',round:true,text:date(round.created)+'　 第 '+(index+1)+' 轮'+(round.parent?' · 返工':'')+(round.worker==='antigravity'?' · Codex → Antigravity':' · Antigravity → Codex')};
}
function expandEntry(node,closed){
  node.classList.toggle('folded',closed);
  const button=node.querySelector('.expand');
  button.setAttribute('aria-expanded',String(!closed));
  setText(button,closed?'展开全文':'收起');
}
// Reveal received text in small batches. Slow or paused viewers immediately
// catch up. Markdown is parsed once when a draft becomes a finished message.
const writers=new WeakMap();
function writeMessage(body,text,streaming,animate){
  const previous=writers.get(body);
  if(previous)cancelAnimationFrame(previous.frame);
  const finish=()=>{
    writers.delete(body);
    body.classList.remove('revealing');
    if(streaming)setText(body,text);
    else rich(body,text);
  };
  if(!animate||reduced.matches||document.body.matches('.effects-off,.still')||text.length>16000)return finish();
  const current=body.textContent;
  const offset=text.startsWith(current)?current.length:0;
  if(text.length-offset<3)return finish();
  const start=performance.now(),duration=Math.min(streaming?95:480,24+(text.length-offset)*6);
  const writer={};
  writers.set(body,writer);
  body.classList.add('revealing');
  function paint(now){
    if(!body.isConnected){writers.delete(body);return;}
    const ratio=Math.min(1,Math.max(0,(now-start)/duration));
    if(ratio===1||paused||!following||document.hidden||reduced.matches||document.body.classList.contains('effects-off'))finish();
    else{
      let n=offset+Math.ceil((text.length-offset)*ratio);
      if(/[\uD800-\uDBFF]/.test(text.charAt(n-1)))n++;
      setText(body,text.slice(0,n));
      writer.frame=requestAnimationFrame(paint);
    }
    stickToLatest();
  }
  writer.frame=requestAnimationFrame(paint);
}
function renderRow(row,node,previous,animate){
  if(row.actions)return toolGroup(row,node);
  if(row.event)return eventNode(row,node);
  if(row.source){
    if(node)return;
    const link=el('button','blank',row.text);
    link.onclick=()=>{link.blur();Team.switchMode(row.sourceMode,row.source);};
    return link;
  }
  if(!row.who){
    if(!node)return el('div',row.round?'round':'blank'+(/:(waiting|active|pending)$/.test(row.key)?' turnStatus':''));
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
  if(row.proposalId)node.dataset.proposalId=row.proposalId;
  const kind=row.role;
  node.className='entry '+kind+(row.continuation?' continuation':'')+(row.label==='实时输出'?' streaming':'');
  const [avatar,head,body,toggle]=node.children;
  avatar.className='avatar '+kind+' '+row.who;
  if(kind==='human' && !avatar.firstChild)avatar.append($('humanPortrait').content.cloneNode(true));
  setText(head.firstChild,row.who);
  setText(head.children[1],row.label);
  setText(head.querySelector('time'),clock(row.at));
  copyValues.set(head.lastChild,row.raw);
  Lab.actions(head,row);
  if(previous?.text===row.text && JSON.stringify(previous?.files)===JSON.stringify(row.files)){expandEntry(node,!toggle.hidden && (folded.get(row.key)??(row.label!=='实时输出')));return;}
  const scrollers=Array.from(body.querySelectorAll('pre,.tableBox'),box=>box.scrollLeft);
  const content=Lab.content(row);
  body.hidden=!content.text&&!content.count;
  const streaming=row.label==='实时输出';
  writeMessage(body,content.text,streaming,animate&&!row.files&&!content.count&&
    (row.role==='lead'||row.role==='worker')&&!row.proposalId);
  if(content.count)body.append(Lab.reportLink(row.roundId,content.count));
  node.querySelector('.fileGrid')?.remove();
  if(row.files)node.append(fileCards(row));
  if(scrollers.length)body.querySelectorAll('pre,.tableBox').forEach((box,index)=>{
    if(scrollers[index])box.scrollLeft=scrollers[index];
  });
  toggle.hidden=content.text.length<=640 && content.text.split('\n').length<=15;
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
function stickToLatest(){
  if(following&&!jumping&&feed.clientHeight)feed.scrollTop=feed.scrollHeight;
}
const atBottom=area=>area.scrollHeight-area.scrollTop-area.clientHeight<32;
let known=new Set();
function renderFeed(){
  Team.draw(data.rounds.at(-1));
  const key=tab+':'+data.rounds[0].id;
  const reset=key!==viewKey;
  if(reset){
    jumping=false;
    viewKey=key;
    feed.replaceChildren();
    setFollow(true);
  }
  const restore=following?null:anchor(feed);
  const rows=tab==='chat'?chatRows(data.rounds):eventRows(allRounds?data.rounds:data.rounds.slice(-1),allRounds);
  const previousStreams=new Map();
  if(!reset)for(const node of feed.querySelectorAll('.entry.streaming')){
    const row=lastRows.get(node);
    if(row)previousStreams.set(row.who,row.text);
  }
  const next=new Set();
  const arrivals=new Set();
  for(const row of rows){
    if(!row.who && !row.event)continue;
    next.add(row.key);
    if(!reset && !known.has(row.key))arrivals.add(row.key);
  }
  known=next;
  reconcile(feed,rows,(row,node,previous)=>{
    const draft=previousStreams.get(row.who);
    const reveal=!reset&&following&&(row.label==='实时输出'||arrivals.has(row.key)&&!draft);
    const result=renderRow(row,node,previous,reveal);
    if(!node && arrivals.has(row.key)&&!draft)result.dataset.arrival='new';
    return result;
  });
  if(following){
    stickToLatest();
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
const timingLabels=metrics.map(n=>[n.previousElementSibling.textContent,n.parentElement.title]);
const consultLabels=['讨论用时','排队','回复条数','首次回复','分析用时','参与助手'].map(s=>[s,'最近一次只读讨论 · '+s]);
// A failed planning attempt waits for a human. Derive the idle interval from
// recorded events so reloads and older sessions use the same clock.
function planningWait(round,end){
  if(round.teamKind!=='team')return 0;
  const plans=round.consults.filter(c=>c.planning===1);
  let total=0;
  for(const [i,c] of plans.entries()){
    if(c.stage!=='failed'||!c.finished||c.finished>end)continue;
    const reply=round.messages.find(m=>m.kind==='user'&&m.at>=c.finished);
    total+=Math.max(0,Math.min(end,reply?.at??end,plans[i+1]?.created??end,round.launching??end)-c.finished);
  }
  return total;
}
function drawTimings(round,now){
  const discussion=round.teamKind?currentDiscussion(round):null;
  const progress=discussion?.progress;
  const {created,launching,started,firstOutput,finished,reviewed,phase}=discussion?{
    created:discussion.created,launching:progress?.started,started:progress?.started,firstOutput:progress?.replies[0]?.at,
    finished:discussion.finished,phase:discussion.stage}:round;
  const waiting=!discussion&&round.teamKind==='team'&&round.gate==='retry';
  const live=discussion?['working','queued'].includes(discussion.stage):round.status==='running'&&!!created;
  const rawEnd=finished || (live?now:null);
  const end=waiting?(round.consults.findLast(c=>c.planning===1)?.finished||round.updated):rawEnd;
  const idle=!discussion&&end?planningWait(round,end):0;
  const active=end&&created?Math.max(0,end-created-idle):null;
  const queueEnd=launching || (phase==='queued'?end:null);
  const startEnd=started || (phase==='starting'?end:null);
  const values=[elapsed(active),queueEnd&&created?elapsed(Math.max(0,queueEnd-created-idle)):'—',duration(launching,startEnd),
    duration(started,firstOutput),duration(started,end),round.review==='pending'?'待复核':duration(finished,reviewed||(round.review==='awaiting_user'?now:null))];
  if(discussion){
    values[2]=String(progress?.replies.length||0);
    values[5]=new Set(progress?.replies.map(p=>p.assistant)).size+' 位';
  }else if(round.teamKind==='room')values.fill('—');
  const labels=discussion?consultLabels:timingLabels;
  metrics.forEach((n,i)=>{
    setText(n.previousElementSibling,labels[i][0]);
    if(n.parentElement.title!==labels[i][1])n.parentElement.title=labels[i][1];
  });
  const secs=live?Math.floor(active/1000):0;
  const time=live?(secs>=60?Math.floor(secs/60)+' 分 ':'')+(secs%60)+' 秒':values[0];
  setText($('stepElapsed'),(waiting?'已用时 ':live?'已运行 ':'用时 ')+time);
  $('timings').classList.toggle('running',live&&!waiting);
  values.forEach((value,index)=>setText(metrics[index],value));
  const track=$('track');
  function position(time){
    return active&&time>=created&&time<=end?Math.max(0,time-created-idle)/active*100:null;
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
    const discussions=(round.consults||[]).map(c=>({
      id:'consult-'+c.id,startedAt:c.created,endedAt:c.finished,consult:true,
      status:({done:'completed',working:'inProgress'})[c.stage]||c.stage,
      label:['只读提问','制定方案','交叉评审','接力讨论','并行分工'][c.planning]+' · '+
        (c.activity?c.activity.split(',').map(agentName).join(' / '):c.recipient==='all'?(c.planning===1&&round.teamKind?agentName(round.worker==='codex'?'antigravity':'codex'):'两位助手'):agentName(c.recipient))
    }));
    if(round.teamKind==='room'&&rounds.length>1&&!discussions.length)return;
    if(group)rows.push(roundRow(round,index));
    if(!round.activity.length&&!discussions.length)rows.push({key:round.id+':empty',text:'本轮暂时没有命令或文件变更。'});
    const ordered=[...round.activity,...round.consults.flatMap(c=>(c.progress?.tools||[]).map(tool=>({...tool,id:c.id+'-'+tool.id}))),...discussions].sort((first,second)=>(first.startedAt||first.at)-(second.startedAt||second.at));
    for(const [position,action] of ordered.entries()){
      const running=action.status==='inProgress' && (action.consult||round.status==='running'||action.assistant&&(Room.busy(round)||round.reviewing));
      const success=action.status==='completed' && (action.exitCode==null || action.exitCode===0);
      const failure=['failed','declined'].includes(action.status) || (action.exitCode!=null && action.exitCode!==0);
      rows.push({key:round.id+':event:'+(action.id??position), event:true,
        state:failure?'failed':success?'ok':running?'working':action.status==='queued'?'waiting':'unknown',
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
  setText(head.lastChild,{failed:'失败',ok:'完成',working:'执行中',waiting:'排队中',unknown:'未确认'}[row.state]);
  setText(interval.firstChild,(row.start?clock(row.start)+' – ':'')+(running?'现在':clock(row.end)||'未记录'));
  interval.title='开始 '+fullTime(row.start)+' · 结束 '+fullTime(row.end);
  setText(cost,row.cost!=null?elapsed(row.cost):row.start&&(running||row.end)?duration(row.start,row.end):elapsed(row.cost));
  cost.title=row.start?'含调度在内的事件总耗时':'执行器报告的运行耗时，缺失时显示 —';
  if(running && row.start)cost.dataset.start=row.start;
  else delete cost.dataset.start;
  files.hidden=!row.files;
  setText(files,row.files);
  exit.hidden=row.exit==null;
  if(!exit.hidden)setText(exit,'退出码 '+row.exit+(row.cost!=null?'  ·  进程用时 '+elapsed(row.cost):''));
}
const stepNodes=Array.from({length:4},()=>{
  const node=el('li','step');
  node.append(el('i'),el('span'),el('time'));
  $('steps').append(node);
  return node;
});
function metaFields(container,labels){
  return labels.map(label=>{
    const value=el('dd');
    container.append(el('dt','',label),value);
    return value;
  });
}
function roleFields(container){
  return ['指挥','执行'].map(role=>{
    const row=el('div','agentFact'),title=el('dt'),name=el('strong'),model=el('dd','modelName'),effort=el('dd','effort');
    title.append(name,el('span','',role));
    row.append(title,model,effort);
    container.append(row);
    return {row,name,model,effort};
  });
}
const nextMeta=roleFields($('nextSettings').querySelector('dl'));
const currentMeta=roleFields($('roundMeta'));
const metaNodes=metaFields($('roundExtra'),['文件权限','会话轮次','派单时间','结束时间']);
const switches=document.querySelectorAll('.roundSwitch button');
function displayModels(next){
  $('metadata').classList.toggle('upcoming',next);
  $('nextSettings').hidden=!next;
  $('roundMeta').hidden=next;
  switches.forEach((button,i)=>pressed(button,!!i===next));
}
switches.forEach((button,i)=>button.onclick=()=>displayModels(!!i));
$('editNext').onclick=()=>$('modelBtn').click();
const strengthLabels={none:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最大',ultra:'极高',persistent:'持续'};
function showModel(field,agent,model,effort,source){
  field.row.dataset.agent=agent;
  setText(field.name,agentName(agent));
  setText(field.model,model);
  field.model.title=source?model+' · '+source:model;
  setText(field.effort,strengthLabels[effort]||effort);
  field.effort.title='思考强度 · '+effort;
}
const agentName=agent=>agent==='codex'?'Codex':'Antigravity';
const commander=agent=>agent==='codex'?'antigravity':'codex';
function selectedModel(agent,choice,missing='CLI 默认'){return agentName(agent)+' · '+(choice?.model||missing);}
function setFact(node,value){setText(node,value);node.title=String(value);}

const hints={awaiting_user:'只有你能确认验收。补充意见后将继续讨论。',pending:'执行方已交付，等待指挥方核验。',blocked:'验收遇到阻碍，请查看反馈。',untracked:'早期任务没有验收记录。',incomplete:'本轮未完成，请检查执行事件和错误。'};
let detailRoundId;
const stepCount=$('stepCount');
const inspector=$('inspector');
let stepsOverride;
function syncSteps(){
  const actionVisible=!$('resumeBtn').hidden||!$('requestReview').hidden;
  const open=stepsOverride??(innerWidth<=760||inspector.clientHeight>=(actionVisible?960:850));
  stepCount.setAttribute('aria-expanded',String(open));
  $('steps').inert=stepCount.hidden||!open;
}
new ResizeObserver(syncSteps).observe(inspector);
stepCount.onclick=()=>{
  stepsOverride=stepCount.getAttribute('aria-expanded')!=='true';
  syncSteps();
};
function showDetails(round){
  if(detailRoundId!==round.id){
    detailRoundId=round.id;
    stepsOverride=undefined;
    displayModels(!!round.choosing||round.teamKind==='room');
    $('inspector').scrollTop=0;
    $('criteriaReview').open=false;
    if(!reduced.matches&&!document.body.classList.contains('effects-off')){
      for(const [i,panel] of [...$('inspector').querySelectorAll(':scope > section')].entries()){
        panel.animate([{opacity:0.45,transform:'translateY(9px)'},{opacity:1,transform:'none'}],{duration:320,delay:i*45,easing:'ease-out',fill:'backwards'});
      }
    }
    $('roundExtra').closest('details').open=false;
  }
  const badge=$('badge');
  badge.className=style(round);
  setText(badge,status(round));
  const worker=round.worker==='antigravity'?'Antigravity':'Codex';
  const consult=round.teamKind?currentDiscussion(round):null;
  stepCount.hidden=round.review==='branch'||(round.teamKind==='room'&&!consult);
  const room=data.tasks.find(t=>t.id===round.id)?.room;
  const running=round.status==='running',reviewing=round.reviewing&&round.review==='pending';
  const stopped=['failed','interrupted'].includes(round.status);
  const wait=consult?null:round.choosing?'待选模型':room?.paused?'已暂停':round.phase==='queued'&&!round.gate?'排队中':({authorize:'待授权',approve:'待确认',retry:'待补充',review:'待授权'})[round.gate];
  let stage=running?(round.started?2:1):['pending','awaiting_user'].includes(round.review)?3:-1;
  let spin=!wait&&(running||reviewing);
  const steps=[['已派发任务',round.created],
    [round.started?worker+' 已启动':round.gate==='planning'?'正在讨论方案':'启动 '+worker,round.started],
    [round.status==='completed'?'已返回结果':running?'执行与反馈':'执行结束',round.finished],
    [round.reviewed?({accept:'验收通过',revise:'退回修改',blocked:'验收受阻'}[round.review]||'已验收'):needsInput(round)?'等待补充意见':round.review==='awaiting_user'?'人工验收':reviewing?'正在独立复核':'独立复核',round.reviewed]];
  let failedAt=stopped?2:round.review==='blocked'?3:-1;
  if(consult){
    const done=consult.progress?.stages||[];
    const phases=Team.phases(consult);
    steps.splice(0,steps.length,['已收到问题',consult.created],...phases.map((label,i)=>[label,done[i]]));
    if(consult.stage==='done')steps.at(-1)[1]??=consult.finished;
    stage=consult.stage==='working'||consult.stage==='queued'?1+done.length:-1;
    spin=consult.stage==='working'&&stage<steps.length;
    failedAt=consult.stage==='failed'?Math.min(1+done.length,steps.length-1):-1;
  }else if(round.teamKind==='team'){
    const lead=commander(round.worker),plan=round.messages.findLast(m=>m.kind==='reply:all:'+lead&&(!round.started||m.at<=round.started));
    const planned=!!round.launching||round.gate==='released';
    stage=running?(planned?1:0):round.review==='pending'?2:round.review==='awaiting_user'?3:-1;
    failedAt=stopped?(planned?1:0):-1;
    spin=!wait&&(stage===0||stage===1||stage===2&&reviewing);
    steps[0]=[round.gate==='retry'?'等待补充资料':agentName(lead)+(planned?' 已规划':' 规划'),planned?(plan?.at||round.launching):null];
    steps[1]=[worker+(round.status==='completed'?' 已返回':' 执行'),round.finished];
    steps[2]=[round.proposal?'已返回复核意见':agentName(lead)+' 复核',round.proposal?.at];
    steps[3]=[round.review==='accept'?'验收通过':needsInput(round)?'等待补充意见':'人工验收',round.reviewed];
  }else if(round.teamKind===round.worker)steps[3][0]=round.review==='accept'?'已确认结果':'人工确认结果';
  let completed=0;
  stepNodes.forEach((node,i)=>{node.hidden=i>=steps.length;});
  steps.forEach(([label,at],index)=>{
    const node=stepNodes[index];
    const failed=index===failedAt;
    const state=failed?'failed':stopped&&index>failedAt?'future':index===3&&round.review==='revise'?'pending':at?'ok':index===stage?(spin?'current':'waiting'):'future';
    if(state==='ok')completed++;
    // Keep the same spinner running across monitor snapshots.
    if(node.dataset.state!==state){
      node.dataset.state=state;
      node.className='step '+state;
      if(index===stage)node.setAttribute('aria-current','step');
      else node.removeAttribute('aria-current');
    }
    setText(node.children[0],failed?'×':state==='ok'?'✓':state==='pending'?'↩':'');
    setText(node.children[1],failed?status(round):label);
    setText(node.children[2],clock(at)||(index===stage?(wait||(spin?'进行中':consult?'排队中':round.review==='pending'?'待复核':'待确认')):'—'));
    node.title=label+(at?' · '+fullTime(at):'');
  });
  $('state').classList.toggle('inProgress',spin&&stage>=0);
  setText($('stepLabel'),completed+' / '+steps.length+' 步');
  $('stepRing').style.strokeDashoffset=String(100-completed/steps.length*100);
  drawTimings(round,Date.now());
  const legacy=round.review==='pending' && !round.reviewDueAt && round.finished;
  const retryReview=round.teamKind==='team'&&round.review==='awaiting_user'&&needsInput(round);
  $('requestReview').hidden=!legacy&&!retryReview;
  setText($('requestReview'),retryReview?'重新只读复核':'请求一次只读复核');
  $('resumeBtn').hidden=!stopped;
  syncSteps();
  const hint=round.teamKind==='room'?(discussing(round)?'只读讨论中，结果会按到达顺序显示。':round.consults.length?'可以继续讨论，或发给 @Team 进入执行流程。':'等待你发送任务。可直接输入，或 @ 指定助手。'):
    round.teamKind===round.worker&&round.review==='pending'?'单助手模式，无独立复核。':round.choosing?'请点击顶部「选择模型」，确认后继续。':round.review==='branch'?'本分支仅用于只读讨论，不会修改项目或验收原任务。':legacy?'旧任务保留原状态。可请求指挥方 CLI 只读复核一次，会使用模型额度。':round.review==='pending' && round.reviewDueAt
    ? (round.reviewing?'正在自动只读复核，完成后仍需你确认。':round.reviewDueAt<=Date.now()?'等待后台只读复核。':'若指挥方未跟进，预计 '+clock(round.reviewDueAt)+' 自动只读复核一次。')
    : needsInput(round)?'复核遇到阻碍，请查看反馈并补充意见。':hints[round.review];
  $('hint').hidden=!hint;
  setText($('hint'),hint||'');
  const next=data.nextWorker||round.worker, nextLead=commander(next), upcoming=data.models==='pending'?null:data.models;
  [nextLead,next].forEach((agent,i)=>{
    const choice=upcoming?.[agent];
    showModel(nextMeta[i],agent,choice?.model||(round.choosing?'待选择':'CLI 默认'),choice?.effort||(round.choosing?'待选择':'随 CLI'));
  });
  const nextChoice=upcoming?.[next],modelChip=$('composerModel');
  setText(modelChip.lastChild,'下一轮 · '+(nextChoice?.model||'CLI 默认')+(nextChoice?.effort?' · '+nextChoice.effort:''));
  modelChip.title='下一轮执行方：'+selectedModel(next,nextChoice)+(nextChoice?.effort?' · '+nextChoice.effort:'')+'；点击调整';
  const lead=commander(round.worker), leadChoice=round.roundModels?.[lead], execChoice=round.roundModels?.[round.worker];
  const single=round.teamKind===round.worker;
  setText(currentMeta[0].name.nextElementSibling,single?'待命':'指挥');
  showModel(currentMeta[0],lead,single?'本轮未调用':leadChoice?.model||(round.choosing?'待选择':'未记录'),single?'—':leadChoice?.effort||'未报告','本轮所选配置');
  showModel(currentMeta[1],round.worker,round.model==='Antigravity CLI'?'未报告型号':round.model||execChoice?.model||(round.status==='running'?'等待启动':'未记录'),
    round.effort||execChoice?.effort||'未报告',modelDescription(round));
  [Team.accessLabel(round.teamKind==='room'?room.team_mode:round.mode),round.teamKind==='room'?'尚未执行':'第 '+(data.rounds.length-(round.teamKind?1:0))+' 轮',
    round.created?fullTime(round.created).split('.')[0]:'—',
    round.teamKind==='room'?'—':round.finished?fullTime(round.finished).split('.')[0]:(round.status==='running'?'进行中':'—')].forEach((value,index)=>setFact(metaNodes[index],value));
  criteria(round);
  setText($('criteriaReview').querySelector('h4'),round.teamKind==='room'?'验收说明':single?'单助手结果':'独立复核意见');
  const reviewText=round.teamKind==='room'?'只读讨论不触发验收。选择 @Team 派单后，指挥方会独立复核，最终由你确认。':round.proposal?.evidence||round.evidence||'本轮暂无独立复核意见。';
  const reviewArea=$('criteriaReviewText'),reviewState=$('criteriaReviewState');
  setText(reviewState,round.teamKind==='room'?'未派单':status(round));reviewState.className=round.teamKind==='room'?'':style(round);
  if(reviewArea.dataset.rendered!==reviewText){
    if(protectedNode(reviewArea))deferred=true;
    else{rich(reviewArea,reviewText);reviewArea.dataset.rendered=reviewText;}
  }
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
  setText($('criteriaCount'),round.criteria?chunks.length:0);
  $('criteriaCount').hidden=!round.criteria;
  const more=$('moreCriteria'),limit=3;
  function showAll(all){
    more.setAttribute('aria-expanded',String(all));
    container.classList.toggle('showAll',all);
    setText(more,all?'收起':'展开全部');
  }
  more.hidden=!round.criteria;
  more.onclick=()=>showAll(!container.classList.contains('showAll'));
  showAll(false);
  if(!round.criteria){container.append(el('p','blank','未单独指定验收条件'));return;}
  chunks.forEach((lines,index)=>{
    const text=lines.join('\n').replace(/^\s*\d+[.、)]\s*/,'');
    const title=text.split('\n')[0].replace(/[*#`]/g,'').trim();
    const item=el('div','criterion'),button=el('button'),clip=el('div','clip'),body=el('div','markdown');
    if(index>=limit)item.classList.add('additional');
    button.append(el('span','index',pad(index+1)),el('b','',title||'验收要求'));
    button.title=title||'验收要求';
    rich(body,text);
    clip.append(body);
    clip.id='criterion-'+index;
    button.setAttribute('aria-controls',clip.id);
    const key=round.id+':criterion:'+index;
    const setOpen=open=>{
      button.setAttribute('aria-expanded',String(open));
      clip.inert=!open;
    };
    setOpen(!(folded.get(key)??true));
    if(index>=limit&&!clip.inert)showAll(true);
    button.onclick=()=>{folded.set(key,!clip.inert);setOpen(clip.inert);};
    item.append(button,clip);
    container.append(item);
  });
}

const drafts=new Map();
new ResizeObserver(stickToLatest).observe(feed);
new ResizeObserver(()=>{feed.parentElement.style.setProperty('--composer-height',$('composer').offsetHeight+'px');}).observe($('composer'));
const input=$('myMessage');
let editing,posting=false,retry,seenReview;
function saveDraft(id,text){
  const key='bridges.draft:'+id;
  if(text){
    const draft={text,review:seenReview??null};
    drafts.set(id,draft);
    writeSetting('sessionStorage',key,JSON.stringify(draft));
  }else{
    drafts.delete(id);
    try{sessionStorage.removeItem(key);}catch{}
  }
}
function loadDraft(id){
  try{return drafts.get(id)??JSON.parse(readSetting('sessionStorage','bridges.draft:'+id));}
  catch{return null;}
}
function canApprove(round){
  const id=round.proposal?.id;
  return round.review==='awaiting_user' && round.proposal?.kind==='ready' &&
    !!id && seenReview===id && tab==='chat' &&
    Array.from(feed.querySelectorAll('[data-proposal-id]')).some(node=>node.dataset.proposalId===id);
}
function isApproval(round,text){
  return !Room.hasFiles(round.id) && round.review==='awaiting_user' && round.proposal?.kind==='ready' && /^(行|可以了|可以验收了?|验收通过|确认验收|同意验收)[！!。]?$/.test(text);
}
function showComposer(round){
  if(editing!==round.id){
    const draft=loadDraft(round.id);
    input.value=draft?.text||'';
    seenReview=draft?.review??(draft?null:undefined);
    editing=round.id;
  }
  Room.composer(round);
  const ready=round.review==='awaiting_user' && round.proposal?.kind==='ready';
  $('composer').hidden=round.choosing||(!round.teamKind&&!['branch','working','pending','awaiting_user','accept'].includes(round.review));
  const confirm=isApproval(round,input.value.trim());
  if(ready && seenReview===undefined)seenReview=round.proposal.id;
  const stale=ready && !canApprove(round);
  $('seeReview').hidden=!stale;
  $('approve').hidden=!ready || confirm || stale || Room.busy(round);
  const sending=(!round.teamKind&&Room.busy(round))||round.messages.some(m=>m.kind==='inbox');
  $('approve').disabled=Room.busy(round)||Room.hasFiles(round.id)||stale || posting || sending || !!input.value.trim();
  const draft=confirm?null:Room.prepareMessage(round);
  $('say').disabled=posting||sending||(confirm?stale||Room.busy(round):!draft.text);
  setText($('say').lastChild,confirm?'发送并验收':'发送');
  const hint=draft?.error
    || (!round.teamKind&&$('recipient').value==='@互审 '&&'双方独立回答再互审 · 4 次只读调用')
    || (Room.busy(round)&&round.gate==='planning'&&'指挥方规划中，可补充要求')
    || (Room.busy(round)&&'只读讨论中') || (sending&&'投递中')
    || (round.teamKind&&round.review==='incomplete'&&!input.value.trim()&&'直接发送新任务，或从断点续作')
    || (round.reviewing&&'只读复核中') || (stale&&'请先核对复核意见')
    || (confirm&&'发送后将通过本轮验收') || (round.review==='accept'&&'已验收，发送可继续讨论')
    || (ready&&'等你确认') || (round.proposal?.kind==='blocked'&&'需要你的意见')
    || Team.guidance(round,Room.addressing().match?.[1].toLowerCase())
    || (round.status==='running'?'讨论中':'已返回结果');
  setText($('discussionStatus'),hint);
}
$('seeReview').onclick=()=>{
  getSelection().removeAllRanges();
  $('chat').click();
  const round=data.rounds.at(-1);
  if(round.id!==editing)return;
  setFollow(true);
  renderFeed();
  const proposal=Array.from(feed.querySelectorAll('[data-proposal-id]')).find(node=>node.dataset.proposalId===round.proposal?.id);
  if(!proposal)return;
  proposal.scrollIntoView({block:'center'});
  seenReview=round.proposal?.id;
  saveDraft(round.id,input.value);
  showComposer(round);
};
input.oninput=()=>{
  const round=data.rounds.at(-1);
  if(!requested)requested=round.id;
  if(round.id!==editing)return;
  if(!round.proposal)seenReview=input.value?null:undefined;
  saveDraft(round.id,input.value);
  showComposer(round);
  input.style.height='auto';
  input.style.height=Math.min(input.scrollHeight,116)+'px';
};
$('requestReview').onclick=async()=>{
  const last=data?.rounds.at(-1),taskId=last?.id;
  if(!taskId)return;
  $('requestReview').disabled=true;
  try{
    const response=await fetch('/discussion',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({taskId,action:last.teamKind?'retryReview':'requestReview',proposalId:last.proposal?.id})});
    if(!response.ok)throw Error((await response.json()).error||'请求失败，请刷新后重试。');
    toast('已请求只读复核');
    if(editing===taskId)selectTask(taskId);
  }catch(error){toast(error.message);}
  finally{$('requestReview').disabled=false;}
};
async function submitDiscussion(confirm){
  if(posting || !data)return;
  const round=data.rounds.at(-1);
  if(!round||Room.busy(round)&&(!round.teamKind||confirm||isApproval(round,input.value.trim())))return;
  if(editing!==round.id||round.messages.some(m=>m.kind==='inbox'))return;
  const text=input.value.trim();
  if(confirm&&(text||Room.hasFiles(round.id)))return;
  if(isApproval(round,text))confirm=true;
  const message=confirm?text:Room.prepareMessage(round).text;
  if(!confirm&&!message)return;
  if(confirm && !canApprove(round)){toast('请先查看最新复核意见');return;}
  if(!retry || retry.taskId!==round.id || retry.text!==message)retry={taskId:round.id,text:message,messageId:crypto.randomUUID()};
  posting=true;
  input.readOnly=true;
  showComposer(round);
  try{
    const expectedTeam=round.teamKind?Team.room():undefined;
    const response=await fetch('/discussion',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({...retry,expectedTeam,files:await Room.files(round.id),action:confirm?'confirm':'message',proposalId:confirm?seenReview:undefined})});
    const result=await response.json();
    if(!response.ok || !result.taskId)throw Error(result.error||'发送失败，请刷新后重试。');
    retry=null;
    Room.clear(round.id);
    saveDraft(round.id,'');
    if(editing===round.id){
      if(!seenReview)seenReview=undefined;
      input.value='';
      input.style.height='';
      selectTask(result.taskId);
      setFollow(true);
    }
    toast(confirm?'已按你的确认验收':'已加入讨论');
  }catch(e){toast(e.message);}
  finally{
    posting=false;
    input.readOnly=false;
    if(data?.rounds?.length)showComposer(data.rounds.at(-1));
  }
}
$('composer').onsubmit=event=>{event.preventDefault();submitDiscussion(false);};
$('approve').onclick=()=>submitDiscussion(true);
input.onkeydown=event=>{
  if(event.key==='Enter' && !event.shiftKey && !event.isComposing && event.keyCode!==229){
    event.preventDefault();submitDiscussion(false);
  }
};

function draw(){
  const round=data.rounds.at(-1);
  if(viewKey && viewKey!==tab+':'+data.rounds[0]?.id && !getSelection().isCollapsed && getSelection().containsNode(feed,true)){
    deferred=true;
    return;
  }
  Team.draw(round);
  $('workspace').hidden=!round;
  $('heading').hidden=!round;
  $('workspaceLabel').hidden=false;
  showList();
  ModelPicker.draw(round);
  if(!round){viewKey='';feed.replaceChildren();editing=undefined;input.value='';return;}
  const task=data.tasks.find(task=>task.id===data.selected);
  setText($('title'),task.title||project(task.project));
  setText($('path'),task.project);
  $('path').title=task.project;
  $('heading').title=task.project;
  $('native').hidden=!round.thread;
  if(round.thread)$('native').href='codex://threads/'+round.thread;
  else $('native').removeAttribute('href');
  Room.draw(round);
  showDetails(round);
  renderFeed();
  showComposer(round);
  stickToLatest();
}
function tick(){
  const round=data?.rounds.at(-1), now=Date.now();
  if(!round)return;
  Room.presence(round);
  drawTimings(round,now);
  document.querySelectorAll('.cost[data-start]').forEach(node=>setText(node,duration(Number(node.dataset.start),now)));
  if(round.status==='running' && !round.gate && now-round.updated>90000 && !paused){
    $('notice').hidden=false;
    setText($('notice'),'执行器长时间没有心跳，请通过发起方查询任务状态。');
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
// Keep the authenticated snapshot for reloads and recovery. The short-lived
// reader is scoped to one turn, and never carries credentials in the URL.
let liveReader;
function stopReader(){
  liveReader?.abort();
  liveReader=null;
}
function syncReader(){
  const r=data?.rounds.at(-1);
  const id=!paused&&!document.hidden&&r&&(r.reviewing||r.status==='running'&&!r.gate||
    r.consults.some(c=>c.stage==='working'))?r.id:null;
  if(id===liveReader?.task)return;
  stopReader();
  if(!id)return;
  const controller=new AbortController();
  controller.task=id;
  liveReader=controller;
  readUpdates(controller).catch(()=>{/* The next snapshot reconnects. */}).finally(()=>{
    if(controller===liveReader)stopReader();
  });
}
async function readUpdates(controller){
  const response=await fetch('/live?mode='+Team.mode+'&task='+encodeURIComponent(controller.task),
    {headers:{Authorization:'Bearer '+token},signal:controller.signal});
  if(!response.ok)return;
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  const drafts={};
  let buffer='';
  while(controller===liveReader){
    const {done,value}=await reader.read();
    if(done||controller!==liveReader)return;
    const lines=(buffer+value).split('\n');
    buffer=lines.pop();
    for(const line of lines){
      const {seq,consult,changes,refresh}=JSON.parse(line);
      const r=data?.rounds.at(-1);
      if(r?.id!==controller.task)return;
      for(const [key,diff] of Object.entries(changes)){
        drafts[key]=diff.text??((drafts[key]||'')+diff.append);
      }
      const c=r.consults.find(c=>c.id===consult&&c.stage==='working');
      if(refresh||seq!==(r.messages.at(-1)?.seq??null)||consult&&!c){
        if(!fetching)poll();
        continue;
      }
      if('worker' in changes)r.live=drafts.worker;
      if(c)for(const agent of ['codex','antigravity']){
        if(agent in changes)(c.streams??={})[agent]=drafts[agent];
      }
      if(tab==='chat'&&!deferred)renderFeed();
    }
  }
}
document.addEventListener('visibilitychange',syncReader);
window.addEventListener('pagehide',stopReader);
async function poll(){
  clearTimeout(timer);
  if(fetching || paused)return;
  const version=generation;
  fetching=true;
  try {
    const response=await fetch('/api?mode='+Team.mode+'&task='+encodeURIComponent(requested)+'&q='+encodeURIComponent($('search').value.trim()),{
      headers:{Authorization:'Bearer '+token,...(etag?{'If-None-Match':etag}:{})},signal:AbortSignal.timeout(5000)});
    if(version!==generation)return;
    if(response.status!==304 && !response.ok)throw new Error(response.status===401?'请从本机启动器重新打开监看页。':'连接失败');
    if(response.status!==304){
      const incoming=await response.json();
      if(version!==generation)return;
      if(Team.initializeProfile(incoming.teamConfig))return;
      const latest=incoming.rounds.at(-1);
      if(!posting&&latest?.teamKind&&editing&&latest.id!==editing&&incoming.rounds.some(r=>r.id===editing)){
        if(input.value&&!loadDraft(latest.id))saveDraft(latest.id,input.value);
        Room.carry(editing,latest.id);
        saveDraft(editing,'');
      }
      data=incoming;
      draw();
      etag=response.headers.get('ETag');
    }
    $('notice').hidden=true;
    syncReader();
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
  stopReader();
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
  document.body.classList.toggle('open',open&&compact.matches);
  const desktopClosed=document.body.classList.contains('rail-collapsed');
  $('menu').setAttribute('aria-expanded',String(compact.matches?open:!desktopClosed));
  $('sidebar').inert=compact.matches?!open:desktopClosed;
  document.querySelector('main').inert=open&&compact.matches;
  if(open)$('search').focus();
  else if(wasOpen && compact.matches)$('menu').focus();
}
$('menu').onclick=()=>{
  if(compact.matches)return drawer(true);
  const collapsed=document.body.classList.toggle('rail-collapsed');
  $('menu').setAttribute('aria-expanded',String(!collapsed));
  $('sidebar').inert=collapsed;
};
$('shade').onclick=()=>drawer(false);
compact.addEventListener('change',()=>drawer(false));
$('sidebar').inert=compact.matches;
$('menu').setAttribute('aria-expanded',String(!compact.matches));
function choose(button){
  const group=button.parentNode;
  for(const child of group.children)pressed(child,child===button);
  group.style.setProperty('--slot',Array.from(group.children).indexOf(button));
}
function selectTask(id){
  if(!id){
    $('collection').value='active';
    $('search').value='';
    filter='all';
    choose($('filters').firstElementChild);
  }
  drawer(false);
  requested=id;
  writeSetting('sessionStorage','agentOne.last.'+Team.mode,id);
  etag='';
  setFollow(true);
  pause(false);
}
$('list').onclick=event=>{
  const more=event.target.closest('button[data-session]');
  if(more)return Room.manage(more);
  const button=event.target.closest('button[data-id]');
  if(button){if(Room.batchMode())Room.toggleBatch(button.dataset.id);else selectTask(button.dataset.id);}
};
$('latest').onclick=()=>selectTask('');
$('filters').onclick=event=>{
  const button=event.target.closest('button[data-filter]');
  if(!button)return;
  filter=button.dataset.filter;
  choose(button);
  if(data)showList();
};
$('search').oninput=Room.search;
$('scope').onclick=event=>{
  const button=event.target.closest('button');
  if(!button)return;
  choose(button);
  allRounds=button===$('scope').lastElementChild;
  if(data?.rounds.length){viewKey='';renderFeed();stickToLatest();}
};
for(const name of ['chat','events'])$(name).onclick=()=>{
  if(tab===name)return;
  tab=name;
  $('scope').hidden=tab!=='events';
  choose($(name));
  if(data?.rounds.length){renderFeed();showComposer(data.rounds.at(-1));tick();}
};
document.addEventListener('keydown',event=>{
  if(document.querySelector('dialog[open]'))return;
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
    else if(document.body.classList.contains('rail-collapsed'))$('menu').click();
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
let effectsEnabled=readSetting('localStorage','bridges.effects')!=='off';
function setEffects(on){
  effectsEnabled=on;
  pressed($('effects'),on);
  $('effects').title='界面动效：'+(on?'开启':'关闭');
  document.body.classList.toggle('effects-off',!on);
}
setEffects(effectsEnabled);
$('effects').onclick=()=>{
  setEffects(!effectsEnabled);
  writeSetting('localStorage','bridges.effects',effectsEnabled?'on':'off');
  toast(effectsEnabled?'界面动效已开启':'界面动效已关闭');
};
Team.setup();
poll();
