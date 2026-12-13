import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { isAbsolute, join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { openStore, reserveTask, recordReview, replayReview, findRequest, reviewState } from './store.mjs';
import { toolDefinitions, discovery, checkText, validateWait, idPattern } from './protocol.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { AppServer } from './app-server.mjs';

const [executable, stateDir, ...allowedPaths] = process.argv.slice(2);
if (!allowedPaths.length || ![executable, stateDir, ...allowedPaths].every(value => value && isAbsolute(value))) {
  throw new Error('Usage: node bridge.mjs <codex.exe> <state directory> <allowed project root> [...]');
}
const roots = await Promise.all(allowedPaths.map(path => realpath(path)));
const background = process.env.CODEX_BRIDGES_PIPE;
const desktopKey = process.env.CODEX_BRIDGES_KEY;
if (background && (!/^\\\\\.\\pipe\\codex-bridges-[a-f0-9]{32}$/.test(background) || !/^[a-f0-9]{64}$/.test(desktopKey ?? ''))) {
  throw new Error('Invalid background transport configuration.');
}
await mkdir(stateDir, { recursive: true });
const db = openStore(stateDir);
const tools = toolDefinitions(roots);

const owner = randomUUID();
const maxTaskMs = 15 * 60 * 1000;
const maxResult = 60000;
const maxParallel = 3;
const active = new Map();
const queued = new Map();
const clients = new Set();
let serverPromise;
let stopping = false;

function cleanExpired() {
  db.prepare(`UPDATE tasks SET status='failed', finished=?, error='Executor stopped before the result was recorded. Submit a new task to retry.'
              WHERE status='running' AND updated < ?`).run(Date.now(), Date.now() - 90000);
}

function taskId(value) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new Error('Invalid task or conversation ID.');
  return value.toLowerCase();
}

function readTask(id) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!row) throw new Error('Unknown taskId. Use the ID returned by codex_send.');
  if (!roots.some(root => inside(root, row.project))) throw new Error('Task is outside the configured project roots.');
  return row;
}

function publicTask(id) {
  return taskView(readTask(id), active.get(id), true);
}

function taskView(row, job, detail) {
  const thread = detail && db.prepare('SELECT thread_id FROM conversations WHERE id=?').get(row.conversation_id);
  return {
    ...(thread && idPattern.test(thread.thread_id) ? { codexUrl: 'codex://threads/' + thread.thread_id } : {}),
    taskId: row.id, conversationId: row.conversation_id, projectDir: row.project, mode: row.mode, status: row.status,
    phase: row.status === 'running' ? row.phase ?? 'running' : row.status,
    createdAt: row.created ?? row.updated,
    reviewStatus: reviewState(row),
    ...(row.model ? { model: row.model } : {}),
    ...(row.parent_id ? { previousTaskId: row.parent_id } : {}),
    ...(row.request_id ? { requestId: row.request_id } : {}),
    ...(detail && row.criteria ? { criteria: row.criteria } : {}),
    ...(detail && row.activity ? { activity: JSON.parse(row.activity) } : {}),
    ...(detail && row.reviewed ? { review: {
      decision: row.decision, evidence: row.evidence, feedback: row.feedback, at: row.reviewed,
      revisionTaskId: db.prepare('SELECT id FROM tasks WHERE parent_id=?').get(row.id)?.id,
    } } : {}),
    preview: row.preview ?? '',
    canInterrupt: !!(job || queued.has(row.id)),
    canSteer: !!job?.turnId && !job.interruptRequested,
    ...(detail ? { canContinue: !!thread } : {}),
    ...(detail && row.result !== null ? { result: row.result } : {}),
    ...(detail && row.status === 'running' && (job?.live || row.live) ? { liveOutput: job?.live ?? row.live } : {}),
    ...(detail && row.error ? { error: row.error } : {}),
    ...(row.truncated ? { truncated: true } : {}),
    ...(detail && row.created ? { timing: {
      cold: row.cold === 1,
      startupMs: row.server_ready && row.launching ? row.server_ready - row.launching : null,
      firstOutputMs: row.first_output && row.started ? Math.max(0, row.first_output - row.started) : null,
      elapsedMs: (row.finished ?? Date.now()) - row.created,
    } } : {}),
  };
}

