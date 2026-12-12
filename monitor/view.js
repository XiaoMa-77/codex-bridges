'use strict';
const $ = id => document.getElementById(id);
const token = location.hash.slice(1) || sessionStorage.getItem('session');
if (location.hash) {
  sessionStorage.setItem('session', token);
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
let unread=0, logKey='', lastCount=0;
let data, requested='', tab='chat', follow=true, paused=false, timer, etag='', fetching=false;
function showList(){
  const key=$('search').value.toLowerCase().trim();
  const byThread=new Map();
  for(const t of data.tasks){
    if(!byThread.has(t.conversation)) byThread.set(t.conversation, {...t,first:t.preview});
    else byThread.get(t.conversation).first=t.preview;
  }
  const list=Array.from(byThread.values()).filter(t=>(t.project+' '+t.first+' '+t.preview).toLowerCase().includes(key));
  $('count').textContent=list.length;
  const scroll=$('list').scrollTop;
  const buttons=list.map(t=>{
    const b=el('button',data.rounds.some(r=>r.id===t.id)?'selected':'');
    const row=el('div','row '+style(t));
    row.append(el('b','',project(t.project)),el('small','',status(t)));
    const label=el('p','',t.first || date(t.created));
    b.title=t.project+'\n'+t.first;
    b.append(row,label);
    b.onclick=()=>{document.body.classList.remove('open'); select(t.id);};
    return b;
  });
  $('list').replaceChildren(...(buttons.length?buttons:[el('p','','没有匹配的会话')]));
  $('list').scrollTop=scroll;
  $('latest').classList.toggle('active',!requested);
}
function entry(who,tag,text,at){
  const kind=who==='Codex'?'worker':who==='Antigravity'?'lead':'system';
  const wrap=el('div','entry '+kind);
  const header=el('div','who');
  header.append(el('b','',who),el('small','',tag),el('span','stamp',clock(at)));
  const content=el('div','body',text);
  if(text.length>520 || text.split('\n').length>12){
    content.classList.add('folded');
    const toggle=el('button','expand','展开全文');
    toggle.onclick=()=>{
      const before=content.getBoundingClientRect().top;
      const folded=content.classList.toggle('folded');
      toggle.textContent=folded?'展开全文':'收起';
      setFollow(false);
      if(folded && before<0) wrap.scrollIntoView({block:'nearest'});
    };
    wrap.append(el('span','avatar',kind==='worker'?'C':kind==='lead'?'A':'·'),header,content,toggle);
  } else {
    wrap.append(el('span','avatar',kind==='worker'?'C':kind==='lead'?'A':'·'),header,content);
  }
  return wrap;
}
function renderFeed(){
  const feed=$('feed'),top=feed.scrollTop;
  const nodes=[];
  const key=tab+':'+data.rounds[0].id;
  if(logKey!==key){
    logKey=key;
    lastCount=0;
    feed.replaceChildren();
    setFollow(true);
  }
  data.rounds.forEach((r,i)=>{
    nodes.push(el('div','round',date(r.created)+'　 第 '+(i+1)+' 轮'+(r.parent?' · 返工':'')));
    if(tab==='events'){
      for(const a of r.activity){
        const label=a.type==='fileChange'?'文件变更':'执行命令';
        const summary=(a.paths || a.actions || []).filter(k=>k!=='unknown').join('\n');
        const text=({completed:'完成',inProgress:'进行中',failed:'失败',declined:'已拒绝'}[a.status]||a.status||'已记录')
          +(a.exitCode!=null?' · 退出码 '+a.exitCode:'')+(summary?'\n'+summary:'');
        nodes.push(entry('Codex',label,text,a.at));
      }
      if(!r.activity.length) nodes.push(el('p','body','本轮暂无命令或文件变更记录。'));
      return;
    }
    if(!r.parent) nodes.push(entry('Antigravity',r.summaryOnly?'派单摘要':'派单',(r.assignment||'未保存指令')+(r.summaryOnly && r.assignment?.length===160?'…':''),r.created));
    else nodes.push(entry('桥接','返工','沿用上一轮的项目、权限和验收条件。',r.created));
    for(const m of r.messages) nodes.push(m.kind==='steer'?entry('Antigravity','补充指令',m.body,m.at):entry('Codex','进度',m.body,m.at));
    const previous=r.messages.filter(m=>m.kind==='progress').at(-1)?.body;
    if(r.status==='running' && r.live && r.live!==previous) nodes.push(entry('Codex','实时输出',r.live,null));
    if(r.result && r.result!==previous) nodes.push(entry('Codex',r.status==='completed'?'执行结果':'最后输出',r.result+(r.truncated?'\n[输出已截断]':''),r.finished));
    if(r.error || r.status==='interrupted') nodes.push(entry('桥接',status(r),r.error||'任务已停止，已写入的文件会保留。',r.finished));
    if(r.evidence) nodes.push(entry('Antigravity',status(r),r.evidence+(r.feedback?'\n\n修改要求\n'+r.feedback:''),r.reviewed));
    if(r.status==='running' && !r.live && !r.messages.length) nodes.push(el('p','body','正在等待 Codex 返回进度…'));
    if(r.review==='pending') nodes.push(el('p','body','Codex 已返回结果，等待 Antigravity 独立验收。'));
  });
  // Keep settled bubbles in place, including text selection and expanded messages.
  // Only the newest partial reply changes while its text is streaming.
  let changed=false;
  for(let i=0;i<nodes.length;i++){
    const old=feed.children[i], next=nodes[i];
    if(!old){feed.append(next);changed=true;continue;}
    if(old.className===next.className && old.textContent===next.textContent) continue;
    const body=old.querySelector('.body');
    if(body && old.className===next.className &&
        old.querySelector('.who').textContent===next.querySelector('.who').textContent){
      if(body.textContent===next.querySelector('.body').textContent) continue;
      body.textContent=next.querySelector('.body').textContent;
    }else old.replaceWith(next);
    changed=true;
  }
  while(feed.children.length>nodes.length){feed.lastChild.remove();changed=true;}
  const count=nodes.filter(n=>n.classList.contains('entry')).length;
  if(!follow && count>lastCount){
    unread+=count-lastCount;
    $('follow').textContent='↓ '+unread+' 条新消息';
  }
  lastCount=count;
  if(changed) feed.scrollTop=follow?feed.scrollHeight:top;
}
function stats(name,value){
  const row=el('div','stats');
  row.append(el('span','',name),el('strong','',value));
  return row;
}
function draw(){
  const r=data.rounds.at(-1);
  $('empty').hidden=!!r;
  $('workspace').hidden=!r;
  showList();
  if(!r) return;
  const t=data.tasks.find(v=>v.id===data.selected);
  $('title').textContent=project(t.project);
  $('path').textContent=$('path').title=t.project;
  $('native').hidden=!r.thread;
  if(r.thread) $('native').href='codex://threads/'+r.thread;
  const hdr=el('div','stats');
  hdr.append(el('span','badge '+style(r),status(r)),el('span','num'));
  $('state').replaceChildren(hdr);
  const current = r.reviewed?4:r.status==='completed'?3:r.status==='running'?(r.started?2:1):0;
  ['Antigravity 派单','Codex 启动','执行与反馈','独立验收'].forEach((name,i)=>{
    $('state').append(el('div','step '+(i<current?'done':i===current && current?'current':''),name));
  });
  $('criteria').replaceChildren(el('h3','','验收条件'),el('p','',r.criteria || '这轮任务没有单独记录验收条件。'));
  $('metadata').replaceChildren(el('h3','','本轮信息'),stats('模型',r.model||'等待启动'),
    stats('权限',r.mode==='read-only'?'只读':'工作区可写'),stats('轮次',data.rounds.length),
    stats('执行事件',r.activity.length+' 条'),stats('开始时间',clock(r.created)));
  renderFeed();
  tick();
}
function tick(){
  const r=data?.rounds.at(-1);
  if(!r) return;
  const seconds=Math.max(0,Math.floor(((r.finished||Date.now())-r.created)/1000));
  $('state').querySelector('.num').textContent=Math.floor(seconds/60)+' 分 '+seconds%60+' 秒';
  if(r.status==='running' && Date.now()-r.updated>90000 && !paused){
    $('notice').hidden=false;
    $('notice').textContent='执行器长时间没有心跳，请通过 Antigravity 查询任务状态。';
  }
}
function select(id){
  if(!id){$('search').value='';}
  requested=id;
  etag='';
  setFollow(true);
  paused=false;
  $('pause').textContent='暂停刷新';
  poll();
}
function setFollow(on){
  follow=on;
  if(on) unread=0;
  $('follow').classList.toggle('active',on);
  $('follow').textContent=on?'↓ 跟随更新':unread?'↓ '+unread+' 条新消息':'↓ 回到最新';
}
async function poll(){
  clearTimeout(timer);
  if(fetching || paused) return;
  const target=requested;
  fetching=true;
  try {
    const res=await fetch('/api?task='+encodeURIComponent(target),{
      headers:{Authorization:'Bearer '+token,...(etag?{'If-None-Match':etag}:{})},signal:AbortSignal.timeout(5000)});
    if(res.status!==304 && !res.ok) throw new Error(res.status===401?'请从本机启动器重新打开监看页。':'暂时无法读取数据，正在重试。');
    if(target!==requested || paused) return;
    $('notice').hidden=true;
    if(res.status!==304){
      const incoming=await res.json();
      if(target!==requested || paused) return;
      data=incoming;
      draw();
      etag=res.headers.get('ETag');
    }
    $('sync').className='online';
    $('sync').textContent='已连接';
    $('time').textContent=clock(Date.now());
    tick();
  } catch(error) {
    $('sync').className='';
    $('sync').textContent='连接中断';
    $('notice').hidden=false;
    $('notice').textContent=error.message.includes('请从')?error.message:'监看服务未连接，正在重试。若长时间未恢复，请重新打开启动器。';
  } finally {
    fetching=false;
    if(!paused) timer=setTimeout(poll,target!==requested?0:1000);
  }
}
$('search').oninput=()=>{if(data)showList();};
$('menu').onclick=()=>document.body.classList.toggle('open');
$('latest').onclick=()=>{document.body.classList.remove('open');select('');};
$('pause').onclick=()=>{
  paused=!paused;
  $('pause').textContent=paused?'恢复刷新':'暂停刷新';
  if(paused){$('sync').textContent='已暂停';$('sync').className='';}else poll();
};
$('follow').onclick=()=>{setFollow(!follow);if(follow)$('feed').scrollTop=$('feed').scrollHeight;};
$('feed').addEventListener('scroll',()=>{
  const feed=$('feed');
  if(feed.scrollHeight-feed.scrollTop-feed.clientHeight>35 && follow) setFollow(false);
});
$('feed').addEventListener('wheel',e=>{
  const feed=$('feed');
  if(e.deltaY<0 && feed.scrollHeight>feed.clientHeight)setFollow(false);
  if(e.deltaY>0 && feed.scrollHeight-feed.scrollTop-feed.clientHeight<=35)setFollow(true);
});
for(const name of ['chat','events']) $(name).onclick=()=>{
  tab=name;
  for(const k of ['chat','events']) $(k).classList.toggle('chosen',tab===k);
  setFollow(true);
  renderFeed();
};
setFollow(true);
poll();
