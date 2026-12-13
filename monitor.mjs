import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, existsSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative, sep, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { idPattern } from './protocol.mjs';
import { reviewState } from './store.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const build = digest(readFileSync(import.meta.filename));
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const canonical = p => {
  let out = p;
  try { out = realpathSync.native(p); } catch { /* Keep raw path if target no longer exists. */ }
  return process.platform === 'win32' ? out.toLowerCase() : out;
};
const inside = (root, path) => {
  const rel = relative(canonical(root), canonical(path));
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};

export function snapshot(db, roots, requested) {
  const tasks = [];
  const query = db.prepare('SELECT id,conversation_id,project,preview,status,phase,created,updated,decision FROM tasks ORDER BY created DESC,rowid DESC');
  for (const row of query.iterate()) {
    if (!roots.some(root => inside(root, row.project))) continue;
    tasks.push({id:row.id, conversation:row.conversation_id, project:row.project, preview:row.preview,
      status:row.status, review:reviewState(row), created:row.created ?? row.updated});
    if (tasks.length >= 100) break;
  }
  const selected = tasks.find(t=>t.id===requested) ?? tasks.find(t=>t.status==='running') ?? tasks[0];
  if (!selected) return { tasks, rounds:[] };
  const hasLog = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='messages'").get();
  const messages = hasLog && db.prepare('SELECT at,kind,body FROM messages WHERE task_id=? ORDER BY rowid');
  const rounds = db.prepare('SELECT t.*,c.thread_id FROM tasks t LEFT JOIN conversations c ON c.id=t.conversation_id WHERE t.conversation_id=? ORDER BY t.rowid')
    .all(selected.conversation).filter(r=>r.project===selected.project).map(r=>({
      id:r.id, created:r.created ?? r.updated, updated:r.updated, started:r.started, finished:r.finished,
      launching:r.launching, serverReady:r.server_ready, firstOutput:r.first_output, cold:r.cold,
      mode:r.mode, model:r.model, status:r.status, phase:r.phase, review:reviewState(r), reviewed:r.reviewed,
      assignment:r.assignment || r.preview, summaryOnly:!r.assignment, criteria:r.criteria, parent:r.parent_id,
      messages:messages ? messages.all(r.id) : [], live:r.live, result:r.result, truncated:!!r.truncated,
      error:r.error, evidence:r.evidence, feedback:r.feedback, activity:JSON.parse(r.activity || '[]'),
      thread:idPattern.test(r.thread_id) ? r.thread_id : null,
    }));
  return { tasks, rounds, selected:selected.id };
}

export async function serveMonitor(config) {
  const token = randomBytes(32).toString('hex');
  const assets = new Map([
    ['/', ['index.html','text/html']], ['/style.css', ['style.css','text/css']],
    ['/view.js', ['view.js','text/javascript']], ['/codex.svg', ['codex.svg','image/svg+xml']],
    ['/antigravity.svg', ['antigravity.svg','image/svg+xml']],
  ]);
  let db, origin, lastSeen = 0;
  const server = createServer((req,res)=>{
    const reply = (code,data,type='application/json')=>{
      res.writeHead(code, {'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"});
      res.end(data);
    };
    if ('http://'+req.headers.host!==origin || (req.headers.origin && req.headers.origin!==origin)) return reply(403,'{}');
    if (req.method!=='GET') return reply(405,'{}');
    try {
      if (assets.has(req.url)) {
        const [file,type] = assets.get(req.url);
        return reply(200,readFileSync(join(import.meta.dirname,'monitor',file)),type);
      }
      if (req.url==='/ping') return reply(200, JSON.stringify({build,proof:digest(token), active:Date.now()-lastSeen<30000}));
      if (req.headers.authorization!=='Bearer '+token) return reply(401,'{}');
      const url = new URL(req.url,origin);
      if (url.pathname!=='/api') return reply(404,'{}');
      lastSeen=Date.now();
      const { state, roots }=config();
      const path=join(state,'tasks.sqlite');
      if (!existsSync(path)) return reply(200,'{"tasks":[],"rounds":[]}');
      db ??= new DatabaseSync(path,{readOnly:true,timeout:1000});
      const value=JSON.stringify(snapshot(db,roots,url.searchParams.get('task')));
      const tag='"'+digest(value)+'"';
      res.setHeader('ETag',tag);
      if (req.headers['if-none-match']===tag) return reply(304);
      reply(200,value);
    } catch { reply(503,'{"error":"unavailable"}'); }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  const started=Date.now();
  const idle=setInterval(()=>{ if(Date.now()-Math.max(started,lastSeen)>900000) server.close(); },30000);
  server.on('close',()=>{clearInterval(idle);db?.close();});
  return {server,origin,token};
}

function settings() {
  const pointer=join(import.meta.dirname,'monitor-config.json');
  const file=existsSync(pointer)?read(pointer).configPath:join(homedir(),'.gemini','config','mcp_config.json');
  const args=read(file).mcpServers.codex_bridge.args;
  return {state:args[3], roots:args.slice(4).map(root=>realpathSync.native(root))};
}

async function launch() {
  const {state}=settings();
  mkdirSync(state,{recursive:true});
  const file=join(state,'monitor-session.json');
  let session;
  try {
    const prior=read(file);
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(prior.origin) && /^[a-f0-9]{64}$/.test(prior.token)) {
      const ping=await fetch(prior.origin+'/ping',{redirect:'error',signal:AbortSignal.timeout(1200)}).then(r=>r.json());
      if(ping.build===build && ping.proof===digest(prior.token)){
        if(ping.active && process.argv.includes('--auto')) return;
        session=prior;
      }
    }
  } catch { /* No live viewer. */ }
  if(!session) {
    const {origin,token}=await serveMonitor(settings);
    session={origin,token};
    writeFileSync(file,JSON.stringify(session),{mode:0o600});
  }
  if(!process.argv.includes('--no-browser')) {
    const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const child=spawn(shell,['-NoProfile','-NonInteractive','-Command','Start-Process -FilePath $env:BRIDGE_VIEW'],{
      env:{...process.env,BRIDGE_VIEW:session.origin+'/#'+session.token},windowsHide:true,stdio:'ignore'});
    child.on('error',error=>console.error(error.message));
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await launch();
