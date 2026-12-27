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
  let task,version=0;
  function open(round){
    const dialog=$('modelDialog'),start=$('modelStart'),status=$('modelStatus'),cards=$('modelCards');
    const seq=++version,editing=round.choosing,pair={};
    const worker=$('modelWorker'),roles={};
    worker.disabled=!editing;
    worker.value=editing?'codex':round.worker;
    worker.onchange=()=>{for(const [agent,node] of Object.entries(roles))setText(node,worker.value===agent?'执行方':'指挥方');};
    task=round.id;
    shown.add(task);
    const selected=data.tasks.find(t=>t.id===task);
    setText($('modelProject'),(selected.title||project(selected.project))+' · '+selected.project);
    setText($('modelTitle'),editing?'选择会话模型':'本会话的模型设置');
    setText($('modelLater'),editing?'稍后选择':'关闭');
    setText(status,editing?'确认前不会启动任务。后续轮次沿用本次选择。':'新建会话时可重新选择模型。实际执行信息见「本轮信息」。');
    cards.replaceChildren();
    start.hidden=!editing;
    start.disabled=true;
    $('modelLater').onclick=()=>dialog.close();
    function ready(){start.disabled=!Object.keys(names).every(agent=>pair[agent]!==undefined);}
    for(const [agent,name] of Object.entries(names)){
      const card=el('section','modelCard'),head=el('div'),hint=el('small');
      roles[agent]=el('span','',worker.value===agent?'执行方':'指挥方');
      head.append(el('i','avatar '+(agent==='codex'?'worker Codex':'lead Antigravity')),el('strong','',name),roles[agent]);
      card.append(head);
      cards.append(card);
      if(!editing){
        const saved=data.models?.[agent];
        card.append(el('p','',saved?.model||'沿用 CLI 配置'),el('small','','思考强度 · '+level(saved?.effort)));
        continue;
      }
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
        hint.replaceChildren();
        try{
          const list=await Room.post('models',{agent},round.id);
          if(seq!==version||!dialog.open)return;
          const options=list.options;
          model.replaceChildren(new Option('请选择模型',''),new Option('沿用本机 CLI 默认值','default'));
          for(const m of options)model.add(new Option(m.name,m.id));
          model.disabled=!!list.unavailable;
          if(list.unavailable)model.replaceChildren(new Option('未连接 CLI','default'));
          else if(list.configured)model.value=list.configured;
          function update(){
            const m=options.find(item=>item.id===model.value);
            if(!m){
              pair[agent]=model.value==='default'?null:undefined;
              setText(hint,list.unavailable?'此端未配置 CLI，无法委派。':model.value?'由 CLI 决定，可能不返回型号。':'请明确选择型号或沿用本机设置。');
            }else{
              pair[agent]=effort.value||!m.efforts.length?{model:m.id,effort:effort.value||null}:undefined;
              setText(hint,m.variants?.[effort.value]||(!pair[agent]?'请选择支持的思考强度。':m.id));
            }
            ready();
          }
          function change(){
            const m=options.find(item=>item.id===model.value);
            effort.disabled=!m?.efforts.length;
            effort.replaceChildren(new Option(effort.disabled?'随 CLI':'请选择强度',''));
            for(const id of m?.efforts||[])effort.add(new Option(level(id),id));
            if(m?.preferred)effort.value=m.preferred;
            update();
          }
          model.onchange=change;
          effort.onchange=update;
          change();
          if(list.error){
            const retry=el('button','','重试');
            retry.onclick=()=>{model.disabled=effort.disabled=true;delete pair[agent];ready();load();};
            hint.replaceChildren('未读到列表，可选默认值或',retry);
          }
        }catch(e){setText(hint,e.message);}
      }
      void load();
    }
    start.onclick=async()=>{
      if(start.disabled||task!==round.id)return;
      start.disabled=true;
      try{
        await Room.post('models',{pair,worker:worker.value},round.id);
        if(version===seq){dialog.close();selectTask(round.id);toast('模型已确认');}
      }catch(e){if(version===seq){setText(status,e.message);ready();}}
    };
    dialog.showModal();
  }
  function draw(round){
    const dialog=$('modelDialog'),btn=$('modelBtn');
    const waiting=data.tasks.find(t=>t.choosing);
    btn.hidden=!round;
    if(dialog.open&&(round?.id!==task||!round?.choosing&&!$('modelStart').hidden))dialog.close();
    if(!round)return;
    const pending=round.choosing||waiting;
    setText(btn.lastChild,pending?'选择模型':'会话模型');
    btn.classList.toggle('pending',!!pending);
    btn.onclick=()=>{
      if(!round.choosing&&waiting){shown.delete(waiting.id);selectTask(waiting.id);}
      else open(round);
    };
    if(round.choosing&&!shown.has(round.id)&&!document.querySelector('dialog[open]'))open(round);
  }
  return {draw};
})();
