'use strict';

// Same authenticated application in WebView2 and in the browser. No native UI automation.
const Team=(()=>{
  const targets={
    team:['Team','指挥规划、执行、独立复核'],
    codex:['Codex','只让 Codex 回复或执行'],
    antigravity:['Antigravity','只让 Antigravity 回复或执行'],
    all:['全部','两位助手分别只读回答'],
    cross:['互审','独立分析、交叉评审、汇总'],
    chat:['讨论','指挥先发言，执行方补充'],
    split:['分工','分头分析，指挥方汇总']
  };
  const choices=['仅反馈给我','最多自动返工 1 次','最多自动返工 2 次'];
  const room=()=>data?.tasks.find(t=>t.id===data.selected)?.room;
  let mode,creating=false,pickerVersion=0,initialized=false;
  function initializeProfile(config){
    if(initialized)return false;
    initialized=true;
    if(!config?.preview)return false;
    setText(document.querySelector('.wordmark small'),'4.0 · 本机验收版');
    document.title='Agent One · 4.0 本机验收版';
    setText($('empty').querySelector('h2'),'桥接模式');
    setText($('empty').querySelector('p'),'验收版使用独立数据。原生客户端派发的任务仍由原版 Agent One 接收。');
    setText($('empty').querySelector('small'),'请切换到 Team 模式，直接在这里发消息。');
    if(mode==='bridge'&&!readSetting('localStorage','agentOne.mode')){
      switchMode('team');
      return true;
    }
    return false;
  }
  function modes(value){
    mode=value;
    document.body.dataset.mode=mode;
    for(const b of $('modeSwitch').children)pressed(b,b.dataset.mode===mode);
    $('newTeam').hidden=mode!=='team';
    setText($('workspaceLabel'),mode==='team'?'Team 工作台':'协作工作台');
  }
  function switchMode(next,id){
    if(posting)return toast('正在投递消息，请稍候。');
    const changing=next!==mode;
    if(!changing&&!id)return;
    if(Room.batchMode())$('batchToggle').click();
    if(changing){
      writeSetting('sessionStorage','agentOne.last.'+mode,requested);
      modes(next);
      writeSetting('localStorage','agentOne.mode',next);
      getSelection().removeAllRanges();
      data={tasks:[],rounds:[],teamConfig:data?.teamConfig};
      $('search').value='';
      $('collection').value='active';
      filter='all';choose($('filters').firstElementChild);
      draw();
    }
    tab='chat';choose($('chat'));$('scope').hidden=true;
    selectTask(id||readSetting('sessionStorage','agentOne.last.'+mode)||'');
  }
  function options(id,items){
    $(id).replaceChildren(...Object.entries(items).map(([v,label])=>new Option(label,v)));
  }
  function setup(){
    modes(readSetting('localStorage','agentOne.mode')==='team'?'team':'bridge');
    requested=readSetting('sessionStorage','agentOne.last.'+mode)||'';
    for(const b of $('modeSwitch').children)b.onclick=()=>switchMode(b.dataset.mode);
    $('newTeam').onclick=$('teamBegin').onclick=()=>create();
    $('teamBrowse').onclick=()=>{
      $('folderPicker').showModal();
      browse($('teamProject').value.trim());
    };
    $('teamLimit').onchange=()=>setText($('teamLimitNote'),choices[$('teamLimit').value]);
    const defaults=Object.fromEntries(Object.entries(targets).map(([v,[name]])=>[v,'@'+name]));
    for(const id of ['teamTarget','teamDefault'])options(id,defaults);
    for(const id of ['teamLimit','teamRetries'])options(id,choices);
    for(const id of ['team','chat','split']){
      const text='@'+targets[id][0];
      const opt=new Option(text,text+' ');
      opt.hidden=true;opt.dataset.team='true';$('recipient').add(opt);
    }
    for(const id of ['team','all','codex','antigravity','cross','split']){
      const [label,explanation]=targets[id],b=el('button','teamRoute');
      b.dataset.route=id;
      const mark=['codex','antigravity'].includes(id)?el('img'):el('span');
      if(mark.tagName==='IMG'){mark.src='/'+id+'.svg';mark.alt='';}
      else{
        const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
        svg.setAttribute('viewBox','0 0 24 24');
        svg.setAttribute('aria-hidden','true');
        path.setAttribute('d',({
          team:'M8 3h8v6H8z M3 15h6v6H3z M15 15h6v6h-6z M12 9v3 M6 15v-3h12v3',
          all:'M15 20v-1a6 6 0 0 0-12 0v1 M12.5 7.5a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0 M16 4.2a3.5 3.5 0 0 1 0 6.6 M17 13.5c3 1 4 3 4 6',
          cross:'M3 7h17l-4-4 M21 17H4l4 4 M5 11l2 2 3-4 M14 11l2 2 3-4',
          split:'M12 21v-5C12 11 5 12 5 6V3 M2 6l3-3 3 3 M16 6l3-3 3 3 M19 3v4c0 3-2 4-4 5'
        })[id]);
        svg.append(path);mark.append(svg);
      }
      b.append(mark,el('b','','@'+label),el('small','',explanation));
      b.onclick=()=>{
        $('recipient').value='@'+label+' ';
        $('recipient').onchange();
      };
      $('teamRoutes').append(b);
    }
    $('teamStop').onclick=async()=>{
      const r=data?.rounds.at(-1);
      if(!r?.teamKind)return;
      $('teamStop').disabled=true;
      try{
        await Room.post('interrupt',{},r.id);
        toast('已请求停止，已写入的文件保留在项目中。');
        etag='';poll();
      }catch(error){toast(error.message);}
      finally{$('teamStop').disabled=false;}
    };
    document.addEventListener('keydown',e=>{
      if(e.ctrlKey&&e.altKey&&e.key.toLowerCase()==='n'&&!document.querySelector('dialog[open]')){
        e.preventDefault();create();
      }
    });
  }
  function available(target){
    const config=data?.teamConfig;
    if(!config)return false;
    return ['codex','antigravity'].includes(target)?!!config[target]:config.codex&&config.antigravity;
  }
  const accessLabel=mode=>({'read-only':'只读','workspace-write':'工作区可写','full-access':'完整访问'})[mode]||'只读';
  function confirmAccess(){
    return confirm('为本会话开启完整访问？\n\nCodex 和 Antigravity 担任执行方时，可在当前账户权限下读写项目外文件、联网和运行命令，无需逐次确认。自动返工沿用该权限。请只用于可信任务。\n\n规划、讨论和复核保持只读，最终验收仍由你确认。');
  }
  function create(source){
    const config=data?.teamConfig;
    if(!config||posting)return toast('等待工作台连接后再新建。');
    const path=source?.project||readSetting('localStorage','agentOne.project')||'';
    $('teamProject').value=path;
    $('teamProject').readOnly=!!source;
    $('teamBrowse').hidden=!!source;
    $('teamSource').hidden=!source;
    setText($('teamSource'),source?'从「'+(source.title||project(source.project))+'」接续共享文字。定向讨论、附件原件和原生会话不复制，原项目中的文件仍可访问。':'');
    $('teamPermission').value='read-only';
    for(const option of $('teamTarget').options)option.disabled=!available(option.value);
    $('teamTarget').value=available('team')?'team':config.codex?'codex':'antigravity';
    $('teamCriteria').value='';
    $('teamExtra').open=false;
    $('teamLimit').value='1';$('teamLimit').onchange();
    const requestId=crypto.randomUUID();
    drawer(false);
    ModelPicker.open({choosing:true,id:null,worker:'codex',creating:true,
      async submit(pair,worker){
        const project=$('teamProject').value.trim();
        if(!project){$('teamProject').focus();throw Error('请先选择一个项目目录。');}
        const mode=$('teamPermission').value;
        if(mode==='full-access'&&!confirmAccess())throw Error('已取消完整访问，未创建会话。');
        const result=await Room.post('teamCreate',{requestId,project,worker,pair,sourceId:source?.id,
          mode,confirmFullAccess:mode==='full-access',target:$('teamTarget').value,criteria:$('teamCriteria').value,
          limit:Number($('teamLimit').value)},null);
        writeSetting('localStorage','agentOne.project',project);
        return result.taskId;
      }
    });
  }
  function opened(id){
    creating=id;
    $('search').value='';$('collection').value='active';filter='all';choose($('filters').firstElementChild);
    switchMode('team',id);
  }
  async function browse(path){
    const version=++pickerVersion;
    const pick=$('folderPick'),go=$('folderBack'),search=$('folderSearch'),list=$('folderList');
    go.disabled=pick.disabled=true;list.replaceChildren();search.value='';
    $('folderAdd').hidden=$('folderNew').hidden=true;
    setText($('folderPath'),path||'已授权的目录');
    setText($('folderHint'),'正在读取目录…');
    try{
      const {dir,up,entries,more}=await Room.post('teamFolders',{project:path},null);
      if(pickerVersion!==version||!$('folderPicker').open)return;
      setText($('folderPath'),dir||'已授权的目录');
      go.disabled=!dir;go.onclick=()=>browse(up||'');
      pick.disabled=!dir;
      $('folderAdd').hidden=!dir;
      $('folderAdd').onclick=()=>{
        $('folderNew').hidden=!$('folderNew').hidden;
        if(!$('folderNew').hidden){$('folderName').value='';$('folderName').focus();}
      };
      $('folderNew').onsubmit=async e=>{
        e.preventDefault();
        const create=e.target.querySelector('button');
        if(!dir||create.disabled)return;
        create.disabled=true;
        try{
          const item=await Room.post('teamNewProject',{project:dir,name:$('folderName').value.trim()},null);
          if(version===pickerVersion&&$('folderPicker').open){
            $('teamProject').value=item.project;
            $('folderPicker').close();
          }
        }catch(error){setText($('folderHint'),error.message);}
        finally{create.disabled=false;}
      };
      pick.onclick=()=>{$('teamProject').value=dir;$('folderPicker').close();};
      const drawList=()=>{
        list.replaceChildren();
        for(const p of entries){
          const label=dir?project(p):p;
          if(!label.toLowerCase().includes(search.value.trim().toLowerCase()))continue;
          const b=el('button','folderRow');b.title=p;
          const svg=$('heading').querySelector('svg')?.cloneNode(true);
          if(svg)b.append(svg);
          b.append(el('span','',label),el('span','','›'));
          b.onclick=()=>browse(p);
          list.append(b);
        }
        if(!list.children.length)list.append(el('p','blank',search.value?'没有匹配的子目录':'没有可选的子目录'));
        list.scrollTop=0;
      };
      search.oninput=drawList;drawList();search.focus();
      setText($('folderHint'),more?'仅列出前 400 个子目录。也可以直接粘贴完整路径。':'进入目标文件夹，再点击「选择此目录」。');
    }catch(error){
      if(version!==pickerVersion)return;
      go.disabled=false;go.onclick=()=>browse('');setText($('folderHint'),error.message);
    }
  }
  function draw(r){
    for(const b of $('modeSwitch').children){
      const n=b.dataset.mode===mode?0:data?.otherPending||0;
      b.classList.toggle('hasActivity',!!n);
      if(!b.dataset.help)b.dataset.help=b.title;
      b.title=b.dataset.help+(n?' · '+n+' 个会话正在进行或等你处理':'');
    }
    $('empty').hidden=!!r||mode==='team';
    $('teamEmpty').hidden=!!r||mode!=='team';
    $('teamStop').hidden=!r?.teamKind||!(r.status==='running'||r.reviewing||Room.busy(r));
    $('teamStop').setAttribute('aria-label','停止当前任务');
    $('teamHandoff').hidden=mode==='team';
    $('bridgeControls').hidden=mode==='team';
    $('teamControls').hidden=mode!=='team';
    const empty=r?.teamKind==='room'&&!r.messages.length&&!r.sourceTaskId&&tab==='chat';
    $('teamStart').hidden=!empty;
    $('feed').hidden=!!empty;
    $('follow').hidden=!!empty;
    if(empty){
      const target=room().team_default;
      const access=accessLabel(room().team_mode);
      setText($('teamIntroText'),'当前为'+access+'。直接发送给 @'+targets[target][0]+'，也可选下方的协作方式。');
      for(const b of $('teamRoutes').children){
        b.classList.toggle('isDefault',b.dataset.route===target);
        b.disabled=!available(b.dataset.route);
        b.title=b.disabled?'此方式需要启用对应的本机 CLI，请参考安装说明。':'';
      }
    }
    if(creating&&r?.id===creating){
      creating=false;
      requestAnimationFrame(()=>input.focus({preventScroll:true}));
    }
  }
  function receiver(r,who){
    const select=$('recipient');
    for(const option of select.options){
      if(option.dataset.team)option.hidden=!r.teamKind;
      const name=option.value.trim().slice(1).toLowerCase();
      option.disabled=!!r.teamKind&&!!name&&!available(name);
      if(option.value==='@互审 ')setText(option,r.teamKind?'@互审 · 5 次只读调用':'@互审 · 4 次只读调用');
    }
    if(!r.teamKind)return;
    if(r.gate==='retry'){
      const lead=commander(r.worker);
      setText(select.options[0],targets[lead][0]+' · 补充规划');
      input.placeholder='补充资料或要求，发送后由 '+targets[lead][0]+' 重新规划…';
      return who||lead;
    }
    const target=r.status==='running'?r.worker:room().team_default;
    setText(select.options[0],targets[target][0]+(r.status==='running'?' · 补充':target==='team'?' · 自动':' · 默认'));
    input.placeholder=r.status==='running'?'补充要求，或 @ 另一位助手讨论…':'输入消息，或用 @ 选择协作方式…';
    return who||target;
  }
  function guidance(r,who){
    if(!r.teamKind)return '';
    const target=who||room()?.team_default;
    if(r.gate==='retry'&&(!who||who==='team'||who===r.worker))return '发送后由 '+agentName(commander(r.worker))+' 重新规划';
    if(r.status==='running'&&(!who||who==='team'||who===r.worker))return '补充给当前执行方 '+agentName(r.worker);
    if(target==='cross'||target==='互审')return '独立回答、互审、汇总 · 5 次只读调用';
    if(['split','分工'].includes(target))return '并行分析后汇总 · 3 次只读调用';
    if(['chat','讨论'].includes(target))return '先提观点，再补充 · 2 次只读调用';
    if(['all','全部','所有人'].includes(target))return '两位助手分别回答 · 只读';
    const access=accessLabel(r.status==='running'?r.mode:room().team_mode);
    if(target==='team')return access+' · 规划 → 执行 → 复核 → 你验收';
    if(r.status==='running'&&target!==r.worker)return '定向只读讨论';
    return '仅调用 '+targets[target]?.[0]+' · '+access;
  }
  function phases(c){
    return ({
      0:[c.recipient==='all'?'两位助手独立回答':agentName(c.recipient)+' 定向回复'],
      1:['指挥 · 工作方案'],
      2:['独立回答','交叉评审','汇总共识与分歧'],
      3:['指挥 · 初步观点','执行 · 补充意见'],
      4:['并行分析','指挥 · 汇总']
    })[c.planning];
  }
  function replyLabels(r){
    const labels=new Map();
    if(r.teamKind)for(const c of r.consults){
      for(const {seq,stage} of c.progress?.replies||[]){
        const text=phases(c)[stage];
        if(c.planning&&text)labels.set(seq,text);
      }
    }
    return labels;
  }
  return {accessLabel,confirmAccess,setup,initializeProfile,switchMode,create,opened,draw,receiver,guidance,room,phases,replyLabels,available,get mode(){return mode;}};
})();
