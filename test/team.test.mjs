import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,participate,reserveTask,resumeMode} from '../src/store.mjs';
import {createTeam,projectFolders,teamProject,newProject} from '../src/team.mjs';
import {configure,consultNext,discussion,queueConsult,route,stageFiles,teamMaterial,uploadDir} from '../src/forum.mjs';
import {snapshot,serveMonitor} from '../src/monitor.mjs';
import {reviewDue} from '../src/supervision.mjs';

async function fixture(t){
  const home=realpathSync.native(mkdtempSync(join(tmpdir(),'agent-one-test-')));
  const state=join(home,'state'),project=join(home,'paper');
  mkdirSync(project);mkdirSync(state);
  const settings={state,roots:[home],codex:'fixture',agy:'fixture'};
  const db=openStore(state);
  const cleanup=[];
  t.after(async()=>{
    for(const fn of cleanup)await fn();
    db.close();rmSync(home,{recursive:true,force:true});
  });
  const spec={requestId:randomUUID(),project,worker:'codex',mode:'read-only',target:'team',limit:1,
    pair:{codex:null,antigravity:null}};
  const create=(input={},env=settings)=>createTeam(db,env,{...spec,...input},async()=>({options:[]}));
  const {taskId}=await create();
  const row=db.prepare('SELECT * FROM tasks WHERE id=?').get(taskId);
  const run=review=>consultNext(db,settings,()=>true,review);
  const ask=(text,id=randomUUID())=>{
    const {target,recipient,question,cross,discuss}=route(row,text,'team');
    assert.ok(discuss);
    queueConsult(db,row,id,recipient,question,false,cross,target);
    return id;
  };
  return {settings,home,project,db,create,row,ask,run,cleanup};
}

test('Team project selection, explicit model choices, idempotent creation and single-agent availability',async t=>{
  const {settings,home,project,db,create,row}=await fixture(t);
  const {project:child}=newProject(settings,home,'样例 2026');
  assert.deepEqual(new Set(projectFolders(settings,home).entries),new Set([child,project]));
  assert.equal(projectFolders(settings,child).up,home);
  for(const name of ['..','..\\outside','a/b','COM1','fake.', 'paper'])assert.throws(()=>newProject(settings,home,name));
  for(const path of [home,settings.state,join(home,'..'),'relative'])assert.throws(()=>teamProject(settings,path));
  assert.equal((await create()).taskId,row.id);
  await assert.rejects(create({mode:'workspace-write'}),/变化/);
  await assert.rejects(create({pair:{codex:{model:'absent'},antigravity:null}}),/模型/);
  await assert.rejects(create({pair:undefined}),/模型/);
  const single={...settings,agy:null};
  await assert.rejects(create({},single),/两端 CLI/);
  await create({requestId:randomUUID(),target:'codex'},single);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM rooms').get().n,2);
  assert.throws(()=>participate(db,row.id,{action:'confirm'}),/复核/);
  assert.throws(()=>participate(db,row.id,{action:'message',text:'发送',expectedTeam:{team_mode:'workspace-write'}}),/其他窗口/);
});

test('Full access is explicit, local to one Team room, and cannot elevate a checkpoint',async t=>{
  const {create,db,row,settings}=await fixture(t);
  const full={mode:'full-access',requestId:randomUUID()};
  await assert.rejects(create(full),/确认/);
  const {taskId}=await create({...full,confirmFullAccess:true});
  const view=id=>snapshot(db,settings.roots,id,'','team').tasks.find(t=>t.id===id).room.team_mode;
  assert.equal(view(taskId),'full-access');
  assert.equal(view(row.id),'read-only');
  const change={field:'team_mode',value:'full-access',previous:'read-only'};
  assert.throws(()=>configure(db,row,change),/确认/);
  configure(db,row,{...change,confirmFullAccess:true});
  assert.equal(view(row.id),'full-access');
  for(const mode of ['read-only','workspace-write','full-access']){
    assert.equal(resumeMode('full-access',mode),mode);
    assert.equal(resumeMode(mode,'full-access'),mode);
  }
});

