import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {reviewDue} from '../src/supervision.mjs';
import {consultNext} from '../src/forum.mjs';
import { DatabaseSync } from 'node:sqlite';
import { openStore, participate } from '../src/store.mjs';
import {confirmModels,readModels,validatePair,agyCatalog,codexCatalog,switchWorker} from '../src/models.mjs';
import { snapshot, serveMonitor } from '../src/monitor.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdirSync, copyFileSync, readdirSync, readFileSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

// Run an isolated protocol fixture with Node as the executable. No network or account.
function fixture() {
  require('node:assert/strict').ok(process.argv.includes('mcp_servers.codex_bridges={enabled=false,command="node"}'));
  const send = o => console.log(JSON.stringify(o));
  const readline = require('node:readline');
  readline.createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const result = {
      initialize: {},
      'config/read': {config:{model:'fixture',model_provider:'test'}},
      'thread/start': {thread:{id:require('node:crypto').randomUUID()}},
      'thread/resume': {thread:{id:params.threadId}},
      'turn/start': {turn:{id:'turn'}},
    }[method];
    send({id,result});
    if (method === 'turn/interrupt') {
      send({method:'turn/completed',params:{threadId:params.threadId,turn:{id:params.turnId,status:'interrupted'}}});
      return;
    }
    if (method !== 'turn/start') return;
    if(params.input[0].text.includes('choice probe')){
      require('node:assert/strict').equal(params.model,'fixture-alt');
      require('node:assert/strict').equal(params.effort,'high');
    }
    const done = params.input[0].text.includes('Supervisor feedback:');
    const event = (name, data) => send({method:name,params:{threadId:params.threadId,...data}});
    event('item/started',{item:{id:'cmd',type:'commandExecution',status:'inProgress'}});
    for (const text of ['Inspecting', 'Testing', 'Verifying']) {
      event('item/completed',{item:{type:'agentMessage',phase:'commentary',text}});
    }
    const checkpoint=params.input[0].text.includes('Saved checkpoint');
    if (params.input[0].text.includes('stop manually')&&!checkpoint) return;
    if(checkpoint)require('node:assert/strict').match(params.input[0].text,/Verifying/);
    setTimeout(() => {
      event('item/completed',{item:{type:'agentMessage',phase:'final_answer',text:checkpoint?'resumed from checkpoint':done?'corrected':'draft'}});
      event('turn/completed',{turn:{id:'turn',status:'completed'}});
    }, 120);
  });
}

function client(t, proxy = false, accelerateLongTimers = false, reverse = false, installed = false, workbench=false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bridge-e2e-')));
  const state = join(root,'state');
  writeFileSync(join(root, 'app-server'), '(' + fixture.toString() + ')();');
  const args = [resolve(import.meta.dirname,'../src/bridge.mjs'),process.execPath,state,root];
  if(installed){
    const src=resolve(import.meta.dirname,'../src');
    for(const f of readdirSync(src))if(f.endsWith('.mjs'))copyFileSync(join(src,f),join(root,f));
    writeFileSync(join(root,'monitor-config.json'),JSON.stringify({configPath:join(root,'mcp.json')}));
    writeFileSync(join(root,'mcp.json'),JSON.stringify({mcpServers:{codex_bridge:{args:['node','bridge',process.execPath,state,root]}}}));
    writeFileSync(join(root,'reverse.flag'),process.execPath);
    args[0]=join(root,'bridge.mjs');
  }
  if(reverse||installed){
    // Substitute only the external agy binary. Run the actual NDJSON and SQLite code.
    const hook=join(root,'mock.cjs');
    writeFileSync(join(root,'fake.cjs'),'('+fakeAntigravity.toString()+')();');
    writeFileSync(hook,`
      const cp=require('node:child_process'), spawn=cp.spawn;
      cp.spawn=(exe,args,options)=>spawn(exe,args.includes('--input-format')?['fake.cjs',...args]:args,options);
      require('node:module').syncBuiltinESMExports();
    `);
    if(reverse)args.splice(1,0,'--agy');
    args.unshift('--require',hook);
  }
  if (proxy) args.unshift(resolve(import.meta.dirname,'../src/desktop-proxy.mjs'));
  if (accelerateLongTimers) {
    // Only accelerate long deadlines in the isolated bridge, not the worker or MCP waits.
    const preload = join(root,'accelerate.cjs');
    writeFileSync(preload,`
      const schedule = global.setTimeout;
      global.setTimeout = (fn, ms, ...args) => schedule(fn, ms >= 900000 ? 5 : ms, ...args);
    `);
    args.unshift('--require',preload);
  }
  const child = spawn(process.execPath,args,{windowsHide:true,env:{...process.env,CODEX_BRIDGES_CLIENT:workbench?'workbench':'mcp'},stdio:['pipe','pipe','inherit']});
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) {
      const closed = once(child,'close');
      child.stdin.end();
      await closed;
    }
    rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  let id=0;
  async function request(method,params={}) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
    const {value} = await lines.next();
    assert.ok(value,'bridge disconnected');
    const reply = JSON.parse(value);
    assert.equal(reply.id,id);
    assert.ok(!reply.error,JSON.stringify(reply.error));
    return reply.result;
  }
  async function call(name,args) {
    const reply = await request('tools/call',{name,arguments:args});
    assert.ok(!reply.isError,reply.content[0].text);
    return JSON.parse(reply.content[0].text);
  }
  return { root, state, request, call };
}