// Wake the supervisor on the next observed action, without repeatedly polling SQLite.
// While the supervisor is thinking, the activity window keeps accumulating changes.
function progress(job) {
  job.progress.abort();
  job.progress = new AbortController();
}

async function waitForTask(id, seconds, signal, watch) {
  validateWait(seconds);
  const end = Date.now() + seconds * 1000;
  cleanExpired();
  let task = publicTask(id);
  const monitor = watch ?? !!task.criteria;
  while (task.status === 'running' && Date.now() < end) {
    const local = active.get(id) ?? queued.get(id)?.job;
    const remaining = Math.max(0, end - Date.now());
    if (local) {
      const event = local.progress.signal;
      const wake = AbortSignal.any(monitor ? [signal, local.done.signal, event] : [signal, local.done.signal]);
      try { await sleep(remaining, undefined, { signal: wake }); }
      catch (error) {
        if (signal.aborted || !wake.aborted) throw error;
        return publicTask(id);
      }
    } else {
      await sleep(Math.min(700, remaining), undefined, { signal });
    }
    task = publicTask(id);
  }
  return task;
}

function inside(outer, path) {
  const suffix = relative(outer, path);
  return suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix);
}

function projectKey(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

async function checkProject(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Provide an absolute projectDir.');
  const actual = await realpath(path);
  if (!roots.some(root => inside(root, actual)) || !(await stat(actual)).isDirectory()) {
    throw new Error('projectDir must resolve to a directory inside one of the configured roots.');
  }
  return actual;
}

function finish(job, status, error) {
  if (active.get(job.id) !== job) return;
  clearTimeout(job.timer);
  const result = job.finalText ?? job.lastText ?? job.live ?? null;
  const now = Date.now();
  db.prepare(`UPDATE tasks SET status=?, result=?, error=?, truncated=?, updated=?, finished=?, live=NULL
              WHERE id=? AND owner=? AND status='running'`)
    .run(status, result?.slice(0, maxResult) ?? null, error ?? null, Number((result?.length ?? 0) > maxResult), now, now, job.id, owner);
  active.delete(job.id);
  job.done.abort();
  if (background && !stopping) drainQueue();
}

function markRunning(job, turnId) {
  if (!turnId || job.turnId || active.get(job.id) !== job) return;
  job.turnId = turnId;
  db.prepare("UPDATE tasks SET phase='running', started=? WHERE id=?").run(Date.now(), job.id);
}

function logMessage(job, kind, text) {
  db.prepare('INSERT INTO messages(task_id,kind,body,at) VALUES(?,?,?,?)')
    .run(job.id, kind, text.slice(0, maxResult), Date.now());
}

function receive(method, params) {
  if (!params.threadId) return;
  const job = [...active.values()].find(entry => entry.threadId === params.threadId);
  if (!job) return;
  if (method === 'turn/started') markRunning(job, params.turn?.id);
  const turnId = method === 'turn/completed' ? params.turn?.id : params.turnId;
  if (turnId && job.turnId && turnId !== job.turnId) return;
  if (method === 'item/started' || method === 'item/completed') {
    const item = params.item;
    if (item?.type === 'commandExecution' || item?.type === 'fileChange') {
      const old = job.activity.find(entry => entry.id === item.id);
      const now = Date.now();
      const event = { type: item.type, status: item.status, at: now,
        startedAt: old?.startedAt ?? (method === 'item/started' ? now : null),
        endedAt: method === 'item/completed' ? now : null,
        durationMs: Number.isFinite(item.durationMs) ? item.durationMs : null,
      };
      if (item.type === 'fileChange') {
        event.paths = (item.changes ?? []).slice(0, 20).map(change => change.path);
      } else {
        event.exitCode = item.exitCode;
        event.actions = (item.commandActions ?? []).map(action => action.type).slice(0, 5);
        // Record only a category, never raw shell text or arguments.
        const categories = [
          [/\b(playwright|puppeteer)\b/i, '浏览器自动化'],
          [/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?build\b/i, '构建项目'],
          [/\b(?:pytest|vitest|jest|npm test|node --test|cargo test)\b/i, '运行测试'],
          [/\bapply_patch\b/i, '应用文件补丁'],
          [/\bgit\s+(?:status|diff|log)\b/i, '检查代码变更'],
          [/\bnode --check\b/i, '检查 JavaScript 语法'],
          [/\b(?:Get-Content|cat|head|tail)\b/i, '读取文件'],
          [/\b(?:Get-ChildItem|ls|dir)\b/i, '浏览项目目录'],
          [/\b(?:rg|grep|Select-String)\b/i, '搜索项目内容'],
        ];
        event.label = categories.find(([pattern]) => pattern.test(item.command ?? ''))?.[1] ?? old?.label;
      }
      job.activity = job.activity.filter(entry => entry.id !== item.id);
      job.activity.push({ id: item.id, ...event });
      if (job.activity.length > 20) job.activity.shift();
      db.prepare('UPDATE tasks SET activity=? WHERE id=?').run(JSON.stringify(job.activity), job.id);
      progress(job);
    }
  }
  if (method === 'item/agentMessage/delta' && typeof params.delta === 'string' && params.delta) {
    if (job.liveItem !== params.itemId) {
      job.liveItem = params.itemId;
      job.live = '';
    }
    recordOutput(job, (job.live + params.delta).slice(0, maxResult));
  }
  if (method === 'item/completed' && params.item?.type === 'agentMessage' && typeof params.item.text === 'string') {
    job.lastText = params.item.text;
    if (params.item.phase === 'final_answer') job.finalText = params.item.text;
    recordOutput(job, params.item.text.slice(0, maxResult));
    if (params.item.phase !== 'final_answer') {
      logMessage(job, 'progress', params.item.text);
      progress(job);
    }
  }
  if (method === 'turn/completed') {
    const { status, error } = params.turn;
    if (job.timedOut) finish(job, 'failed', 'Codex task exceeded 15 minutes.');
    else if (status === 'completed') finish(job, 'completed');
    else if (status === 'interrupted') finish(job, 'interrupted');
    else finish(job, 'failed', error?.message || `Codex turn ended with status ${status}.`);
  }
}

function recordOutput(job, text) {
  if (!job.firstOutput && text) {
    job.firstOutput = Date.now();
    db.prepare('UPDATE tasks SET first_output=? WHERE id=?').run(job.firstOutput, job.id);
  }
  job.live = text;
  job.dirty = true;
}

const flushOutput = setInterval(() => {
  const update = db.prepare("UPDATE tasks SET live=? WHERE id=? AND status='running'");
  for (const job of active.values()) {
    if (job.dirty) {
      update.run(job.live, job.id);
      job.dirty = false;
    }
  }
}, 350);
flushOutput.unref();

function getServer() {
  if (serverPromise) return serverPromise;
  const server = new AppServer(executable, roots[0]);
  const ready = server.initialize().then(() => server);
  serverPromise = ready;
  server.on('notification', receive);
  server.on('disconnect', error => {
    if (serverPromise === ready) serverPromise = undefined;
    for (const job of active.values()) {
      if (job.connection === ready) finish(job, 'failed', error.message);
    }
  });
  ready.catch(() => server.stop());
  return ready;
}

function textInput(prompt) {
  return [{ type: 'text', text: prompt, text_elements: [] }];
}

async function interrupt(job) {
  job.interruptRequested = true;
  if (!job.turnId || job.interruptSent) return;
  job.interruptSent = true;
  try {
    const server = await job.connection;
    await server.request('turn/interrupt', { threadId: job.threadId, turnId: job.turnId });
  } catch (error) {
    job.interruptSent = false;
    if (active.get(job.id) === job) throw error;
  }
}

async function run(job, prompt, existing) {
  try {
    const server = await job.connection;
    db.prepare('UPDATE tasks SET server_ready=?, model=? WHERE id=?').run(Date.now(), server.model, job.id);
    const settings = { cwd: job.project, sandbox: job.mode, approvalPolicy: 'never', modelProvider: server.provider, model: server.model };
    const response = existing
      ? await server.request('thread/resume', { ...settings, threadId: existing.thread_id, excludeTurns: true })
      : await server.request('thread/start', settings);
    job.threadId = response.thread.id;
    if (existing && job.threadId !== existing.thread_id) throw new Error('Codex resumed a different thread.');
    if (job.interruptRequested) return finish(job, 'interrupted');

    if (!existing) db.prepare('INSERT INTO conversations (id, thread_id, project) VALUES (?, ?, ?)')
      .run(job.conversation, job.threadId, job.project);
    const sandboxPolicy = job.mode === 'read-only' ? { type: 'readOnly' } : {
      type: 'workspaceWrite', writableRoots: [job.project], excludeTmpdirEnvVar: true, excludeSlashTmp: true,
    };
    const result = await server.request('turn/start', {
      threadId: job.threadId, input: textInput(prompt), cwd: job.project, approvalPolicy: 'never', sandboxPolicy, model: server.model,
    });
    markRunning(job, result.turn.id);
    if (active.get(job.id) !== job) return;
    if (job.interruptRequested) await interrupt(job);
    if (active.get(job.id) !== job) return;
    job.timer = setTimeout(async () => {
      job.timedOut = true;
      try { await interrupt(job); } catch { server.stop(); }
      if (active.get(job.id) === job) job.timer = setTimeout(() => server.stop(), 30000);
    }, maxTaskMs);
  } catch (error) {
    finish(job, 'failed', error.message);
  }
}

async function start(args, signal, readOnly, review) {
  const { prompt, projectDir, conversationId, mode = 'read-only', waitSeconds = 25 } = args;
  checkText(prompt, 'prompt', 60000);
  const criteria = args.criteria === undefined ? null : checkText(args.criteria, 'criteria', 4000);
  const requestId = args.requestId === undefined ? null : checkText(args.requestId, 'requestId', 120);
  const requestHash = requestId ? createHash('sha256')
    .update(JSON.stringify([prompt, criteria, mode, conversationId ?? null])).digest('hex') : null;
  if (!['read-only', 'workspace-write'].includes(mode)) throw new Error('Unsupported mode.');
  if (readOnly && mode !== 'read-only') throw new Error('This client uses read-only mode.');
  validateWait(waitSeconds);
  const conversation = conversationId === undefined ? randomUUID() : taskId(conversationId);
  const existing = conversationId === undefined ? undefined : db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversation);
  if (conversationId !== undefined && !existing) throw new Error('Unknown conversationId. Use the ID from a previously started turn.');
  const project = await checkProject(existing?.project ?? projectDir);
  const key = projectKey(project);
  if (existing && projectDir !== undefined && projectKey(await checkProject(projectDir)) !== key) {
    throw new Error('A follow-up must use the original project directory.');
  }

  signal.throwIfAborted();
  cleanExpired();
  const replay = review ? replayReview(db, readTask(review.id), review) : findRequest(db, key, requestId, requestHash);
  if (replay) return waitForTask(replay, waitSeconds, signal, args.watch);
  if (existing && !review) {
    const latest = db.prepare('SELECT id, status, decision, criteria FROM tasks WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1').get(conversation);
    if (latest?.criteria && latest.status === 'completed' && !latest.decision) {
      throw new Error('Review task ' + latest.id + ' with codex_review before continuing this assignment.');
    }
  }
  if (!background && active.size >= maxParallel) throw new Error(`This connection already has ${maxParallel} active tasks.`);
  if (background && queued.size >= 30) throw new Error('The local task queue is full.');
  const id = randomUUID();
  const job = { id, conversation, project, key, mode, owner, criteria, requestId, requestHash, activity: [], progress: new AbortController(), done: new AbortController() };
  reserveTask(db, job, prompt, review);
  const assignment = criteria ? prompt + '\n\nAcceptance criteria:\n' + criteria : prompt;
  queued.set(id, { job, prompt: assignment, existing });
  // A viewer failure must never change a dispatch result or block the worker.
  if (background && !review && !readOnly && existsSync(join(import.meta.dirname, 'auto-monitor.flag'))) {
    try {
      const viewer = spawn(process.execPath, [join(import.meta.dirname, 'monitor.mjs'), '--auto'], {
        detached: true, stdio: 'ignore', windowsHide: true,
        env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^CODEX_/i.test(key))),
      });
      viewer.on('error', error => console.error('Monitor:', error.message));
      viewer.unref();
    } catch (error) { console.error('Monitor:', error.message); }
  }
  drainQueue();
  return waitForTask(id, waitSeconds, signal, args.watch);
}

