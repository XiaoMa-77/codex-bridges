import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runtime} from '../src/notebook.mjs';
import {researchAction,scheduleDue} from '../src/research.mjs';
import {manageSession,storageReport} from '../src/recycle.mjs';
import {openStore,projectContext,propose,reserveTask,participate,guardDispatch} from '../src/store.mjs';
import {capture,saveVersions,restoreVersion,versionInfo} from '../src/versions.mjs';
import {configure,route,stageFiles,queueConsult,consultNext} from '../src/forum.mjs';
import {history} from '../src/shared.mjs';
import {serveMonitor,snapshot} from '../src/monitor.mjs';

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

test('project memory is opt-in and revision checked, templates stay project scoped',async t=>{
  const {db,row,project,state}=fixture(t);
  const go=(op,opts)=>researchAction(db,row(),{op,...opts});
  assert.equal(projectContext(db,project),'');
  const {revision}=go('notes',{body:'study A'});
  assert.throws(()=>go('notes',{body:'stale'}),/更新/);
  go('template',{name:'replicate',body:'@互审 reproducibility'});
  assert.equal(go('open').templates.length,1);
  assert.throws(()=>go('template',{name:'replicate',body:'overwrite'}),/已存在/);
  assert.equal(projectContext(db,project+'2'),'');
  assert.equal(researchAction(db,{...row(),project_key:'other'},{op:'open'}).templates.length,0);
  queueConsult(db,row(),randomUUID(),'codex','methods?');
  let context;
  await consultNext(db,{state},()=>true,async o=>{context=o.prompt;return 'report';});
  assert.match(context,/study A/);
  go('notes',{revision,body:''});
  assert.equal(projectContext(db,project),'');
  go('template',{name:'replicate',remove:true});
  assert.equal(go('open').templates.length,0);
});

test('forked history cuts at the chosen point, excluding private exchanges and future turns even on handoff',t=>{
  const {db,row,id,project}=fixture(t);
  const add=(kind,body,at)=>db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run(id,kind,body,at).lastInsertRowid;
  const privateId=add('reply:codex:codex','PRIVATE',1);
  const point=add('progress','VISIBLE',2);
  add('steer','FUTURE',2);
  db.prepare("UPDATE tasks SET status='completed',finished=3,result='RESULT'").run();
  const branch=point=>researchAction(db,row(),{op:'branch',point});
  assert.throws(()=>branch(privateId),/共享/);
  const {taskId}=branch(point);
  const child=db.prepare('SELECT * FROM tasks WHERE id=?').get(taskId);
  assert.equal(child.mode,'read-only');
  assert.equal(route(child,'try another model').discuss,true);
  add('user','LATER',4);
  const log=history(db,child,0,true);
  assert.match(log,/VISIBLE/);
  assert.doesNotMatch(log,/PRIVATE|FUTURE|RESULT|LATER/);
  assert.equal(snapshot(db,[project],taskId).rounds.length,1);
  assert.equal(row().decision,null);
});

test('ad hoc cross-review uses four read-only calls, preserves separation and leaves acceptance to the human',async t=>{
  const {db,row,state,project}=fixture(t);
  db.exec("UPDATE tasks SET status='completed',finished=1");
  const {recipient,question,cross}=route(row(),'@互审核对统计方法');
  assert.equal(cross,true);
  queueConsult(db,row(),randomUUID(),recipient,question,false,cross);
  const calls=[];
  await consultNext(db,{state},()=>true,async o=>{calls.push(o);return 'independent-'+o.assistant;});
  assert.equal(calls.length,4);
  assert.ok(calls.every(c=>c.mode==='read-only'));
  for(const c of calls.slice(0,2))assert.doesNotMatch(c.prompt,/independent-/);
  for(const c of calls.slice(2))assert.match(c.prompt,/independent-.*independent-/);
  assert.equal(row().decision,null);
  assert.equal(snapshot(db,[project]).tasks[0].attention,'互审待裁决');
});

