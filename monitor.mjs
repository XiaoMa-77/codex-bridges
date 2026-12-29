import {modelCatalog,readModels,confirmModels,validatePair,nextWorker,switchWorker} from './models.mjs';
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { statSync, createReadStream, readFileSync, existsSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative, sep, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import {verifyFiles} from './shared.mjs';
import {configure,route,stageFiles,consultNext,queueConsult,uploadDir} from './forum.mjs';
import {versionInfo,restoreVersion,fingerprint} from './versions.mjs';
import { reviewDue, reviewDelay, runReviewer } from './supervision.mjs';
import { idPattern } from './protocol.mjs';
import {topic,attention,researchAction,scheduleDue} from './research.mjs';
import {storageReport,manageSession,nativeTargets,previewPurge,purgeSession} from './recycle.mjs';
import { deleted, cleanExpired, openStore, participate, reviewState, settleDelivery, recoverDeliveries } from './store.mjs';

const getPaused=(db,row)=>db.prepare('SELECT paused FROM rooms WHERE id=?').get(row.conversation_id)?.paused;
const digest = text => createHash('sha256').update(text).digest('hex');
const build = digest(Buffer.concat([readFileSync(import.meta.filename), ...['index.html','style.css','one.css','theme-init.js','select-ui.js','models.js','view.js','room.css','room.js','research.js','research.css','../models.mjs','../app-server.mjs','../research.mjs','../notebook.mjs','../forum.mjs','../versions.mjs','../recycle.mjs','brand.svg','brand.ico','codex.svg','antigravity.svg','../supervision.mjs','../store.mjs'].map(file=>readFileSync(join(import.meta.dirname,'monitor',file)))]));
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

export function snapshot(db, roots, requested, search='') {
  const tasks = [];
  const visible=new Map(),trash=new Map();
  const meta=new Map(db.prepare('SELECT * FROM session_meta').all().map(m=>[m.id,m]));
  const getRoom=db.prepare('SELECT * FROM rooms WHERE id=?');
  const match=search&&db.prepare(`SELECT 1 FROM tasks t WHERE t.conversation_id=? AND (
    instr(lower(printf('%s %s %s %s %s %s %s %s',project,preview,assignment,result,criteria,proposal,evidence,feedback)),?) OR
    EXISTS(SELECT 1 FROM messages WHERE task_id=t.id AND instr(lower(body),?))) LIMIT 1`);
  const hits=new Map(),titles=new Map();
  const lastConsult=db.prepare(`SELECT c.stage consult,c.planning=2 AS cross,EXISTS(
    SELECT 1 FROM messages WHERE task_id=c.task AND kind IN ('user','confirmed') AND at>=c.created
    ) AS resolved FROM consultations c WHERE c.task=? ORDER BY c.rowid DESC LIMIT 1`);
  const query = db.prepare('SELECT id,conversation_id,project,preview,status,phase,created,updated,decision,proposal,reviewer_pid,supervised_at,gate,worker,error FROM tasks ORDER BY created DESC,rowid DESC');
  for (const row of query.iterate()) {
    if (!visible.has(row.project))visible.set(row.project,roots.some(root=>inside(root,row.project)));
    if (!visible.get(row.project)) continue;
    const info=meta.get(row.conversation_id);
    if(info?.deleted_at){
      if(!trash.has(info.id))trash.set(info.id,{id:row.id,conversation:info.id,project:row.project,title:info.title,
        preview:row.preview,at:info.deleted_at,receipt:info.receipt,count:0,native:nativeTargets(db,info.id)});
      const entry=trash.get(info.id);
      entry.count++;entry.preview=row.preview;
      continue;
    }
    if(match&&!hits.has(row.conversation_id))hits.set(row.conversation_id,!!(info?.title?.toLowerCase().includes(search)||match.get(row.conversation_id,search,search)));
    titles.set(row.conversation_id,info?.title||topic(row.preview,row.project));
    const room=getRoom.get(row.conversation_id);
    const choosing=room?.models==='pending'&&(row.status==='running'||row.decision==='branch');
    tasks.push({id:row.id,choosing,attention:choosing?'选择模型':attention({...row,...lastConsult.get(row.id),paused:room?.paused}),room,gate:row.gate,worker:row.worker,match:hits.get(row.conversation_id), conversation:row.conversation_id, project:row.project, preview:row.preview?.split(' 已提供附件 • ')[0],
      status:row.status, review:reviewState(row), needsInput:JSON.parse(row.proposal||'null')?.kind==='blocked',
      reviewing:!!row.reviewer_pid && !row.proposal && !row.decision, created:row.created ?? row.updated});
  }
  for(const task of tasks)task.title=titles.get(task.conversation);
  // A tab can still be pinned to a previous round when another window resumes it.
  const requestedRoom=tasks.find(t=>t.id===requested)?.conversation;
  const selected = tasks.find(t=>t.conversation===requestedRoom) ?? tasks.find(t=>t.status==='running'&&!t.room?.archived) ?? tasks.find(t=>!t.room?.archived) ?? tasks[0];
  const hidden=trash.size?{trash:[...trash.values()].sort((a,b)=>b.at-a.at)}:{};
  if (!selected) return { tasks, rounds:[],...hidden };
  const hasLog = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='messages'").get();
  const messages = hasLog && db.prepare('SELECT m.rowid AS seq,at,kind,body,d.request FROM messages m LEFT JOIN deliveries d ON d.message=m.rowid WHERE task_id=? ORDER BY m.rowid');
  const rounds = db.prepare('SELECT t.*,t.native_thread AS thread_id FROM tasks t WHERE t.conversation_id=? ORDER BY t.rowid')
    .all(selected.conversation).filter(r=>r.project===selected.project).map(r=>({
      choosing:selected.choosing&&r.id===selected.id,effort:r.effort,modelSource:r.model_source,gate:r.gate,workflow:r.workflow,tokens:r.tokens,versions:JSON.parse(r.versions||'null'),
      preference:db.prepare('SELECT workflow FROM preferences WHERE project=?').get(r.project_key)?.workflow,
      consults:db.prepare('SELECT id,stage,activity,recipient,created FROM consultations WHERE task=? ORDER BY rowid').all(r.id),
      uploads:Object.fromEntries(db.prepare('SELECT id,files FROM uploads WHERE task=?').all(r.id).map(u=>[u.id,JSON.parse(u.files)])),
      roundModels:r.model_choices==null?null:JSON.parse(r.model_choices),id:r.id, created:r.created ?? r.updated, updated:r.updated, started:r.started, finished:r.finished,
      launching:r.launching, serverReady:r.server_ready, firstOutput:r.first_output, cold:r.cold,
      reviewDueAt:r.supervised_at && r.finished ? r.finished+reviewDelay : null,
      reviewing:!!r.reviewer_pid && !r.proposal && !r.decision,
      proposal:JSON.parse(r.proposal||'null'),mode:r.mode, model:r.model, status:r.status, phase:r.phase, review:reviewState(r), reviewed:r.reviewed,
      resumedFrom:r.resumed_from,hasThread:!!r.thread_id,sourceTaskId:r.source_id, worker:r.worker||'codex', attachments:JSON.parse(r.attachments||'[]'), outputs:JSON.parse(r.outputs||'[]'),
      assignment:r.assignment || r.preview, summaryOnly:!r.assignment, criteria:r.criteria, parent:r.parent_id,
      messages:messages ? messages.all(r.id) : [], live:r.live, result:r.result, truncated:!!r.truncated,
      error:r.error, evidence:r.evidence, feedback:r.feedback, activity:JSON.parse(r.activity || '[]'),
      thread:r.worker!=='antigravity' && idPattern.test(r.thread_id) ? r.thread_id : null,
    }));
  return { tasks, rounds, models:readModels(db,selected.conversation),nextWorker:nextWorker(db,db.prepare('SELECT * FROM tasks WHERE id=?').get(selected.id)),selected:selected.id,...hidden };
}

// Forward only an authenticated, persisted user message. No arbitrary tool or executable from HTTP.
async function forwardDiscussion({state,roots,codex},row,inboxId) {
  const reverse=(row.transport||row.worker)==='antigravity';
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

export async function serveMonitor(config, {deliver=forwardDiscussion,review=runReviewer,catalog=modelCatalog(),supervise=false,port=0, token=randomBytes(32).toString('hex')} = {}) {
  const assets = new Map([
    ['/models.js',['models.js','text/javascript']], ['/one.css',['one.css','text/css']], ['/theme-init.js',['theme-init.js','text/javascript']], ['/select-ui.js',['select-ui.js','text/javascript']],
    ['/research.js',['research.js','text/javascript']],['/research.css',['research.css','text/css']],
    ['/room.css',['room.css','text/css']],['/room.js',['room.js','text/javascript']],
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
      const download=url.pathname.match(/^\/files\/([a-f0-9-]+)\/(inputs|outputs|shared|before|after)\/(\d+)$/);
      if (!post && url.pathname!=='/api' && url.pathname!=='/storage' && !download) return reply(404,'{}');
      lastSeen=Date.now();
      const settings=config();
      const { state, roots }=settings;
      const path=join(state,'tasks.sqlite');
      if (!existsSync(path)) return reply(post?404:200,'{"tasks":[],"rounds":[]}');
      if(!db) {db=openStore(state);recoverDeliveries(db);}
      cleanExpired(db);
      if(!post&&url.pathname==='/storage')return reply(200,JSON.stringify(await storageReport(db,state,p=>roots.some(root=>inside(root,p)))));
      if(post){
        if(req.headers.origin!==origin || req.headers['content-type']!=='application/json')return reply(403,'{}');
        let raw='';
        req.setEncoding('utf8');
        for await(const chunk of req){
          raw+=chunk;
          if(raw.length>34500000)return reply(413,'{}');
        }
        let input;
        try{input=JSON.parse(raw);}catch{return reply(400,'{}');}
        if(!idPattern.test(input?.taskId) || (input.messageId!==undefined && (typeof input.messageId!=='string'||!idPattern.test(input.messageId))))return reply(400,'{}');
        const row=db.prepare('SELECT * FROM tasks WHERE id=?').get(input.taskId);
        if(!row||!roots.some(root=>inside(root,row.project)))return reply(404,'{}');
        try{
          const replyTask=()=>reply(200,JSON.stringify({taskId:row.id}));
          if(input.action==='batchSessions'){
            const action=input.operation, items=input.items;
            if(!['trash','recover'].includes(action)||!Array.isArray(items)||!items.length||items.length>250||
               items.some(i=>!i||typeof i.id!=='string'||!idPattern.test(i.id))||new Set(items.map(i=>i.id)).size!==items.length)
              throw Error('批量操作范围无效。');
            const results=[];
            for(const item of items){
              const target=db.prepare('SELECT * FROM tasks WHERE id=?').get(item.id);
              if(!target||!roots.some(root=>inside(root,target.project))){results.push({id:item.id,ok:false,error:'会话不存在或超出授权范围。'});continue;}
              try{results.push({id:item.id,ok:true,...manageSession(db,state,target,{action,receipt:item.receipt})});}
              catch(e){results.push({id:item.id,ok:false,error:e.message});}
            }
            return reply(200,JSON.stringify({results}));
          }
          if(input.action==='previewPurge')return reply(200,JSON.stringify(await previewPurge(db,state,row,input.receipt)));
          if(input.action==='purge')return reply(200,JSON.stringify(await purgeSession(db,settings,row,input)));
          if(['rename','trash','recover'].includes(input.action))
            return reply(200,JSON.stringify(manageSession(db,state,row,input)));
          if(deleted(db,row.conversation_id))return reply(404,'{}');
          if(input.action==='roles'){
            if(!['codex','antigravity'].includes(input.worker)||input.worker==='antigravity'&&!settings.agy||input.worker==='codex'&&!settings.codex)
              throw Error('所选执行方 CLI 未配置。');
            switchWorker(db,row,input.worker,input.expectedWorker);
            return replyTask();
          }
          if(input.action==='models'||input.action==='modelSettings'){
            const initial=input.action==='models';
            if(input.agent)return reply(200,JSON.stringify(await catalog(settings,input.agent)));
            if(initial&&readModels(db,row.conversation_id)!=='pending')throw Error('当前会话无需选择模型。');
            const chosen=input.worker;
            if(chosen!==undefined&&(!['codex','antigravity'].includes(chosen)||chosen==='antigravity'&&!settings.agy||chosen==='codex'&&!settings.codex))throw Error('所选执行方 CLI 未配置。');
            const lists={};
            await Promise.all(['codex','antigravity'].map(async agent=>{
              if(input.pair?.[agent]!=null&&!input.pair[agent].keep)lists[agent]=await catalog(settings,agent);
            }));
            const pair=validatePair(lists,input.pair,initial?undefined:readModels(db,row.conversation_id));
            if(initial)confirmModels(db,row,pair,chosen);
            else switchWorker(db,row,chosen,input.expectedWorker,pair,input.expectedModels);
            return replyTask();
          }
          if(['message','resume','requestReview'].includes(input.action)&&readModels(db,row.conversation_id)==='pending'&&row.status!=='interrupted'&&row.status!=='failed')
            throw Error('请先选择本会话的模型和思考强度。');
          if(input.action==='resume'&&(!input.messageId||input.files))throw Error('请重新打开断点续作。');
          if(input.action==='research')return reply(200,JSON.stringify(researchAction(db,row,input)));
          if(input.action==='configure'){configure(db,row,input);return replyTask();}
          if(input.action==='version'){
            const {file}=versionInfo(state,row,input.index,input.side);
            return reply(200,JSON.stringify({current:fingerprint(row.project,file.path)}));
          }
          if(input.action==='restore'){restoreVersion(db,state,row,input);return replyTask();}
          if(input.action==='message'){
            const text=typeof input.text==='string'?input.text.trim():'';
            if(!text||text.length>12000)throw Error('请填写 1 至 12000 字的消息');
            if(['暂停','继续'].includes(text)&&!input.files){
              configure(db,row,{field:'paused',value:text==='暂停'});return replyTask();
            }
            if(getPaused(db,row))throw Error('协作已暂停，发送“继续”可恢复。');
            const effective=row.status==='running'?row:{...row,worker:nextWorker(db,row)};
            const {recipient,question,discuss,cross}=route(effective,text);
            if(input.files)await stageFiles(db,state,row,input.messageId,input.files);
            if(discuss){
              queueConsult(db,row,input.messageId,recipient,question,false,cross);
              void pump();
              return replyTask();
            }
          }
        }catch(error){return reply(409,JSON.stringify({error:error.message}));}
        if(input.action==='requestReview'){
          if(!supervise)return reply(409,JSON.stringify({error:'后台复核服务未启用。'}));
          const enabled=db.prepare(`UPDATE tasks SET supervised_at=finished
            WHERE id=? AND status='completed' AND finished IS NOT NULL AND proposal IS NULL AND decision IS NULL
            AND supervised_at IS NULL AND reviewer_pid IS NULL
            AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.conversation_id=tasks.conversation_id AND t.rowid>tasks.rowid)
            AND NOT EXISTS(SELECT 1 FROM messages WHERE task_id=tasks.id AND kind='inbox')`).run(row.id);
          if(!enabled.changes)return reply(409,JSON.stringify({error:'任务状态已变化，请查看最新一轮。'}));
          return reply(200,JSON.stringify({taskId:row.id}));
        }
        let inboxId;
        try{inboxId=participate(db,row.id,input);}
        catch(error){return reply(409,JSON.stringify({error:error.message}));}
        if(inboxId?.taskId)return reply(200,JSON.stringify(inboxId));
        if(input.action==='confirm')return reply(200,JSON.stringify({taskId:row.id}));
        try{
          const next=await deliver(settings,row,inboxId);
          settleDelivery(db,inboxId,next.taskId);
          return reply(200,JSON.stringify({taskId:next.taskId}));
        }catch{
          const committed=settleDelivery(db,inboxId);
          if(committed)return reply(200,JSON.stringify({taskId:committed}));
          return reply(409,JSON.stringify({error:'未确认投递，请查看最新进度后重试。'}));
        }
      }
      if(download){
        const [,id,section,index]=download;
        if(!idPattern.test(id))return reply(404,'{}');
        const row=db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
        if(!row||!roots.some(root=>inside(root,row.project)))return reply(404,'{}');
        if(deleted(db,row.conversation_id))return reply(404,'{}');
        if(['before','after'].includes(section)){
          const {path,file}=versionInfo(state,row,Number(index),section);
          if(!file[section])return reply(404,'{}');
          return reply(200,readFileSync(path),'application/octet-stream');
        }
        if(section==='shared'){
          const batch=url.searchParams.get('batch');
          if(!idPattern.test(batch))return reply(404,'{}');
          const files=db.prepare('SELECT files FROM uploads WHERE id=? AND task=?').get(batch,id);
          const file=JSON.parse(files?.files||'[]')[index],base=uploadDir(state,id,batch);
          if(!file||!inside(base,join(base,file.path)))return reply(404,'{}');
          return reply(200,readFileSync(join(base,file.path)),'application/octet-stream');
        }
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
      const value=JSON.stringify(snapshot(db,roots,url.searchParams.get('task'),(url.searchParams.get('q')||'').slice(0,200).toLowerCase()));
      const tag='"'+digest(value)+'"';
      res.setHeader('ETag',tag);
      if (req.headers['if-none-match']===tag) return reply(304);
      reply(200,value);
    } catch { reply(503,'{"error":"unavailable"}'); }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  let checking=0,closed=false,consulting=0,lastScan=0;
  async function pump(){
    if(closed||!db||consulting>=3)return;
    consulting++;
    try{
      const current=config(),allowed=p=>current.roots.some(root=>inside(root,p));
      if(Date.now()-lastScan>5000){
        lastScan=Date.now();
        if(supervise)scheduleDue(db,allowed,lastScan);
        for(const row of db.prepare("SELECT * FROM tasks WHERE decision IS NULL AND status='completed' AND proposal IS NOT NULL AND conversation_id NOT IN (SELECT id FROM session_meta WHERE deleted_at IS NOT NULL)").all()){
          if(!allowed(row.project)||JSON.parse(row.proposal).kind!=='ready')continue;
          try{verifyFiles(db,row);}catch(error){
            const blocked={kind:'blocked',id:randomBytes(16).toString('hex'),evidence:error.message,at:Date.now()};
            db.prepare('UPDATE tasks SET proposal=? WHERE id=? AND decision IS NULL AND proposal=?').run(JSON.stringify(blocked),row.id,row.proposal);
          }
        }
      }
      await consultNext(db,current,allowed,review);
    }catch(error){console.error('Discussion:',error.message);}
    finally{consulting--;if(closed&&!checking&&!consulting)db?.close();}
  }
  const discussionTimer=setInterval(pump,1200);
  const timer=supervise && setInterval(async()=>{
    if(checking>=3 || closed)return;
    checking++;
    try{
      const current=config();
      if(!existsSync(join(current.state,'tasks.sqlite')))return;
      db??=openStore(current.state);
      recoverDeliveries(db);
      cleanExpired(db);
      await reviewDue(db,current,review);
    }catch(error){console.error('Background review:',error.message);}
    finally{checking--;if(closed && !checking && !consulting)db?.close();}
  },5000);
  server.on('close',()=>{
    closed=true;
    clearInterval(timer);clearInterval(discussionTimer);
    if(!checking&&!consulting)db?.close();
  });
  return {server,origin,token};
}

function settings() {
  const pointer=join(import.meta.dirname,'monitor-config.json');
  const file=existsSync(pointer)?read(pointer).configPath:join(homedir(),'.gemini','config','mcp_config.json');
  const args=read(file).mcpServers.codex_bridge.args;
  const reverse=join(import.meta.dirname,'reverse.flag');
  const agy=existsSync(reverse)?readFileSync(reverse,'utf8').trim():null;
  return {codex:args[2],agy,state:args[3], roots:args.slice(4).map(root=>realpathSync.native(root))};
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
      try { viewer=await serveMonitor(settings,{...previous,supervise:true}); }
      catch(error){if(error.code!=='EADDRINUSE')throw error;}
    }
    viewer??=await serveMonitor(settings,{supervise:true});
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

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv.includes('--print-build')) console.log(build);
  else await launch();
}