function drainQueue() {
  if (stopping || active.size >= maxParallel || !queued.size) return;
  const [id, { job, prompt, existing }] = queued.entries().next().value;
  queued.delete(id);
  active.set(id, job);
  try {
    db.prepare("UPDATE tasks SET phase='starting', launching=?, cold=? WHERE id=?").run(Date.now(), Number(!serverPromise), id);
    job.connection = getServer();
    void run(job, prompt, existing);
  } catch (error) {
    finish(job, 'failed', error.message);
  }
}

const heartbeat = setInterval(() => {
  if (active.size || queued.size) db.prepare("UPDATE tasks SET updated=? WHERE owner=? AND status='running'").run(Date.now(), owner);
}, 15000);
heartbeat.unref();

async function reviewTask(row, args, signal, readOnly) {
  const { decision, waitSeconds = 25 } = args;
  if (!['accept', 'revise', 'blocked'].includes(decision)) throw new Error('Invalid review decision.');
  const evidence = checkText(args.evidence, 'evidence', 4000);
  const feedback = decision === 'revise' ? checkText(args.feedback, 'feedback', 12000) : null;
  validateWait(waitSeconds);
  const review = { id: row.id, decision, evidence, feedback };
  const replay = replayReview(db, row, review);
  if (replay) return waitForTask(replay, waitSeconds, signal, args.watch);
  if (row.status !== 'completed') throw new Error('Only a completed round can be reviewed.');
  if (decision === 'accept' && !row.result?.trim()) throw new Error('No Codex response to accept. Request a revision or record a blocker.');
  if (decision === 'revise') {
    return start({
      conversationId: row.conversation_id, projectDir: row.project, mode: row.mode, waitSeconds, watch: args.watch,
      criteria: row.criteria ?? undefined,
      prompt: 'Supervisor feedback:\n' + feedback + '\n\nIndependent verification findings:\n' + evidence,
    }, signal, readOnly, review);
  }
  recordReview(db, row.id, review);
  return publicTask(row.id);
}