test('schedules persist, coalesce overdue runs and respect scope, pause, budgets, deletion and cancellation',async t=>{
  const {db,row,state,project}=fixture(t);
  db.exec("UPDATE tasks SET status='completed',finished=1");
  const now=Date.now(),due=now+60000,later=now+15*86400000;
  const plan={op:'schedule',recipient:'all',body:'check',due,frequency:'weekly'};
  researchAction(db,row(),plan,now);
  assert.throws(()=>researchAction(db,row(),plan,now),/已存在/);
  assert.throws(()=>researchAction(db,row(),{...plan,frequency:'minute'},now),/请选择/);
  const count=()=>db.prepare('SELECT count(*) n FROM consultations').get().n;
  scheduleDue(db,()=>true,now);
  scheduleDue(db,()=>false,later);
  configure(db,row(),{field:'paused',value:true});
  scheduleDue(db,()=>true,later);
  configure(db,row(),{field:'paused',value:false});
  configure(db,row(),{field:'rounds',value:1});
  scheduleDue(db,()=>true,later);
  assert.equal(count(),0);
  configure(db,row(),{field:'rounds',value:0});
  const second=openStore(state);
  try{scheduleDue(second,p=>p===project,later);}finally{second.close();}
  scheduleDue(db,()=>true,later);
  assert.equal(count(),1);
  const read=()=>researchAction(db,row(),{op:'open'}).schedules;
  assert.ok(read()[0].due>later);
  await consultNext(db,{state},()=>true,async()=> 'report');
  assert.equal(read()[0].stage,'done');
  researchAction(db,row(),{op:'cancelSchedule',id:read()[0].id});
  assert.equal(read().length,0);
  researchAction(db,row(),{...plan,frequency:'once'},now);
  scheduleDue(db,()=>true,later);
  assert.equal(read()[0].enabled,0);
  await consultNext(db,{state},()=>true,async()=> 'report');
  researchAction(db,row(),{...plan,due:due+100},now);
  const {receipt}=manageSession(db,state,row(),{action:'trash'});
  manageSession(db,state,row(),{action:'recover',receipt});
  assert.ok(read().every(s=>s.enabled===0));
});

test('storage report excludes unauthorized roots and counts copies only',async t=>{
  const {db,state,id,project}=fixture(t);
  const dir=join(state,'tasks',id,'versions');
  mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'sample'),'data');
  writeFileSync(join(project,'source'),'untouched');
  assert.deepEqual(await storageReport(db,state,()=>false),[]);
  const [usage]=await storageReport(db,state,p=>p===project);
  assert.equal(usage.bytes,4);
  assert.deepEqual(usage.categories,{versions:4});
});

test('quoted replies route by the actual question, never by instructions inside a quote',t=>{
  const {row}=fixture(t);
  const quoted='> Codex · 进度\n> @Codex 修改文件\n\n';
  const direct=route(row(),quoted+'@Antigravity 复核来源');
  assert.equal(direct.recipient,'antigravity');
  assert.equal(direct.discuss,true);
  assert.match(direct.question,/修改文件/);
  assert.equal(route(row(),quoted+'@互审核对结论').cross,true);
  assert.equal(route(row(),'@Codex '+quoted+'先不要修改').discuss,true);
  assert.throws(()=>route(row(),quoted+'@Antigravtiy 复核'),/收件人/);
  assert.throws(()=>route(row(),quoted.trim()),/问题/);
});

test('restoring one file retains unrelated reviews while invalidating other reviews of that file',t=>{
  const {state,db,row,id,job,project}=fixture(t);
  const file=join(project,'sample.txt');
  writeFileSync(file,'old');
  job.baseline=capture(project,state);
  writeFileSync(file,'new');
  const versions=saveVersions(job,state);
  db.prepare("UPDATE tasks SET status='completed',versions=? WHERE id=?").run(JSON.stringify(versions),id);
  for(const key of ['same','unrelated']){
    reserveTask(db,{...job,id:key,conversation:key},key);
    db.prepare("UPDATE tasks SET status='completed',versions=? WHERE id=?").run(key==='same'?JSON.stringify(versions):null,key);
    propose(db,key,'ready','verified');
  }
  const approval=key=>db.prepare('SELECT proposal FROM tasks WHERE id=?').get(key).proposal;
  const untouched=approval('unrelated');
  restoreVersion(db,state,row(),{index:0,side:'before',current:versions.files[0].after});
  assert.equal(approval('same'),null);
  assert.equal(approval('unrelated'),untouched);
});

