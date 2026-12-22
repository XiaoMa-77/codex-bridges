import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { statSync, createReadStream, readFileSync, existsSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative, sep, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { idPattern } from './protocol.mjs';
import { openStore, participate, reviewState } from './store.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const build = digest(Buffer.concat([readFileSync(import.meta.filename), ...['index.html','style.css','view.js','brand.svg','brand.ico'].map(file=>readFileSync(join(import.meta.dirname,'monitor',file)))]));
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
  const visible=new Map();
  const query = db.prepare('SELECT id,conversation_id,project,preview,status,phase,created,updated,decision,proposal FROM tasks ORDER BY created DESC,rowid DESC');
  for (const row of query.iterate()) {
    if (!visible.has(row.project))visible.set(row.project,roots.some(root=>inside(root,row.project)));
    if (!visible.get(row.project)) continue;
    tasks.push({id:row.id, conversation:row.conversation_id, project:row.project, preview:row.preview?.split(' 已提供附件 • ')[0],
      status:row.status, review:reviewState(row), created:row.created ?? row.updated});
  }
  const selected = tasks.find(t=>t.id===requested) ?? tasks.find(t=>t.status==='running') ?? tasks[0];
  if (!selected) return { tasks, rounds:[] };
  const hasLog = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='messages'").get();
  const messages = hasLog && db.prepare('SELECT at,kind,body FROM messages WHERE task_id=? ORDER BY rowid');
  const rounds = db.prepare('SELECT t.*,c.thread_id FROM tasks t LEFT JOIN conversations c ON c.id=t.conversation_id WHERE t.conversation_id=? ORDER BY t.rowid')
    .all(selected.conversation).filter(r=>r.project===selected.project).map(r=>({
      id:r.id, created:r.created ?? r.updated, updated:r.updated, started:r.started, finished:r.finished,
      launching:r.launching, serverReady:r.server_ready, firstOutput:r.first_output, cold:r.cold,
      proposal:JSON.parse(r.proposal||'null'),mode:r.mode, model:r.model, status:r.status, phase:r.phase, review:reviewState(r), reviewed:r.reviewed,
      sourceTaskId:r.source_id, worker:r.worker||'codex', attachments:JSON.parse(r.attachments||'[]'), outputs:JSON.parse(r.outputs||'[]'),
      assignment:r.assignment || r.preview, summaryOnly:!r.assignment, criteria:r.criteria, parent:r.parent_id,
      messages:messages ? messages.all(r.id) : [], live:r.live, result:r.result, truncated:!!r.truncated,
      error:r.error, evidence:r.evidence, feedback:r.feedback, activity:JSON.parse(r.activity || '[]'),
      thread:r.worker!=='antigravity' && idPattern.test(r.thread_id) ? r.thread_id : null,
    }));
  return { tasks, rounds, selected:selected.id };
}

// Forward only an authenticated, persisted user message. No arbitrary tool or executable from HTTP.
async function forwardDiscussion({state,roots,codex},row,inboxId) {
  const reverse=row.worker==='antigravity';
  const worker=reverse?readFileSync(join(import.meta.dirname,'reverse.flag'),'utf8').trim():codex;
  const child=spawn(process.execPath,[join(import.meta.dirname,'desktop-proxy.mjs'),...(reverse?['--agy']:[]),
    join(import.meta.dirname,'bridge.mjs'),worker,state,...roots],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const result=new Promise((resolve,reject)=>{
    const lines=createInterface({input:child.stdout});
    lines.once('line',line=>{
      try {
        const response=JSON.parse(line);
        if(!response.result || response.result.isError)return reject(Error('Unable to forward message.'));
        resolve(JSON.parse(response.result.content[0].text));
      }catch(error){reject(error);}
    });
    child.once('error',reject);
    child.stdin.once('error',reject);
    child.once('exit',()=>reject(Error('Executor closed.')));
  });
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{
    name:reverse?'agy_steer':'codex_steer',arguments:{taskId:row.id,inboxId}
  }})+'\n');
  try { return await result; } finally {child.stdin.end();}
}

