import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore,propose,reserveTask,participate,guardDispatch} from '../store.mjs';
import {capture,saveVersions,restoreVersion,versionInfo} from '../versions.mjs';
import {configure,route,stageFiles,queueConsult,consultNext} from '../forum.mjs';
import {history} from '../shared.mjs';
import {serveMonitor,snapshot} from '../monitor.mjs';

function fixture(t,workflow='fast'){
  const state=realpathSync.native(mkdtempSync(join(tmpdir(),'bridge-room-')));
  const project=join(state,'project');
  mkdirSync(project);
  const db=openStore(state),id=randomUUID();
  const job={id,conversation:id,project,key:project,mode:'workspace-write',workflow,owner:'test',criteria:'verify',requestId:null,requestHash:null};
  reserveTask(db,job,'review this work');
  t.after(()=>{db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});});
  return {db,state,project,job,id,row:()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id)};
}
test('mentions respect reversed roles, direct discussions and paused rooms',async t=>{
  const {db,row}=fixture(t);
  assert.equal(route(row(),'@Codex 修改文件').discuss,false);
  assert.equal(route(row(),'@Codex 先别写代码').discuss,true);
  assert.equal(route({...row(),worker:'antigravity'},'@Codex 修改文件').discuss,true);
  assert.equal(route(row(),'@全部 评议').recipient,'all');
  assert.equal(route(row(),'@Antigravity请给意见').recipient,'antigravity');
  assert.equal(route(row(),'＠全部先不要动文件').recipient,'all');
  assert.equal(route(row(),'@Codex先不要动文件').discuss,true);
  assert.throws(()=>route(row(),'@Antigravtiy 修改文件'),/收件人/);
  configure(db,row(),{field:'paused',value:true});
  assert.throws(()=>queueConsult(db,row(),randomUUID(),'all','ask'),/暂停/);
  configure(db,row(),{field:'paused',value:false});
  for(const field of ['archived','pinned','starred'])configure(db,row(),{field,value:true});
  assert.equal(db.prepare('SELECT starred+archived+pinned n FROM rooms').get().n,3);
});

test('private consultations, uploaded files, actual usage and search stay scoped',async t=>{
  const {state,project,db,row,id}=fixture(t);
  const batch=randomUUID();
  const data=Buffer.from('private-source-2026').toString('base64');
  await assert.rejects(stageFiles(db,state,row(),batch,[{name:'../outside.txt',data}]));
  await stageFiles(db,state,row(),batch,[{name:'paper.txt',data}]);
  queueConsult(db,row(),batch,'antigravity','private-ask');
  const calls=[];
  const run=()=>consultNext(db,{state},()=>true,async opts=>{
    calls.push(opts);
    opts.usage(13);
    return opts.assistant+' confirmed';
  });
  await Promise.all([run(),run()]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].mode,'read-only');
  assert.equal(calls[0].assistant,'antigravity');
  assert.match(calls[0].prompt,/private-source-2026/);
  assert.equal(snapshot(db,[project],id,'private-ask').tasks[0].match,true);
  assert.doesNotMatch(history(db,row(),0,true),/private-ask/);
  queueConsult(db,row(),randomUUID(),'all','public');
  await run();
  assert.equal(calls.length,3);
  for(const c of calls.slice(1))assert.doesNotMatch(c.prompt,/private-ask|private-source|antigravity confirmed/);
  assert.equal(row().tokens,39);
  assert.equal(row().decision,null);
});

test('independent proposals cannot see one another until cross-review',async t=>{
  const {state,db,row}=fixture(t,'independent');
  const calls=[];
  await consultNext(db,{state},()=>true,async opts=>{calls.push(opts.prompt);return 'answer-'+opts.assistant;});
  assert.equal(calls.length,4);
  for(const first of calls.slice(0,2))assert.doesNotMatch(first,/answer-/);
  assert.match(calls[2],/answer-antigravity/);
  assert.match(calls[3],/answer-codex/);
  assert.equal(row().gate,'approve');
  assert.throws(()=>configure(db,row(),{field:'gate',value:'approve',sequence:1}),/新的意见/);
  configure(db,row(),{field:'gate',value:'approve',sequence:4});
  assert.equal(row().gate,'released');
  assert.equal(row().decision,null);
});