async function recent(args) {
  const limit = args.limit ?? 12;
  if (!Number.isInteger(limit) || limit < 1 || limit > 60) throw new Error('limit must be between 1 and 60.');
  const key = args.projectDir === undefined ? null : projectKey(await checkProject(args.projectDir));
  const conversation = args.conversationId === undefined ? null : taskId(args.conversationId);
  cleanExpired();
  const rows = db.prepare(`SELECT id, conversation_id, project, mode, status, phase, updated, created, preview,
      request_id, decision, parent_id, model FROM tasks
    WHERE (? IS NULL OR project_key=?) AND (? IS NULL OR conversation_id=?)
      AND (?=0 OR status='running' OR (status='completed' AND decision IS NULL AND
          NOT EXISTS (SELECT 1 FROM tasks later WHERE later.conversation_id=tasks.conversation_id AND later.rowid>tasks.rowid)))
    ORDER BY (status='running') DESC, COALESCE(created, updated) DESC, rowid DESC`)
    .iterate(key, key, conversation, conversation, Number(args.pendingOnly === true));
  const tasks = [];
  for (const row of rows) {
    if (roots.some(root => inside(root, row.project))) tasks.push(taskView(row, active.get(row.id), false));
    if (tasks.length === limit) break;
  }
  return { tasks };
}

