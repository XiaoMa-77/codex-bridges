import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,reserveTask,propose,participate} from '../store.mjs';
import {reviewDue} from '../supervision.mjs';

function fixture(t,worker='codex'){
  const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'supervise-')));
  const db=openStore(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  const job={id:'a',project:dir,key:dir,conversation:'a',mode:'workspace-write',owner:'test',criteria:'verify',worker,requestId:null,requestHash:null};
  reserveTask(db,job,'user request');
  db.prepare("UPDATE tasks SET status='completed',result='draft',finished=1,supervised_at=1").run();
  const row=()=>db.prepare("SELECT * FROM tasks WHERE id='a'").get();
  return {db,job,row,run:(review,time=130000)=>reviewDue(db,{roots:[dir]},review,time)};
}

for(const worker of ['codex','antigravity']){
  test(worker+' work receives one independent review, only the user can accept',async t=>{
    const {db,run,row}=fixture(t,worker);
    let calls=0;
    const reviewer=async ({assistant,mode,prompt})=>{
      calls++;
      assert.equal(assistant,worker==='codex'?'antigravity':'codex');
      assert.equal(mode,'read-only');
      assert.match(prompt,/user request/);
      assert.match(prompt,/draft/);
      return JSON.stringify({decision:'ready',evidence:'verified'});
    };
    await run(reviewer,110000);
    assert.equal(calls,0);
    await Promise.all([run(reviewer),run(reviewer)]);
    await run(reviewer);
    assert.equal(calls,1);
    assert.equal(row().decision,null);
    const proposal=JSON.parse(row().proposal);
    assert.equal(proposal.kind,'ready');
    participate(db,'a',{action:'confirm',proposalId:proposal.id});
    assert.equal(row().decision,'accept');
  });
}

test('skip legacy tasks, unauthorized roots, recent contact and pending feedback',async t=>{
  const {run,db}=fixture(t);
  let calls=0;
  const count=()=>{calls++;};
  await reviewDue(db,{roots:[]},count,130000);
  for(const value of [null,129000]){
    db.prepare('UPDATE tasks SET supervised_at=?').run(value);
    await run(count);
  }
  db.prepare('UPDATE tasks SET supervised_at=1').run();
  participate(db,'a',{action:'message',text:'more'});
  await run(count);
  assert.equal(calls,0);
});

test('reconnected supervisor wins over a late background review',async t=>{
  const {run,db,row}=fixture(t);
  await run(async ()=>{
    propose(db,'a','blocked','original reply');
    return JSON.stringify({decision:'ready',evidence:'late'});
  });
  assert.equal(JSON.parse(row().proposal).evidence,'original reply');
});

test('invalid review or interrupted reviewer cannot approve or auto-retry',async t=>{
  const {run,db,row}=fixture(t);
  let calls=0;
  const invalid=()=>{calls++;return '{"decision":"accept","evidence":"do it"}';};
  await run(invalid);
  await run(invalid);
  assert.equal(calls,1);
  assert.equal(JSON.parse(row().proposal).kind,'blocked');
  db.prepare('UPDATE tasks SET proposal=NULL,reviewer_pid=2000000000').run();
  await run(invalid);
  assert.equal(calls,1);
  assert.equal(JSON.parse(row().proposal).kind,'blocked');
  assert.equal(row().decision,null);
});