test('Team nested directories exclude concurrent writers and prevent stale permission changes',async t=>{
  const {settings,project,db,row}=await fixture(t);
  const nested=newProject(settings,project,'sub').project;
  const job={id:randomUUID(),project:nested,key:nested,mode:'workspace-write',owner:'fixture',conversation:randomUUID(),criteria:null,requestId:null,requestHash:null};
  reserveTask(db,job,'work');
  const next={...job,id:randomUUID(),project,key:project,conversation:row.id,worker:'codex',teamPrior:row.id,
    teamModels:JSON.parse(row.model_choices),teamKind:'codex',mode:'read-only'};
  assert.throws(()=>reserveTask(db,next,'read'),/子项目/);
  db.prepare("UPDATE tasks SET status='completed' WHERE id=?").run(job.id);
  assert.throws(()=>reserveTask(db,{...next,mode:'workspace-write'},'stale'),/权限/);
  reserveTask(db,next,'read');
  const current=db.prepare('SELECT * FROM tasks WHERE id=?').get(next.id);
  assert.throws(()=>configure(db,current,{field:'team_mode',value:'workspace-write',previous:'read-only'}),/运行/);
});

test('Team directed discussion and files remain private, public uploads are verified again on reuse',async t=>{
  const {settings,db,row,ask,run}=await fixture(t);
  const add=async(text,secret)=>{
    const id=randomUUID();
    await stageFiles(db,settings.state,row,id,[{name:'data.txt',data:Buffer.from(secret).toString('base64')}]);
    return ask(text,id);
  };
  await add('@Codex 只读讨论 单独问','PRIVATE-MATERIAL');
  await run(async({prompt})=>{assert.match(prompt,/PRIVATE-MATERIAL/);return '单独回复';});
  assert.doesNotMatch(discussion(db,row,'antigravity'),/单独/);
  assert.match(discussion(db,row,'codex'),/单独回复/);
  const shared=await add('@全部 对照公开数据','PUBLIC-MATERIAL');
  const prompts=[];
  await run(async({prompt,assistant})=>{prompts.push(prompt);return '本轮答案-'+assistant;});
  assert.equal(prompts.length,2);
  for(const prompt of prompts){
    assert.match(prompt,/PUBLIC-MATERIAL/);
    assert.doesNotMatch(prompt,/PRIVATE-MATERIAL|单独回复|本轮答案/);
  }
  const files=await teamMaterial(db,settings.state,row);
  assert.match(files.extra,/PUBLIC-MATERIAL/);
  assert.doesNotMatch(files.extra,/PRIVATE-MATERIAL/);
  writeFileSync(join(uploadDir(settings.state,row.id,shared),'data.txt'),'changed');
  await assert.rejects(teamMaterial(db,settings.state,row),/附件发生变化/);
});

test('Team relay, parallel division and cross-review use isolated stages, stream only until finalized',async t=>{
  const {settings,db,row,ask,run}=await fixture(t);
  const calls=[];
  const review=async({assistant,mode,prompt,onPreview})=>{
    assert.equal(mode,'read-only');
    calls.push({assistant,prompt});
    onPreview('临时回答');
    const active=snapshot(db,settings.roots,row.id,'','team').rounds[0].consults.at(-1);
    assert.equal(active.streams[assistant],'临时回答');
    return '分析结果-'+assistant+'-'+calls.length;
  };
  ask('@讨论 先后发言');
  await run(review);
  assert.deepEqual(calls.map(c=>c.assistant),['antigravity','codex']);
  assert.match(calls[1].prompt,/分析结果-antigravity-1/);
  ask('@分工 研究问题\nCodex: 只查表格\nAntigravity: 核对论点');
  await run(review);
  assert.match(calls[2].prompt,/你负责的部分如下。\n只查表格/);
  assert.match(calls[3].prompt,/你负责的部分如下。\n核对论点/);
  assert.match(calls[4].prompt,/分析结果-codex-3.*分析结果-antigravity-4|分析结果-antigravity-4.*分析结果-codex-3/);
  ask('@互审 独立检验');
  await run(review);
  assert.equal(calls.length,10);
  assert.match(calls[9].prompt,/分析结果-codex-8/);
  assert.match(calls[9].prompt,/分析结果-antigravity-9/);
  for(const c of db.prepare('SELECT * FROM consultations').all()){
    assert.equal(c.stage,'done');assert.ok(c.finished>=c.created);assert.equal(c.streams,null);
  }
  assert.doesNotMatch(discussion(db,row,'all'),/临时回答/);
});