async function call(name, args, signal, readOnly) {
  if (args.watch !== undefined && typeof args.watch !== 'boolean') throw new Error('watch must be a boolean.');
  if (name === 'codex_send') return start(args, signal, readOnly);
  if (name === 'codex_recent') return recent(args);
  const id = taskId(args.taskId);
  const row = readTask(id);
  if (name === 'codex_review') return reviewTask(row, args, signal, readOnly);
  if (name === 'codex_steer') {
    const job = active.get(id);
    if (!job?.turnId || job.interruptRequested) throw new Error('Task is not in an active turn. Check codex_wait before sending feedback.');
    const prompt = checkText(args.prompt, 'prompt', 12000);
    const server = await job.connection;
    const response = await server.request('turn/steer', {
      threadId: job.threadId, expectedTurnId: job.turnId, input: textInput(prompt),
    });
    if (response.turnId !== job.turnId) throw new Error('Codex acknowledged a different turn.');
    logMessage(job, 'steer', prompt);
    return { ...publicTask(id), steeringAcknowledged: true };
  }
  if (name === 'codex_wait') return waitForTask(id, args.waitSeconds ?? 55, signal, args.watch);
  if (name === 'codex_interrupt') {
    const waiting = queued.get(id);
    if (queued.delete(id)) {
      waiting.job.done.abort();
      db.prepare("UPDATE tasks SET status='interrupted', finished=?, updated=? WHERE id=? AND owner=?")
        .run(Date.now(), Date.now(), id, owner);
      return publicTask(id);
    }
    const job = active.get(id);
    if (job) await interrupt(job);
    const task = publicTask(id);
    if (task.status === 'running' && !job) throw new Error('This task belongs to another active MCP connection.');
    return task;
  }
  throw new Error('Unknown tool.');
}

