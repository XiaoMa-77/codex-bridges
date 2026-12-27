import { createInterface } from 'node:readline';
import { discovery, toolDefinitions } from './protocol.mjs';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const reverse=process.argv[2]==='--agy';
const [bridge, codex, state, ...roots] = process.argv.slice(reverse?3:2);
if (process.platform !== 'win32' || !roots.length || ![bridge, codex, state, ...roots].every(path => path && isAbsolute(path))) {
  throw new Error('Usage on Windows: node desktop-proxy.mjs <bridge.mjs> <codex.exe> <state directory> <allowed root> [...]');
}

async function openExecutor() {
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
  const hash = createHash('sha256').update(JSON.stringify([key, reverse, ...configuration.map(path => path.toLowerCase())]));
  for (const file of [bridge, ...['models.mjs','notebook.mjs','versions.mjs','forum.mjs','archive.mjs','extract.py','antigravity.mjs','shared.mjs','app-server.mjs', 'store.mjs', 'protocol.mjs'].map(name => join(dirname(bridge), name))]) {
    hash.update(await readFile(file));
  }
  const fingerprint = hash.digest('hex').slice(0, 32);
  const pipe = String.raw`\\.\pipe\codex-bridges-${fingerprint}`;
  const role = process.env.CODEX_BRIDGES_CLIENT === 'desktop' ? 'desktop' : 'mcp';

  function connect() {
    return new Promise((resolve, reject) => {
      const socket = createConnection(pipe);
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
  if (!socket) throw new Error('Could not connect to the local AgentBridge One executor.');
  return socket;
}

const tools = toolDefinitions(roots,reverse);
const pending = new Map();
let executor;
const reply = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');

function attach(socket) {
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  lines.on('line', line => {
    const response = JSON.parse(line);
    pending.delete(response.id);
    reply(response);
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
    if (method === 'notifications/cancelled' && executor && !executor.destroyed) {
      pending.delete(params?.requestId);
      executor.write(line + '\n');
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
    if (!executor || executor.destroyed) executor = attach(await openExecutor());
    pending.set(id, executor);
    executor.write(line + '\n');
  } catch (error) {
    pending.delete(id);
    reply({id, error:{code:-32001, message:error.message}});
  }
}
executor?.end();
