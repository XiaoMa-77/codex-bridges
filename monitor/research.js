'use strict';

const Lab=(()=>{
  const presets=[
    ['文献证据核查','@互审 请核对下列主张对应的原文、页码、样本和限制。没有原文的标为待核实，不要补造引文。\n主张与文献：'],
    ['实验可复现性','@全部 分别检查数据划分、预处理、随机种子、基线、环境依赖和复现实验所需命令。列出缺失项和最小验证步骤。'],
    ['统计方法复核','@互审 请独立复核研究设计、独立性、效应量、置信区间、多重比较及稳健性，指出最可能改变结论的假设。'],
    ['论文返修','@全部 逐条对照审稿意见与最新修订，给出所在章节、修改证据、遗漏和建议回复。']
  ];
  const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MiB':n>=1024?(n/1024).toFixed(1)+' KiB':n+' B';
  let round,rounds,version=0;
  const post=(op,values={},id=round.id)=>Room.post('research',{op,...values},id);
  const body=()=>$('labBody');
  const note=text=>setText($('labStatus'),text);
  const info=text=>body().append(el('p','',text));
  function button(text,run,cls=''){
    const b=el('button',cls,text);
    b.type='button';
    b.onclick=async()=>{
      if(b.disabled)return;
      b.disabled=true;
      try{await run();}
      catch(e){if($('lab').open)note(e.message);else toast(e.message);}
      finally{b.disabled=false;}
    };
    return b;
  }
  function box(title,text){
    const card=el('section','labCard');
    card.append(el('strong','',title));
    if(text)card.append(el('p','',text));
    body().append(card);
    return card;
  }
  function field(name,value='',max=12000){
    const label=el('label','labField',name),item=el(max<=80?'input':'textarea');
    item.maxLength=max;item.value=value;
    label.append(item);body().append(label);
    return item;
  }
  function draft(text,id){
    if(id!==data?.rounds.at(-1)?.id||editing!==id||posting||$('composer').hidden)throw Error('请先打开可以发言的会话');
    const next=input.value?input.value+'\n\n'+text:text;
    if(next.length>input.maxLength)throw Error('草稿过长，请先精简');
    if($('lab').open)$('lab').close();
    input.value=next;
    input.dispatchEvent(new Event('input'));
    input.focus();
  }
  function actions(head,row){
    head.querySelector('.msgTools')?.remove();
    if(!row.raw||row.label==='实时输出')return;
    const tools=el('span','msgTools');
    tools.append(button('引用',()=>{
      const quote=row.raw.length>1600?row.raw.slice(0,1600)+'…（节选）':row.raw;
      draft('> '+row.who+' · '+row.label+'\n> '+quote.replaceAll('\n','\n> ')+'\n\n',data.rounds.at(-1).id);
    }));
    if(row.point)tools.append(button('分支',async()=>{
      if(!confirm('从这条消息创建只读讨论分支？仅复制截至这里的共享文字，不复制附件、定向讨论或后续消息。'))return;
      const next=await post('branch',{point:row.point},row.roundId);
      $('collection').value='all';$('search').value='';
      filter='all';choose($('filters').firstElementChild);
      selectTask(next.taskId);toast('已创建独立讨论分支');
    }));
    head.insertBefore(tools,head.lastChild);
  }

  function compare(){
    const previous=rounds.at(-2);
    info('第 '+rounds.length+' 轮 · '+status(round)+'。依据已保存记录整理，结论由你确认。');
    if(round.review==='branch'){info('本分支为只读讨论，原任务的验收记录保留在来源会话中。');return;}
    const requests=[previous?.feedback,...(previous?.messages||[]).filter(m=>m.kind==='user'||m.kind==='steer').map(m=>m.body)].filter(Boolean);
    if(previous)box('上一轮要求',requests.join('\n')||previous.proposal?.evidence||previous.criteria||previous.assignment);
    box('本轮要求',[round.assignment,...round.messages.filter(m=>m.kind==='steer'||m.kind==='user').map(m=>m.body)].filter(Boolean).join('\n'));
    box('本轮验收标准',round.criteria||'未单独设置验收标准');
    const changes=round.versions?.files||[];
    const list=changes.map(f=>(!f.before?'新增':!f.after?'删除':'修改')+' · '+f.path);
    for(const f of round.outputs)list.push('成果 · '+f.path);
    box('本轮变更与成果',list.join('\n')||'没有记录到文件变更或成果。');
    const cols=el('div','labCols');
    for(const [name,r] of [['上轮结果',previous],['本轮结果',round]]){
      if(!r)continue;
      cols.append(box(name,r.result||r.error||'暂无执行结果'));
    }
    body().append(cols);
    box('复核依据',round.proposal?.evidence||round.evidence||'尚无独立复核记录');
    const gaps=[];
    if(!round.criteria)gaps.push('缺少明确验收标准');
    if(!round.proposal?.evidence&&!round.evidence)gaps.push('缺少独立复核依据');
    if(round.truncated||round.versions?.partial)gaps.push('结果或版本记录不完整');
    if(round.proposal?.kind==='blocked'||round.error)gaps.push('存在阻碍，请先处理反馈');
    if(round.consults.some(c=>c.stage==='failed'))gaps.push('有讨论未完成');
    if(round.review!=='accept')gaps.push('本轮尚未通过人工验收');
    box('仍需核对',gaps.join('\n')||'已有验收记录。具体实验数据及结论仍以原始材料为准。');
    if(changes.length)body().append(button('比较文件版本',()=>{$('lab').close();$('versionsBtn').click();}));
  }
  function memory({notes}){
    info('仅在这个项目目录共享。保存后用于后续执行、只读讨论和自动复核。请只记录已授权的内容，注明证据和适用范围。清空并保存可移除后续引用。');
    const text=field('长期记忆',notes?.body,8000);
    text.placeholder='研究问题、数据版本、排除标准、已确认的结论与依据…';
    let revision=notes?.revision;
    body().append(button('保存项目记忆',async()=>{
      const saved=await post('notes',{body:text.value,revision});
      revision=saved.revision;
      note('已保存。不会改写已发送的历史消息。');
    },'primary'));
  }
  function templates({templates}){
    info('选择后填入草稿，可编辑再发送。@互审 将进行 4 次只读调用。');
    for(const [name,text,custom] of [...presets,...templates.map(t=>[t.name,t.body,true])]){
      const card=box(name,text);
      card.append(button('填入草稿',()=>{
        if(input.value.trim())throw Error('请先保留或清空现有草稿，再使用模板。');
        draft(text,round.id);
      }));
      if(custom)card.append(button('移除',async()=>{
        if(!confirm('移除项目模板“'+name+'”？'))return;
        await post('template',{name,remove:true});await show('templates');
      }));
    }
    const title=field('新模板名称','',40),text=field('提示词（可含 @ 对象）',input.value);
    body().append(button('保存为项目模板',async()=>{
      await post('template',{name:title.value,body:text.value});await show('templates');
    },'primary'));
  }
  function schedule({schedules}){
    info('仅在本机监看服务运行时触发。计划跟随当前会话最新一轮，只读回答会消耗模型额度。暂停、归档、项目忙或达到预算时等待，错过多次只补一次。');
    const periods={once:'单次',daily:'每天',weekly:'每周'},who={codex:'Codex',antigravity:'Antigravity',all:'双方分别回答'};
    for(const s of schedules){
      const stage=({queued:'排队中',working:'进行中',done:'已回复',failed:'讨论失败'})[s.stage];
      const card=box((s.enabled?periods[s.frequency]:'已停用')+' · '+who[s.recipient],new Date(s.due).toLocaleString()+(stage?' · 上次'+stage:'')+'\n'+s.question);
      card.append(button(s.enabled?'取消计划':'移除记录',async()=>{
        await post('cancelSchedule',{id:s.id});await show('schedule');
      }));
    }
    const selects=el('div','labCols');
    function select(name,options){
      const control=el('select');
      control.setAttribute('aria-label',name);
      for(const [key,text] of Object.entries(options))control.add(new Option(text,key));
      selects.append(control);return control;
    }
    const recipient=select('定时接收方',who),frequency=select('执行频率',periods);
    body().append(selects);
    const due=field('首次执行时间（本机时间）','',40);
    due.type='datetime-local';
    const task=field('检查内容');
    task.placeholder='检查本周新增实验输出，列出缺失数据和复现风险。';
    body().append(button('启用只读计划',async()=>{
      if(!due.value||!task.value.trim())throw Error('请先选择时间并填写检查内容');
      if(!confirm(periods[frequency.value]+'调用 '+who[recipient.value]+'，首次时间 '+due.value.replace('T',' ')+'。确认启用并使用模型额度？'))return;
      await post('schedule',{recipient:recipient.value,frequency:frequency.value,due:new Date(due.value).getTime(),body:task.value});
      await show('schedule');
    },'primary'));
  }
  async function show(tab){
    const seq=++version;
    note('');body().replaceChildren();
    for(const b of $('labNav').children)b.setAttribute('aria-pressed',String(b.dataset.view===tab));
    if(tab==='compare')return compare();
    if(tab==='storage')return storage(seq);
    try{
      const config=await post('open');
      if(seq===version)({templates,schedule,memory})[tab](config);
    }catch(e){note(e.message);}
  }
  async function storage(seq){
    try{
      info('正在统计本机归档…');
      const res=await fetch('/storage',{headers:{Authorization:'Bearer '+token}});
      if(!res.ok)throw Error('统计失败，请刷新后重试。');
      const list=await res.json();
      if(seq!==version)return;
      const total=list.reduce((n,item)=>n+item.bytes,0);
      body().replaceChildren();
      info((list.some(g=>g.partial)?'部分统计 · ':'')+list.length+' 个会话 · '+size(total)+'。仅包含授权项目的桥接文件，不含数据库、原生对话、源码或独立备份。');
      const groups=new Map();
      for(const item of list){
        if(!groups.has(item.project))groups.set(item.project,[]);
        groups.get(item.project).push(item);
      }
      for(const [path,items] of groups){
        body().append(el('h3','',path+' · '+size(items.reduce((n,x)=>n+x.bytes,0))));
        for(const g of items){
          const card=box((g.trash?'回收站 · ':'')+(g.title||data?.tasks.find(t=>t.id===g.id)?.title||project(g.project))+' · '+size(g.bytes),
            g.files+' 个文件'+(g.partial?' · 统计不完整':'')+'\n'+Object.entries(g.categories).map(([k,n])=>({versions:'版本',inputs:'输入',shared:'讨论附件',outputs:'成果',other:'其他'})[k]+' '+size(n)).join('　'));
          card.append(button(g.trash?'打开回收站':'查看会话',()=>{
            $('lab').close();
            if(g.trash)$('openBin').click();else selectTask(g.id);
          }));
        }
      }
    }catch(e){note(e.message);}
  }
  function open(tab){
    rounds=data?.rounds||[];round=rounds.at(-1);
    const storage=tab==='storage';
    if(!storage&&!round)return;
    if(!storage)requested=round.id;
    setText($('labTitle'),storage?'存储管理':'科研工具');
    setText($('labPath'),storage?'本机文件占用':$('path').textContent);
    $('labNav').hidden=storage;
    $('lab').showModal();show(tab);
  }
  document.addEventListener('DOMContentLoaded',()=>{
    $('labBtn').onclick=()=>open('compare');
    $('storageBtn').onclick=()=>open('storage');
    for(const b of $('labNav').children)b.onclick=()=>show(b.dataset.view);
  });
  return {actions};
})();
