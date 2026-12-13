import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { snapshot } from '../monitor.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

// Run an isolated protocol fixture with Node as the executable. No network or account.
function fixture() {
  const send = o => console.log(JSON.stringify(o));
  const readline = require('node:readline');
  readline.createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const result = {
      initialize: {},
      'config/read': {config:{model:'fixture',model_provider:'test'}},
      'thread/start': {thread:{id:'native-thread'}},
      'thread/resume': {thread:{id:params.threadId}},
      'turn/start': {turn:{id:'turn'}},
    }[method];
    send({id,result});
    if (method !== 'turn/start') return;
    const done = params.input[0].text.includes('Supervisor feedback:');
    const event = (name, data) => send({method:name,params:{threadId:params.threadId,...data}});
    event('item/started',{item:{id:'cmd',type:'commandExecution',status:'inProgress'}});
    for (const text of ['Inspecting', 'Testing', 'Verifying']) {
      event('item/completed',{item:{type:'agentMessage',phase:'commentary',text}});
    }
    setTimeout(() => {
      event('item/completed',{item:{type:'agentMessage',phase:'final_answer',text:done?'corrected':'draft'}});
      event('turn/completed',{turn:{id:'turn',status:'completed'}});
    }, 120);
  });
}

function client(t, proxy = false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bridge-e2e-')));
  const state = join(root,'state');
  writeFileSync(join(root, 'app-server'), '(' + fixture.toString() + ')();');
  const args = [resolve(import.meta.dirname,'../bridge.mjs'),process.execPath,state,root];
  if (proxy) args.unshift(resolve(import.meta.dirname,'../desktop-proxy.mjs'));
  const child = spawn(process.execPath,args,{windowsHide:true,stdio:['pipe','pipe','inherit']});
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
  assert.equal(verified.reviewStatus,'accept');
  const db=new DatabaseSync(join(state,'tasks.sqlite'),{readOnly:true});
  try {
    const {rounds}=snapshot(db,[root],draft.taskId);
    assert.equal(rounds.length,2);
    for(const round of rounds) {
      assert.deepEqual(round.messages.map(m=>m.body), ['Inspecting','Testing','Verifying']);
    }
    assert.equal(rounds[0].feedback,'replace draft');
    assert.equal(rounds[1].result,'corrected');
  } finally { db.close(); }
  assert.deepEqual((await call('codex_recent',{pendingOnly:true})).tasks,[]);
});
