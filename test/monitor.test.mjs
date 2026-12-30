import test from 'node:test';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStore, propose, reserveTask } from '../src/store.mjs';
import { serveMonitor } from '../src/monitor.mjs';

test('local monitor respects project roots, authentication, live updates and scoped transcripts', async t=>{
  const state=mkdtempSync(join(tmpdir(),'viewer-'));
  const db=openStore(state);
  const project=join(state,'app');
  const viewer=await serveMonitor(()=>({state,roots:[project]}));
  const {server,token,origin}=viewer;
  t.after(async()=>{
    const closed=once(server,'close');
    server.close();
    await closed;
    db.close();
    rmSync(state,{recursive:true,force:true,maxRetries:4});
  });
  const read=(headers={},options={},path='/api')=>fetch(origin+path,{
    ...options,headers:{authorization:'Bearer '+token,...headers}});
  assert.equal(server.address().address,'127.0.0.1');
  const stamp=execFileSync(process.execPath,[join(import.meta.dirname,'../src/monitor.mjs'),'--print-build'],{encoding:'utf8'}).trim();
  assert.match(stamp,/^[a-f0-9]{64}$/);
  assert.equal((await (await fetch(origin+'/ping')).json()).build,stamp);
  for(const icon of ['codex','antigravity','brand']) {
    const response=await fetch(origin+'/'+icon+'.svg');
    assert.match(response.headers.get('content-type'),/^image\/svg\+xml/);
    assert.match(await response.text(),/<svg /);
  }
  const favicon=await fetch(origin+'/brand.ico');
  assert.match(favicon.headers.get('content-type'),/^image\/x-icon/);
  assert.equal(new Uint8Array(await favicon.arrayBuffer())[2],1);
  const page=await (await fetch(origin+'/')).text();
  assert.match(page,/src="\/brand.svg"/);
  assert.match(page,/Agent One/);
  assert.match(page,/href="\/one.css"/);
  const theme=await fetch(origin+'/one.css');
  assert.match(theme.headers.get('content-type'),/^text\/css/);
  assert.match(await theme.text(),/Agent One/);
  assert.match(page,/src="\/theme-init.js"/);
  assert.match(page,/src="\/select-ui.js"/);
  for(const name of ['theme-init.js','select-ui.js']){
    const script=await fetch(origin+'/'+name);
    assert.match(script.headers.get('content-type'),/^text\/javascript/);
    assert.ok((await script.text()).length>20);
  }
  assert.equal((await fetch(origin+'/api')).status,401);
  assert.equal((await read({origin:'https://example.org'})).status,403);
  assert.equal((await read({},{method:'POST'})).status,405);
  assert.deepEqual((await (await read()).json()).tasks,[]);
  for(const [id,path] of [['one',project],['two',project+'-other']]){
    reserveTask(db,{id,project:path,key:path,conversation:id,mode:'read-only',
      owner:'test',criteria:'verify',requestId:id,requestHash:'h'},'x'.repeat(200));
  }
  const first=await read({}, {}, '/api?task=two');
  const snapshot=await first.json();
  assert.equal(snapshot.tasks.length,1);
  assert.equal(snapshot.selected,'one');
  assert.equal(snapshot.rounds[0].assignment.length,200);
  assert.equal(snapshot.rounds[0].request_hash,undefined);
  const headers={'if-none-match':first.headers.get('etag')};
  assert.equal((await read(headers)).status,304);
  db.prepare("INSERT INTO messages VALUES ('one','steer','New guidance',1)").run();
  db.prepare("UPDATE tasks SET live='Working' WHERE id='one'").run();
  const updated=await (await read(headers)).json();
  assert.equal(updated.rounds[0].messages[0].body,'New guidance');
  assert.equal(updated.rounds[0].live,'Working');
  db.exec("UPDATE tasks SET updated=1 WHERE id='one'");
  assert.equal((await (await read()).json()).rounds[0].status,'running');
  db.exec("UPDATE tasks SET executor_pid=2000000000 WHERE id='one'");
  assert.equal((await (await read()).json()).rounds[0].status,'failed');
  const id='00000000-0000-4000-8000-000000000099';
  reserveTask(db,{id,project,key:project,conversation:id,mode:'read-only',owner:'test',
    criteria:null,requestId:null,requestHash:null,files:[{path:'doc.txt'},{path:'../private.txt'}]},'read');
  const archive=join(state,'tasks',id,'inputs');
  mkdirSync(archive,{recursive:true});
  writeFileSync(join(archive,'doc.txt'),'test data');
  writeFileSync(join(archive,'../private.txt'),'private');
  const url='/files/'+id+'/inputs/';
  assert.equal((await fetch(origin+url+'0')).status,401);
  const file=await read({},{},url+'0');
  assert.equal(file.headers.get('content-disposition'),'attachment');
  assert.equal(await file.text(),'test data');
  for(const index of [1,2])assert.equal((await read({},{},url+index)).status,404);
  db.prepare('UPDATE tasks SET project=? WHERE id=?').run(project+'-other',id);
  assert.equal((await read({},{},url+'0')).status,404);
});

