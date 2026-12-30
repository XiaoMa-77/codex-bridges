import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,mkdirSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,recordNative,reserveTask,participate,settleDelivery} from '../src/store.mjs';
import {manageSession,nativeTargets,previewPurge,purgeSession,removeNative} from '../src/recycle.mjs';
import {snapshot} from '../src/monitor.mjs';
import {reviewDue} from '../src/supervision.mjs';

function fixture(t){
  const state=realpathSync.native(mkdtempSync(join(tmpdir(),'recycle-')));
  const db=openStore(state),project=join(state,'workspace');
  t.after(()=>{db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});});
  mkdirSync(project);writeFileSync(join(project,'keep.txt'),'untouched');
  const newJob=(conversation=randomUUID(),sourceId=null)=>{
    const id=randomUUID();
    reserveTask(db,{id,conversation,project,key:project,owner:'test',mode:'read-only',criteria:null,requestId:null,requestHash:null,sourceId},'test');
    db.prepare("UPDATE tasks SET status='completed',result='ok',finished=1 WHERE id=?").run(id);
    mkdirSync(join(state,'tasks',id),{recursive:true});
    writeFileSync(join(state,'tasks',id,'saved.txt'),'test');
    return db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  };
  const act=(row,action,receipt)=>manageSession(db,state,row,{action,receipt});
  return {state,db,project,newJob,act};
}

test('trash is reversible, excludes hidden tasks from supervision and blocks stale purge',async t=>{
  const {state,db,project,newJob,act}=fixture(t);
  const first=newJob(),last=newJob(first.conversation_id);
  assert.throws(()=>act(first,'trash'),/新一轮/);
  manageSession(db,state,last,{action:'rename',title:'my report'});
  assert.equal(snapshot(db,[project],last.id,'report').tasks[0].match,true);
  const a=act(last,'trash');
  const view=snapshot(db,[project],first.id);
  assert.equal(view.tasks.length,0);
  assert.equal(view.rounds.length,0);
  assert.equal(view.trash[0].count,2);
  assert.equal(snapshot(db,[],last.id).trash,undefined);
  assert.throws(()=>participate(db,last.id,{action:'message',text:'new'}));
  let n=0;
  await reviewDue(db,{roots:[project]},()=>{n++;});
  assert.equal(n,0);
  act(last,'recover',a.receipt);
  assert.equal(snapshot(db,[project],last.id).rounds.length,2);
  assert.equal(snapshot(db,[project],last.id).tasks[0].title,'my report');
  const b=act(last,'trash');
  assert.deepEqual(await previewPurge(db,state,last,b.receipt),{bytes:8,files:2});
  assert.throws(()=>act(last,'purge',a.receipt),/已变化/);
  const unrelated=newJob();
  act(last,'purge',b.receipt);
  for(const row of [first,last])assert.equal(existsSync(join(state,'tasks',row.id)),false);
  assert.ok(existsSync(join(state,'tasks',unrelated.id,'saved.txt')));
  assert.ok(existsSync(join(project,'keep.txt')));
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get().n,1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('active work, pending delivery, live reviews and dependent history cannot be destroyed',t=>{
  const {db,newJob,act}=fixture(t);
  const row=newJob();
  db.exec("UPDATE tasks SET status='running'");
  assert.throws(()=>act(row,'trash'),/正在/);
  db.exec("UPDATE tasks SET status='completed',reviewer_pid=1");
  assert.throws(()=>act(row,'trash'),/正在/);
  db.exec('UPDATE tasks SET reviewer_pid=NULL');
  const inbox=participate(db,row.id,{action:'message',text:'pending'});
  assert.throws(()=>act(row,'trash'),/正在/);
  settleDelivery(db,inbox);
  newJob(randomUUID(),row.id);
  const {receipt}=act(row,'trash');
  assert.throws(()=>act(row,'purge',receipt),/引用/);
  act(row,'recover',receipt);
});

test('only explicit unique links may be removed and partial cleanup is retryable',async t=>{
  const {db,state,project,newJob,act}=fixture(t);
  const row=newJob(),id=row.conversation_id,c=randomUUID(),a=randomUUID();
  db.prepare('INSERT INTO conversations VALUES(?,?,?)').run(id,c,project);
  recordNative(db,id,'antigravity',a,'discussion');
  const {receipt}=act(row,'trash');
  const settings={state,codex:'mock',agy:'mock'};
  const input={receipt,action:'purge',confirmation:'删除',native:['codex:'+c,'antigravity:'+a]};
  const calls=[];
  const remove=async(_,target)=>{
    calls.push(target.thread);
    assert.throws(()=>act(row,'recover',receipt),/正在处理/);
    if(calls.length===2)throw Error('offline');
  };
  const purge=opts=>purgeSession(db,settings,row,{...input,...opts},remove);
  assert.equal(snapshot(db,[project],row.id).trash[0].native.length,2);
  await assert.rejects(purge({confirmation:''}),/确认/);
  await assert.rejects(purge({native:['codex:'+randomUUID()]}),/关联/);
  await assert.rejects(purge({receipt:randomUUID()}),/已变化/);
  assert.equal(calls.length,0);
  await assert.rejects(purge(),/Antigravity/);
  assert.ok(nativeTargets(db,id).find(n=>n.thread===c).removed);
  assert.throws(()=>act(row,'recover',receipt),/无法恢复/);
  await assert.rejects(purge(),/关联/);
  await purge({native:['antigravity:'+a]});
  assert.deepEqual(calls,[c,a,a]);
  assert.equal(snapshot(db,[project],row.id).trash,undefined);
});

test('shared native threads are protected and bridge-only deletion calls no provider',async t=>{
  const {db,state,project,newJob,act}=fixture(t);
  const row=newJob(),other=newJob(),thread=randomUUID();
  for(const x of [row,other])db.prepare('INSERT INTO conversations VALUES(?,?,?)').run(x.conversation_id,thread,project);
  const {receipt}=act(row,'trash');
  const input={receipt,action:'purge',confirmation:'删除'};
  let calls=0;
  const purge=opts=>purgeSession(db,{state,codex:'mock'},row,{...input,...opts},async()=>{calls++;});
  await assert.rejects(purge({native:['codex:'+thread]}),/关联/);
  await purge();
  assert.equal(calls,0);
  assert.equal(db.prepare('SELECT thread_id FROM conversations').get().thread_id,thread);
});

test('native commands use exact UUIDs and Antigravity must confirm a single match',async()=>{
  const settings={codex:'mock-c',agy:'mock-a'},thread=randomUUID(),calls=[];
  const run=async(exe,args)=>{calls.push([exe,...args]);return {stdout:'Matched 1 conversation(s) to delete (512 KB on disk):\n '+thread+'  512 KB\n'};};
  await removeNative(settings,{thread,assistant:'codex'},run);
  const target={thread,assistant:'antigravity'};
  await removeNative(settings,target,run);
  assert.deepEqual(calls,[['mock-c','delete','--force',thread],
    ['mock-a','conversations','clean','--dry-run',thread],['mock-a','conversations','clean','--yes',thread]]);
  await assert.rejects(removeNative(settings,{...target,thread:randomUUID()},run),/唯一匹配/);
  await assert.rejects(removeNative(settings,{...target,thread:'--all'},run),/唯一确认/);
  assert.equal(calls.length,4);
});
