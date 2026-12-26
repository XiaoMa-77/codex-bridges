import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {recordNative} from './store.mjs';
import {randomUUID} from 'node:crypto';
import {readdir,lstat} from 'node:fs/promises';
import {lstatSync,realpathSync,rmSync} from 'node:fs';
import {join,relative,resolve,sep,isAbsolute} from 'node:path';
import {idPattern} from './protocol.mjs';

// Derive every deletion target from the database, never from a submitted path.
function archivePaths(db,state,rounds,projects=db.prepare('SELECT DISTINCT project FROM tasks').all()){
  const root=realpathSync.native(state);
  const base=join(root,'tasks');
  const dirs=[];
  for(const {id} of rounds){
    if(!idPattern.test(id))throw Error('历史任务目录格式不受支持，无法安全清理。');
    const dir=join(base,id);
    const entry=lstatSync(dir,{throwIfNoEntry:false});
    if(!entry)continue;
    if(!entry.isDirectory()||entry.isSymbolicLink()||relative(dir,realpathSync.native(dir))!=='')
      throw Error('任务归档目录已改变，请先检查本机存储。');
    for(const {project} of projects){
      const rel=relative(dir,resolve(project));
      if(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))throw Error('归档内包含项目目录，已阻止清理。');
    }
    dirs.push(dir);
  }
  return dirs;
}