async function handle({ id, method, params }, requests, send, readOnly) {
  if (method === 'notifications/cancelled') {
    requests.get(params?.requestId)?.abort();
    return;
  }
  if (id === undefined) return;
  const local = discovery(method, params, tools);
  if (local) return send({ id, result: local });
  if (method === 'tools/call') {
    const controller = new AbortController();
    requests.set(id, controller);
    try {
      const result = await call(params?.name, params?.arguments ?? {}, controller.signal, readOnly);
      send({ id, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
    } catch (error) {
      if (!controller.signal.aborted) send({ id, result: { isError: true, content: [{ type: 'text', text: String(error.message ?? error) }] } });
    } finally {
      requests.delete(id);
    }
  } else send({ id, error: { code: -32601, message: 'Unknown MCP method' } });
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(heartbeat);
  clearInterval(flushOutput);
  clearInterval(idleTimer);
  for (const socket of clients) socket.destroy();
  listener?.close();
  if (queued.size) db.prepare("UPDATE tasks SET status='interrupted', finished=?, updated=? WHERE owner=? AND phase='queued' AND status='running'")
    .run(Date.now(), Date.now(), owner);
  queued.clear();
  if (serverPromise) {
    try { (await serverPromise).stop(); } catch { /* Failed startup already closes the child. */ }
  }
  db.close();
}

function serve(lines, output, readOnly = false) {
  const requests = new Map();
  let closed = false;
  const send = message => {
    if (!closed && !stopping && !output.destroyed) output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };
  lines.on('line', line => {
    try {
      const request = JSON.parse(line);
      if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
        send({ id: null, error: { code: -32600, message: 'Invalid MCP request' } });
        return;
      }
      handle(request, requests, send, readOnly).catch(error => send({ id: request.id ?? null, error: { code: -32603, message: error.message } }));
    } catch {
      send({ id: null, error: { code: -32700, message: 'Invalid JSON' } });
    }
  });
  lines.on('close', () => {
    closed = true;
    for (const controller of requests.values()) controller.abort();
  });
}

let listener;
let idleTimer;
if (background) {
  let lastBusy = Date.now();
  listener = createServer(socket => {
    clients.add(socket);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    socket.on('close', () => {
      lines.close();
      clients.delete(socket);
      lastBusy = Date.now();
    });
    lines.once('line', handshake => {
      const [token, role, extra] = handshake.split(' ');
      if (extra !== undefined || !['desktop', 'mcp'].includes(role) || !/^[a-f0-9]{64}$/.test(token)
          || !timingSafeEqual(Buffer.from(token), Buffer.from(desktopKey))) {
        socket.destroy();
        return;
      }
      socket.setTimeout(0);
      socket.write('ready\n');
      serve(lines, socket, role === 'desktop');
    });
  });
  listener.on('error', async error => {
    if (error.code !== 'EADDRINUSE') process.stderr.write(`${error.message}\n`);
    await shutdown();
  });
  listener.listen(background);
  idleTimer = setInterval(() => {
    if (clients.size || active.size || queued.size) lastBusy = Date.now();
    else if (Date.now() - lastBusy >= 60000) void shutdown();
  }, 5000);
  idleTimer.unref();
} else {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  serve(lines, process.stdout);
  lines.on('close', shutdown);
}
function stop() { process.stdin.pause(); void shutdown(); }
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
