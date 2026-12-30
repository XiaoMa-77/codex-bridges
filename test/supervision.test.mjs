import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync,writeFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,reserveTask,propose,participate,settleDelivery} from '../src/store.mjs';
import {history,outputs,share} from '../src/shared.mjs';
import {startArchive,archiveOutputs,folder} from '../src/archive.mjs';
import {reviewDue} from '../src/supervision.mjs';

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
    db.exec('UPDATE tasks SET supervised_at=129000'); // Legacy polling must not extend the deadline.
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

test('skip legacy tasks, unauthorized roots, and pending feedback',async t=>{
  const {run,db}=fixture(t);
  let calls=0;
  const count=()=>{calls++;};
  await reviewDue(db,{roots:[]},count,130000);
  db.exec('UPDATE tasks SET supervised_at=NULL');
  await run(count);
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


const ready=()=>'{"decision":"ready","evidence":"verified"}';
function delivery(t,legacy=false){
  const f=fixture(t),{job,db}=f;
  job.folder=folder(job.project,job.id);
  job.files=[];
  startArchive(job,{prompt:'test'});
  const path=join(job.project,'result.md');
  writeFileSync(path,'A');
  const files=outputs(job.project,'BRIDGE_FILE: result.md',[]);
  archiveOutputs(job,'done',files);
  if(legacy)delete files[0].sha256;
  db.prepare('UPDATE tasks SET outputs=?').run(JSON.stringify(files));
  return {...f,path};
}

for(const legacy of [true,false])test('confirm checks archived content, legacy='+legacy,t=>{
  const {db,path,row}=delivery(t,legacy);
  if(!legacy)assert.match(JSON.parse(row().outputs)[0].sha256,/^[a-f0-9]{64}$/);
  propose(db,'a','ready','checked');
  const proposalId=JSON.parse(row().proposal).id;
  writeFileSync(path,'B');
  assert.throws(()=>participate(db,'a',{action:'confirm',proposalId}),/文件/);
  assert.equal(row().decision,null);
  unlinkSync(path);
  assert.throws(()=>propose(db,'a','ready','checked'),/文件/);
});

test('skip busy projects and discard reviews overlapping another task',async t=>{
  const {job,run,db,row}=fixture(t);
  const dispatch=id=>reserveTask(db,{...job,id,conversation:id},'other');
  dispatch('b');
  let calls=0;
  await run(()=>{calls++;return ready();});
  assert.equal(calls,0);
  assert.throws(()=>propose(db,'a','ready','checked'),/项目/);
  db.exec("UPDATE tasks SET status='failed' WHERE id='b'");
  await run(()=>{
    dispatch('c');
    db.exec("UPDATE tasks SET status='failed' WHERE id='c'");
    return ready();
  });
  assert.equal(JSON.parse(row().proposal).kind,'blocked');
});

test('verify delivered files before and after read-only review',async t=>{
  for(const before of [true,false]){
    const {run,path,row}=delivery(t);
    if(before)writeFileSync(path,'B');
    let calls=0;
    await run(()=>{calls++;writeFileSync(path,'C');return ready();});
    assert.equal(calls,before?0:1);
    assert.equal(JSON.parse(row().proposal).kind,'blocked');
  }
});

test('partial history cannot produce automatic approval or incur a CLI call',async t=>{
  const {run,db,job}=fixture(t);
  db.prepare('UPDATE tasks SET assignment=?,result=?').run('X'.repeat(59000),'Y'.repeat(59000));
  reserveTask(db,{...job,id:'b'},'next');
  db.prepare("UPDATE tasks SET status='completed',result=?,finished=1,supervised_at=1 WHERE id='b'").run('Z'.repeat(4500));
  const row=()=>db.prepare("SELECT * FROM tasks WHERE id='b'").get();
  let calls=0;
  await run(()=>{calls++;return ready();});
  assert.equal(calls,0);
  assert.equal(JSON.parse(row().proposal).kind,'blocked');
});

test('pending and failed deliveries stay local',t=>{
  const {db,row}=fixture(t);
  const msg=participate(db,'a',{action:'message',text:'unsent'});
  assert.doesNotMatch(history(db,row(),0,true),/unsent/);
  settleDelivery(db,msg);
  assert.doesNotMatch(history(db,row(),0,true),/unsent/);
  assert.equal(db.prepare('SELECT kind FROM messages').get().kind,'undelivered');
});

test('a later delivery replaces the prior version without discarding earlier attachments',async t=>{
  const {job,db,path}=delivery(t);
  const source=join(job.project,'reference.txt');
  writeFileSync(source,'original');
  const {files}=await share(job.project,{attachments:['reference.txt']});
  db.prepare("UPDATE tasks SET attachments=? WHERE id='a'").run(JSON.stringify(files));
  const revision={...job,id:'b',folder:folder(job.project,'b')};
  reserveTask(db,revision,'update',{id:'a',decision:'revise',feedback:'replace',evidence:'draft'});
  startArchive(revision,{prompt:'update'});
  writeFileSync(path,'B');
  const delivered=outputs(job.project,'BRIDGE_FILE: result.md',[]);
  archiveOutputs(revision,'done',delivered);
  db.prepare("UPDATE tasks SET status='completed',outputs=? WHERE id='b'").run(JSON.stringify(delivered));
  propose(db,'b','ready','checked B');
  const {id:proposalId}=JSON.parse(db.prepare("SELECT proposal FROM tasks WHERE id='b'").get().proposal);
  writeFileSync(source,'modified');
  assert.throws(()=>participate(db,'b',{action:'confirm',proposalId}),/reference.txt/);
  writeFileSync(source,'original');
  participate(db,'b',{action:'confirm',proposalId});
  assert.equal(db.prepare("SELECT decision FROM tasks WHERE id='b'").get().decision,'accept');
});

for(const change of ['notes','discussion']){
  test('late automatic review cannot ignore new '+change,async t=>{
    const {db,row,run,job}=fixture(t);
    await run(async()=>{
      if(change==='notes')db.prepare("INSERT INTO project_notes VALUES(?, 'new evidence', '2')").run(job.key);
      else db.prepare("INSERT INTO messages VALUES(?,'reply:all:codex','evidence is wrong',?)").run(job.id,Date.now());
      return JSON.stringify({decision:'ready',evidence:'stale'});
    });
    assert.equal(JSON.parse(row().proposal).kind,'blocked');
    assert.equal(row().decision,null);
  });
}


test('swapped executor is reviewed by selected commander with its selected model',async t=>{
  const {db,job,row,run}=fixture(t);
  db.prepare("UPDATE tasks SET transport='codex',worker='antigravity' WHERE id=?").run(job.id);
  db.prepare("INSERT INTO rooms(id,models) VALUES(?,?)").run(job.conversation,JSON.stringify({
    codex:{model:'codex-test',effort:'high'},antigravity:{model:'agy-test',effort:'low'}
  }));
  let called=0;
  await run(async ({assistant,choice,mode})=>{
    called++;
    assert.equal(assistant,'codex');assert.equal(mode,'read-only');
    assert.deepEqual(choice,{model:'codex-test',effort:'high'});
    return JSON.stringify({decision:'ready',evidence:'checked independently'});
  });
  assert.equal(called,1);
  assert.equal(row().decision,null);
  assert.equal(JSON.parse(row().proposal).kind,'ready');
});
