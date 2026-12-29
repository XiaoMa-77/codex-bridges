import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {AppServer} from './app-server.mjs';

const execute=promisify(execFile);
const valid=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9._:/+-]{0,149}$/i.test(s);
const levels=['none','minimal','low','medium','high','xhigh','max','ultra','persistent'];

export function codexCatalog(data,configured,effort){
  const options=[];
  for(const m of data){
    if(!valid(m.model)||m.hidden)continue;
    const efforts=(m.supportedReasoningEfforts||[]).map(e=>e.reasoningEffort).filter(e=>levels.includes(e));
    const preferred=m.model===configured&&efforts.includes(effort)?effort:m.defaultReasoningEffort;
    options.push({id:m.model,name:m.model,efforts,preferred:efforts.includes(preferred)?preferred:null});
  }
  if(valid(configured)&&!options.some(m=>m.id===configured)){
    const known=levels.includes(effort)?[effort]:[];
    options.unshift({id:configured,name:configured,efforts:known,preferred:known[0]});
  }
  return {options,configured:valid(configured)?configured:null,effort:levels.includes(effort)?effort:null};
}

export function agyCatalog(text,help){
  if(!/--model\b/.test(help))throw Error('Unsupported CLI');
  const groups=new Map();
  for(const line of text.split(/\r?\n/)){
    const [id,label]=line.trim().split(/\t+/,2);
    if(!valid(id)||!label)continue;
    // agy lists concrete variants. Preserve the exact ID rather than guessing a combination.
    const suffix=id.split('-').at(-1);
    const variant=levels.includes(suffix)&&label.toLowerCase().endsWith('('+suffix+')');
    const key=variant?id.slice(0,-suffix.length-1):id;
    const name=variant?label.slice(0,-suffix.length-2).trim():label;
    if(!groups.has(key))groups.set(key,{id:key,name,efforts:[],variants:{}});
    const entry=groups.get(key);
    if(variant){
      entry.variants[suffix]=id;
      if(!entry.efforts.includes(suffix))entry.efforts.push(suffix);
    }
  }
  for(const group of groups.values())group.efforts.sort((a,b)=>levels.indexOf(a)-levels.indexOf(b));
  if(!groups.size)throw Error('No models');
  return {options:[...groups.values()],effortFlag:/--effort\b/.test(help)};
}

async function discover(settings,agent){
  if(agent==='antigravity'){
    if(!settings.agy)return {options:[],unavailable:true};
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^CODEX_|^OPENAI_/i.test(k)));
    const read=args=>execute(settings.agy,args,{windowsHide:true,timeout:20000,env});
    const [list,help]=await Promise.all([read(['models']),read(['--help'])]);
    return agyCatalog(list.stdout,help.stdout+help.stderr);
  }
  const server=new AppServer(settings.codex,settings.roots[0]);
  try{
    await server.initialize();
    const rows=[];
    let cursor;
    do{
      const page=await server.request('model/list',{limit:100,cursor});
      rows.push(...page.data);
      cursor=page.nextCursor;
    }while(cursor&&rows.length<500);
    return codexCatalog(rows,server.model,server.effort);
  }finally{server.stop();}
}

// Only values from the local CLI catalogs may become command arguments.
export function validatePair(catalog,pair,previous){
  const selected={};
  for(const agent of ['codex','antigravity']){
    const choice=pair?.[agent],list=catalog[agent];
    if(choice===null){selected[agent]=null;continue;}
    // Keep an existing setting even when the provider's catalog is temporarily unavailable.
    if(choice?.keep===true && previous?.[agent]){selected[agent]=previous[agent];continue;}
    const model=list?.options.find(m=>m.id===choice?.model);
    const effort=choice?.effort;
    if(!model||(model.efforts.length?!model.efforts.includes(effort):effort!==null))
      throw Error('模型或思考强度不可用，请刷新模型列表后重新选择。');
    selected[agent]={model:model.variants?.[effort]||model.id,effort};
    if(agent==='antigravity'&&effort&&!list.effortFlag)selected[agent].embedded=true;
  }
  return selected;
}

export function modelCatalog(load=discover){
  const cache=new Map();
  return async(settings,agent)=>{
    if(!['codex','antigravity'].includes(agent))throw Error('未知助手');
    const key=JSON.stringify([agent,settings.codex,settings.agy,settings.roots[0]]);
    let hit=cache.get(key);
    if(!hit||hit.until<Date.now()){
      hit={until:Date.now()+60000,value:load(settings,agent).catch(()=>({options:[],error:true}))};
      cache.set(key,hit);
    }
    const list=await hit.value;
    if(list.error&&cache.get(key)===hit)cache.delete(key);
    return list;
  };
}

export function readModels(db,conversation){
  const raw=db.prepare('SELECT models FROM rooms WHERE id=?').get(conversation)?.models;
  return raw==='pending'?'pending':JSON.parse(raw||'null');
}