test('monitor reuse preserves an authorized tab on a free loopback port',async t=>{
  const state=mkdtempSync(join(tmpdir(),'viewer-reconnect-'));
  const config=()=>({state,roots:[]});
  const first=await serveMonitor(config);
  const port=first.server.address().port;
  const closed=once(first.server,'close'); first.server.close(); await closed;
  const next=await serveMonitor(config,{port,token:first.token});
  t.after(async()=>{const ended=once(next.server,'close');next.server.close();await ended;rmSync(state,{recursive:true,force:true});});
  assert.equal(next.origin,first.origin);
  assert.equal(next.token,first.token);
  assert.equal((await fetch(next.origin+'/api',{headers:{Authorization:'Bearer '+first.token}})).status,200);
});

test('only authenticated current-round user confirmation closes a discussion',async t=>{
  const state=mkdtempSync(join(tmpdir(),'discussion-'));
  const db=openStore(state);
  const project=join(state,'demo');
  const id='00000000-0000-4000-8000-000000000123';
  const job={id,project,key:project,conversation:id,mode:'read-only',owner:'test',criteria:'check',requestId:null,requestHash:null};
  reserveTask(db,job,'demo');
  db.prepare("UPDATE tasks SET status='completed',result='out'").run();
  const {origin,token,server}=await serveMonitor(()=>({state,roots:[project]}),{
    deliver:async(_,row,inboxId)=>{
      assert.equal(db.prepare("SELECT body FROM messages WHERE rowid=?").get(inboxId).body,'还不行');
      return {taskId:row.id};
    }
  });
  t.after(async()=>{
    const closed=once(server,'close');server.close();await closed;
    db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});
  });
  const post=async(data,headers={})=>(await fetch(origin+'/discussion',{method:'POST',
    headers:{origin,authorization:'Bearer '+token,'content-type':'application/json',...headers},
    body:JSON.stringify({taskId:id,...data})})).status;
  const row=()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  const approve=()=>({action:'confirm',proposalId:JSON.parse(row().proposal).id});
  propose(db,id,'ready','first');
  const old=approve();
  assert.equal(await post(old,{authorization:''}),401);
  assert.equal(await post(old,{origin:'https://example.com'}),403);
  assert.equal(await post({action:'message',text:'还不行'}),200);
  assert.equal(row().decision,null);
  propose(db,id,'ready','second');
  assert.equal(await post(old),409);
  const current=approve();
  assert.equal(await post(current),200);
  assert.equal(await post(current),409);
  assert.equal(row().decision,'accept');
  assert.equal(row().evidence,'second');
});

test('failed delivery keeps approval, orphaned deliveries unlock and retries are idempotent',async t=>{
  const state=mkdtempSync(join(tmpdir(),'receipts-'));
  const db=openStore(state);
  const id='00000000-0000-4000-8000-000000000321';
  reserveTask(db,{id,project:state,key:state,conversation:id,mode:'read-only',owner:'test',criteria:null,requestId:null,requestHash:null},'demo');
  db.prepare("UPDATE tasks SET status='completed',result='ok'").run();
  propose(db,id,'ready','checked');
  const proposal=()=>db.prepare('SELECT proposal FROM tasks WHERE id=?').get(id).proposal;
  const initial=proposal();
  db.prepare("INSERT INTO messages VALUES (?,'inbox','legacy',1)").run(id);
  let attempts=0;
  const {origin,token,server}=await serveMonitor(()=>({state,roots:[state]}),{
    deliver:async()=>{if(++attempts===1)throw Error('project busy');return {taskId:id};}
  });
  t.after(async()=>{
    const closed=once(server,'close');server.close();await closed;
    db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});
  });
  const send=async(text)=> (await fetch(origin+'/discussion',{method:'POST',
    headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},
    body:JSON.stringify({taskId:id,action:'message',messageId:id,text})})).status;
  assert.equal(await send('change'),409);
  assert.equal(attempts,1);
  assert.equal(proposal(),initial);
  assert.equal(await send('change'),200);
  assert.equal(await send('change'),200);
  assert.equal(await send('different'),409);
  assert.equal(attempts,2);
  assert.equal(db.prepare("SELECT count(*) n FROM messages WHERE kind='user'").get().n,1);
});