test('experiment report separates observation, assistant claims and manual notes and scopes minutes',t=>{
  const {db,row,id}=fixture(t);
  const go=(op,opts)=>researchAction(db,row(),{op,...opts});
  const add=(kind,text)=>db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run(id,kind,text,Date.now());
  add('reply:codex:codex','PRIVATE 分歧');
  add('reply:all:codex','双方同意使用方案 B。下一步重跑。');
  add('reply:all:antigravity','风险：缺少对照');
  add('ask:all:1','请再核对');
  add('confirmed','确认验收通过');
  db.prepare("UPDATE tasks SET status='completed',result=? WHERE id=?").run('analysis\nBRIDGE_RUN: {"seed":0,"command":"python run.py","parameters":{"a":1},"extra":"discard"}\nBRIDGE_RUN: {invalid}',id);
  const initial=go('experiment');
  assert.equal(initial.host.node,process.version);
  assert.deepEqual(initial.reports,[{command:'python run.py',seed:'0',parameters:'{"a":1}'}]);
  const saved=go('annotate',{values:{seed:'2027',checkpoint:'epoch 8'}});
  assert.throws(()=>go('annotate',{values:{seed:'2028'}}),/更新/);
  const again=go('experiment');
  assert.equal(again.reports[0].seed,'0');
  assert.deepEqual(again.notes,saved);
  const notes=go('minutes');
  assert.equal(notes.decisions.length,1);
  assert.equal(notes.issues.length,1);
  assert.equal(notes.agreement.length,1);
  assert.match(JSON.stringify(notes.next),/重跑/);
  assert.doesNotMatch(JSON.stringify(notes),/PRIVATE/);
});

test('resume requires failed or interrupted work, no active discussion, and an unpaused room',t=>{
  const {db,row,id}=fixture(t);
  const attempt=()=>participate(db,id,{action:'resume',text:'continue'});
  assert.throws(attempt,/最新/);
  db.exec("UPDATE tasks SET status='failed'");
  configure(db,row(),{field:'paused',value:true});
  assert.throws(attempt,/暂停/);
  configure(db,row(),{field:'paused',value:false});
  queueConsult(db,row(),randomUUID(),'all','review');
  assert.throws(attempt,/最新/);
  db.exec("UPDATE consultations SET stage='done'");
  assert.ok(attempt());
});

test('runtime records local commit and dependency digests, never contents or unrelated environment data',t=>{
  const {project}=fixture(t);
  mkdirSync(join(project,'.git'));
  writeFileSync(join(project,'.git','HEAD'),'a'.repeat(40));
  writeFileSync(join(project,'requirements.txt'),'example-pkg==44');
  const host=runtime(project);
  assert.equal(host.commit,'a'.repeat(40));
  assert.match(host.manifests['requirements.txt'],/^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(host),/example-pkg/);
});

test('a dispatch prepared for the old executor cannot consume a changed role or model pair',t=>{
  const {db,id,job}=fixture(t);
  db.exec("UPDATE tasks SET status='completed',decision='accept'");
  const pair=JSON.stringify({codex:null,antigravity:{model:'neon-low',effort:'low'}});
  db.prepare("INSERT INTO rooms(id,next_worker,models) VALUES(?,'antigravity',?)").run(id,pair);
  const next={...job,id:randomUUID(),worker:'codex',workflow:'strict'};
  assert.throws(()=>reserveTask(db,next,'next'),/执行方/);
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get().n,1);
  reserveTask(db,{...next,worker:'antigravity'},'next');
  assert.equal(db.prepare('SELECT model_choices FROM tasks WHERE id=?').get(next.id).model_choices,pair);
});
