import { createInterface } from 'node:readline';
import { discovery, toolDefinitions } from './protocol.mjs';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const reverse=process.argv[2]==='--agy';
const [bridge, codex, state, ...roots] = process.argv.slice(reverse?3:2);
if (process.platform !== 'win32' || !roots.length || ![bridge, codex, state, ...roots].every(path => path && isAbsolute(path))) {
  throw new Error('Usage on Windows: node desktop-proxy.mjs <bridge.mjs> <codex.exe> <state directory> <allowed root> [...]');
}

// Running tasks belong to the daemon that started them, even when a long-lived
// MCP proxy from an earlier installed release selected a legacy fingerprint.
const fingerprints = [
  ['models.mjs','notebook.mjs','versions.mjs','forum.mjs','archive.mjs','extract.py','antigravity.mjs','shared.mjs','app-server.mjs','store.mjs','protocol.mjs'],
  ['notebook.mjs','versions.mjs','forum.mjs','archive.mjs','extract.py','antigravity.mjs','shared.mjs','app-server.mjs','store.mjs','protocol.mjs'],
  ['versions.mjs','forum.mjs','archive.mjs','extract.py','antigravity.mjs','shared.mjs','app-server.mjs','store.mjs','protocol.mjs'],
];
function isRunningTask(taskId) {
  if(typeof taskId!=='string'||!/^[a-f0-9-]{36}$/i.test(taskId))return false;
  let db;
  try{
    db=new DatabaseSync(join(state,'tasks.sqlite'),{readOnly:true});
    return db.prepare("SELECT status FROM tasks WHERE id=?").get(taskId)?.status==='running';
  }catch(error){
    // Missing state is normal before first use; other database errors must not
    // silently route a potentially running task to a fresh executor.
    if(error.code==='ERR_SQLITE_ERROR' && /unable to open database file/i.test(error.message))return false;
    throw error;
  }finally{db?.close();}
}
function ownsTask(socket,taskId){
  return new Promise((resolve,reject)=>{
    const lines=createInterface({input:socket,crlfDelay:Infinity});
    const id='owner-'+randomUUID();
    let finished=false;
    const timer=setTimeout(()=>finish(new Error('Executor ownership check timed out.')),3000);
    const close=()=>finish(new Error('Executor disconnected during ownership check.'));
    const finish=(error,value)=>{
      if(finished)return;
      finished=true;clearTimeout(timer);socket.pause();socket.off('close',close);socket.off('error',close);lines.close();
      if(error)reject(error);else resolve(value);
    };
    socket.once('close',close);socket.once('error',close);
    lines.once('line',line=>{
      try{
        const reply=JSON.parse(line);
        const task=reply.id===id&&!reply.result?.isError?JSON.parse(reply.result?.content?.[0]?.text||'null'):null;
        finish(null,task?.taskId===taskId&&task.status==='running'&&Boolean(task.canInterrupt||task.canSteer));
      }catch(error){finish(error);}
    });
    socket.write(JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name:reverse?'agy_wait':'codex_wait',arguments:{taskId,waitSeconds:0,watch:false}}})+'\n');
    socket.resume();
  });
}
async function openExecutor(taskId) {
  await mkdir(state, { recursive: true });
  const keyPath = join(state, 'desktop-connection.key');
  let key;
  try {
    key = (await readFile(keyPath, 'utf8')).trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const temporary = join(state, `.connection-${randomUUID()}.tmp`);
    await writeFile(temporary, randomBytes(32).toString('hex'), { flag: 'wx' });
    try { await link(temporary, keyPath); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    finally { await unlink(temporary); }
    key = (await readFile(keyPath, 'utf8')).trim();
  }
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid local bridge connection key.');

  const configuration = await Promise.all([codex, state, ...roots].map(path => realpath(path)));
  // Never attach an upgraded client to an older executor that lacks its tools.
  const pipeNames=[];
  async function pipeAddress(main,files){
    const hash=createHash('sha256').update(JSON.stringify([key,reverse,...configuration.map(path=>path.toLowerCase())]));
    for(const file of [main,...files.map(name=>join(dirname(main),name))])hash.update(await readFile(file));
    return String.raw`\\.\pipe\codex-bridges-${hash.digest('hex').slice(0,32)}`;
  }
  for(const files of fingerprints)pipeNames.push(await pipeAddress(bridge,files));
  const pipe=pipeNames[0];
  const client=process.env.CODEX_BRIDGES_CLIENT;
  const role=['desktop','workbench'].includes(client)?client:'mcp';

  function connect(target=pipe) {
    return new Promise((resolve, reject) => {
      const socket = createConnection(target);
      socket.on('error', reject);
      socket.once('close', () => reject(new Error('Local bridge rejected the connection.')));
      socket.setTimeout(2000, () => socket.destroy(new Error('Local bridge handshake timed out.')));
      socket.once('connect', () => socket.write(`${key} ${role}\n`));
      let buffer = '';
      socket.on('data', function ready(chunk) {
        buffer += chunk.toString('utf8');
        if (!buffer.includes('\n') && buffer.length <= 16) return;
        if (buffer !== 'ready\n') return socket.destroy(new Error('Unexpected local bridge reply.'));
        socket.pause();
        socket.setTimeout(0);
        socket.off('data', ready);
        resolve(socket);
      });
    });
  }

  // Authenticate only derived compatible addresses; never enumerate or send the
  // installation key to unrelated named pipes. Probing is read-only, and the
  // actual message is sent exactly once to the owner.
  if(taskId&&isRunningTask(taskId)){
    // A local in-place update can keep one previous runtime for queued turns.
    // Only hash its files; never execute them or start a new legacy worker.
    const prior=join(dirname(bridge),'..','previous-bridge','bridge.mjs');
    try{pipeNames.push(await pipeAddress(prior,fingerprints[0]));}
    catch(error){if(error.code!=='ENOENT')throw error;}
    for(const target of new Set(pipeNames)){
      let candidate;
      try{
        candidate=await connect(target);
        if(await ownsTask(candidate,taskId))return candidate;
      }catch{/* Try only the next known, authenticated address. */}
      candidate?.destroy();
    }
    if(isRunningTask(taskId))throw new Error('The running task executor could not be located. Check its progress before retrying; no guidance was sent.');
  }
  let socket;
  try { socket = await connect(); } catch {
    const diagnostics = await open(join(state, 'executor-startup.log'), 'a');
    let child, launchError;
    try {
      child = spawn(process.execPath, [bridge, ...(reverse?['--agy']:[]), codex, state, ...roots], {
        env: { ...process.env, CODEX_BRIDGES_PIPE: pipe, CODEX_BRIDGES_KEY: key },
        detached: true, stdio: ['ignore', 'ignore', diagnostics.fd], windowsHide: true,
      });
      child.on('error', error => { launchError = error; });
    } finally { await diagnostics.close(); }
    child.unref();
    const deadline = Date.now() + 10000;
    while (!socket && Date.now() < deadline) {
      if (launchError) throw launchError;
      await sleep(125);
      try { socket = await connect(); } catch { /* The detached service can still be starting. */ }
    }
  }
  if (!socket) throw new Error('Could not connect to the local Agent One executor.');
  return socket;
}

const tools = toolDefinitions(roots,reverse);
const pending = new Map();
let executor;
const reply = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');

function attach(socket,dedicated=false) {
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  lines.on('line', line => {
    const response = JSON.parse(line);
    pending.delete(response.id);
    reply(response);
    if(dedicated)socket.end();
  });
  socket.once('close', () => {
    if (executor === socket) executor = undefined;
    for (const [id, owner] of pending) {
      if (owner !== socket) continue;
      pending.delete(id);
      reply({ id, error: { code: -32001, message: 'Executor disconnected. Check codex_recent before retrying.' } });
    }
  });
  socket.resume();
  return socket;
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let request;
  try { request = JSON.parse(line); }
  catch { reply({id:null, error:{code:-32700, message:'Invalid JSON'}}); continue; }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    reply({id:null, error:{code:-32600, message:'Invalid MCP request'}});
    continue;
  }
  const { id, method, params } = request;
  if (id === undefined) {
    if(method==='notifications/cancelled'){
      const owner=pending.get(params?.requestId);
      if(owner&&!owner.destroyed){pending.delete(params.requestId);owner.write(line+'\n');}
    }
    continue;
  }
  const result = discovery(method, params, tools);
  if (result) { reply({id, result}); continue; }
  if (method !== 'tools/call') {
    reply({id, error:{code:-32601, message:'Unknown MCP method'}});
    continue;
  }
  try {
    const target=params?.arguments?.taskId;
    const activeControl=/^(codex|agy)_(steer|interrupt)$/.test(params?.name||'')&&isRunningTask(target);
    let connection;
    if(activeControl)connection=attach(await openExecutor(target),true);
    else{
      if(!executor||executor.destroyed)executor=attach(await openExecutor());
      connection=executor;
    }
    pending.set(id,connection);
    connection.write(line+'\n');
  } catch (error) {
    pending.delete(id);
    reply({id, error:{code:-32001, message:error.message}});
  }
}
executor?.end();
