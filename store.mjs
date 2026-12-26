import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { verifyFiles } from './shared.mjs';
import { DatabaseSync } from 'node:sqlite';

export function openStore(stateDir) {
  const db = new DatabaseSync(join(stateDir, 'tasks.sqlite'));
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, project TEXT NOT NULL, project_key TEXT NOT NULL,
      mode TEXT NOT NULL, status TEXT NOT NULL, owner TEXT NOT NULL, updated INTEGER NOT NULL,
      result TEXT, error TEXT, truncated INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, project TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_project ON tasks(project_key) WHERE status = 'running';
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(tasks)').all().map(column => column.name));
    for (const [name, type] of Object.entries({
      worker: "TEXT NOT NULL DEFAULT 'codex'", attachments:'TEXT', outputs:'TEXT', source_id:'TEXT', executor_pid:'INTEGER', phase: 'TEXT', preview: 'TEXT', live: 'TEXT', created: 'INTEGER', launching: 'INTEGER',
      started: 'INTEGER', first_output: 'INTEGER', finished: 'INTEGER', cold: 'INTEGER', server_ready: 'INTEGER',
      supervised_at:'INTEGER', reviewer_pid:'INTEGER', proposal: 'TEXT', criteria: 'TEXT', parent_id: 'TEXT', decision: 'TEXT', evidence: 'TEXT', feedback: 'TEXT',
      reviewed: 'INTEGER', request_id: 'TEXT', request_hash: 'TEXT', activity: 'TEXT', model: 'TEXT', assignment: 'TEXT',
    })) {
      if (!columns.has(name)) db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${type}`);
    }
    // Pre-upgrade history has no supervisor and must not appear as outstanding work.
    if (!columns.has('decision')) db.exec("UPDATE tasks SET decision='untracked' WHERE status='completed'");
    db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        task_id TEXT NOT NULL REFERENCES tasks(id), kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS deliveries (
        message INTEGER PRIMARY KEY, request TEXT NOT NULL UNIQUE, owner_pid INTEGER NOT NULL, target TEXT
      );
      CREATE INDEX IF NOT EXISTS pending_messages ON messages(task_id) WHERE kind='inbox';
      CREATE INDEX IF NOT EXISTS pending_reviews ON tasks(finished) WHERE status='completed' AND decision IS NULL AND proposal IS NULL;
      CREATE INDEX IF NOT EXISTS messages_by_task ON messages(task_id, at);
      CREATE UNIQUE INDEX IF NOT EXISTS one_revision ON tasks(parent_id) WHERE parent_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS one_request ON tasks(project_key,request_id) WHERE request_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS tasks_by_conversation ON tasks(conversation_id, created);
    `);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return db;
}

export function reviewState(row) {
  if (row.decision) return row.decision;
  if (row.proposal) return 'awaiting_user';
  if (row.status === 'completed') return 'pending';
  return row.status === 'running' ? 'working' : 'incomplete';
}

export function findRequest(db, key, requestId, requestHash) {
  if (!requestId) return;
  const saved = db.prepare('SELECT id, request_hash FROM tasks WHERE project_key=? AND request_id=?')
    .get(key, requestId);
  if (saved && saved.request_hash !== requestHash) {
    throw new Error('requestId already belongs to different instructions. Use a new requestId for a new assignment.');
  }
  return saved?.id;
}

export function replayReview(db, row, review) {
  if (!row.decision) return;
  if (row.decision !== review.decision || row.evidence !== review.evidence || row.feedback !== review.feedback) {
    throw new Error('This round has already been reviewed. Retrieve the latest round with codex_recent.');
  }
  if (row.decision === 'revise') {
    return db.prepare('SELECT id FROM tasks WHERE parent_id=?').get(row.id).id;
  }
  return row.id;
}