export function confirmModels(db,row,pair,worker){
  if(worker!==undefined&&!['codex','antigravity'].includes(worker))throw Error('无效执行方。');
  db.exec('BEGIN IMMEDIATE');
  try{
  const result=db.prepare("UPDATE rooms SET models=? WHERE id=? AND models='pending' AND NOT EXISTS(SELECT 1 FROM session_meta WHERE id=rooms.id AND deleted_at IS NOT NULL) AND EXISTS(SELECT 1 FROM tasks WHERE id=? AND (status='running' OR decision='branch'))")
    .run(JSON.stringify(pair),row.conversation_id,row.id);
  if(!result.changes)throw Error('会话状态已变化或已在其他窗口确认。请刷新查看。');
  db.prepare('UPDATE tasks SET model_choices=? WHERE id=?').run(JSON.stringify(pair),row.id);
  if(worker!==undefined){
    // Keep the ingress route stable: the queued job still lives in that daemon.
    const changed=db.prepare("UPDATE tasks SET transport=coalesce(transport,worker),worker=? WHERE id=? AND launching IS NULL AND (status='running' OR decision='branch')").run(worker,row.id);
    if(!changed.changes)throw Error('任务已启动，不能更换执行方。');
  }
  if(worker!==undefined)db.prepare('UPDATE rooms SET next_worker=? WHERE id=?').run(worker,row.conversation_id);
  db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}

// This preference only affects future execution rounds. Historical workers are immutable.
export function nextWorker(db,row){
  const selected=db.prepare('SELECT next_worker FROM rooms WHERE id=?').get(row.conversation_id)?.next_worker;
  return ['codex','antigravity'].includes(selected)?selected:row.worker;
}
export function roundModels(db,row){
  const raw=row.model_choices;
  return raw!=null?JSON.parse(raw):readModels(db,row.conversation_id);
}

export function freezeModels(db,row){
  if(row.model_choices!=null)return JSON.parse(row.model_choices);
  const pair=readModels(db,row.conversation_id);
  const snapshot=pair==='pending'?null:pair;
  db.prepare('UPDATE tasks SET model_choices=? WHERE id=? AND model_choices IS NULL').run(JSON.stringify(snapshot),row.id);
  return snapshot;
}

export function switchWorker(db,row,worker,expected,pair,expectedModels){
  if(!['codex','antigravity'].includes(worker))throw Error('无效执行方。');
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!db.prepare(`SELECT 1 FROM tasks WHERE id=? AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.conversation_id=tasks.conversation_id AND t.rowid>tasks.rowid)
        AND NOT EXISTS(SELECT 1 FROM session_meta s WHERE s.id=tasks.conversation_id AND s.deleted_at IS NOT NULL)`).get(row.id))
      throw Error('会话已变化，请刷新后切换。');
    if(readModels(db,row.conversation_id)==='pending')throw Error('请先确认本会话的模型和角色。');
    const before=nextWorker(db,row);
    if(expected!==before)throw Error('角色已在其他窗口变化，请刷新。');
    const current=readModels(db,row.conversation_id);
    if(pair!==undefined){
      if(JSON.stringify(expectedModels)!==JSON.stringify(current))throw Error('模型设置已在其他窗口变化，请刷新。');
      // Preserve the choices of previous rounds, including the active worker and its eventual reviewer.
      db.prepare("UPDATE tasks SET model_choices=? WHERE conversation_id=? AND model_choices IS NULL").run(JSON.stringify(current),row.conversation_id);
      db.prepare('INSERT INTO rooms(id,models) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET models=excluded.models').run(row.conversation_id,JSON.stringify(pair));
      if(JSON.stringify(pair)!==JSON.stringify(current)){
        const describe=agent=>pair[agent]?pair[agent].model+' / '+(pair[agent].effort||'随 CLI'):'CLI 默认';
        db.prepare("INSERT INTO messages(task_id,kind,body,at) VALUES(?,'control',?,?)").run(row.id,'用户更新下一轮模型：Codex '+describe('codex')+'；Antigravity '+describe('antigravity'),Date.now());
      }
    }
    if(worker!==before){
      db.prepare('INSERT INTO rooms(id,next_worker) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET next_worker=excluded.next_worker').run(row.conversation_id,worker);
      const label=worker==='codex'?'Antigravity 指挥 / Codex 执行':'Codex 指挥 / Antigravity 执行';
      db.prepare("INSERT INTO messages(task_id,kind,body,at) VALUES(?,'control',?,?)").run(row.id,'用户切换协作角色：'+label+'（下一执行轮生效）',Date.now());
    }
    db.exec('COMMIT');
    return worker;
  }catch(error){db.exec('ROLLBACK');throw error;}
}