test('long turns finish naturally and can still be interrupted manually', {timeout:10000},async t=>{
  const {root,call}=client(t,false,true);
  const start=prompt=>call('codex_send',{projectDir:root,prompt,watch:true});
  const wait=taskId=>call('codex_wait',{taskId,watch:false,waitSeconds:4});
  const first=await start('finish naturally');
  assert.equal((await wait(first.taskId)).status,'completed');
  const second=await start('stop manually');
  await call('codex_interrupt',{taskId:second.taskId});
  assert.equal((await wait(second.taskId)).status,'interrupted');
});

test('discovery does not start a worker or create state', {skip:process.platform!=='win32',timeout:10000},async t=>{
  const {state,request}=client(t,true);
  assert.match((await request('initialize')).instructions,/codex_bridges/);
  assert.equal((await request('tools/list')).tools.length,6);
  await request('ping');
  assert.equal(existsSync(state),false);
});

test('progress, review, same-session revision and acceptance over MCP', {timeout:15000},async t=>{
  const {root,state,request,call}=client(t);
  await request('initialize');
  const draft=await call('codex_send',{projectDir:root,prompt:'draft',criteria:'corrected',watch:true});
  assert.equal(draft.activity[0].status,'inProgress');
  const wait=task=>call('codex_wait',{taskId:task.taskId,watch:false,waitSeconds:4});
  assert.equal((await wait(draft)).result,'draft');
  const fix={taskId:draft.taskId,decision:'revise',feedback:'replace draft',evidence:'draft only',waitSeconds:0};
  const revision=await call('codex_review',fix);
  assert.equal((await call('codex_review',fix)).taskId,revision.taskId);
  assert.equal(revision.conversationId,draft.conversationId);
  assert.equal(revision.mode,'read-only');
  assert.equal((await wait(revision)).result,'corrected');
  const verified=await call('codex_review',{taskId:revision.taskId,decision:'accept',evidence:'text matches'});
  assert.equal(verified.reviewStatus,'awaiting_user');
  const waiting=call('codex_wait',{taskId:revision.taskId,discussion:true,waitSeconds:2});
  const decisionDb=openStore(state);
  participate(decisionDb,revision.taskId,{action:'confirm',proposalId:verified.proposal.id});
  decisionDb.close();
  assert.equal((await waiting).reviewStatus,'accept');
  const db=new DatabaseSync(join(state,'tasks.sqlite'),{readOnly:true});
  try {
    const {rounds}=snapshot(db,[root],draft.taskId);
    assert.equal(rounds.length,2);
    for(const round of rounds) {
      assert.deepEqual(round.messages.filter(m=>m.kind==='progress').map(m=>m.body), ['Inspecting','Testing','Verifying']);
    }
    assert.equal(rounds[0].feedback,'replace draft');
    assert.equal(rounds[1].result,'corrected');
  } finally { db.close(); }
  assert.deepEqual((await call('codex_recent',{pendingOnly:true})).tasks,[]);
});
function fakeAntigravity(){
  const fs=require('node:fs'),assert=require('node:assert/strict');
  const args=process.argv.slice(2);
  assert.equal(args[args.indexOf('--print-timeout')+1],'0');
  assert.ok(JSON.parse(args[args.indexOf('--settings')+1]).permissions.deny.includes('write_file(*)'));
  const id='00000000-0000-4000-8000-000000000001';
  const send=o=>console.log(JSON.stringify(o));
  const input=JSON.parse(fs.readFileSync(0,'utf8')).message.content;
  if(input.includes('choice probe')){
    const effort=input.includes('continue with new executor')?'low':'xhigh';
    assert.equal(args[args.indexOf('--model')+1],'neon-'+effort);
    assert.equal(args[args.indexOf('--effort')+1],effort);
  }
  const resumed=args.includes('--conversation');
  if(resumed)assert.equal(args[args.indexOf('--conversation')+1],id);
  send({event:'init',conversation_id:id});
  send({event:'step_update',step_update:{step_index:1,step_type:'agent_response',state:'DONE',text_delta:'Reading'}});
  setTimeout(()=>send({event:'result',result:{status:'SUCCESS',response:(resumed?'continued ':'new ')+input}}),resumed?5:450);
}

