import {annotate,experiment,minutes} from './notebook.mjs';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {checkText} from './protocol.mjs';
import {queueConsult} from './forum.mjs';
import {deleted} from './store.mjs';

// Derive a short title locally. No prompt or paper is sent to a naming service.
export function topic(preview,project){
  const line=preview?.replace(project,'').replace(/^(?:请|帮我|在当前项目目录|在当前项目中|在只读模式下|\s)+/,'')
    .split(/[\n。！？；]| 已提供附件 /)[0]?.trim();
  if(!line||line.startsWith('User joined the discussion')||line.length<3)return null;
  return [...line].slice(0,28).join('')+(line.length>28?'…':'');
}

export function attention(row){
  if(['authorize','approve','review','retry'].includes(row.gate))return '阶段待确认';
  if(row.status==='failed'||row.status==='interrupted')return '执行异常';
  if(row.decision==='blocked')return '验收受阻';
  if(!row.decision&&row.proposal)return JSON.parse(row.proposal).kind==='ready'?'等你验收':'需要补充意见';
  if(row.consult==='failed')return '讨论中断';
  if(row.cross&&row.consult==='done'&&!row.resolved)return '互审待裁决';
  if(row.paused)return '派单已暂停';
  if(row.status==='completed'&&!row.decision&&!row.supervised_at&&!row.reviewer_pid)return '复核待启动';
  return null;
}

function atomic(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{const value=fn();db.exec('COMMIT');return value;}
  catch(error){db.exec('ROLLBACK');throw error;}
}

// A branch contains only saved text through the selected point. Never clone a
// native thread (it already knows the future), private consultations or files.
function branch(db,row,point){
  const history=[];
  const turns=db.prepare('SELECT * FROM tasks WHERE conversation_id=? AND project_key=? ORDER BY rowid').all(row.conversation_id,row.project_key);
  const messages=db.prepare('SELECT rowid seq,* FROM messages WHERE task_id=? ORDER BY rowid');
  for(const turn of turns){
    const last=turn.id===row.id,items=messages.all(turn.id);
    const selected=last&&items.find(m=>m.seq===point);
    const visible=m=>!['undelivered','inbox'].includes(m.kind)&&(!/^(ask|reply):/.test(m.kind)||/^(ask|reply):all:/.test(m.kind));
    if(last&&!((point==='assignment')||(point==='result'&&turn.result&&turn.finished)||(point==='proposal'&&turn.proposal)||(selected&&visible(selected))))
      throw Error('请选择已保存的共享消息。定向讨论不会复制到分支。');
    const end=!last?Infinity:point==='assignment'?-1:point==='result'?turn.finished:point==='proposal'?JSON.parse(turn.proposal).at:selected.at;
    const log={request:turn.assignment||turn.preview,criteria:turn.criteria,
      messages:items.filter(m=>visible(m)&&(selected?m.seq<=selected.seq:m.at<=end&&(point!=='result'||!last||m.at<end))).map(m=>[m.kind,m.body])};
    if(turn.finished&&(turn.finished<end||turn.finished===end&&(!last||point==='result'||point==='proposal')))log.result=turn.result;
    if(turn.proposal&&(!last||point==='proposal'||JSON.parse(turn.proposal).at<end))log.review=JSON.parse(turn.proposal).evidence;
    history.push(log);
    if(last)break;
  }
  const id=randomUUID(),at=Date.now();
  const body=history.map((item,i)=>[
    '第 '+(i+1)+' 轮 · '+item.request,item.criteria&&'验收标准 · '+item.criteria,
    ...item.messages.map(([kind,text])=>kind+' · '+text),
    item.result&&'结果 · '+item.result,item.review&&'复核意见 · '+item.review
  ].filter(Boolean).join('\n')).join('\n\n');
  const assignment=body.length<=60000?body:'上下文已截取首尾，缺失部分请回到来源查阅。\n'+body.slice(0,8000)+'\n…\n'+body.slice(-51000);
  const title='分支 · '+(topic(row.preview,row.project)||'独立讨论');
  db.prepare("INSERT INTO tasks(id,conversation_id,project,project_key,worker,mode,workflow,status,decision,owner,created,updated,finished,source_id,assignment,preview) VALUES(?,?,?,?,?,'read-only','discuss','completed','branch','monitor',?,?,?,?,?,?)")
    .run(id,id,row.project,row.project_key,row.worker,at,at,at,row.id,assignment,title);
  if(row.team_kind){
    db.prepare("UPDATE tasks SET team_kind='room',decision='team',transport=?,workflow='fast',criteria=? WHERE id=?").run(row.transport,row.criteria,id);
    db.prepare("INSERT INTO rooms(id,models,next_worker,team_default,team_limit,team_mode) SELECT ?,models,next_worker,'chat',0,'read-only' FROM rooms WHERE id=?").run(id,row.conversation_id);
  }else if(existsSync(join(import.meta.dirname,'monitor-config.json'))||db.prepare('SELECT models FROM rooms WHERE id=?').get(row.conversation_id)?.models)
    db.prepare("INSERT INTO rooms(id,models) VALUES(?,'pending')").run(id);
  return {taskId:id};
}

