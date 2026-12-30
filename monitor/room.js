'use strict';

const Room=(()=>{
  const staged=new Map(), notices=new Map();
  const names={codex:'Codex',antigravity:'Antigravity',all:'全部','互审':'互审',team:'Team','讨论':'讨论','分工':'分工'};
  const modes={fast:'快速执行',plan:'先讨论后执行',independent:'双方独立分析',strict:'严格监督',discuss:'纯讨论'};
  const gates={authorize:'授权只读分析',planning:'正在讨论方案',plan:'方案排队中',approve:'确认方案并执行',review:'允许复核',retry:'重新分析',released:'等待执行'};
  const current=()=>data?.rounds?.at(-1);
  const room=()=>data?.tasks.find(t=>t.id===data.selected)?.room||{};
  const busy=r=>r.consults?.some(c=>['working','queued'].includes(c.stage));
  const hasFiles=id=>!!staged.get(id)?.length;
  let searchTimer,previous,dialogTask,versionRequest=0;
  function include(t,search){
    if(search)return !!t.match;
    switch($('collection').value){
      case 'all':return true;
      case 'archived':return t.room?.archived;
      case 'star':return t.room?.starred;
      case 'attention':return !!t.attention&&!t.room?.archived;
      case 'queue':return t.status==='running';
      default:return !t.room?.archived;
    }
  }
  function search(){
    clearTimeout(searchTimer);
    searchTimer=setTimeout(()=>{etag='';generation++;if(!paused)poll();else showList();},200);
  }
  async function post(action,body,id=current().id){
    const res=await fetch('/discussion',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({taskId:id,action,...body})});
    const value=await res.json();
    if(!res.ok)throw Error(value.error||'操作失败，请刷新后再试');
    return value;
  }
  async function configure(field,value){
    const r=current();
    if(!r||$('controls').open&&dialogTask!==r.id)return;
    try{
      await post('configure',{field,value,confirmFullAccess:field==='team_mode'&&value==='full-access',previous:field==='team_mode'?room().team_mode:undefined,sequence:r.messages.at(-1)?.seq??null});
      if(field==='archived')$('controls').close();
      selectTask(r.id);
      toast(field==='workflow'?'已设置下次派单的协作模式':'已更新');
    }catch(e){if(field==='team_mode')$('teamAccess').value=room().team_mode;toast(e.message);}
  }
  function message(m){
    const [kind,to,source]=m.kind.split(':');
    if(kind==='ask'){
      const target=m.body.startsWith('【双助手互审】')?'互审':m.body.startsWith('【并行分工】')?'分工':m.body.startsWith('【接力讨论】')?'讨论':names[to];
      return {who:'我',label:'@'+target+' · 只读讨论',batch:source};
    }
    if(kind==='reply')return {who:names[source],label:to==='all'?'共同讨论':'定向回复'};
    const label={restore:'版本恢复',control:'协作设置',consultError:'讨论中断'}[kind];
    if(label)return {who:'桥接',label};
  }
  function attach(entry,r,batch){
    const items=r.uploads?.[batch];
    if(!items)return;
    const c=r.consults.find(q=>q.id===batch);
    const receipt=r.messages.find(m=>m.request===batch);
    const delivery=c?({queued:'待投递',working:'讨论中',done:'已回复',failed:'讨论异常'})[c.stage]:
      ({user:'已送达',undelivered:'未确认送达',inbox:'投递中'})[receipt?.kind]||'已归档';
    Object.assign(entry,{task:r.id,batch,section:'shared',files:items.map((file,index)=>{
      const cited=r.messages.some(m=>(m.kind==='citation'||m.kind.startsWith('reply:')&&m.body.includes('BRIDGE_READ:'))&&m.body.includes(file.path));
      return {...file,index,delivery:cited?'助手已引用':delivery};
    })});
  }
  async function files(id){
    if(!hasFiles(id))return;
    return Promise.all(staged.get(id).map(file=>new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve({name:file.name,data:reader.result.split(',')[1]});
      reader.onerror=()=>reject(Error('附件读取失败'));
      reader.readAsDataURL(file);
    })));
  }
  function pick(items){
    if(posting||!editing||editing!==current()?.id)return;
    if(items.some(file=>!file.size))return toast('无法添加空文件，请检查附件内容');
    if(items.some(({name})=>name.length>160||/[/\\:*?"<>|\x00-\x1f]|^\.|^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(name)))return toast('请检查附件名称');
    const formats=$('pick').accept.split(',');
    if(items.some(file=>!formats.some(ext=>file.name.toLowerCase().endsWith(ext))))return toast('附件格式不支持，请重新选择');
    const list=[...(staged.get(editing)||[]),...items];
    if(list.length>8||list.reduce((n,f)=>n+f.size,0)>24*1024*1024)return toast('最多 8 个文件，合计 24 MB');
    if(new Set(list.map(f=>f.name.toLowerCase())).size!==list.length)return toast('文件重名，请重命名后添加');
    retry=null;requested=editing;
    staged.set(editing,list);
    showComposer(current());
  }
  function addressing(){
    const prefix=input.value.match(/^\s*(?:>[^\n]*(?:\n|$)\s*)*/)[0];
    const match=input.value.slice(prefix.length).match(/^[@＠](Codex|Antigravity|全部|所有人|互审|all|Team|讨论|分工)(?:\s+|[，,:：]\s*|(?=[\u3400-\u9fff])|$)/i);
    return {prefix,match};
  }
  // Both the button and keyboard submission must validate the same draft.
  function prepareMessage(r){
    const files=hasFiles(r.id),text=input.value.trim();
    if(room().paused&&(files||!['暂停','继续'].includes(text))){
      return {error:'派单已暂停，请先继续协作'};
    }
    const {prefix,match}=addressing();
    const reply=input.value.slice(prefix.length);
    if(!r.teamKind&&match&&['team','讨论','分工'].includes(match[1].toLowerCase()))return {error:'请先切换至 Team 模式'};
    if(!match&&/^[@＠]/.test(reply))return {error:'请选择有效的接收方'};
    const question=reply.slice(match?.[0].length||0).trim().replace(/^(?:>[^\n]*(?:\n|$)\s*)+/,'');
    if(!question&&files){
      const message=(text+'\n请检查所附资料并说明依据。').trim();
      return message.length<=input.maxLength?{text:message}:{error:'请缩短消息后再发送'};
    }
    if(!question&&text)return {error:match?'请在 @ 对象后填写问题':'请在引用后填写问题'};
    return {text};
  }
  function composer(r){
    const list=staged.get(r.id)||[];
    const {match}=addressing();
    const who=match?.[1].toLowerCase();
    const target=Team.receiver(r,who);
    if(!r.teamKind)input.placeholder='输入消息，@ 助手 或添加附件…';
    $('recipient').value=match?'@'+(names[who]||'全部')+' ':'';
    if(!r.teamKind)$('recipient').options[0].textContent=names[r.status==='running'?r.worker:(data.nextWorker||r.worker)]+(r.gate||r.workflow==='discuss'?' · 讨论':' · 执行');
    $('recipient').disabled=$('attachFile').disabled=posting;
    AgentSelect.sync($('recipient'));
    const hold=$('hold'),paused=!!room().paused;
    hold.setAttribute('aria-pressed',String(paused));
    setText(hold.lastChild,paused?'继续协作':'暂停派单');
    hold.title=hold.lastChild.textContent;
    hold.setAttribute('aria-label',hold.title);
    const trigger=$('recipient-trigger');
    if(trigger)trigger.dataset.agent=target||who||(r.status==='running'?r.worker:(data.nextWorker||r.worker));
    $('picked').hidden=!list.length;
    $('picked').replaceChildren(...list.map((file,i)=>{
      const b=el('button');b.type='button';b.disabled=posting;
      b.title='移除附件 '+file.name;
      b.setAttribute('aria-label',b.title);
      b.append(el('span','',file.name),' ×');
      b.onclick=()=>{retry=null;list.splice(i,1);showComposer(current());};
      return b;
    }));
  }
  function stats(){
    const prefs=room(),rounds=data.rounds;
    const turns=rounds.filter(r=>r.teamKind!=='room').length;
    let tokens=0,reported=false,count=rounds.length,repeat=0;
    const recent=[];
    for(const r of rounds){
      if(r.tokens!=null){tokens+=r.tokens;reported=true;}
      count+=r.consults?.length||0;
      for(const text of [r.result,...r.messages.filter(m=>m.kind.startsWith('reply:')).map(m=>m.body)]){
        if(!text)continue;
        const key=text.replace(/\s/g,'').toLowerCase();
        repeat=key.length>=12&&recent.slice(-4).includes(key)?repeat+1:0;
        recent.push(key);
      }
    }
    const warnings=[];
    if(prefs.budget&&tokens>=prefs.budget*prefs.warning/100)warnings.push('已达用量提醒线');
    if(prefs.rounds&&turns>=prefs.rounds)warnings.push('已达轮次提醒线');
    if(repeat)warnings.push(repeat>=2?'连续重复，建议暂停检查':'近期意见重复');
    const usage=turns+' 轮 · '+(count-rounds.length)+' 次讨论 · '+(reported?tokens.toLocaleString()+' Token（已报告）':'Token 未报告');
    return {usage,warnings};
  }
  function presence(r){
    const now=Date.now();
    const age=at=>at?Math.max(0,Math.floor((now-at)/1000)):null;
    function statusFor(who){
      if(r.choosing)return [who==='me'?'待选模型':'尚未启动'];
      const call=r.consults?.find(c=>c.stage==='working'&&c.activity?.split(',').includes(who));
      if(!connected)return [paused?'已暂停刷新':'连接中断'];
      if(call)return [r.teamKind&&call.planning===1?'正在规划':'只读讨论',call.created];
      if(r.teamKind&&r.gate==='retry')return [who==='me'?'待补充':who===r.worker?'等待方案':'等待补充'];
      if(who==='me')return [r.gate&&['retry','approve','authorize','review'].includes(r.gate)?'等待决策':r.review==='awaiting_user'?'等待确认':'可参与',r.messages.findLast(m=>['user','confirmed'].includes(m.kind)||m.kind.startsWith('ask:'))?.at];
      const answer=r.messages.findLast(m=>m.kind.endsWith(':'+who));
      if(r.teamKind==='room')return answer?['已回复',answer.at]:['就绪'];
      if(r.teamKind===r.worker&&who!==r.worker)return answer?['已回复',answer.at]:['本轮未调用'];
      if(who!==r.worker){
        if(r.reviewing)return ['正在复核'];
        if(answer&&answer.at>(r.proposal?.at||0))return ['已回复',answer.at];
        return r.proposal?['已反馈',r.proposal.at]:r.teamKind?['待复核']:['状态未知',r.created];
      }
      if(r.error&&/quota|rate limit|usage limit|额度|429/i.test(r.error))return ['额度或限流',r.finished];
      if(r.status!=='running')return [r.status==='completed'?'已返回':status(r),Math.max(answer?.at||0,r.finished||0)];
      const step=r.activity?.at(-1);
      const active=['inProgress','running'].includes(step?.status);
      return [r.gate?'等待方案':r.phase==='queued'?'排队中':r.phase==='thinking'?'思考中':active?(step.type==='fileChange'?'修改文件':step.type==='commandExecution'?'执行命令':'使用工具'):r.live?'输出中':'等待响应',Math.max(step?.at||0,r.firstOutput||0,r.started||0,r.created||0,r.messages.findLast(m=>m.kind==='progress')?.at||0)];
    }
    const participants=$('members');
    const executor=r.worker==='antigravity'?'antigravity':'codex';
    const leader=executor==='codex'?'antigravity':'codex';
    for(const [i,who] of [leader,executor,'me'].entries()){
      const [state,at]=statusFor(who),s=age(at);
      const text=state+(s==null?'':' · '+(s<60?s+' 秒':s<3600?Math.floor(s/60)+' 分':s<86400?Math.floor(s/3600)+' 小时':Math.floor(s/86400)+' 天')+'前');
      let item=Array.from(participants.children).find(node=>node.dataset.assistant===who);
      if(!item){
        item=el('span','agentNode');item.dataset.assistant=who;
        const name=el('b','agentName'),marker=el('span','agentRole');
        name.append(el('strong','',names[who]||'我'),marker);
        item.append(el('i','avatar'),name,el('small','agentState'));
        if(who==='me')item.firstChild.append($('humanPortrait').content.cloneNode(true));
      }
      const role=who==='me'?'human':who===executor?'executor':'commander';
      item.dataset.role=role;
      item.dataset.busy=String(['正在复核','正在规划','只读讨论','修改文件','执行命令','使用工具','输出中','思考中','排队中','等待响应'].includes(state));
      item.dataset.waiting=String(who==='me'&&['等待确认','等待决策'].includes(state));
      item.firstChild.className='avatar '+(who==='me'?'human':who===executor?'worker '+names[who]:'lead '+names[who]);
      setText(item.children[1].lastChild,who==='me'?'决策':who===executor?'执行':r.teamKind===r.worker?'待命':'指挥');
      setText(item.lastChild,text);item.title=(names[who]||'我')+' · '+text;
      if(participants.children[i]!==item)participants.insertBefore(item,participants.children[i]||null);
    }
  }
  function draw(r){
    if(dialogTask&&dialogTask!==r.id){$('controls').close();$('filesDialog').close();}
    const prefs=room(),{usage,warnings}=stats();
    for(const [key,label] of Object.entries({pinned:'置顶',starred:'收藏',archived:'归档'})){
      setText($(key),(prefs[key]?'取消':'')+label);
      pressed($(key),!!prefs[key]);
    }
    const meter=$('meter');
    const kind=r.teamKind==='room'?'Team 会话':r.teamKind==='team'?r.teamRetry?'自动返工 '+r.teamRetry:'团队协作':r.teamKind?'单助手':modes[r.workflow]||'快速执行';
    const full=r.teamKind&&(r.status==='running'?r.mode:prefs.team_mode)==='full-access';
    setText(meter,[prefs.paused?'派单已暂停':kind,...(full?['完整访问']:[]),usage,...warnings].join(' · '));
    meter.title=meter.textContent;meter.classList.toggle('warning',!!warnings.length);
    setText($('stats'),[usage,...warnings].join(' · '));
    $('gate').hidden=r.choosing||!r.gate;
    $('gate').disabled=busy(r)||!!prefs.paused||['planning','plan','released'].includes(r.gate);
    setText($('gate'),gates[r.gate]||'');
    setText($('versionsBtn').querySelector('span'),'文件版本 · '+data.rounds.reduce((n,t)=>n+(t.versions?.files?.length||0),0));
    for(const task of data.tasks){
      const key=task.id, state=task.status==='failed'||task.status==='interrupted'?'执行异常':task.gate&&['authorize','review','approve','retry'].includes(task.gate)?gates[task.gate]:task.needsInput?'需要你的意见':task.review==='awaiting_user'?'等待你验收':null;
      if(previous&&state&&notices.get(key)!==state&&readSetting('localStorage','bridges.alerts')==='on'&&window.Notification?.permission==='granted'){
        try{const note=new Notification('Agent One · '+state,{tag:key,body:'打开任务中心查看进度'});note.onclick=()=>{window.focus();selectTask(key);};}catch{}
      }
      notices.set(key,state);
    }
    previous=true;
  }
  function transcript(){
    const lines=['# '+$('title').textContent,'导出时间 '+new Date().toLocaleString()];
    for(const [i,r] of data.rounds.entries()){
      lines.push(r.teamKind==='room'?'## Team 会话':'## 第 '+(r.teamKind?i:i+1)+' 轮 · '+status(r),
        '执行方 '+names[r.worker]+' · '+(r.teamKind?'Team 模式':modes[r.workflow]),r.criteria||'');
      for(const row of chatRows([r])){
        if(row.who)lines.push('### '+row.who+' · '+row.label+' '+(row.at?new Date(row.at).toLocaleString():''),row.text);
        if(row.files)lines.push(...row.files.map(f=>'- '+f.path+' · '+f.bytes+' B'));
      }
      if(r.activity.length)lines.push('### 执行事件',...r.activity.map(a=>'- '+clock(a.at)+' '+(a.label||a.type)+' '+a.status));
    }
    return lines.join('\n\n');
  }
  function download(blob,name){
    const a=el('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }

  function diff(a,b){
    const old=a.split('\n'),next=b.split('\n'),box=el('pre','diffText');
    if(old.length*next.length>2000000)return el('p','','变更过长，请下载两个版本进行比较。');
    const dp=Array.from({length:old.length+1},()=>new Uint32Array(next.length+1));
    for(let i=old.length-1;i>=0;i--)for(let j=next.length-1;j>=0;j--)
      dp[i][j]=old[i]===next[j]?1+dp[i+1][j+1]:Math.max(dp[i+1][j],dp[i][j+1]);
    let i=0,j=0;
    while(i<old.length||j<next.length){
      if(old[i]===next[j]){box.append(el('span','','  '+old[i++]+'\n'));j++;}
      else if(i<old.length&&(j===next.length||dp[i+1][j]>=dp[i][j+1]))box.append(el('span','minus','− '+old[i++]+'\n'));
      else box.append(el('span','plus','+ '+next[j++]+'\n'));
    }
    return box;
  }
  async function inspect(r,index,file){
    const seq=++versionRequest;
    const target=$('diff');
    target.replaceChildren(el('p','','正在核对当前文件…'));
    const bar=el('div','buttons');
    try{
      const {current}=await post('version',{side:'before',index},r.id);
      const bodies=[];
      for(const [side,name] of [['before','执行前'],['after','执行后']]){
        let blob;
        if(file[side]){
          const res=await fetch('/files/'+r.id+'/'+side+'/'+index,{headers:{Authorization:'Bearer '+token}});
          if(!res.ok)throw Error('未找到版本副本');
          blob=await res.blob();
          const save=el('button','','下载'+name);
          save.onclick=()=>download(blob,file.path.split(/[\\/]/).at(-1));
          bar.append(save);
        }
        bodies.push(blob?(blob.size<180000?await blob.text():null):'');
        if(current!==file[side]){
          const action=file[side]?'恢复至'+name:'移除当前文件';
          const button=el('button','',action);
          button.onclick=async()=>{
            if(!confirm((current!==file.before&&current!==file.after?'当前文件已另行修改。':'')+action+'？\n'+file.path+'\n将备份原有文件，并撤销该项目未确认的验收申请。'))return;
            try{
              await post('restore',{index,side,current},r.id);
              $('filesDialog').close();selectTask(r.id);toast('已恢复文件，请重新复核');
            }catch(e){target.prepend(el('p','minus',e.message));}
          };
          bar.append(button);
        }
      }
      if(seq!==versionRequest)return;
      target.replaceChildren(el('h3','',file.path),bar,bodies.some(s=>s===null||/[\0\ufffd]/.test(s))?el('p','','二进制或大文件，请下载后比较。'):diff(...bodies));
      target.scrollIntoView({block:'nearest'});
    }catch(e){if(seq===versionRequest)target.textContent=e.message;}
  }
  function openVersions(){
    dialogTask=current().id;
    versionRequest++;
    const list=$('changes');list.replaceChildren();$('diff').replaceChildren();
    data.rounds.forEach((r,i)=>{
      if(r.versions?.partial)list.append(el('p','','第 '+(i+1)+' 轮仅记录部分文件，超限或不可读的内容未保存。'));
      r.versions?.files.forEach((file,index)=>{
        const b=el('button','','第 '+(i+1)+' 轮　'+(!file.before?'新增':!file.after?'删除':'修改')+'　'+file.path);
        b.onclick=()=>inspect(r,index,file);list.append(b);
      });
    });
    if(!list.children.length)list.append(el('p','','暂无可比对的变更。启用新版后，写入任务会自动记录文件版本。'));
    $('filesDialog').showModal();
  }
  let menuTask,undoTimer,undoTarget;
  let batch=false,visibleRows=[],batchBusy=false;
  const batchIds=new Set(),binIds=new Set();
  const batchMode=()=>batch;
  function syncBatch(){
    const eligible=visibleRows.filter(r=>r.batchEligible).map(r=>r.id);
    for(const id of batchIds)if(!eligible.includes(id))batchIds.delete(id);
    $('batchControls').hidden=!batch;
    $('list').classList.toggle('selecting',batch);
    $('batchToggle').setAttribute('aria-pressed',String(batch));
    setText($('batchToggle'),batch?'退出批量':'批量管理');
    setText($('batchCount'),batchIds.size+' 项');
    $('batchAll').checked=eligible.length>0&&eligible.every(id=>batchIds.has(id));
    $('batchAll').indeterminate=batchIds.size>0&&!$('batchAll').checked;
    $('batchAll').disabled=!eligible.length||batchBusy;
    $('batchTrash').disabled=!batchIds.size||batchBusy;
    for(const box of $('list').querySelectorAll('.batchCheck')){
      box.hidden=!batch;box.checked=batchIds.has(box.dataset.id);
    }
  }
  function drawBatch(rows){visibleRows=rows;syncBatch();}
  function toggleBatch(id){if(batchBusy||!visibleRows.some(r=>r.id===id&&r.batchEligible))return;
    if(batchIds.has(id))batchIds.delete(id);else batchIds.add(id);syncBatch();}
  async function batchAction(operation,items){
    const combined=[];
    for(let i=0;i<items.length;i+=250){
      const part=items.slice(i,i+250);
      try{
        const response=await post('batchSessions',{operation,items:part},part[0].id);
        combined.push(...response.results);
      }catch(error){
        combined.push(...items.slice(i).map(item=>({id:item.id,ok:false,error:'操作结果待核对，请刷新：'+error.message})));
        break;
      }
    }
    return combined;
  }
  function openBatchTrash(){
    const items=visibleRows.filter(r=>batchIds.has(r.id)&&r.batchEligible);
    if(!items.length)return;
    const dlg=$('batchConfirm'),submit=$('batchSubmit');
    setText($('batchSummary'),'已选择 '+items.length+' 条会话：'+items.map(r=>r.title||project(r.project)).join('、'));
    setText($('batchStatus'),'');submit.disabled=false;
    submit.onclick=async()=>{
      if(batchBusy)return;
      batchBusy=true;submit.disabled=true;
      dlg.querySelectorAll('[data-close]').forEach(b=>b.disabled=true);dlg.oncancel=e=>e.preventDefault();
      try{
        const results=await batchAction('trash',items.map(r=>({id:r.id})));
        const done=results.filter(r=>r.ok),failed=results.filter(r=>!r.ok);
        for(const r of done){batchIds.delete(r.id);if(requested===r.id||data.rounds.some(x=>x.id===r.id))requested='';}
        if(failed.length){setText($('batchStatus'),'成功 '+done.length+' 条，未删除 '+failed.length+' 条：'+failed.map(r=>r.error).join('；'));submit.hidden=true;}
        else{dlg.close();toast('已将 '+done.length+' 条会话移入回收站');batch=false;batchIds.clear();}
        refreshSessions();
      }catch(e){setText($('batchStatus'),e.message);}
      finally{batchBusy=false;submit.disabled=false;dlg.querySelectorAll('[data-close]').forEach(b=>b.disabled=false);dlg.oncancel=null;syncBatch();}
    };
    submit.hidden=false;dlg.showModal();
  }
  function syncBin(){
    const visible=new Set([...$('discarded').querySelectorAll('.binCheck:not(:disabled)')].map(box=>box.dataset.id));
    const allowed=(data?.trash||[]).filter(t=>visible.has(t.id)&&!t.native?.some(n=>n.removed));
    for(const id of binIds)if(!allowed.some(t=>t.id===id))binIds.delete(id);
    $('discarded').querySelectorAll('.binCheck').forEach(b=>b.checked=binIds.has(b.dataset.id));
    $('binAll').checked=allowed.length>0&&allowed.every(t=>binIds.has(t.id));
    $('binAll').indeterminate=binIds.size>0&&!$('binAll').checked;
    $('binAll').disabled=!allowed.length||batchBusy;
    $('binRestore').disabled=!binIds.size||batchBusy;setText($('binSelected'),binIds.size+' 项');
  }
  async function restoreBatch(){
    const items=(data?.trash||[]).filter(t=>binIds.has(t.id));
    if(!items.length||batchBusy)return;
    batchBusy=true;syncBin();
    try{
      const results=await batchAction('recover',items.map(t=>({id:t.id,receipt:t.receipt})));
      const done=results.filter(r=>r.ok),failed=results.filter(r=>!r.ok);
      for(const r of done){binIds.delete(r.id);$('discarded').querySelector('[data-bin-id="'+r.id+'"]')?.remove();}
      if(undoTarget&&done.some(r=>r.id===undoTarget.id))$('undoBar').hidden=true;
      setText($('binStatus'),'已恢复 '+done.length+' 条'+(failed.length?'；未恢复 '+failed.length+' 条：'+failed.map(r=>r.error).join('；'):''));
      $('collection').value='all';refreshSessions();
      if(!failed.length){$('recycle').close();toast('已恢复 '+done.length+' 条会话');}
    }catch(e){setText($('binStatus'),e.message);}
    finally{batchBusy=false;syncBin();}
  }
  function binCount(){
    setText($('binCount'),data.trash?.length||0);
  }
  function manage(button){
    const t=data.tasks.find(t=>t.id===button.dataset.session);
    if(!t)return;
    menuTask=t;
    $('teamHandoff').disabled=t.status==='running'||t.reviewing;
    const menu=$('sessionMenu');
    setText($('menuTitle'),t.title||project(t.project));
    for(const [key,label] of Object.entries({pinned:'置顶',starred:'收藏',archived:'归档'}))
      setText(menu.querySelector('[data-session-action='+key+']'),(t.room?.[key]?'取消':'')+label);
    const del=menu.querySelector('[data-session-action=trash]');
    del.disabled=t.status==='running'||t.reviewing;
    del.title=del.disabled?'请等执行或复核结束后再删除':'';
    menu.showModal();
    const rect=button.getBoundingClientRect();
    menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,rect.right-menu.offsetWidth))+'px';
    menu.style.top=Math.max(8,Math.min(innerHeight-menu.offsetHeight-8,rect.bottom+4))+'px';
  }
  function refreshSessions(){
    generation++;etag='';
    if(paused)pause(false);
    else poll();
  }
  async function recover(t){
    try{
      await post('recover',{receipt:t.receipt},t.id);
      $('recycle').close();
      if(undoTarget?.receipt===t.receipt)$('undoBar').hidden=true;
      $('collection').value='all';
      $('search').value='';
      filter='all';choose($('filters').firstElementChild);
      selectTask(t.id);toast('已恢复会话');
    }catch(e){
      if($('recycle').open)$('discarded').prepend(el('p','danger',e.message));
      else toast(e.message);
    }
  }
  function confirmSession(t,action){
    const dlg=$('sessionConfirm'),field=$('sessionText'),submit=$('sessionSubmit');
    const rename=action==='rename',purge=action==='purge';
    setText($('sessionPrompt'),rename?'重命名会话':purge?'彻底删除这条会话？':'移到回收站？');
    setText($('sessionName'),t.title||project(t.project));
    setText($('sessionPreview'),[date(t.created||t.at),clock(t.created||t.at),t.preview||t.project].join('  '));
    const choices=$('nativeChoices');
    $('nativeOptions').hidden=!purge;
    choices.replaceChildren();
    if(purge)for(const [agent,name] of [['codex','Codex'],['antigravity','Antigravity']]){
      const links=(t.native||[]).filter(n=>n.assistant===agent);
      if(!links.length)choices.append(el('small','',name+' · 未记录可核对的会话 ID，保留原对话'));
      for(const link of links){
        const label=el('label'),check=el('input');
        check.type='checkbox';check.value=agent+':'+link.thread;
        check.disabled=!!(link.shared||link.removed);
        const role=({worker:'执行',discussion:'讨论',review:'复核'})[link.role]||'关联';
        const info=el('span','',name+' · '+role+'会话'+(link.removed?'（已删除）':link.shared?'（其他会话也在使用）':''));
        info.append(el('code','',link.thread));
        label.append(check,info);choices.append(label);
      }
    }
    const selected=()=>Array.from(choices.querySelectorAll('input:checked'),box=>box.value);
    setText($('sessionInfo'),rename?'最多 80 个字符，留空恢复自动命名。':purge?
      '请核对下方范围并输入“删除”。操作不可撤销，项目源文件和独立备份不受影响。':
      '整条会话将从列表和最近任务中移除，停止自动复核。项目文件不会被删除，两端原生对话都会保留。之后可在回收站恢复，或选择同步删除范围。');
    field.hidden=action==='trash';
    field.value=rename?t.title||'':'';
    field.placeholder=rename?'留空恢复自动命名':'删除';
    setText($('sessionError'),'');
    submit.classList.toggle('danger',!rename);
    setText(submit,rename?'保存':purge?'仅删除桥接记录':'移到回收站');
    choices.onchange=()=>{
      field.value='';submit.disabled=true;
      setText(submit,selected().length?'同时删除 '+selected().length+' 条原生会话':'仅删除桥接记录');
    };
    submit.disabled=purge;
    let ready=!purge;
    const validate=()=>{submit.disabled=purge&&(!ready||field.value!=='删除');};
    field.oninput=validate;
    if(purge){
      const summary=$('purgeInfo');
      setText(summary,'正在核对删除范围…');
      post('previewPurge',{receipt:t.receipt},t.id).then(({bytes,files,partial})=>{
        if(field.oninput!==validate)return;
        const size=bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(1)+' KiB':(bytes/1048576).toFixed(1)+' MiB';
        setText(summary,t.count+' 轮 · '+(partial?'已统计部分文件，至少 ':'')+files+' 个归档文件 · '+size+'（不含原生对话）');
        ready=true;validate();
      }).catch(e=>{
        if(field.oninput===validate)setText(summary,e.message);
      });
    }
    let processing=false;
    dlg.oncancel=e=>{if(processing)e.preventDefault();};
    const cancel=dlg.querySelector('[data-close]');
    cancel.disabled=false;
    $('sessionForm').onsubmit=async e=>{
      e.preventDefault();
      if(submit.disabled||purge&&(!ready||field.value!=='删除'))return;
      if(processing)return;
      processing=true;
      submit.disabled=cancel.disabled=true;
      const native=selected();
      $('nativeOptions').disabled=true;
      if(purge)setText($('sessionError'),'正在清理选中的记录…');
      try{
        const result=await post(action,{receipt:t.receipt,title:field.value.trim(),native,confirmation:field.value},t.id);
        dlg.close();
        if(action==='trash'){
          if(data.rounds.some(r=>r.id===t.id)||requested===t.id)requested='';
          undoTarget={id:result.taskId,receipt:result.receipt};
          clearTimeout(undoTimer);$('undoBar').hidden=false;
          undoTimer=setTimeout(()=>{$('undoBar').hidden=true;},8000);
        }else if(purge){
          $('recycle').close();
          for(const id of result.removed){staged.delete(id);saveDraft(id,'');}
          if(undoTarget?.receipt===t.receipt)$('undoBar').hidden=true;
          toast(result.warning||(native.length?'已清理桥接记录和选中的原生会话':'已删除桥接记录，未额外删除原生会话'));
        }
        refreshSessions();
      }catch(error){
        setText($('sessionError'),error.message);
        submit.disabled=purge;
        if(purge){
          ready=false;field.value='';refreshSessions();
          setText($('purgeInfo'),'请取消并重新打开删除窗口，核对最新状态。');
        }
      }finally{
        processing=false;cancel.disabled=false;$('nativeOptions').disabled=false;
      }
    };
    dlg.showModal();
    if(!field.hidden)field.select();
  }
  function showBin(){
    const list=$('discarded');list.replaceChildren();binIds.clear();setText($('binStatus'),'');
    if(!data?.trash?.length)list.append(el('p','blank','回收站是空的'));
    for(const t of data?.trash||[]){
      const entry=el('section'),buttons=el('div','buttons');
      const restore=el('button','','恢复'),purge=el('button','danger','彻底删除');
      if(t.native?.some(n=>n.removed)){restore.disabled=true;restore.title='部分原生会话已删除';}
      restore.onclick=()=>recover(t);
      purge.onclick=()=>confirmSession(data.trash?.find(item=>item.id===t.id)||t,'purge');
      buttons.append(restore,purge);
      entry.dataset.binId=t.id;
      const label=el('label','binEntry'),check=el('input','binCheck');check.type='checkbox';check.dataset.id=t.id;check.disabled=restore.disabled;
      check.setAttribute('aria-label','选择 '+(t.title||project(t.project)));
      check.onchange=()=>{if(check.checked)binIds.add(t.id);else binIds.delete(t.id);syncBin();};
      label.append(check,el('strong','',t.title||project(t.project)));
      entry.append(label,el('small','',t.count+' 轮 · '+new Date(t.at).toLocaleString()),el('p','',t.preview||t.project),buttons);
      list.append(entry);
    }
    syncBin();$('recycle').showModal();
  }
  document.addEventListener('DOMContentLoaded',()=>{
    $('sessionMenu').onclick=async e=>{
      const action=e.target.dataset.sessionAction,t=menuTask;
      if(e.target===$('sessionMenu')||action)$('sessionMenu').close();
      if(!action)return;
      if(action==='handoff')return Team.create(t);
      if(['rename','trash'].includes(action))return confirmSession(t,action);
      try{await post('configure',{field:action,value:!t.room?.[action]},t.id);refreshSessions();}
      catch(error){toast(error.message);}
    };
    $('batchToggle').onclick=()=>{if(batchBusy)return;batch=!batch;batchIds.clear();syncBatch();};
    $('batchAll').onchange=()=>{batchIds.clear();if($('batchAll').checked)for(const r of visibleRows)if(r.batchEligible)batchIds.add(r.id);syncBatch();};
    $('batchTrash').onclick=openBatchTrash;
    $('list').addEventListener('change',e=>{if(e.target.matches('.batchCheck'))toggleBatch(e.target.dataset.id);});
    $('binAll').onchange=()=>{binIds.clear();if($('binAll').checked)for(const box of $('discarded').querySelectorAll('.binCheck:not(:disabled)'))binIds.add(box.dataset.id);syncBin();};
    $('binRestore').onclick=restoreBatch;
    $('openBin').onclick=showBin;
    $('undoDelete').onclick=()=>recover(undoTarget);
    $('collection').onchange=()=>{
      if($('collection').value==='attention'){
        $('search').value='';filter='all';choose($('filters').firstElementChild);
      }
      showList();
    };
    $('versionsBtn').onclick=openVersions;
    $('roomBtn').onclick=()=>{
      const r=current();
      dialogTask=r.id;
      if(r.teamKind){
        for(const option of $('teamDefault').options)option.disabled=!Team.available(option.value);
        $('teamDefault').value=room().team_default;
        $('teamRetries').value=room().team_limit;
        $('teamAccess').value=room().team_mode||r.mode;
        $('teamAccess').disabled=busy(r)||r.status==='running'||r.reviewing||!!room().paused;
      }
      $('workflow').value=r.preference||r.workflow||'fast';
      hint();
      for(const k of ['budget','rounds','warning'])$(k).value=room()[k]??(k==='warning'?80:0);
      alertText();
      $('controls').showModal();
    };
    function hint(){setText($('workflowHint'),{
      fast:'直接派单，执行后复核并等你验收。',
      plan:'指挥方先提方案，执行方评议。你同意后才动手。',
      independent:'双方先各自分析，再交叉评审。你确认方案后开始执行。',
      strict:'由你依次授权分析、执行、复核，最后确认验收。',
      discuss:'本项目后续任务只允许读取和讨论，不写入文件。'
    }[$('workflow').value]);}
    $('teamDefault').onchange=()=>configure('team_default',$('teamDefault').value);
    $('teamAccess').onchange=()=>{
      const mode=$('teamAccess').value;
      if(mode==='full-access'&&!Team.confirmAccess()||mode==='workspace-write'&&!confirm('允许此会话后续执行任务修改项目文件？只读讨论和复核仍然只读。')){
        $('teamAccess').value=room().team_mode;AgentSelect.sync($('teamAccess'));return;
      }
      configure('team_mode',mode);
    };
    $('teamRetries').onchange=()=>configure('team_limit',Number($('teamRetries').value));
    $('workflow').onchange=()=>{hint();configure('workflow',$('workflow').value);};
    document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
    for(const k of ['pinned','starred','archived'])$(k).onclick=()=>configure(k,!room()[k]);
    for(const k of ['budget','rounds','warning'])$(k).onchange=()=>{
      if($(k).reportValidity())configure(k,Number($(k).value));
    };
    $('gate').onclick=()=>configure('gate',current().gate);
    $('hold').onclick=()=>configure('paused',!room().paused);
    $('recipient').onchange=()=>{
      const {prefix,match}=addressing();
      input.value=prefix+$('recipient').value+input.value.slice(prefix.length+(match?.[0].length||0));
      input.dispatchEvent(new Event('input'));input.focus();
    };
    $('attachFile').onclick=()=>$('pick').click();
    $('pick').onchange=e=>{pick([...e.target.files]);e.target.value='';};
    input.addEventListener('paste',e=>{
      if(e.clipboardData.files.length){
        e.preventDefault();
        pick([...e.clipboardData.files].map((file,i)=>file.type.startsWith('image/')?new File([file],'截图-'+Date.now()+'-'+i+'.'+file.type.split('/')[1],{type:file.type}):file));
      }
    });
    $('composer').ondragover=e=>{e.preventDefault();$('composer').classList.add('dragging');};
    $('composer').ondragleave=()=>$('composer').classList.remove('dragging');
    $('composer').ondrop=e=>{e.preventDefault();$('composer').classList.remove('dragging');pick([...e.dataTransfer.files]);};
    function alertText(){setText($('alerts'),readSetting('localStorage','bridges.alerts')==='on'?'关闭系统通知':'启用系统通知');}
    $('alerts').onclick=async()=>{
      if(readSetting('localStorage','bridges.alerts')==='on')writeSetting('localStorage','bridges.alerts','off');
      else if(window.Notification&&await Notification.requestPermission()==='granted')writeSetting('localStorage','bridges.alerts','on');
      else setText($('stats'),'系统通知未获授权。请在浏览器中打开监看页并允许通知。');
      alertText();
    };
    $('markdown').onclick=()=>download(new Blob([transcript()],{type:'text/markdown;charset=utf-8'}),'讨论记录-'+current().id+'.md');
    $('pdf').onclick=()=>{$('printLog').textContent=transcript();$('controls').close();window.print();};
    window.addEventListener('beforeprint',()=>{if(current())$('printLog').textContent=transcript();});
  });
  function carry(from,to){
    if(hasFiles(from)&&!hasFiles(to)){staged.set(to,staged.get(from));staged.delete(from);}
  }
  return {post,carry,addressing,download,manage,binCount,drawBatch,batchMode,toggleBatch,include,search,draw,presence,message,attach,composer,prepareMessage,hasFiles,busy,files,clear:id=>staged.delete(id)};
})();