test('reverse dispatch, queued steering, review, shared context and cross-task handoff', {timeout:15000},async t=>{
  const {root,state,request,call}=client(t,false,false,true);
  assert.ok((await request('tools/list')).tools.every(tool=>tool.name.startsWith('agy_')));
  writeFileSync(join(root,'note.txt'),'中文附件');
  const first=await call('agy_send',{projectDir:root,context:'背景',attachments:['note.txt'],prompt:'read',criteria:'verify'});
  assert.equal(first.worker,'antigravity');
  assert.equal(first.attachments[0].path,'note.txt');
  assert.ok(!first.codexUrl);
  const taskId=first.taskId;
  const steer=await call('agy_steer',{taskId,prompt:'extend',attachments:['note.txt']});
  assert.ok(steer.steeringQueued);
  const result=await call('agy_wait',{taskId,watch:false,historyOffset:0});
  assert.match(result.result,/continued .*extend/s);
  assert.match(result.result,/中文附件/);
  assert.match(result.history.chunk,/背景/);
  const revision=await call('agy_review',{taskId,decision:'revise',evidence:'not done',feedback:'fix',watch:false});
  assert.match(revision.result,/continued .*fix/s);
  assert.equal(revision.conversationId,first.conversationId);
  const proposal=await call('agy_review',{taskId:revision.taskId,decision:'ready',evidence:'verified'});
  assert.equal(proposal.reviewStatus,'awaiting_user');
  const transferred=await call('agy_send',{projectDir:root,sourceTaskId:revision.taskId,prompt:'continue',watch:false});
  assert.match(transferred.result,/背景/);
  assert.match(transferred.result,/verified/);
  const db=new DatabaseSync(join(state,'tasks.sqlite'),{readOnly:true});
  try{
    const round=snapshot(db,[root],first.taskId).rounds[0];
    assert.equal(round.worker,'antigravity');
    assert.equal(round.thread,null);
    assert.equal(round.attachments.length,2);
  }finally{db.close();}
});

test('shared files stay project-scoped and retries include file identity',async t=>{
  const {root,call}=client(t);
  const post=attachments=>call('codex_send',{projectDir:root,prompt:'read',requestId:'fixture',attachments,watch:false});
  await assert.rejects(post([process.execPath]),/outside project/);
  writeFileSync(join(root,'.env'),'secret');
  await assert.rejects(post(['.env']),/Sensitive/);
  await assert.rejects(post(['missing.txt']),/ENOENT/);
  writeFileSync(join(root,'sample.txt'),'data');
  const done=await post(['sample.txt']);
  assert.equal(done.attachments[0].sha256.length,64);
  assert.equal(readFileSync(join(done.archiveDir,'inputs/sample.txt'),'utf8'),'data');
  assert.equal(readFileSync(join(done.archiveDir,'context/request.md'),'utf8'),'read');
  assert.equal(readFileSync(join(done.archiveDir,'context/response.md'),'utf8'),'draft');
  assert.ok(existsSync(join(done.archiveDir,'outputs')));
  assert.equal((await post(['sample.txt'])).taskId,done.taskId);
  writeFileSync(join(root,'sample.txt'),'changed');
  await assert.rejects(post(['sample.txt']),/different instructions/);
});

test('a pending page delivery cannot break a discussion wait or hide older user instructions', async t=>{
  const {root,state,call}=client(t);
  const {taskId}=await call('codex_send',{projectDir:root,prompt:'draft',watch:false});
  const db=openStore(state);
  try {
    const write=db.prepare("INSERT INTO messages VALUES (?,'user',?,?)");
    for(let i=0;i<25;i++)write.run(taskId,'request '+i,Date.now());
    const proposal=await call('codex_review',{taskId,decision:'ready',evidence:'verified'});
    const inboxId=participate(db,taskId,{action:'message',text:'another change'});
    const interim=await call('codex_wait',{taskId,discussion:true,waitSeconds:0});
    assert.equal(interim.reviewStatus,'awaiting_user');
    assert.equal(interim.proposal.id,proposal.proposal.id);
    assert.equal(interim.userMessages.length,25);
    const next=await call('codex_steer',{taskId,inboxId});
    const done=await call('codex_wait',{taskId,discussion:true,waitSeconds:1});
    assert.equal(done.review.revisionTaskId,next.taskId);
    assert.equal(done.latestTaskId,next.taskId);
    assert.equal(done.userMessages.at(-1).body,'another change');
    assert.equal(db.prepare("SELECT kind FROM messages WHERE rowid=?").get(inboxId).kind,'user');
    const large=db.prepare("INSERT INTO messages VALUES (?,'user',?,?)");
    for(let i=0;i<6;i++)large.run(next.taskId,'x'.repeat(10000),Date.now());
    const latest=await call('codex_wait',{taskId:next.taskId,watch:false});
    assert.ok(latest.nextUserBefore);
    const older=await call('codex_wait',{taskId:next.taskId,userBefore:latest.nextUserBefore});
    assert.equal(older.userMessages.at(-1).id,latest.userMessages[0].id-1);
  } finally { db.close(); }
});