export function researchAction(db,row,input,now=Date.now()){
  const key=row.project_key,room=row.conversation_id;
  return atomic(db,()=>{
    if(deleted(db,room))throw Error('会话已移入回收站');
    switch(input.op){
      case 'experiment':return experiment(db,row);
      case 'minutes':return minutes(db,row);
      case 'annotate':return annotate(db,row,input);
      case 'open':
        return {notes:db.prepare('SELECT body,revision FROM project_notes WHERE project=?').get(key),
          templates:db.prepare('SELECT name,body FROM templates WHERE project=? ORDER BY name').all(key),
          schedules:db.prepare('SELECT s.*,c.stage FROM schedules s LEFT JOIN consultations c ON c.id=s.last_call WHERE conversation=? ORDER BY due').all(room)};
      case 'notes':{
        if(typeof input.body!=='string'||input.body.length>8000)throw Error('项目记忆限 8000 字');
        const saved=db.prepare('SELECT revision FROM project_notes WHERE project=?').get(key);
        if(saved?.revision!==input.revision)throw Error('记忆已在别处更新，请重新打开后核对。');
        const revision=randomUUID();
        db.prepare('INSERT OR REPLACE INTO project_notes VALUES(?,?,?)').run(key,input.body.trim(),revision);
        return {revision};
      }
      case 'template':{
        const name=checkText(input.name,'模板名',40).trim();
        if(input.remove===true)db.prepare('DELETE FROM templates WHERE project=? AND name=?').run(key,name);
        else{
          const body=checkText(input.body,'模板',12000).trim();
          if(!db.prepare('INSERT OR IGNORE INTO templates VALUES(?,?,?)').run(key,name,body).changes)throw Error('模板名已存在，请更换名称。');
        }
        break;
      }
      case 'branch':return branch(db,row,input.point);
      case 'schedule':{
        const {recipient,due,frequency}=input;
        if(!['codex','antigravity','all'].includes(recipient)||!['once','daily','weekly'].includes(frequency)||
          !Number.isSafeInteger(due)||due<=now||due>now+366*86400000)throw Error('请选择一年内的未来时间、有效频率和助手。');
        const question=checkText(input.body,'定时任务',12000).trim();
        if(db.prepare('SELECT 1 FROM schedules WHERE conversation=? AND due=? AND question=? AND recipient=?').get(room,due,question,recipient))
          throw Error('相同定时任务已存在');
        db.prepare('INSERT INTO schedules(id,conversation,recipient,question,due,frequency) VALUES(?,?,?,?,?,?)')
          .run(randomUUID(),room,recipient,question,due,frequency);
        break;
      }
      case 'cancelSchedule':
        if(!db.prepare('DELETE FROM schedules WHERE id=? AND conversation=?').run(input.id,room).changes)throw Error('计划已变化');
        break;
      default:throw Error('不支持的科研操作');
    }
    return {taskId:row.id};
  });
}

// Claim and enqueue in a single transaction across monitor processes.
// Coalesce missed occurrences, preserving local wall time across DST.
export function scheduleDue(db,allowed,now=Date.now()){
  const due=db.prepare('SELECT id FROM schedules WHERE enabled=1 AND due<=? ORDER BY due').all(now);
  for(const {id} of due)atomic(db,()=>{
    const job=db.prepare('SELECT * FROM schedules WHERE enabled=1 AND id=? AND due<=?').get(id,now);
    if(!job||deleted(db,job.conversation))return;
    const row=db.prepare('SELECT * FROM tasks WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1').get(job.conversation);
    if(!row||!allowed(row.project)||(row.reviewer_pid&&!row.proposal&&!row.decision)||row.gate)return;
    const prefs=db.prepare('SELECT * FROM rooms WHERE id=?').get(job.conversation);
    if(prefs?.paused||prefs?.archived||prefs?.models==='pending')return;
    const usage=db.prepare('SELECT SUM(tokens) tokens,COUNT(*) turns FROM tasks WHERE conversation_id=?').get(job.conversation);
    if(prefs?.budget&&usage.tokens>=prefs.budget||prefs?.rounds&&usage.turns>=prefs.rounds)return;
    if(db.prepare("SELECT 1 FROM tasks WHERE project_key=? AND status='running'").get(row.project_key)||
      db.prepare("SELECT 1 FROM consultations WHERE task=? AND stage IN ('queued','working')").get(row.id)||
      db.prepare("SELECT 1 FROM messages WHERE task_id=? AND kind='inbox'").get(row.id))return;
    const call=randomUUID(),next=new Date(job.due),repeat=job.frequency!=='once';
    if(repeat){
      const step=job.frequency==='weekly'?7:1;
      const missed=Math.max(1,Math.floor((now-job.due)/(step*86400000)));
      next.setDate(next.getDate()+missed*step);
      while(+next<=now)next.setDate(next.getDate()+step);
    }
    db.prepare("INSERT INTO messages VALUES(?,'control',?,?)").run(row.id,'定时只读检查 · '+new Date(job.due).toLocaleString('zh-CN'),now);
    queueConsult(db,row,call,job.recipient,job.question);
    db.prepare('UPDATE schedules SET enabled=?,due=?,last_call=? WHERE id=?').run(+repeat,+next,call,id);
  });
}