export function recordReview(db, id, review) {
  const { decision, evidence, feedback } = review;
  if (decision !== 'revise') throw Error('Only the user can close a discussion.');
  const changed = db.prepare(`UPDATE tasks SET decision=?, evidence=?, feedback=?, reviewed=?
    WHERE id=? AND decision IS NULL AND status='completed'
      AND NOT EXISTS (SELECT 1 FROM tasks later WHERE later.conversation_id=tasks.conversation_id AND later.rowid>tasks.rowid)
      AND NOT EXISTS (SELECT 1 FROM messages WHERE task_id=tasks.id AND kind='inbox' AND rowid<>?)`)
    .run(decision, evidence, feedback, Date.now(), id,review.inboxId??0);
  if (!changed.changes) throw new Error('Review requires the latest completed, unreviewed round. Reload codex_recent.');
}

// A rejected review and its replacement round must either both commit or both roll back.
export function reserveTask(db, job, prompt, review, prepareDelivery) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (review) recordReview(db, review.id, review);
    const now = Date.now();
    db.prepare(`INSERT INTO tasks
      (id, conversation_id, project, project_key, mode, status, owner, updated, phase, preview,
       created, criteria, parent_id, request_id, request_hash, assignment, worker, attachments,source_id,executor_pid)
      VALUES (?, ?, ?, ?, ?, 'running', ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(job.id, job.conversation, job.project, job.key, job.mode, job.owner, now,
        prompt.trim().replace(/\s+/g, ' ').slice(0, 160), now, job.criteria, review?.id ?? null,
        job.requestId, job.requestHash, prompt, job.worker ?? 'codex', JSON.stringify(job.files??[]),job.sourceId??null,process.pid);
    db.prepare('UPDATE tasks SET supervised_at=? WHERE id=?').run(now,job.id);
    if(job.inboxId){
      prepareDelivery();
      settleDelivery(db,job.inboxId,job.id);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    if (error.message.includes('UNIQUE constraint failed: tasks.project_key')) {
      const running = db.prepare("SELECT id FROM tasks WHERE status='running' AND project_key=?").get(job.key);
      if (running) throw new Error('Project busy. Use codex_wait with taskId ' + running.id + ' before sending new work.');
    }
    throw error;
  }
}

export function checkReview(db,row){
  if(db.prepare("SELECT 1 FROM tasks WHERE project_key=? AND status='running'").get(row.project_key))
    throw Error('项目有其他任务正在运行，请稍后复核。');
  verifyFiles(db,row);
}

// Proposals never set a final decision. A later proposal invalidates all older buttons.
export function propose(db,id,kind,evidence){
  const proposal={id:randomUUID(),kind,evidence,at:Date.now()};
  const update=db.prepare(`UPDATE tasks SET proposal=? WHERE id=? AND decision IS NULL AND status='completed'
    AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.conversation_id=tasks.conversation_id AND t.rowid>tasks.rowid)
    AND NOT EXISTS(SELECT 1 FROM messages WHERE task_id=tasks.id AND kind='inbox')`);
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!update.run(JSON.stringify(proposal),id).changes)throw Error('Reload the latest round before proposing acceptance.');
    if(kind==='ready')checkReview(db,db.prepare('SELECT * FROM tasks WHERE id=?').get(id));
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
}

// Only the authenticated local discussion page calls this. No MCP tool can confirm.
export function participate(db,id,{action,text,proposalId,messageId=randomUUID()}){
  db.exec('BEGIN IMMEDIATE');
  try {
    if(action==='message'){
      const prior=db.prepare('SELECT d.*,m.task_id,m.body,m.kind FROM deliveries d JOIN messages m ON m.rowid=d.message WHERE request=?').get(messageId);
      if(prior){
        if(prior.task_id!==id || prior.body!==text?.trim())throw Error('消息编号冲突，请重新输入。');
        if(prior.target){
          db.exec('COMMIT');
          return {taskId:prior.target};
        }
        if(prior.kind==='undelivered')db.prepare('DELETE FROM deliveries WHERE message=?').run(prior.message);
      }
    }
    const row=db.prepare(`SELECT * FROM tasks WHERE id=? AND (decision IS NULL OR decision='accept') AND status IN ('running','completed')
      AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.conversation_id=tasks.conversation_id AND t.rowid>tasks.rowid)`).get(id);
    if(!row)throw Error('当前轮已结束或已有新一轮，请刷新。');
    if(db.prepare("SELECT 1 FROM messages WHERE task_id=? AND kind='inbox'").get(id))
      throw Error('上一条消息正在投递，请稍后发送。');
    const proposal=JSON.parse(row.proposal||'null');
    const now=Date.now();
    let kind,body;
    if(action==='confirm'){
      if(row.decision || row.status!=='completed'||!proposal||proposal.kind!=='ready'||proposal.id!==proposalId)
        throw Error('复核意见已变化，请查看最新结果后再确认。');
      checkReview(db,row);
      db.prepare("UPDATE tasks SET decision='accept',evidence=?,reviewed=? WHERE id=?").run(proposal.evidence,now,id);
      kind='confirmed';
      body='确认验收通过';
    }else if(action==='message' && typeof text==='string' && text.trim() && text.length<=12000){
      kind='inbox';
      body=text.trim();
    }else throw Error('请填写 1 至 12000 字的消息。');
    const result=db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run(id,kind,body,now);
    if(kind==='inbox') db.prepare('INSERT INTO deliveries(message,request,owner_pid) VALUES (?,?,?)')
      .run(result.lastInsertRowid,messageId,process.pid);
    db.exec('COMMIT');
    return result.lastInsertRowid;
  }catch(error){db.exec('ROLLBACK');throw error;}
}

// Commit the receipt together with a revision, before the proxy can lose its response.
export function settleDelivery(db,message,target=null){
  const own=!db.isTransaction;
  if(own)db.exec('BEGIN IMMEDIATE');
  try{
    const receipt=db.prepare("SELECT d.target,m.kind FROM deliveries d JOIN messages m ON m.rowid=d.message WHERE d.message=?").get(message);
    if(receipt?.kind==='inbox'){
      db.prepare('UPDATE deliveries SET target=? WHERE message=?').run(target,message);
      db.prepare('UPDATE messages SET kind=? WHERE rowid=?').run(target?'user':'undelivered',message);
    }else if(target && receipt?.target!==target)throw Error('Delivery is no longer pending.');
    if(own)db.exec('COMMIT');
    return receipt?.target??target;
  }catch(error){
    if(own)db.exec('ROLLBACK');
    throw error;
  }
}

export function cleanExpired(db) {
  const cutoff=Date.now()-90000;
  for(const row of db.prepare("SELECT id,executor_pid FROM tasks WHERE status='running' AND updated<?").all(cutoff)){
    if(alive(row.executor_pid))continue;
    db.prepare(`UPDATE tasks SET status='failed', finished=?, error='Executor stopped before the result was recorded. Submit a new task to retry.'
      WHERE id=? AND status='running' AND updated<?`).run(Date.now(),row.id,cutoff);
  }
}

export function alive(pid){
  if(!pid)return false;
  try { process.kill(pid,0); return true; }
  catch(error){ return error.code!=='ESRCH'; }
}

// Do not replay uncertain user instructions after a crash. Preserve them for manual retry.
export function recoverDeliveries(db){
  for(const row of db.prepare("SELECT m.rowid id,d.owner_pid FROM messages m LEFT JOIN deliveries d ON d.message=m.rowid WHERE m.kind='inbox'").all()){
    if(!alive(row.owner_pid))db.prepare("UPDATE messages SET kind='undelivered' WHERE rowid=? AND kind='inbox'").run(row.id);
  }
}

export function userPage(db,conversation,before=Number.MAX_SAFE_INTEGER){
  if(!Number.isSafeInteger(before)||before<1)throw Error('Invalid userBefore cursor.');
  const userMessages=[];
  let budget=24000,nextUserBefore=null;
  const rows=db.prepare(`SELECT m.rowid id,m.task_id taskId,m.body,m.at FROM messages m JOIN tasks t ON t.id=m.task_id
    WHERE t.conversation_id=? AND m.kind IN ('user','confirmed') AND m.rowid<? ORDER BY m.rowid DESC`);
  for(const row of rows.iterate(conversation,before)){
    if(userMessages.length && (budget<row.body.length || userMessages.length>=200)){
      nextUserBefore=userMessages.at(-1).id;
      break;
    }
    userMessages.push(row);
    budget-=row.body.length;
  }
  return {userMessages:userMessages.reverse(),nextUserBefore};
}