test('status and history polling do not postpone fallback review',async t=>{
  const {root,state,call}=client(t);
  const {taskId}=await call('codex_send',{projectDir:root,prompt:'draft',watch:false});
  const db=openStore(state);
  try{
    db.exec('UPDATE tasks SET supervised_at=1,finished=1');
    await call('codex_wait',{taskId,waitSeconds:0,historyOffset:0});
    assert.equal(db.prepare('SELECT supervised_at FROM tasks').get().supervised_at,1);
  }finally{db.close();}
});

test('strict workflow waits at every boundary; discussion-only never grants write',async t=>{
  const {root,state,call,request}=client(t);
  const initial=await call('codex_send',{projectDir:root,prompt:'stage demo',workflow:'strict',mode:'workspace-write',waitSeconds:0});
  const {configure,consultNext}=await import('../src/forum.mjs');
  const db=openStore(state);
  const row=()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(initial.taskId);
  const advance=value=>configure(db,row(),{field:'gate',value,sequence:db.prepare('SELECT max(rowid) n FROM messages').get().n});
  try{
    assert.equal(initial.gate,'authorize');
    assert.equal(row().started,null);
    advance('authorize');
    await consultNext(db,{state},()=>true,async({assistant})=>assistant+' reviewed');
    assert.equal(row().gate,'approve');
    assert.equal(row().started,null);
    configure(db,row(),{field:'paused',value:true});
    await new Promise(r=>setTimeout(r,1000));
    assert.equal(row().started,null);
    configure(db,row(),{field:'paused',value:false});
    advance('approve');
    const done=await call('codex_wait',{taskId:initial.taskId,waitSeconds:5,watch:false});
    assert.equal(done.status,'completed');
    assert.equal(done.gate,'review');
    const review={taskId:initial.taskId,decision:'ready',evidence:'verified'};
    assert.equal((await request('tools/call',{name:'codex_review',arguments:review})).isError,true);
    advance('review');
    assert.equal((await call('codex_review',review)).reviewStatus,'awaiting_user');
    assert.equal(row().decision,null);
    const next=await call('codex_send',{projectDir:root,prompt:'discuss',mode:'workspace-write',workflow:'discuss'});
    assert.equal(db.prepare('SELECT mode FROM tasks WHERE id=?').get(next.taskId).mode,'read-only');
  }finally{db.close();}
});

for(const fresh of [false,true])test('resume an interrupted worker via persisted user authorization, fresh='+fresh,{timeout:10000},async t=>{
  const {root,state,call}=client(t);
  const task=await call('codex_send',{projectDir:root,prompt:'stop manually',criteria:'keep results',watch:true});
  const wait=taskId=>call('codex_wait',{taskId,watch:false,waitSeconds:4});
  await call('codex_interrupt',{taskId:task.taskId});
  assert.equal((await wait(task.taskId)).status,'interrupted');
  const db=openStore(state);
  try{
    const request={action:'resume',fresh,messageId:'retry-1',text:'continue only missing work'};
    const inboxId=participate(db,task.taskId,request);
    assert.throws(()=>participate(db,task.taskId,{...request,messageId:'retry-2'}),/投递/);
    const next=await call('codex_steer',{taskId:task.taskId,inboxId});
    assert.equal(next.resumedFrom,task.taskId);
    assert.equal(next.conversationId===task.conversationId,!fresh);
    assert.equal(next.mode,'read-only');
    assert.equal(next.criteria,'keep results');
    assert.equal((await wait(next.taskId)).result,'resumed from checkpoint');
    assert.equal(participate(db,task.taskId,request).taskId,next.taskId);
    assert.throws(()=>participate(db,task.taskId,{...request,messageId:'retry-3'}),/最新/);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks").get().n,2);
  }finally{db.close();}
});

test('Antigravity continues interrupted work with the original scope and latest annotated checkpoint',{timeout:12000},async t=>{
  const {root,state,call}=client(t,false,false,true);
  const first=await call('agy_send',{projectDir:root,prompt:'analyse measurements',watch:true});
  const taskId=first.taskId;
  await call('agy_interrupt',{taskId});
  const wait=taskId=>call('agy_wait',{taskId,watch:false,waitSeconds:4});
  assert.equal((await wait(taskId)).status,'interrupted');
  const db=openStore(state);
  try{
    db.prepare('UPDATE tasks SET lab_notes=? WHERE id=?').run(JSON.stringify({checkpoint:'epoch-7'}),taskId);
    const inboxId=participate(db,taskId,{action:'resume',text:'continue the analysis'});
    const next=await call('agy_steer',{taskId,inboxId});
    const final=await wait(next.taskId);
    assert.equal(final.worker,'antigravity');
    assert.equal(final.mode,'read-only');
    assert.equal(final.conversationId,first.conversationId);
    assert.match(final.result,/continued .*analyse measurements.*epoch-7/s);
  }finally{db.close();}
});