test('only the user can schedule one review of a legacy pending task',async t=>{
  const state=mkdtempSync(join(tmpdir(),'old-review-'));
  const db=openStore(state);
  const id='00000000-0000-4000-8000-000000000456';
  reserveTask(db,{id,project:state,key:state,conversation:id,mode:'read-only',owner:'test',criteria:null,requestId:null,requestHash:null},'demo');
  db.prepare("UPDATE tasks SET status='completed',finished=?,result='ok',supervised_at=NULL").run(Date.now());
  const {origin,token,server}=await serveMonitor(()=>({state,roots:[state]}),{supervise:true});
  t.after(async()=>{
    const closed=once(server,'close');server.close();await closed;
    db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});
  });
  const schedule=async key=>(await fetch(origin+'/discussion',{method:'POST',
    headers:{origin,authorization:'Bearer '+key,'content-type':'application/json'},
    body:JSON.stringify({taskId:id,action:'requestReview'})})).status;
  assert.equal(await schedule('wrong'),401);
  assert.equal(db.prepare('SELECT supervised_at FROM tasks').get().supervised_at,null);
  assert.equal(await schedule(token),200);
  assert.equal(await schedule(token),409);
  assert.equal(db.prepare('SELECT decision FROM tasks').get().decision,null);
});

test('model confirmation is authenticated, rejects invalid roles, and atomically swaps executor',async t=>{
  const state=mkdtempSync(join(tmpdir(),'role-picker-')),db=openStore(state);
  const id='00000000-0000-4000-8000-000000000777';
  const job={id,project:state,key:state,conversation:id,mode:'read-only',worker:'codex',transport:'codex',owner:'test',criteria:null,requestId:null,requestHash:null,chooseModels:true};
  reserveTask(db,job,'role picker');
  const {origin,token,server}=await serveMonitor(()=>({state,roots:[state],codex:'codex-fixture',agy:'agy-fixture'}),{
    catalog:async(_,agent)=>({options:[{id:agent+'-fixture',name:agent,efforts:['high'],preferred:'high'}]})
  });
  t.after(async()=>{const closed=once(server,'close');server.close();await closed;db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});});
  const auth={Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'};
  const post=(payload,headers=auth)=>fetch(origin+'/discussion',{method:'POST',headers,body:JSON.stringify({taskId:id,action:'models',...payload})});
  const pair={codex:{model:'codex-fixture',effort:'high'},antigravity:{model:'antigravity-fixture',effort:'high'}};
  const row=()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  assert.equal((await post({worker:'antigravity',pair},{})).status,401);
  assert.equal((await post({worker:'unknown',pair})).status,409);
  assert.equal((await post({worker:'antigravity',pair:{...pair,codex:{model:'bad',effort:'high'}}})).status,409);
  assert.equal(row().worker,'codex');
  assert.equal((await post({worker:'antigravity',pair})).status,200);
  assert.equal(row().worker,'antigravity');
  assert.equal(row().transport,'codex');
  assert.equal((await post({worker:'codex',pair})).status,409);
  assert.equal(row().worker,'antigravity');
  const response=await fetch(origin+'/api?task='+id,{headers:auth});
  const snapshot=await response.json();
  assert.equal(snapshot.rounds[0].worker,'antigravity');
  assert.equal(snapshot.rounds[0].choosing,false);
  assert.equal(snapshot.models.antigravity.model,'antigravity-fixture');
});

test('role switch can be saved on a legacy or active conversation, rejects stale changes and preserves the current task',async t=>{
  const state=mkdtempSync(join(tmpdir(),'role-change-')),db=openStore(state);
  const id='00000000-0000-4000-8000-000000000778';
  reserveTask(db,{id,project:state,key:state,conversation:id,mode:'read-only',worker:'codex',owner:'test',criteria:null,requestId:null,requestHash:null},'legacy running');
  const {origin,token,server}=await serveMonitor(()=>({state,roots:[state],codex:'mock-codex',agy:'mock-agy'}));
  t.after(async()=>{const closed=once(server,'close');server.close();await closed;db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});});
  const auth={Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'};
  const post=(payload,headers=auth)=>fetch(origin+'/discussion',{method:'POST',headers,body:JSON.stringify({taskId:id,action:'roles',...payload})});
  const row=()=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  assert.equal((await post({worker:'antigravity',expectedWorker:'codex'},{})).status,401);
  assert.equal((await post({worker:'other',expectedWorker:'codex'})).status,409);
  assert.equal((await post({worker:'antigravity',expectedWorker:'codex'})).status,200);
  assert.equal(row().worker,'codex');
  assert.equal(row().status,'running');
  assert.equal((await post({worker:'codex',expectedWorker:'codex'})).status,409);
  const data=await (await fetch(origin+'/api?task='+id,{headers:auth})).json();
  assert.equal(data.nextWorker,'antigravity');
  assert.equal(data.rounds[0].worker,'codex');
  assert.equal((await post({worker:'codex',expectedWorker:'antigravity'})).status,200);
  assert.equal(db.prepare("SELECT next_worker FROM rooms WHERE id=?").get(id).next_worker,'codex');
});


