'use strict';
function modelDescription(row){
  const label=({cli:'CLI 回报',selected:'已指定',config:'本机配置'})[row.modelSource];
  if(row.model==='Antigravity CLI')return 'Antigravity · 未报告型号';
  return row.model?row.model+(label?' · '+label:''):row.status==='running'?'等待启动':'未记录';
}

const ModelPicker=(()=>{
  const names={codex:'Codex',antigravity:'Antigravity'};
  const levels={none:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最大',ultra:'极高',persistent:'持续'};
  const level=id=>id?(levels[id]||id)+' · '+id:'随 CLI';
  const shown=new Set();
  let task,version=0,openWasChoosing=false;
  function open(round){
    const dialog=$('modelDialog'),start=$('modelStart'),status=$('modelStatus'),cards=$('modelCards');
    const seq=++version,editing=round.choosing,creating=!!round.creating,pair={};
    dialog.classList.toggle('teamSetup',creating);
    $('teamSetup').hidden=$('teamExtra').hidden=!creating;
    $('modelProject').hidden=creating;
    const worker=$('modelWorker'),roles={},savedModels=creating||data.models==='pending'?null:data.models;
    const before=data.nextWorker||round.worker;
    openWasChoosing=editing;
    worker.disabled=$('swapRole').disabled=false;
    worker.value=editing?'codex':before;
    worker.onchange=()=>{
      for(const [agent,node] of Object.entries(roles)){
        const executor=worker.value===agent,card=node.closest('.modelCard');
        setText(node,executor?'执行方':'指挥方');
        card.dataset.role=executor?'executor':'commander';
        if(!reduced.matches&&!document.body.classList.contains('effects-off')){
          for(const animation of card.getAnimations())animation.cancel();
          card.animate([{transform:'translateY(4px)',opacity:.74},{transform:'translateY(0)',opacity:1}],{duration:260,easing:'cubic-bezier(.2,.75,.25,1)'});
        }
      }
      AgentSelect.sync(worker);ready();
    };
    $('swapRole').onclick=()=>{worker.value=worker.value==='codex'?'antigravity':'codex';worker.onchange();};
    task=round.id;
    if(!creating)shown.add(task);
    const selected=data.tasks.find(t=>t.id===task);
    if(!creating)setText($('modelProject'),(selected.title||project(selected.project))+' · '+selected.project);
    setText($('modelTitle'),creating?'新建 Team 会话':editing?'选择会话模型与角色':'更换模型、思考强度与角色');
    setText($('modelLater'),creating?'取消':editing?'稍后选择':'关闭');
    const busy=round.status==='running';
    status.classList.remove('error');
    setText(status,creating?'创建后在工作台发消息。调用助手会使用各自账号的额度。':editing?'确认后启动任务；模型、强度和角色可随时调整。':busy?'当前轮继续执行，新设置下一轮生效，历史记录及原生窗口不受影响。':'新设置下一轮生效，原会话与历史记录保留。');
    cards.replaceChildren();
    start.hidden=false;
    setText(start,creating?'创建会话':editing?'确认并继续':'保存设置');
    start.disabled=true;
    $('modelLater').onclick=()=>dialog.close();
    function ready(){start.disabled=!Object.keys(names).every(agent=>pair[agent]!==undefined);AgentSelect.sync(worker);}
    for(const [agent,name] of Object.entries(names)){
      const card=el('section','modelCard'),head=el('div'),hint=el('small');
      roles[agent]=el('span','roleBadge',worker.value===agent?'执行方':'指挥方');
      card.dataset.agent=agent;
      card.dataset.role=worker.value===agent?'executor':'commander';
      head.append(el('i','avatar '+(agent==='codex'?'worker Codex':'lead Antigravity')),el('strong','',name),roles[agent]);
      card.append(head);
      cards.append(card);
      const saved=savedModels?.[agent];
      function field(title,key){
        const label=el('label','',title),select=el('select');
        select.id=agent+key;
        select.setAttribute('aria-label',name+' '+title);
        select.disabled=true;
        select.add(new Option('正在读取…',''));
        label.append(select);
        card.append(label);
        return select;
      }
      const model=field('模型','Model'),effort=field('思考强度','Effort');
      card.append(hint);
      async function load(){
        hint.hidden=false;hint.replaceChildren();
        try{
          const list=await Room.post(creating?'teamCatalog':'models',{agent},round.id);
          if(seq!==version||!dialog.open)return;
          const options=list.options;
          model.replaceChildren(new Option('请选择模型',''),new Option('沿用本机 CLI 默认值','default'));
          for(const m of options)model.add(new Option(m.name,m.id));
          model.disabled=false;
          if(list.unavailable){
            model.replaceChildren(new Option('未连接 CLI · 沿用默认','default'));
            model.disabled=worker.disabled=$('swapRole').disabled=true;
            if(worker.value===agent){
              worker.value=agent==='codex'?'antigravity':'codex';
              worker.onchange();
            }
          }
          if(saved){
            const savedOption=options.find(m=>m.id===saved.model||m.variants?.[saved.effort]===saved.model);
            if(savedOption&&(!saved.effort||savedOption.efforts.includes(saved.effort)))model.value=savedOption.id;
            else{model.add(new Option('保留已选 · '+saved.model,'__keep'));model.value='__keep';}
          }else if(!editing)model.value='default';
          else if(list.configured)model.value=list.configured;
          function update(){
            const m=options.find(item=>item.id===model.value);
            if(model.value==='__keep'){
              pair[agent]={keep:true};hint.hidden=false;setText(hint,'保留原设置'+(saved.effort?' · '+level(saved.effort):''));AgentSelect.sync(model);AgentSelect.sync(effort);ready();return;
            }
            hint.hidden=false;
            if(!m){
              pair[agent]=model.value==='default'?null:undefined;
              setText(hint,list.unavailable?'此端未配置 CLI，无法委派。':model.value?'由 CLI 决定，可能不返回型号。':'请明确选择型号或沿用本机设置。');
            }else{
              pair[agent]=effort.value||!m.efforts.length?{model:m.id,effort:effort.value||null}:undefined;
              const variant=m.variants?.[effort.value];
              setText(hint,variant&&variant!==m.id?'实际模型：'+variant:!pair[agent]?'请选择支持的思考强度。':'');
              hint.hidden=!hint.textContent;
            }
            AgentSelect.sync(model);AgentSelect.sync(effort);ready();
          }
          function change(first=false){
            const m=options.find(item=>item.id===model.value);
            effort.disabled=!m?.efforts.length;
            effort.replaceChildren(new Option(model.value==='__keep'?level(saved.effort):effort.disabled?'随 CLI':'请选择强度',''));
            for(const id of m?.efforts||[])effort.add(new Option(level(id),id));
            if(first===true&&saved?.effort&&m?.efforts.includes(saved.effort))effort.value=saved.effort;
            else if(m?.preferred)effort.value=m.preferred;
            update();
          }
          model.onchange=change;
          effort.onchange=update;
          change(true);
          if(list.error){
            hint.hidden=false;
            const retry=el('button','','重试');
            retry.onclick=()=>{model.disabled=effort.disabled=true;delete pair[agent];ready();load();};
            hint.replaceChildren(saved?'未读到列表，保留原设置或':'未读到列表，可选默认值或',retry);
          }
        }catch(e){setText(hint,e.message);}
      }
      void load();
    }
    start.onclick=async()=>{
      if(start.disabled||task!==round.id)return;
      start.disabled=true;
      try{
        if(creating){
          const id=await round.submit(pair,worker.value);
          if(version===seq){dialog.close();Team.opened(id);}
          return;
        }
        await Room.post(editing?'models':'modelSettings',editing?{pair,worker:worker.value}:{pair,worker:worker.value,expectedWorker:before,expectedModels:savedModels},round.id);
        if(version===seq){dialog.close();selectTask(round.id);toast(editing?'模型与角色已确认':'模型、思考强度与角色已保存，下一轮生效');}
      }catch(e){if(version===seq){status.classList.add('error');setText(status,e.message);ready();}}
    };
    dialog.showModal();
  }
  function draw(round){
    const dialog=$('modelDialog'),btn=$('modelBtn');
    btn.hidden=!round;
    if(dialog.open&&dialog.classList.contains('teamSetup'))return;
    if(dialog.open&&(round?.id!==task||openWasChoosing&&!round?.choosing))dialog.close();
    if(!round)return;
    const pending=round.choosing,current=round.worker,next=data.nextWorker||current;
    const swapped=round.teamKind!==round.worker&&next!==current;
    setText(btn.lastChild,pending?'选择模型':swapped?'角色已切换':'角色与模型');
    btn.title=pending?'选择两端模型和角色':(next===current?'当前执行方：':'下一轮执行方：')+names[next]+'；点击可随时更换模型、思考强度和角色';
    btn.classList.toggle('pending',!!pending||swapped);
    btn.onclick=()=>open(round);
    if(round.choosing&&!shown.has(round.id)&&!document.querySelector('dialog[open]'))open(round);
  }
  return {draw,open};
})();