const catalog={
  codex:codexCatalog([{model:'fixture-alt',supportedReasoningEfforts:[{reasoningEffort:'high'}]}]),
  antigravity:agyCatalog('neon-low\tNeon (Low)\nneon-xhigh\tNeon (XHigh)','--model --effort')
};
const choice={codex:{model:'fixture-alt',effort:'high'},antigravity:{model:'neon',effort:'xhigh'}};
test('only allow model and effort combinations advertised by each CLI',()=>{
  assert.equal(validatePair(catalog,choice).antigravity.model,'neon-xhigh');
  assert.throws(()=>validatePair(catalog,{...choice,antigravity:{model:'neon',effort:'max'}}));
  assert.throws(()=>validatePair(catalog,{...choice,codex:{model:'--config',effort:'high'}}));
  assert.throws(()=>validatePair(catalog,{codex:null}));
  assert.deepEqual(validatePair(catalog,{codex:null,antigravity:null}),{codex:null,antigravity:null});
});

for(const reverse of [false,true])test('installed bridge waits for a model pair on every new '+(reverse?'Antigravity':'Codex')+' session',{timeout:20000},async t=>{
  const {root,state,call}=client(t,false,false,reverse,true);
  const prefix=reverse?'agy_':'codex_';
  const send=()=>call(prefix+'send',{projectDir:root,prompt:'choice probe',criteria:'ok',waitSeconds:0});
  const first=await send();
  assert.equal(first.phase,'choosing');
  assert.equal(first.requiresModelSelection,true);
  const db=openStore(state);
  try{
    const row=db.prepare('SELECT * FROM tasks WHERE id=?').get(first.taskId);
    await new Promise(resolve=>setTimeout(resolve,1000));
    assert.equal(db.prepare('SELECT launching FROM tasks WHERE id=?').get(first.taskId).launching,null);
    const pair=validatePair(catalog,choice);
    confirmModels(db,row,pair);
    assert.throws(()=>confirmModels(db,row,pair));
    assert.deepEqual(readModels(db,first.conversationId),pair);
    const wait=id=>call(prefix+'wait',{taskId:id,watch:false,waitSeconds:6});
    const result=await wait(first.taskId);
    assert.equal(result.status,'completed',result.error);
    assert.equal(result.model,reverse?'neon-xhigh':'fixture-alt');
    assert.equal(result.effort,reverse?'xhigh':'high');
    const retry=await call(prefix+'review',{taskId:first.taskId,decision:'revise',feedback:'choice probe',evidence:'check again',waitSeconds:0});
    assert.equal(retry.conversationId,first.conversationId);
    assert.equal((await wait(retry.taskId)).model,result.model);
    const second=await send();
    assert.equal(second.phase,'choosing');
    assert.notEqual(second.conversationId,first.conversationId);
    await call(prefix+'interrupt',{taskId:second.taskId});
  }finally{db.close();}
});


for(const reverse of [false,true])test('user can swap execution role before dispatch and preserve same native conversation '+reverse,{timeout:20000},async t=>{
  const {root,state,call}=client(t,false,false,reverse,true);
  const prefix=reverse?'agy_':'codex_',worker=reverse?'codex':'antigravity';
  const task=await call(prefix+'send',{projectDir:root,prompt:'choice probe',criteria:'ok',waitSeconds:0});
  const db=openStore(state);
  try{
    const row=()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(task.taskId);
    assert.equal(task.requiresModelSelection,true);
    assert.equal(row().launching,null);
    confirmModels(db,row(),validatePair(catalog,choice),worker);
    assert.equal(row().worker,worker);
    assert.equal(row().transport,reverse?'antigravity':'codex');
    const wait=id=>call(prefix+'wait',{taskId:id,watch:false,waitSeconds:6});
    const result=await wait(task.taskId);
    assert.equal(result.status,'completed',result.error);
    assert.equal(result.worker,worker);
    assert.equal(result.supervisor,reverse?'antigravity':'codex');
    assert.equal(result.model,worker==='codex'?'fixture-alt':'neon-xhigh');
    const next=await call(prefix+'review',{taskId:task.taskId,decision:'revise',feedback:'choice probe',evidence:'check again',waitSeconds:0});
    assert.equal(next.conversationId,task.conversationId);
    const final=await wait(next.taskId);
    assert.equal(final.status,'completed',final.error);
    assert.equal(final.worker,worker);
    assert.equal(final.model,result.model);
    assert.equal(db.prepare('SELECT transport FROM tasks WHERE id=?').get(next.taskId).transport,row().transport);
  }finally{db.close();}
});