test('versions detect added, edited and deleted files; conflict and old acceptance are rejected',t=>{
  const {state,db,row,id,job,project}=fixture(t);
  const file=join(project,'report.txt'),gone=join(project,'removed.txt'),extra=join(project,'new.txt');
  writeFileSync(file,'old');writeFileSync(gone,'gone');
  job.baseline=capture(project,state);
  writeFileSync(file,'new');unlinkSync(gone);writeFileSync(extra,'extra');writeFileSync(join(project,'.env'),'ignored');
  const versions=saveVersions(job,state);
  assert.equal(versions.files.length,3);
  const index=versions.files.findIndex(f=>f.path==='report.txt');
  assert.equal(readFileSync(versionInfo(state,{id,versions:JSON.stringify(versions)},index,'before').path,'utf8'),'old');
  db.prepare("UPDATE tasks SET status='completed',versions=?,result='ready'").run(JSON.stringify(versions));
  propose(db,id,'ready','verified');
  const proposalId=JSON.parse(row().proposal).id;
  const params={index,side:'before',current:versions.files[index].after};
  writeFileSync(file,'unrelated');
  assert.throws(()=>restoreVersion(db,state,row(),params),/变化/);
  assert.throws(()=>participate(db,id,{action:'confirm',proposalId}),/文件/);
  writeFileSync(file,'new');
  for(const [index,record] of versions.files.entries())restoreVersion(db,state,row(),{index,side:'before',current:record.after});
  assert.equal(readFileSync(file,'utf8'),'old');
  assert.equal(readFileSync(gone,'utf8'),'gone');
  assert.equal(existsSync(extra),false);
  assert.equal(row().proposal,null);
});

test('monitor delivers both replies, checks authentication and exposes only archived upload',async t=>{
  const {db,state,project,id}=fixture(t);
  const {server,origin,token}=await serveMonitor(()=>({state,roots:[project]}),{review:async o=>o.assistant+' response'});
  try{
    const batch=randomUUID();
    const headers={origin,authorization:'Bearer '+token,'content-type':'application/json'};
    const body=JSON.stringify({action:'message',taskId:id,messageId:batch,text:'@全部 请评议',files:[{name:'test.txt',data:'YWJj'}]});
    const url=origin+'/discussion';
    assert.equal((await fetch(url,{method:'POST',body})).status,401);
    assert.equal((await fetch(url,{method:'POST',body,headers})).status,200);
    for(let i=0;i<50&&db.prepare("SELECT stage FROM consultations").get().stage!=='done';i++)await new Promise(r=>setTimeout(r,20));
    const download=origin+'/files/'+id+'/shared/0?batch='+batch;
    assert.equal((await fetch(download)).status,401);
    assert.equal(await (await fetch(download,{headers})).text(),'abc');
    assert.equal(db.prepare("SELECT count(*) n FROM messages WHERE kind LIKE 'reply:%'").get().n,2);
    assert.equal((await fetch(url,{method:'POST',body,headers})).status,200);
    assert.equal(db.prepare('SELECT count(*) n FROM consultations').get().n,1);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('budget and repeated output block automatic dispatch until the human resumes',t=>{
  const {db,row,id,job}=fixture(t);
  db.exec("UPDATE tasks SET status='completed',result='repeat',tokens=150");
  configure(db,row(),{field:'budget',value:100});
  assert.throws(()=>guardDispatch(db,id),/预算/);
  configure(db,row(),{field:'paused',value:false});
  guardDispatch(db,id);
  configure(db,row(),{field:'budget',value:0});
  for(let i=0;i<2;i++){
    reserveTask(db,{...job,id:randomUUID()},'again');
    db.exec("UPDATE tasks SET status='completed',result='repeat'");
  }
  assert.throws(()=>guardDispatch(db,id),/三轮/);
  assert.equal(db.prepare('SELECT paused FROM rooms').get().paused,1);
});
