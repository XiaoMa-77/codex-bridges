import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';

const base=resolve(import.meta.dirname,'../src');
const cur=['models.mjs','notebook.mjs','versions.mjs','forum.mjs','archive.mjs','extract.py','antigravity.mjs','shared.mjs','app-server.mjs','store.mjs','protocol.mjs'];
const legacy=cur.slice(2);
const proxy=process.env.AGENT_ONE_PROXY_TEST_PATH||join(base,'desktop-proxy.mjs');

async function fixture(t,reverse,ownerExists){
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),'agent-one-route-')));
  const state=join(root,'state');mkdirSync(state);
  const taskId=randomUUID(),key=randomBytes(32).toString('hex');
  writeFileSync(join(state,'desktop-connection.key'),key);
  const db=new DatabaseSync(join(state,'tasks.sqlite'));
  db.exec('CREATE TABLE tasks(id TEXT PRIMARY KEY,status TEXT)');
  db.prepare("INSERT INTO tasks VALUES(?,'running')").run(taskId);db.close();
  const seen=[],servers=[],sockets=new Set();
  t.after(async()=>{
    for(const s of sockets)s.destroy();
    await Promise.all(servers.map(s=>new Promise(resolve=>s.close(resolve))));
    rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  const prefix=reverse?'agy':'codex';
  const name=files=>{
    const h=createHash('sha256').update(JSON.stringify([key,reverse,...[process.execPath,state,root].map(p=>realpathSync(p).toLowerCase())]));
    for(const f of ['bridge.mjs',...files])h.update(readFileSync(join(base,f)));
    return String.raw`\\.\pipe\codex-bridges-${h.digest('hex').slice(0,32)}`;
  };
  async function listen(files,label,owner){
    const server=createServer(socket=>{
      sockets.add(socket);socket.on('close',()=>sockets.delete(socket));
      const lines=createInterface({input:socket,crlfDelay:Infinity});
      lines.once('line',handshake=>{
        assert.equal(handshake,key+' mcp');socket.write('ready\n');
        lines.on('line',line=>{
          const req=JSON.parse(line);
          seen.push([label,req.params.name]);
          assert.equal(req.params.arguments.taskId,taskId);
          const result=req.params.name===prefix+'_wait'
            ? {taskId,status:'running',canInterrupt:owner,canSteer:owner}
            : owner?{taskId,steeringAcknowledged:true}:null;
          socket.write(JSON.stringify({jsonrpc:'2.0',id:req.id,result:result?
            {content:[{type:'text',text:JSON.stringify(result)}]}:{isError:true,content:[{type:'text',text:'Task is not in an active turn.'}]}})+'\n');
        });
      });
    });
    servers.push(server);server.listen(name(files));await once(server,'listening');
  }
  await listen(cur,'current',false);
  if(ownerExists)await listen(legacy,'legacy',true);
  const child=spawn(process.execPath,[proxy,...(reverse?['--agy']:[]),join(base,'bridge.mjs'),process.execPath,state,root],{
    windowsHide:true,stdio:['pipe','pipe','pipe'],
    env:{...process.env,CODEX_BRIDGES_CLIENT:'mcp'},
  });
  t.after(()=>{if(child.exitCode===null)child.kill();});
  const lines=createInterface({input:child.stdout});
  const output=once(lines,'line');
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:prefix+'_steer',arguments:{taskId,inboxId:123}}})+'\n');
  const [line]=await output;child.stdin.end();
  await once(child,'exit');
  return {seen,reply:JSON.parse(line),prefix};
}
for(const reverse of [false,true]){
 test('running '+(reverse?'Antigravity':'Codex')+' task routes to the authenticated legacy owner only',{skip:process.platform!=='win32',timeout:15000},async t=>{
   const {seen,reply,prefix}=await fixture(t,reverse,true);
   assert.equal(reply.result?.isError,undefined,JSON.stringify(reply));
   assert.equal(JSON.parse(reply.result.content[0].text).steeringAcknowledged,true);
   assert.deepEqual(seen,[['current',prefix+'_wait'],['legacy',prefix+'_wait'],['legacy',prefix+'_steer']]);
 });
}
test('missing running-task owner never sends guidance to a different daemon',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const {seen,reply,prefix}=await fixture(t,false,false);
 assert.match(reply.error?.message||'',/no guidance was sent/);
 assert.deepEqual(seen,[['current',prefix+'_wait']]);
});