test('swap roles twice in an existing bridge conversation without leaking private discussion or reusing another native thread',{timeout:25000},async t=>{
  const {root,state,call}=client(t,false,false,false,true);
  const first=await call('codex_send',{projectDir:root,prompt:'choice probe original shared task',criteria:'ok',waitSeconds:0});
  const db=openStore(state);
  const row=id=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  const wait=id=>call('codex_wait',{taskId:id,watch:false,waitSeconds:6});
  try{
    confirmModels(db,row(first.taskId),validatePair(catalog,choice),'codex');
    assert.equal((await wait(first.taskId)).status,'completed');
    const original=row(first.taskId).native_thread;
    db.prepare("INSERT INTO messages(task_id,kind,body,at) VALUES(?,'ask:codex:private','PRIVATE_DIRECT_DISCUSSION',?)").run(first.taskId,Date.now());
    const originalPair=readModels(db,first.conversationId);
    const updatedPair=validatePair(catalog,{...choice,antigravity:{model:'neon',effort:'low'}});
    switchWorker(db,row(first.taskId),'antigravity','codex',updatedPair,originalPair);
    assert.deepEqual(JSON.parse(row(first.taskId).model_choices),originalPair);
    assert.equal(row(first.taskId).worker,'codex');
    assert.equal((await wait(first.taskId)).nextWorker,'antigravity');
    const next=await call('codex_review',{taskId:first.taskId,decision:'revise',feedback:'choice probe continue with new executor',evidence:'check again',waitSeconds:0});
    const result=await wait(next.taskId);
    assert.equal(result.status,'completed',result.error);
    assert.equal(result.conversationId,first.conversationId);
    assert.equal(result.worker,'antigravity');
    assert.equal(result.supervisor,'codex');
    assert.equal(result.model,'neon-low');
    assert.equal(result.effort,'low');
    assert.deepEqual(JSON.parse(row(next.taskId).model_choices),updatedPair);
    assert.match(result.result,/^new .*Role handoff in the SAME bridge conversation/s);
    assert.match(result.result,/original shared task/);
    assert.doesNotMatch(result.result,/PRIVATE_DIRECT_DISCUSSION/);
    const secondNative=row(next.taskId).native_thread;
    assert.notEqual(secondNative,original);
    assert.equal(row(first.taskId).native_thread,original);
    assert.equal(db.prepare("SELECT count(*) n FROM native_sessions WHERE conversation=? AND role='worker'").get(first.conversationId).n,2);
    switchWorker(db,row(next.taskId),'codex','antigravity');
    const third=await call('codex_review',{taskId:next.taskId,decision:'revise',feedback:'choice probe switch back',evidence:'check again',waitSeconds:0});
    const end=await wait(third.taskId);
    assert.equal(end.status,'completed',end.error);
    assert.equal(end.conversationId,first.conversationId);
    assert.equal(end.worker,'codex');
    assert.equal(row(next.taskId).native_thread,secondNative);
    assert.notEqual(row(third.taskId).native_thread,original);
    assert.equal(db.prepare('SELECT COUNT(DISTINCT conversation_id) n FROM tasks').get().n,1);
    const shown=snapshot(db,[root],third.taskId);
    assert.deepEqual(shown.rounds.map(r=>r.worker),['codex','antigravity','codex']);
  }finally{db.close();}
});

test('role can be changed during execution; interrupted round remains original and same-conversation resume goes to new worker',{timeout:25000},async t=>{
  const {root,state,call}=client(t,false,false,false,true);
  const task=await call('codex_send',{projectDir:root,prompt:'choice probe stop manually',criteria:'ok',waitSeconds:0});
  const db=openStore(state);
  const row=()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(task.taskId);
  const wait=id=>call('codex_wait',{taskId:id,watch:false,waitSeconds:4});
  try{
    confirmModels(db,row(),validatePair(catalog,choice),'codex');
    for(let i=0;i<40&&!row().started;i++)await new Promise(r=>setTimeout(r,100));
    assert.ok(row().started);
    switchWorker(db,row(),'antigravity','codex');
    assert.equal(row().status,'running');
    assert.equal(row().worker,'codex');
    await call('codex_interrupt',{taskId:task.taskId});
    assert.equal((await wait(task.taskId)).status,'interrupted');
    const inboxId=participate(db,task.taskId,{action:'resume',text:'continue remaining work'});
    const resumed=await call('codex_steer',{taskId:task.taskId,inboxId});
    const done=await wait(resumed.taskId);
    assert.equal(done.status,'completed',done.error);
    assert.equal(done.worker,'antigravity');
    assert.equal(done.conversationId,task.conversationId);
    assert.equal(done.resumedFrom,task.taskId);
    assert.equal(done.mode,task.mode);
    assert.equal(row().worker,'codex');
  }finally{db.close();}
});