test('model settings on legacy and ongoing sessions persist both assistants without rewriting the current round',async t=>{
  const state=mkdtempSync(join(tmpdir(),'model-update-')),db=openStore(state);
  const id='00000000-0000-4000-8000-000000000779';
  reserveTask(db,{id,project:state,key:state,conversation:id,mode:'read-only',worker:'codex',owner:'test',criteria:null,requestId:null,requestHash:null},'legacy running');
  db.prepare("UPDATE tasks SET launching=1,model='actual-old',effort='medium' WHERE id=?").run(id);
  const {origin,token,server}=await serveMonitor(()=>({state,roots:[state],codex:'mock-codex',agy:'mock-agy'}),{
    catalog:async(_,agent)=>({options:[{id:agent+'-new',name:agent,efforts:['low','high'],preferred:'high'}]})
  });
  t.after(async()=>{const closed=once(server,'close');server.close();await closed;db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});});
  const auth={Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'};
  const post=(payload,headers=auth)=>fetch(origin+'/discussion',{method:'POST',headers,body:JSON.stringify({taskId:id,action:'modelSettings',...payload})});
  const pair={codex:{model:'codex-new',effort:'low'},antigravity:{model:'antigravity-new',effort:'high'}};
  const change={worker:'antigravity',expectedWorker:'codex',expectedModels:null,pair};
  assert.equal((await post({agent:'codex'})).status,200);
  assert.equal((await post(change,{})).status,401);
  assert.equal((await post({...change,pair:{...pair,codex:{model:'codex-new',effort:'bad'}}})).status,409);
  assert.equal((await post(change)).status,200);
  assert.equal((await post({...change,expectedWorker:'antigravity'})).status,409);
  const snap=await (await fetch(origin+'/api?task='+id,{headers:auth})).json();
  assert.equal(snap.rounds[0].model,'actual-old');
  assert.equal(snap.rounds[0].effort,'medium');
  assert.equal(snap.rounds[0].roundModels,null);
  assert.equal(snap.nextWorker,'antigravity');
  assert.deepEqual(snap.models,{codex:pair.codex,antigravity:{...pair.antigravity,embedded:true}});
  const keep={worker:'codex',expectedWorker:'antigravity',expectedModels:snap.models,pair:{codex:{keep:true},antigravity:{keep:true}}};
  assert.equal((await post(keep)).status,200);
  const next=await (await fetch(origin+'/api?task='+id,{headers:auth})).json();
  assert.deepEqual(next.models,snap.models);
  assert.equal(next.nextWorker,'codex');
});


test('batch trash and recover are authenticated, reversible and skip busy or stale tasks',async t=>{
  const state=mkdtempSync(join(tmpdir(),'batch-session-')),db=openStore(state);
  const ids=['00000000-0000-4000-8000-000000000780','00000000-0000-4000-8000-000000000781','00000000-0000-4000-8000-000000000782'];
  for(const id of ids){
    reserveTask(db,{id,project:state,key:state,conversation:id,mode:'read-only',worker:'codex',owner:'test',criteria:null,requestId:null,requestHash:null},'test');
    if(id!==ids[2])db.prepare("UPDATE tasks SET status='completed',decision='accept' WHERE id=?").run(id);
  }
  const {origin,token,server}=await serveMonitor(()=>({state,roots:[state]}));
  t.after(async()=>{const closed=once(server,'close');server.close();await closed;db.close();rmSync(state,{recursive:true,force:true,maxRetries:3});});
  const auth={Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'};
  const post=(operation,items,headers=auth)=>fetch(origin+'/discussion',{method:'POST',headers,body:JSON.stringify({action:'batchSessions',taskId:ids[0],operation,items})});
  assert.equal((await post('trash',ids.map(id=>({id})),{})).status,401);
  assert.equal((await post('purge',ids.map(id=>({id})))).status,409);
  const trashed=await (await post('trash',ids.map(id=>({id})))).json();
  assert.deepEqual(trashed.results.map(r=>r.ok),[true,true,false]);
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get().n,3);
  const restore=await (await post('recover',trashed.results.slice(0,2).map(({id,receipt})=>({id,receipt})))).json();
  assert.deepEqual(restore.results.map(r=>r.ok),[true,true]);
  assert.equal(db.prepare('SELECT count(*) n FROM session_meta WHERE deleted_at IS NOT NULL').get().n,0);
});