test('Stopping a live consultation discards late replies, releases the room and keeps history',async t=>{
  const {settings,db,row,ask,run,cleanup}=await fixture(t);
  const {origin,token,server}=await serveMonitor(()=>settings,{review:async()=>{throw Error('unexpected');}});
  cleanup.push(()=>new Promise(resolve=>server.close(resolve)));
  const id=ask('@全部 只读讨论');
  let unblock,started;
  const waiting=new Promise(resolve=>{unblock=resolve;});
  const ready=new Promise(resolve=>{started=resolve;});
  const work=run(async({onPreview})=>{onPreview('草稿');started();await waiting;onPreview('后到草稿');return '过时判断';});
  await ready;
  try{
    const res=await fetch(origin+'/discussion',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({action:'interrupt',taskId:row.id})});
    assert.equal(res.status,200);
  }finally{unblock();await work;}
  const c=db.prepare('SELECT * FROM consultations WHERE id=?').get(id);
  assert.equal(c.stage,'failed');
  assert.equal(c.streams,null);
  assert.doesNotMatch(discussion(db,row,'all'),/草稿|过时判断/);
  ask('@全部 新问题');
  await run(async()=>'最新回复');
  assert.match(discussion(db,row,'all'),/最新回复/);
});

test('A stopped review cannot auto-dispatch or supersede a later human action',async t=>{
  const {settings,db,row}=await fixture(t);
  db.prepare("UPDATE tasks SET team_kind='team',decision=NULL,result='done',assignment='sample',supervised_at=finished WHERE id=?").run(row.id);
  let issued=0,reviewed=0;
  await reviewDue(db,settings,async()=>{
    reviewed++;
    db.prepare("UPDATE tasks SET reviewer_pid=NULL,review_ticket=NULL,proposal=? WHERE id=?")
      .run(JSON.stringify({kind:'blocked',evidence:'用户终止'}),row.id);
    return JSON.stringify({decision:'revise',evidence:'返工'});
  },Date.now(),async()=>{issued++;});
  assert.equal(reviewed,1);assert.equal(issued,0);
  assert.match(db.prepare('SELECT proposal FROM tasks').get().proposal,/用户终止/);
});

test('An enqueued discussion keeps its own role and model choices after a later change',async t=>{
  const {db,row,ask,run}=await fixture(t);
  ask('@讨论 检查分工');
  const pair={codex:{model:'later',effort:'high'},antigravity:null};
  db.prepare("UPDATE rooms SET next_worker='antigravity',models=? WHERE id=?").run(JSON.stringify(pair),row.id);
  const calls=[];
  await run(async({assistant,choice})=>{calls.push([assistant,choice]);return 'reply';});
  assert.deepEqual(calls,[['antigravity',null],['codex',null]]);
  ask('@讨论 继续');
  await run(async({assistant,choice})=>{calls.push([assistant,choice]);return 'reply';});
  assert.deepEqual(calls.slice(2),[['codex',pair.codex],['antigravity',null]]);
});

test('Live feed authenticates and delivers only the selected conversation’s public deltas', {timeout:8000},async t=>{
  const {row,db,settings,ask,run,cleanup}=await fixture(t);
  const {origin,token,server}=await serveMonitor(()=>settings);
  const headers={authorization:'Bearer '+token};
  const url=origin+'/live?mode=team&task='+row.id;
  const controller=new AbortController();
  cleanup.push(async()=>{controller.abort();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  assert.equal((await fetch(url)).status,401);
  assert.equal((await fetch(url.replace('team','bridge'),{headers})).status,404);
  const consult=ask('@Codex 只读讨论样本');
  const work=run(async({onPreview,onAction})=>{
    onAction({id:'job',label:'执行命令',command:true,done:false});
    onPreview('样本');
    const response=await fetch(url,{headers,signal:controller.signal});
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    const first=JSON.parse((await reader.read()).value);
    assert.equal(first.consult,consult);
    assert.equal(first.changes.codex.append,'样本');
    onPreview('样本总数',true);
    const second=JSON.parse((await reader.read()).value);
    assert.deepEqual(second.changes.codex,{append:'总数'});
    onAction({id:'job',label:'执行命令',command:true,done:true});
    controller.abort();
    return '样本总数';
  });
  await work;
  const c=snapshot(db,settings.roots,row.id,'','team').rounds[0].consults.at(-1);
  assert.equal(c.stage,'done');
  assert.equal(c.streams,null);
  assert.equal(c.progress.tools.length,1);
  assert.equal(c.progress.tools[0].status,'completed');
  assert.equal(c.progress.notes,undefined);
});