test('after role swap a new UI instruction continues the already accepted original conversation',{timeout:20000},async t=>{
  const {root,state,call,request}=client(t,false,false,false,true);
  const first=await call('codex_send',{projectDir:root,prompt:'choice probe shared handoff',criteria:'ok',waitSeconds:0});
  const db=openStore(state);
  const row=id=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  const wait=id=>call('codex_wait',{taskId:id,watch:false,waitSeconds:6});
  try{
    confirmModels(db,row(first.taskId),validatePair(catalog,choice),'codex');
    assert.equal((await wait(first.taskId)).status,'completed');
    await call('codex_review',{taskId:first.taskId,decision:'ready',evidence:'verified'});
    participate(db,first.taskId,{action:'confirm',proposalId:JSON.parse(row(first.taskId).proposal).id});
    switchWorker(db,row(first.taskId),'antigravity','codex');
    const inboxId=participate(db,first.taskId,{action:'message',text:'continue remaining task'});
    const task=await call('codex_steer',{taskId:first.taskId,inboxId});
    const result=await wait(task.taskId);
    assert.equal(result.status,'completed',result.error);
    assert.equal(result.worker,'antigravity');
    assert.equal(result.conversationId,first.conversationId);
    assert.match(result.result,/shared handoff/);
    assert.equal(row(first.taskId).decision,'accept');
    const wrongReviewer=await request('tools/call',{name:'codex_review',arguments:{taskId:task.taskId,decision:'ready',evidence:'wrong assistant'}});
    assert.equal(wrongReviewer.isError,true);
    assert.equal(row(task.taskId).proposal,null);
  }finally{db.close();}
});

test('changing next-round settings while awaiting approval preserves planning and execution choices',async t=>{
  const {root,state,call}=client(t,false,false,false,true);
  const {configure,consultNext}=await import('../src/forum.mjs');
  const task=await call('codex_send',{projectDir:root,prompt:'choice probe',workflow:'plan',criteria:'ok',waitSeconds:0});
  const db=openStore(state);
  const row=()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(task.taskId);
  try{
    const original=validatePair(catalog,choice);
    confirmModels(db,row(),original,'antigravity');
    const next=validatePair(catalog,{...choice,antigravity:{model:'neon',effort:'low'}});
    switchWorker(db,row(),'codex','antigravity',next,original);
    const calls={};
    await consultNext(db,{state},()=>true,async opts=>{
      calls[opts.assistant]=opts.choice;
      return 'reviewed';
    });
    assert.deepEqual(calls,original);
    assert.equal(row().gate,'approve');
    configure(db,row(),{field:'gate',value:'approve',sequence:db.prepare('SELECT max(rowid) n FROM messages').get().n});
    const result=await call('codex_wait',{taskId:task.taskId,watch:false,waitSeconds:6});
    assert.equal(result.model,'neon-xhigh');
    const ui=snapshot(db,[root],task.taskId);
    assert.deepEqual(ui.rounds.at(-1).roundModels,original);
    assert.deepEqual(ui.models,next);
    assert.equal(ui.nextWorker,'codex');
  }finally{db.close();}
});

test('a tab still on the interrupted round can choose models for the resumed round',async t=>{
  const {root,state,call}=client(t,false,false,false,true);
  const first=await call('codex_send',{projectDir:root,prompt:'choice probe',criteria:'ok',waitSeconds:0});
  const db=openStore(state);
  try{
    await call('codex_interrupt',{taskId:first.taskId});
    const inboxId=participate(db,first.taskId,{action:'resume',text:'continue work'});
    const resumed=await call('codex_steer',{taskId:first.taskId,inboxId});
    assert.equal(resumed.conversationId,first.conversationId);
    const ui=snapshot(db,[root],first.taskId);
    assert.equal(ui.rounds.at(-1).id,resumed.taskId);
    assert.equal(ui.rounds[0].choosing,false);
    assert.equal(ui.rounds.at(-1).choosing,true);
    assert.equal(ui.rounds.at(-1).launching,null);
  }finally{db.close();}
});

