'use strict';

const Lab=(()=>{
  const presets=[
    ['文献证据核查','@互审 请核对下列主张对应的原文、页码、样本和限制。没有原文的标为待核实，不要补造引文。\n主张与文献：'],
    ['实验可复现性','@全部 分别检查数据划分、预处理、随机种子、基线、环境依赖和复现实验所需命令。列出缺失项和最小验证步骤。'],
    ['统计方法复核','@互审 请独立复核研究设计、独立性、效应量、置信区间、多重比较及稳健性，指出最可能改变结论的假设。'],
    ['论文返修','@全部 逐条对照审稿意见与最新修订，给出所在章节、修改证据、遗漏和建议回复。']
  ];
  const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MiB':n>=1024?(n/1024).toFixed(1)+' KiB':n+' B';
  let round,rounds,experimentId,version=0;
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
  function box(title,text,formatted=false){
    const card=el('section','labCard');
    card.append(el('strong','',title));
    if(text){
      if(formatted){const content=el('div','markdown labRich');rich(content,String(text));card.append(content);}
      else card.append(el('p','',text));
    }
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
    if($('lab').open){if(!allowClose())return;$('lab').close();}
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
    if(!previous){box('暂无轮次对比','至少完成第二轮后即可比较要求、执行结果与复核意见。当前轮的完整记录在「实验复现」中查看。').classList.add('labEmpty');body().append(button('查看实验复现',()=>show('experiment')));return;}
    if(round.review==='branch'){info('本分支为只读讨论，原任务的验收记录保留在来源会话中。');return;}
    const requests=[previous?.feedback,...(previous?.messages||[]).filter(m=>m.kind==='user'||m.kind==='steer').map(m=>m.body)].filter(Boolean);
    if(previous)box('上一轮要求',requests.join('\n')||previous.proposal?.evidence||previous.criteria||previous.assignment);
    box('本轮要求',[round.assignment,...round.messages.filter(m=>m.kind==='steer'||m.kind==='user').map(m=>m.body)].filter(Boolean).join('\n'));
    box('本轮验收标准',round.criteria||'未单独设置验收标准',true);
    const changes=round.versions?.files||[];
    const list=changes.map(f=>(!f.before?'新增':!f.after?'删除':'修改')+' · '+f.path);
    for(const f of round.outputs)list.push('成果 · '+f.path);
    box('本轮变更与成果',list.join('\n')||'没有记录到文件变更或成果。');
    const cols=el('div','labCols');
    for(const [name,r] of [['上轮结果',previous],['本轮结果',round]]){
      if(!r)continue;
      const output=runSummary(r.result||'');
      const card=box(name,output.text||r.error||(output.count?'':'暂无执行结果'),true);
      card.classList.add('labResult');
      if(output.count)card.append(reportLink(r.id,output.count));
      cols.append(card);
    }
    body().append(cols);
    box('复核依据',round.proposal?.evidence||round.evidence||'尚无独立复核记录',true).classList.add('labReview');
    const gaps=[];
    if(!round.criteria)gaps.push('缺少明确验收标准');
    if(!round.proposal?.evidence&&!round.evidence)gaps.push('缺少独立复核依据');
    if(round.truncated||round.versions?.partial)gaps.push('结果或版本记录不完整');
    if(round.proposal?.kind==='blocked'||round.error)gaps.push('存在阻碍，请先处理反馈');
    if(round.consults.some(c=>c.stage==='failed'))gaps.push('有讨论未完成');
    if(round.review!=='accept')gaps.push('本轮尚未通过人工验收');
    box('仍需核对',gaps.join('\n')||'已有验收记录。具体实验数据及结论仍以原始材料为准。').classList.add('labPending');
    if(changes.length)body().append(button('比较文件版本',()=>{if(allowClose()){$('lab').close();$('versionsBtn').click();}}));
  }
  function memory({notes}){
    info('仅在这个项目目录共享。保存后用于后续执行、只读讨论和自动复核。请只记录已授权的内容，注明证据和适用范围。清空并保存可移除后续引用。');
    const text=field('长期记忆',notes?.body,8000);
    text.placeholder='研究问题、数据版本、排除标准、已确认的结论与依据…';
    const edit=track('memory',[text],notes?.revision);
    body().append(button('保存项目记忆',async()=>{
      const seq=version;
      const snapshot=text.value;
      const saved=await post('notes',{body:snapshot,revision:edit.revision});
      if(seq!==version)return;
      note(edit.saved(saved.revision,[snapshot])?'已保存。不会改写已发送的历史消息。':'还有新的修改未保存');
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
  const runLabels={environment:'实验环境与依赖',command:'复现命令',parameters:'参数与配置',seed:'随机种子',data:'数据版本与划分',checkpoint:'已完成阶段 / 检查点'};
  // Unsaved edits stay in this dialog only. Keep their original revision
  // so a reload of the form cannot silently overwrite another window's edits.
  const pending=new Map();
  function track(key,fields,revision){
    const draft=pending.get(key);
    if(draft)revision=draft.revision;
    let original=fields.map(f=>f.value);
    const update=()=>{
      const values=fields.map(f=>f.value);
      if(values.every((v,i)=>v===original[i]))pending.delete(key);
      else pending.set(key,{values,revision});
    };
    fields.forEach((field,i)=>{
      if(draft)field.value=draft.values[i];
      field.addEventListener('input',update);
    });
    if(draft)note('已恢复未保存的内容');
    return {
      get revision(){return revision;},
      saved(next,values){
        revision=next;
        original=values;
        update();
        return !pending.has(key);
      }
    };
  }
  function allowClose(){
    return !pending.size||confirm('还有未保存的内容。确定放弃并关闭科研工具？');
  }

  function content(row){
    if(row.role==='worker'&&['执行结果','最后输出','进度'].includes(row.label))return runSummary(row.text);
    return {text:row.text};
  }
  function runSummary(text){
    let count=0;
    if(text.includes('BRIDGE_RUN:')){
      text=text.replace(/^BRIDGE_RUN:[ \t]*(\{[^\r\n]+\})[ \t]*$/gm,(line,json)=>{
        try{
          const run=JSON.parse(json);
          if(!Object.keys(runLabels).some(k=>run[k]!=null&&(typeof run[k]!=='string'||run[k].trim())))return line;
          count++;return '';
        }catch{return line;}
      }).trim();
    }
    return {text,count};
  }
  function reportLink(id,count){
    return button('实验记录 · '+count+' 组  ↗',()=>$('lab').open?show('experiment',id):open('experiment',id),'runLink');
  }
  function facts(title,rows){
    const card=box(title),list=el('dl','labFacts');
    for(const [name,value] of rows){
      list.append(el('dt','',name),el('dd',value==null?'missing':'',value??'未记录'));
    }
    card.append(list);
    return card;
  }

  function formatParameters(value){
    if(!value?.startsWith('{'))return value;
    try{
      const entries=Object.entries(JSON.parse(value));
      return entries.map(([k,v])=>k+' = '+JSON.stringify(v)).join('\n')||value;
    }catch{return value;}
  }
  const formatTime=t=>t?new Date(t).toLocaleString():'未记录';
  function download(data,name,type){
    Room.download(new Blob([data],{type:type+';charset=utf-8'}),name);
  }
  async function recordView(id,seq){
    const record=await post('experiment',{},id);
    if(seq!==version)return;
    const r=rounds.find(item=>item.id===id);
    const choose=el('select');
    choose.setAttribute('aria-label','实验轮次');
    rounds.forEach((turn,index)=>choose.add(new Option('第 '+(index+1)+' 轮 · '+formatTime(turn.created)+' · '+status(turn),turn.id)));
    choose.value=id;
    choose.onchange=()=>show('experiment',choose.value);
    body().append(choose);
    const host=record.host;
    const system=host?[host.platform,host.release,host.arch,'Node '+host.node].join(' · '):'旧任务未记录';
    const agent=record.worker==='antigravity'?'Antigravity':'Codex';
    facts('系统记录 · '+agent,[
      ['执行模型',modelDescription(record)],['思考强度',record.effort],['访问权限',Team.accessLabel(record.mode)],
      ['桥接主机',system],['Git 提交',host?.commit],
      ['开始时间',record.started&&formatTime(record.started)],['结束时间',record.finished&&formatTime(record.finished)]
    ]);
    if(host?.manifests)box('启动时依赖清单 · SHA-256',Object.entries(host.manifests).map(([file,hash])=>file+' · '+hash).join('\n'));
    info('系统信息属于桥接主机。实验解释器、库版本和参数以实际运行记录为准。');
    for(const [i,report] of record.reports.entries()){
      const card=facts('实验 '+(i+1)+' · 助手报告',Object.entries(runLabels).map(([k,label])=>
        [label,k==='parameters'?formatParameters(report[k]):report[k]]));
      card.firstElementChild.append(el('span','labTag','未独立核验'));
    }
    if(!record.reports.length)info('没有结构化实验报告，可在下方补录。');
    const sources=[...record.inputs,...record.shared];
    const fileList=items=>items.map(f=>f.path+' · '+(f.sha256||'未记录哈希')).join('\n');
    if(sources.length)box('输入与共享附件 · SHA-256',fileList(sources));
    if(record.outputs.length)box('成果 · SHA-256',fileList(record.outputs));
    if(record.versions?.files?.length)box('项目文件变更',record.versions.files.map(f=>f.path+' · '+(f.after||'已移除')).join('\n'));
    if(record.versions?.partial)info('文件版本只记录了部分内容。');
    if(record.events.length)box('最近执行事件 · 最多 50 条',record.events.map(e=>[formatTime(e.at),e.label||e.type,e.status,e.exitCode!=null?'退出码 '+e.exitCode:''].join(' ')).join('\n'));
    if(record.error)box('中断原因',record.error);
    const details=el('details','labCard'),summary=el('summary','','手动补录 · 本轮');
    details.append(summary);body().append(details);
    details.open=!!record.notes.revision||!record.reports.length;
    info('请勿填入密钥或身份凭据。补录与原始报告分开保存，续作时会作为参考提供给执行方。');
    const controls={};
    for(const [key,label] of Object.entries(runLabels)){
      const item=field(label,record.notes[key],2000);
      item.rows=2;item.placeholder='未记录';
      details.append(item.parentElement);controls[key]=item;
    }
    const edit=track(id,Object.values(controls),record.notes.revision);
    if(pending.has(id))details.open=true;
    const values=()=>Object.fromEntries(Object.entries(controls).map(([key,v])=>[key,v.value]));
    details.append(button('保存本轮补录',async()=>{
      const snapshot=values();
      record.notes=await post('annotate',{revision:edit.revision,values:snapshot},id);
      if(seq!==version)return;
      note(edit.saved(record.notes.revision,Object.values(snapshot))?'已保存到本轮记录':'还有新的修改未保存');
    },'primary'));
    body().append(button('导出复现记录 · JSON',()=>{
      if(Object.keys(controls).some(k=>controls[k].value.trim()!==(record.notes[k]||'')))throw Error('请先保存本轮补录');
      download(JSON.stringify(record,null,2),'experiment-'+r.id+'.json','application/json');
    }));
  }

  async function minuteView(seq){
    const result=await post('minutes');
    if(seq!==version)return;
    info('共 '+result.rounds+' 轮 · 本机按关键词摘录共享发言，不调用模型。未纳入定向讨论。议题和建议可能已经解决，请对照原文核实。');
    const lines=['# 讨论纪要',result.subject||'',result.conversation,'本地摘录，助手意见不代表用户决定。'];
    for(const [key,label] of Object.entries({decisions:'用户已确认',agreement:'共识线索',issues:'分歧与风险',next:'用户要求与后续建议',findings:'主要发言摘录'})){
      const items=result[key].map(m=>'['+m.ref+'] '+m.text);
      const section=items.join('\n\n')||'未提取到相关记录';
      box(label,section);
      lines.push('## '+label,section);
    }
    body().append(button('导出讨论纪要 · Markdown',()=>download(lines.join('\n\n'),'minutes-'+result.conversation+'.md','text/markdown'),'primary'));
  }

  async function resumeView(seq){
    const task=round;
    if(!['failed','interrupted'].includes(task.status)){
      const card=box('当前没有需要续作的任务','任务失败或中断后，将在这里展示检查点、已完成进度及继续执行选项。当前任务无需续作。');
      card.classList.add('labEmpty');
      return;
    }
    const record=await post('experiment',{},task.id);
    if(seq!==version)return;
    const agent=task.worker==='codex'?'Codex':'Antigravity';
    const access=task.teamKind?Team.room().team_mode:task.mode;
    const levels=['read-only','workspace-write','full-access'];
    const modeForResume=levels[Math.min(levels.indexOf(task.mode),levels.indexOf(access))];
    const permission=Team.accessLabel(modeForResume);
    const same=task.hasThread&&modeForResume===task.mode;
    box(agent+' · '+permission,task.error||'本轮已中断');
    box('最近进度',record.last||'没有保存到输出，请先核实当前文件。');
    const checkpoint=record.notes.checkpoint||record.reports.at(-1)?.checkpoint;
    if(checkpoint)box('已报告的检查点',checkpoint);
    const changes=record.versions?.files?.map(f=>f.path)||[];
    if(changes.length)box('已记录的文件变更',changes.join('\n'));
    info('续作将使用模型额度。执行方会核对现有文件后再继续。无法恢复进程内存，训练进度取决于实验程序自己保存的检查点。未完成的外部操作请先人工确认。');
    const mode=el('select');
    mode.setAttribute('aria-label','续作方式');
    mode.add(new Option(same?'沿用原生会话':'在当前记录中新建执行会话','same'));
    if(same)mode.add(new Option(task.teamKind?'保留本条记录 · 新建执行会话':'原生会话不可用 · 新建关联会话','fresh'));
    body().append(mode);
    const text=field('续作要求','先检查已完成的工作和可用检查点，避免重复执行，再继续剩余任务。',4000);
    const messageId=crypto.randomUUID();
    body().append(button('确认续作',async()=>{
      if(pending.size)throw Error('请先保存项目记忆和实验补录，再继续任务。');
      const fresh=mode.value==='fresh';
      if(!text.value.trim())throw Error('请填写续作要求');
      if(!confirm('确认让 '+agent+' 按「'+permission+'」权限继续？将重新调用模型，不会自动验收。'))return;
      const next=await Room.post('resume',{text:text.value.trim(),fresh,messageId,expectedTeam:task.teamKind?Team.room():undefined},task.id);
      if(seq===version){$('lab').close();selectTask(next.taskId);toast('已发起续作');}
    },'primary'));
  }
  async function show(tab,id=experimentId){
    const seq=++version;
    note('');body().replaceChildren();$('labPane').scrollTop=0;
    for(const b of $('labNav').children)b.setAttribute('aria-pressed',String(b.dataset.view===tab));
    if(tab==='compare')return compare();
    if(tab==='storage')return storage(seq);
    try{
      if(tab==='experiment'){
        experimentId=id;
        return await recordView(id,seq);
      }
      if(tab==='minutes')return await minuteView(seq);
      if(tab==='resume')return await resumeView(seq);
      const config=await post('open');
      if(seq===version)({templates,schedule,memory})[tab](config);
    }catch(e){if(seq===version)note(e.message);}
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
    }catch(e){if(seq===version)note(e.message);}
  }
  function open(tab,id){
    pending.clear();
    rounds=data?.rounds||[];round=rounds.at(-1);
    const storage=tab==='storage';
    if(!storage&&!round)return;
    if(!storage)requested=round.id;
    experimentId=id||round?.id;
    setText($('labTitle'),storage?'存储管理':'科研工具');
    setText($('labPath'),storage?'本机文件占用':$('path').textContent);
    $('labNav').hidden=storage;
    for(const icon of $('lab').querySelectorAll('[data-lab-icon]'))icon.toggleAttribute('hidden',icon.dataset.labIcon!==(storage?'storage':'research'));
    $('lab').querySelector('[data-close]').setAttribute('aria-label',storage?'关闭存储管理':'关闭科研工具');
    $('labPath').title=$('labPath').textContent;
    $('lab').showModal();show(tab,id);
  }
  document.addEventListener('DOMContentLoaded',()=>{
    $('lab').addEventListener('cancel',e=>{if(!allowClose())e.preventDefault();});
    $('lab').addEventListener('close',()=>{version++;pending.clear();});
    $('lab').querySelector('[data-close]').onclick=()=>{if(allowClose())$('lab').close();};
    $('labBtn').onclick=()=>open((data?.rounds.length||0)>1?'compare':'experiment');
    $('resumeBtn').onclick=()=>open('resume');
    $('storageBtn').onclick=()=>open('storage');
    for(const b of $('labNav').children)b.onclick=()=>show(b.dataset.view);
  });
  return {actions,content,reportLink};
})();
