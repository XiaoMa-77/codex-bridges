import {realpathSync,statSync,readdirSync,mkdirSync} from 'node:fs';
import {dirname,basename,isAbsolute,join,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {idPattern} from './protocol.mjs';
import {deleted,teamModes} from './store.mjs';
import {validatePair} from './models.mjs';
import {teamTargets} from './forum.mjs';
import {history} from './shared.mjs';

const member=id=>id==='codex'||id==='antigravity';
export const connected=(settings,id)=>id==='antigravity'?!!settings.agy:id==='codex'&&!!settings.codex;
const key=path=>process.platform==='win32'?path.toLowerCase():path;
const within=(parent,child)=>{
  const path=relative(parent,child);
  return !isAbsolute(path)&&path!=='..'&&!path.startsWith('..'+sep);
};

// Only the signed-in monitor can choose a project, and only from the installed allow-list.
// Resolve links again at dispatch time. A pasted path must never expand the allow-list.
export function teamProject(settings,path){
  if(typeof path!=='string'||!isAbsolute(path))throw Error('请选择或粘贴已授权的项目目录。');
  if(!settings.roots.some(root=>within(root,path)))throw Error('项目不在授权范围内，请先用安装向导授权该目录。');
  let actual;
  try{
    actual=realpathSync.native(path);
    if(!statSync(actual).isDirectory())throw Error();
  }catch{throw Error('找不到项目目录，请检查路径。');}
  if(!settings.roots.some(root=>within(root,actual)))throw Error('项目不在授权范围内，请先用安装向导授权该目录。');
  if(within(settings.state,actual)||within(actual,settings.state)||within(actual,import.meta.dirname)||within(import.meta.dirname,actual))
    throw Error('请选择具体的项目子目录，避免把 Agent One 程序或数据作为工作区。');
  return actual;
}

export function projectFolders(settings,path){
  const roots=settings.roots;
  if(!path)return {roots,entries:roots};
  if(typeof path!=='string'||!isAbsolute(path)||!roots.some(r=>within(r,path)))throw Error('目录不在可浏览范围内。');
  let dir;
  try{dir=realpathSync.native(path);}catch{throw Error('目录不存在或不可访问。');}
  if(!isAbsolute(path)||!roots.some(r=>within(r,dir))||within(settings.state,dir))throw Error('目录不在可浏览范围内。');
  const up=dirname(dir);
  const entries=readdirSync(dir,{withFileTypes:true})
    .filter(e=>e.isDirectory()&&!e.isSymbolicLink()&&!/^(?:\.|node_modules$|__pycache__$)/i.test(e.name))
    .map(e=>join(dir,e.name)).filter(p=>!within(settings.state,p)).sort((a,b)=>a.localeCompare(b,'zh-CN'));
  return {dir,up:up!==dir&&roots.some(root=>within(root,up))?up:null,entries:entries.slice(0,400),more:entries.length>400};
}

export function newProject(settings,path,name){
  if(typeof name!=='string'||!name.trim()||name.length>100||/[\\/:*?"<>|\x00-\x1f]/.test(name)||
    /^\.|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name.trim()))
    throw Error('请输入合法的项目文件夹名称，不要填写路径。');
  if(typeof path!=='string'||!isAbsolute(path)||!settings.roots.some(r=>within(r,path)))
    throw Error('请选择已授权的上级目录。');
  const dir=realpathSync.native(path);
  const target=join(dir,name.trim());
  if(!settings.roots.some(r=>within(r,dir))||within(settings.state,dir)||within(import.meta.dirname,dir)||
    within(target,settings.state)||within(target,import.meta.dirname))throw Error('不能在程序或数据目录创建项目。');
  try{mkdirSync(target);}
  catch(e){throw Error(e.code==='EEXIST'?'已存在同名项目，请选择该目录或换个名称。':'无法创建项目，请检查目录权限。');}
  return {project:teamProject(settings,target)};
}

export async function validatedModels(settings,catalog,pair,previous){
  const lists={};
  await Promise.all(['codex','antigravity'].map(async agent=>{
    if(pair?.[agent]!=null&&!pair[agent].keep)lists[agent]=await catalog(settings,agent);
  }));
  return validatePair(lists,pair,previous);
}

// An empty Team room holds settings and messages, never a running task, fake result or approval.
export async function createTeam(db,settings,input,catalog){
  const {worker,mode,target,limit,sourceId,requestId:id}=input;
  if(typeof id!=='string'||!idPattern.test(id)||!member(worker)||!connected(settings,worker)||
    !teamModes.includes(mode)||!teamTargets.includes(target)||
    ![0,1,2].includes(limit))throw Error('请检查团队分工、权限和自动返工次数。');
  if(!(settings.codex&&settings.agy)&&(!member(target)||!connected(settings,target)))
    throw Error('自动协作需要两端 CLI。请选已连接的单个助手，或完成双向安装。');
  if(sourceId!=null&&(typeof sourceId!=='string'||!idPattern.test(sourceId)))throw Error('接续来源无效。');
  if(input.criteria!=null&&typeof input.criteria!=='string')throw Error('验收标准格式无效。');
  const criteria=(input.criteria??'').trim();
  if(criteria.length>4000)throw Error('验收标准最多 4000 字。');
  if(mode==='full-access'&&input.confirmFullAccess!==true)throw Error('请先确认本会话的完整访问权限。');
  const project=teamProject(settings,input.project);
  const pair=await validatedModels(settings,catalog,input.pair);
  if(key(teamProject(settings,project))!==key(project))throw Error('项目目录在选择时已变化，请重新确认。');
  const signature=createHash('sha256').update(JSON.stringify([project,worker,mode,target,limit,sourceId,criteria,pair])).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try{
    const prior=db.prepare('SELECT request_hash FROM tasks WHERE id=?').get(id);
    if(prior){
      if(prior.request_hash!==signature||deleted(db,id))throw Error('创建请求有变化，请重新打开新建窗口。');
      db.exec('COMMIT');
      return {taskId:id};
    }
    let assignment='';
    if(sourceId){
      const source=db.prepare('SELECT * FROM tasks WHERE id=? AND team_kind IS NULL').get(sourceId);
      if(!source||source.status==='running'||deleted(db,source.conversation_id)||key(source.project)!==key(project))
        throw Error('请选择同一项目中已结束的桥接会话。');
      const text=history(db,source,0,true);
      const rounds=JSON.parse(text).map(t=>[t.assignment,t.criteria,...t.messages.filter(m=>/^(user|steer|ask:all:|reply:all:)/.test(m.kind)).map(m=>m.body),t.result,t.proposal?.evidence].filter(Boolean).join('\n'));
      assignment=rounds.join('\n\n');
      if(assignment.length>58000)assignment=assignment.slice(0,8000)+'\n[仅导入共享记录首尾，详情请查阅来源]\n'+assignment.slice(-49000);
    }
    const now=Date.now();
    db.prepare(`INSERT INTO tasks(id,conversation_id,project,project_key,worker,transport,mode,workflow,status,decision,owner,
      created,updated,finished,source_id,assignment,preview,criteria,team_kind,request_hash,model_choices)
      VALUES(?,?,?,?,?,?,?,'fast','completed','team','monitor',?,?,?,?,?,?,?,'room',?,?)`)
      .run(id,id,project,key(project),worker,settings.codex?'codex':'antigravity',mode,now,now,now,sourceId||null,
        assignment,basename(project),criteria||null,signature,JSON.stringify(pair));
    db.prepare('INSERT INTO rooms(id,models,next_worker,team_default,team_limit,team_mode) VALUES(?,?,?,?,?,?)')
      .run(id,JSON.stringify(pair),worker,target,limit,mode);
    db.exec('COMMIT');
    return {taskId:id};
  }catch(e){db.exec('ROLLBACK');throw e;}
}

export function teamTitle(db,row,question){
  if(row.team_kind!=='room')return;
  const title=question.replace(/^(?:>[^\n]*\n\s*)+/,'').split(/\r?\n/)[0].trim().slice(0,120);
  if(title)db.prepare("UPDATE tasks SET preview=? WHERE id=? AND NOT EXISTS(SELECT 1 FROM messages WHERE task_id=? AND (kind LIKE 'ask:%' OR kind='user'))").run(title,row.id,row.id);
}