test('Team starts without MCP history, preserves both native threads, plans, revises once and waits for human approval',
  {timeout:30000},async t=>{
  const {root,state,call}=client(t,false,false,false,true,true);
  const project=join(root,'research');
  mkdirSync(project);
  copyFileSync(join(root,'fake.cjs'),join(project,'fake.cjs'));
  const settings={roots:[root],state,codex:process.execPath,agy:process.execPath};
  const deliver=(_settings,row,inboxId,stop)=>call(stop?'codex_interrupt':'codex_steer',{taskId:row.id,inboxId});
  const prompts=[];
  const review=async({assistant,mode,prompt})=>{
    assert.equal(mode,'read-only');
    prompts.push({assistant,prompt});
    return prompt.startsWith('Independently review')
      ?JSON.stringify({decision:'revise',evidence:'需要核实样本数。'}):'指挥方计划检查样本。';
  };
  const {origin,token,server}=await serveMonitor(()=>settings,{deliver,review,catalog:async()=>({options:[]})});
  const send=async(body,expected=200)=>{
    const res=await fetch(origin+'/discussion',{method:'POST',headers:{authorization:'Bearer '+token,origin,'content-type':'application/json'},body:JSON.stringify(body)});
    const value=await res.json();
    assert.equal(res.status,expected,JSON.stringify(value));
    return value.taskId;
  };
  const message=(taskId,text,files)=>send({taskId,action:'message',text,files,messageId:randomUUID()});
  const wait=async taskId=>{
    const result=await call('codex_wait',{taskId,watch:false,waitSeconds:5});
    assert.equal(result.status,'completed',result.error);
  };
  const spec={action:'teamCreate',project,worker:'codex',pair:{codex:null,antigravity:null},
    target:'team',mode:'read-only',criteria:'样本可核对',limit:1,requestId:randomUUID()};
  let db;
  try{
    await send({...spec,project:state},409);
    const room=await send(spec);
    assert.equal(await send(spec),room);
    db=openStore(state);
    const latest=()=>db.prepare('SELECT * FROM tasks ORDER BY rowid DESC LIMIT 1').get();
    const proposal=()=>JSON.parse(latest().proposal);
    const tick=()=>reviewDue(db,settings,review,Date.now(),deliver);
    const plan=()=>consultNext(db,settings,()=>true,review);
    const files=[{name:'data.txt',data:Buffer.from('SAMPLE-414').toString('base64')}];
    const first=await message(room,'@Codex 读取资料',files);
    await wait(first);
    const codex=latest().native_thread;
    await tick();
    assert.equal(proposal().source,'direct');
    assert.equal(prompts.length,0);
    const second=await message(first,'@Antigravity 独立查看');
    await wait(second);
    assert.match(latest().result,/SAMPLE-414/);
    const agy=latest().native_thread;
    assert.notEqual(codex,agy);
    const third=await message(second,'@Team 核对计数');
    assert.equal(latest().gate,'plan');
    await plan();
    await wait(third);
    assert.equal(latest().native_thread,codex);
    assert.equal(prompts[0].assistant,'antigravity');
    assert.match(prompts[0].prompt,/SAMPLE-414/);
    await tick();
    const correction=latest();
    assert.equal(correction.team_retry,1);
    assert.equal(correction.gate,'plan');
    assert.match(correction.assignment,/需要核实样本数/);
    await plan();
    await wait(correction.id);
    await tick();
    assert.equal(latest().decision,null);
    assert.equal(proposal().kind,'blocked');
    assert.match(proposal().evidence,/停止自动返工/);
    const again=await message(correction.id,'@Antigravity 继续核查');
    await wait(again);
    assert.equal(latest().native_thread,agy);
    assert.match(latest().result,/continued/);
    await tick();
    assert.equal(latest().decision,null);
    await send({action:'confirm',taskId:again,proposalId:randomUUID()},409);
    await send({action:'confirm',taskId:again,proposalId:proposal().id});
    assert.equal(latest().decision,'accept');
    const final=await message(again,'@Codex 继续');
    await wait(final);
    assert.equal(latest().native_thread,codex);
    assert.equal((await call('codex_recent',{})).tasks.length,0);
    assert.equal(snapshot(db,[root],null,'','bridge').tasks.length,0);
    assert.equal(snapshot(db,[root],null,'','team').selected,final);

    const halted=await message(final,'@Codex stop manually');
    await call('codex_wait',{taskId:halted,waitSeconds:1});
    assert.equal(latest().status,'running');
    await send({action:'interrupt',taskId:halted});
    const interrupted=await call('codex_wait',{taskId:halted,waitSeconds:3});
    assert.equal(interrupted.status,'interrupted');
    const continuation={action:'resume',taskId:halted,text:'只完成剩余工作',messageId:randomUUID()};
    const next=await send(continuation);
    assert.equal(await send(continuation),next);
    await wait(next);
    assert.equal(latest().native_thread,codex);
    assert.equal(latest().resumed_from,halted);
    assert.equal(latest().result,'resumed from checkpoint');
    await send({...continuation,messageId:randomUUID()},409);
    const waiting=await message(next,'@Team 核对附件');
    assert.equal(await message(waiting,'补充限定条件 733'),waiting);
    await plan();
    assert.match(prompts.at(-1).prompt,/限定条件 733/);
    await send({action:'interrupt',taskId:waiting});
    assert.equal((await call('codex_wait',{taskId:waiting,waitSeconds:3})).status,'interrupted');
    const redirected=await message(waiting,'@Antigravity 另做分析');
    await wait(redirected);
    assert.equal(latest().worker,'antigravity');
  }finally{
    db?.close();
    await new Promise(resolve=>server.close(resolve));
  }
});