const removing=new Set();
export function manageSession(db,state,row,{action,receipt,title},internal=false){
  const id=row.conversation_id;
  if(!internal&&removing.has(id))throw Error('正在处理原生会话，请稍候。');
  db.exec('BEGIN IMMEDIATE');
  let dirs=[],result;
  try{
    const rounds=db.prepare('SELECT * FROM tasks WHERE conversation_id=? ORDER BY rowid').all(id);
    if(rounds.at(-1)?.id!==row.id||rounds.some(r=>r.project!==row.project))
      throw Error('会话已有新一轮，请刷新后重新选择。');
    const meta=db.prepare('SELECT * FROM session_meta WHERE id=?').get(id);
    if(action==='trash'||action==='rename'){
      if(meta?.deleted_at)throw Error('会话已移到回收站。');
    }else if(!['recover','purge'].includes(action)||!meta?.receipt||receipt!==meta.receipt){
      throw Error('回收站记录已变化，请刷新后重试。');
    }
    result={taskId:row.id,conversation:id};
    if(action==='rename'){
      if(typeof title!=='string'||title.length>80||/[\x00-\x1f]/.test(title))throw Error('会话名称限 80 个字符。');
      db.prepare('INSERT INTO session_meta(id,title) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title').run(id,title.trim()||null);
    }else if(action==='recover'){
      if(db.prepare('SELECT 1 FROM native_sessions WHERE conversation=? AND removed IS NOT NULL').get(id))
        throw Error('部分原生会话已经删除，无法恢复原先的关联。可继续清理或仅删除桥接记录。');
      db.prepare('UPDATE session_meta SET deleted_at=NULL,receipt=NULL WHERE id=?').run(id);
    }else{
      const busy=db.prepare(`SELECT 1 FROM tasks t WHERE conversation_id=? AND
        (status='running' OR (reviewer_pid IS NOT NULL AND decision IS NULL AND proposal IS NULL)
         OR EXISTS(SELECT 1 FROM consultations WHERE task=t.id AND stage IN ('working','queued'))
         OR EXISTS(SELECT 1 FROM messages WHERE task_id=t.id AND kind='inbox'))`).get(id);
      if(busy)throw Error('任务正在执行、讨论、投递或复核，请等它结束后再删除。');
      if(action==='trash'){
        const linked=db.prepare('SELECT thread_id FROM conversations WHERE id=? AND project=?').get(id,row.project);
        if(linked&&idPattern.test(linked.thread_id)&&rounds.every(r=>r.worker===row.worker))
          recordNative(db,id,row.worker,linked.thread_id,'worker');
        db.prepare('UPDATE schedules SET enabled=0 WHERE conversation=?').run(id);
        result.receipt=randomUUID();
        db.prepare(`INSERT INTO session_meta(id,deleted_at,receipt) VALUES(?,?,?)
          ON CONFLICT(id) DO UPDATE SET deleted_at=excluded.deleted_at,receipt=excluded.receipt`).run(id,Date.now(),result.receipt);
        // Restoring old work must not silently spend the user's model quota.
        db.prepare("UPDATE tasks SET supervised_at=NULL WHERE conversation_id=? AND status='completed' AND decision IS NULL AND proposal IS NULL").run(id);
      }else{
        if(db.prepare('SELECT 1 FROM tasks WHERE conversation_id<>? AND source_id IN (SELECT id FROM tasks WHERE conversation_id=?)').get(id,id))
          throw Error('其他会话仍在引用这段历史，请先保留来源会话。');
        dirs=archivePaths(db,state,rounds);
        if(internal==='check'){db.exec('COMMIT');return dirs;}
        db.prepare('DELETE FROM schedules WHERE conversation=?').run(id);
        db.prepare('DELETE FROM native_sessions WHERE conversation=?').run(id);
        result.removed=rounds.map(r=>r.id);
        const ids='(SELECT id FROM tasks WHERE conversation_id=?)';
        db.prepare('DELETE FROM deliveries WHERE message IN (SELECT rowid FROM messages WHERE task_id IN '+ids+') OR target IN '+ids).run(id,id);
        for(const table of ['consultations','uploads'])db.prepare('DELETE FROM '+table+' WHERE task IN '+ids).run(id);
        db.prepare('DELETE FROM messages WHERE task_id IN '+ids).run(id);
        db.prepare('DELETE FROM tasks WHERE conversation_id=?').run(id);
        for(const table of ['conversations','rooms','session_meta'])db.prepare('DELETE FROM '+table+' WHERE id=?').run(id);
      }
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  for(const dir of dirs){
    try{rmSync(dir,{recursive:true,force:true,maxRetries:2});}
    catch{result.warning='记录已删除，有归档文件被占用，未能全部清理。';}
  }
  return result;
}

// Count only on demand. Never traverse links or return filesystem paths to the client.
export async function previewPurge(db,state,row,receipt){
  if(removing.has(row.conversation_id))throw Error('正在处理原生会话，请稍候。');
  const dirs=manageSession(db,state,row,{action:'purge',receipt},'check');
  return measure(dirs);
}

async function measure(dirs,categories){
  let bytes=0,files=0,scanned=0;
  const roots=dirs.slice();
  try{
    while(dirs.length){
      const dir=dirs.pop();
      for(const name of await readdir(dir)){
        if(++scanned>10000)return {bytes,files,partial:true};
        const path=join(dir,name),stat=await lstat(path);
        if(stat.isDirectory())dirs.push(path);
        else if(stat.isFile()){
          bytes+=stat.size;files++;
          if(categories){
            const section=relative(roots[0],path).split(sep)[0];
            const key=['inputs','outputs','shared','versions'].includes(section)?section:'other';
            categories[key]=(categories[key]||0)+stat.size;
          }
        }
      }
    }
    return {bytes,files};
  }catch{return {bytes,files,partial:true};}
}

export async function storageReport(db,state,allowed){
  const groups=new Map(),projects=db.prepare('SELECT DISTINCT project FROM tasks').all();
  const rows=db.prepare(`SELECT t.id,t.conversation_id idRoom,t.project,m.title,m.deleted_at FROM tasks t
    LEFT JOIN session_meta m ON m.id=t.conversation_id ORDER BY t.rowid DESC`).all();
  for(const row of rows){
    if(!allowed(row.project))continue;
    if(!groups.has(row.idRoom))groups.set(row.idRoom,{id:row.id,project:row.project,title:row.title,
      trash:!!row.deleted_at,bytes:0,files:0,categories:{},partial:false});
    const group=groups.get(row.idRoom);
    try{
      const dirs=archivePaths(db,state,[row],projects);
      const usage=await measure(dirs,group.categories);
      group.bytes+=usage.bytes;group.files+=usage.files;
      group.partial ||= !!usage.partial;
    }catch{group.partial=true;}
  }
  return [...groups.values()].sort((a,b)=>b.bytes-a.bytes);
}

export function nativeTargets(db,conversation){
  return db.prepare(`SELECT assistant,thread,role,removed,
    EXISTS(SELECT 1 FROM native_sessions x WHERE x.conversation<>n.conversation AND x.assistant=n.assistant
      AND lower(x.thread)=lower(n.thread)) OR EXISTS(SELECT 1 FROM conversations c WHERE c.id<>n.conversation
      AND lower(c.thread_id)=lower(n.thread)) AS shared
    FROM native_sessions n WHERE conversation=? ORDER BY role,thread`).all(conversation)
    .filter(t=>idPattern.test(t.thread)&&['codex','antigravity'].includes(t.assistant));
}

// Invoke only the installed programs and the exact UUID registered by the bridge.
// Never fall back to a title, a project match, an age filter or a directory sweep.
export async function removeNative(settings,target,run=promisify(execFile)){
  const {assistant,thread}=target;
  if(typeof thread!=='string'||!idPattern.test(thread)||target.shared||target.removed)throw Error('原生会话无法唯一确认。');
  const options={windowsHide:true,timeout:30000,maxBuffer:256*1024};
  if(assistant==='codex'&&settings.codex){
    await run(settings.codex,['delete','--force',thread],options);
  }else if(assistant==='antigravity'&&settings.agy){
    const args=['conversations','clean'];
    const {stdout}=await run(settings.agy,[...args,'--dry-run',thread],options);
    if(!/^Matched 1 conversation\(s\) to delete/m.test(stdout)||
       !stdout.split(/\r?\n/).some(line=>line.trim().split(/\s/)[0]?.toLowerCase()===thread.toLowerCase()))
      throw Error('无法唯一匹配 Antigravity 会话。');
    await run(settings.agy,[...args,'--yes',thread],options);
  }else throw Error('未配置对应的命令行工具。');
}

// Native providers cannot share a database transaction. Record each success and
// keep the bridge records available for retry if any provider returns an error.
export async function purgeSession(db,settings,row,input,remove=removeNative){
  if(input.confirmation!=='删除')throw Error('请先输入“删除”确认。');
  const ids=input.native??[];
  if(!Array.isArray(ids)||new Set(ids).size!==ids.length)throw Error('删除范围无效。');
  if(!ids.length)return manageSession(db,settings.state,row,input);
  const id=row.conversation_id;
  if(removing.has(id))throw Error('正在处理原生会话，请稍候。');
  removing.add(id);
  try{
    manageSession(db,settings.state,row,input,'check');
    const targets=nativeTargets(db,id);
    const selected=ids.map(key=>targets.find(t=>t.assistant+':'+t.thread===key));
    if(selected.some(t=>!t||t.shared||t.removed||!(t.assistant==='codex'?settings.codex:settings.agy)))
      throw Error('会话关联或本机配置已变化，请重新打开回收站核对。');
    for(const target of selected){
      try{await remove(settings,target);}
      catch{
        const name=target.assistant==='codex'?'Codex':'Antigravity';
        throw Error(name+' 未确认删除成功。桥接记录仍在回收站，请核对客户端后重试。已删除的原生会话无法撤销。');
      }
      db.prepare('UPDATE native_sessions SET removed=? WHERE conversation=? AND assistant=? AND thread=?')
        .run(Date.now(),id,target.assistant,target.thread);
    }
    return manageSession(db,settings.state,row,input,true);
  }finally{removing.delete(id);}
}