export async function serveMonitor(config, {deliver=forwardDiscussion,port=0, token=randomBytes(32).toString('hex')} = {}) {
  const assets = new Map([
    ['/', ['index.html','text/html']], ['/style.css', ['style.css','text/css']],
    ['/view.js', ['view.js','text/javascript']], ['/codex.svg', ['codex.svg','image/svg+xml']],
    ['/antigravity.svg', ['antigravity.svg','image/svg+xml']],
    ['/brand.svg', ['brand.svg','image/svg+xml']], ['/brand.ico', ['brand.ico','image/x-icon']],
  ]);
  let db, origin, lastSeen = 0;
  const server = createServer(async(req,res)=>{
    const reply = (code,data,type='application/json')=>{
      res.writeHead(code, {'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"});
      res.end(data);
    };
    if ('http://'+req.headers.host!==origin || (req.headers.origin && req.headers.origin!==origin)) return reply(403,'{}');
    const post=req.method==='POST' && req.url==='/discussion';
    if (req.method!=='GET' && !post) return reply(405,'{}');
    try {
      if (assets.has(req.url)) {
        const [file,type] = assets.get(req.url);
        return reply(200,readFileSync(join(import.meta.dirname,'monitor',file)),type);
      }
      if (req.url==='/ping') return reply(200, JSON.stringify({build,proof:digest(token), active:Date.now()-lastSeen<30000}));
      if (req.headers.authorization!=='Bearer '+token) return reply(401,'{}');
      const url = new URL(req.url,origin);
      const download=url.pathname.match(/^\/files\/([a-f0-9-]+)\/(inputs|outputs)\/(\d+)$/);
      if (!post && url.pathname!=='/api' && !download) return reply(404,'{}');
      lastSeen=Date.now();
      const settings=config();
      const { state, roots }=settings;
      const path=join(state,'tasks.sqlite');
      if (!existsSync(path)) return reply(post?404:200,'{"tasks":[],"rounds":[]}');
      db ??= openStore(state);
      if(post){
        if(req.headers.origin!==origin || req.headers['content-type']!=='application/json')return reply(403,'{}');
        let raw='';
        req.setEncoding('utf8');
        for await(const chunk of req){
          raw+=chunk;
          if(raw.length>80000)return reply(413,'{}');
        }
        let input;
        try{input=JSON.parse(raw);}catch{return reply(400,'{}');}
        if(!idPattern.test(input?.taskId))return reply(400,'{}');
        const row=db.prepare('SELECT * FROM tasks WHERE id=?').get(input.taskId);
        if(!row||!roots.some(root=>inside(root,row.project)))return reply(404,'{}');
        let inboxId;
        try{inboxId=participate(db,row.id,input);}
        catch(error){return reply(409,JSON.stringify({error:error.message}));}
        if(input.action==='confirm')return reply(200,JSON.stringify({taskId:row.id}));
        try{
          const next=await deliver(settings,row,inboxId);
          db.prepare("UPDATE messages SET kind='user' WHERE rowid=? AND kind='inbox'").run(inboxId);
          return reply(200,JSON.stringify({taskId:next.taskId}));
        }catch{
          db.prepare("UPDATE messages SET kind='undelivered' WHERE rowid=? AND kind='inbox'").run(inboxId);
          return reply(409,JSON.stringify({error:'未确认投递，请查看最新进度后重试。'}));
        }
      }
      if(download){
        const [,id,section,index]=download;
        if(!idPattern.test(id))return reply(404,'{}');
        const row=db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
        if(!row||!roots.some(root=>inside(root,row.project)))return reply(404,'{}');
        const file=JSON.parse((section==='inputs'?row.attachments:row.outputs)||'[]')[index];
        if(!file || file.archived===false || (file.batch && !idPattern.test(file.batch)))return reply(404,'{}');
        const base=join(state,'tasks',id,section,file.batch||'');
        const full=join(base,file.path);
        if(!existsSync(full)||!inside(state,full)||!inside(base,full)||!statSync(full).isFile())return reply(404,'{}');
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment',
          'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        const stream=createReadStream(full);
        stream.on('error',()=>res.destroy()).pipe(res);
        res.on('close',()=>stream.destroy());
        return;
      }
      const value=JSON.stringify(snapshot(db,roots,url.searchParams.get('task')));
      const tag='"'+digest(value)+'"';
      res.setHeader('ETag',tag);
      if (req.headers['if-none-match']===tag) return reply(304);
      reply(200,value);
    } catch { reply(503,'{"error":"unavailable"}'); }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  server.on('close',()=>db?.close());
  return {server,origin,token};
}

function settings() {
  const pointer=join(import.meta.dirname,'monitor-config.json');
  const file=existsSync(pointer)?read(pointer).configPath:join(homedir(),'.gemini','config','mcp_config.json');
  const args=read(file).mcpServers.codex_bridge.args;
  return {codex:args[2],state:args[3], roots:args.slice(4).map(root=>realpathSync.native(root))};
}

async function launch() {
  const {state}=settings();
  mkdirSync(state,{recursive:true});
  const file=join(state,'monitor-session.json');
  let session, previous;
  try {
    const prior=read(file);
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(prior.origin) && /^[a-f0-9]{64}$/.test(prior.token)) {
      const port=Number(new URL(prior.origin).port);
      if(!Number.isInteger(port) || port<1 || port>65535)throw Error('Invalid monitor port');
      previous={port,token:prior.token};
      const ping=await fetch(prior.origin+'/ping',{redirect:'error',signal:AbortSignal.timeout(1200)}).then(r=>r.json());
      if(ping.build===build && ping.proof===digest(prior.token)){
        if(ping.active && process.argv.includes('--auto')) return;
        session=prior;
      }
    }
  } catch { /* No live viewer. */ }
  if(!session) {
    let viewer;
    if(previous){
      try { viewer=await serveMonitor(settings,previous); }
      catch(error){if(error.code!=='EADDRINUSE')throw error;}
    }
    viewer??=await serveMonitor(settings);
    session={origin:viewer.origin,token:viewer.token};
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
