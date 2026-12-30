import {createHash,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,readdirSync,statSync,lstatSync,realpathSync,writeFileSync,mkdirSync,renameSync,unlinkSync} from 'node:fs';
import {join,dirname,resolve,relative,sep,isAbsolute} from 'node:path';
import {folder,digest,trackedFiles,fileKey} from './archive.mjs';

const hash=data=>createHash('sha256').update(data).digest('hex');
const skip=/^(?:\.|node_modules$|__pycache__$|dist$|build$|target$|coverage$|vendor$|id_rsa|id_ed25519|credentials\b|secrets?\b)|\.(?:pem|key|pfx|sqlite(?:-.*)?|db|log)$/i;
const limit=8*1024*1024;

// Hold the preimage only until the turn ends. Persist only changed files.
export function capture(project,state){
  const files=new Map();
  let budget=64*1024*1024, count=0,partial=false;
  function walk(dir){
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      const path=join(dir,entry.name);
      if(skip.test(entry.name)||entry.isSymbolicLink()||relative(state,path)===''||entry.name.includes(':'))continue;
      if(++count>4000){partial=true;return;}
      if(entry.isDirectory()){walk(path);continue;}
      if(!entry.isFile())continue;
      const name=relative(project,path),size=statSync(path).size;
      if(size>limit || size>budget){partial=true;files.set(name,null);continue;}
      const data=readFileSync(path);
      budget-=data.length;
      files.set(name,{data,hash:hash(data)});
    }
  }
  try{walk(project);}catch{partial=true;}
  return {files,partial};
}

export function versionPath(state,id,index,side){
  return join(folder(state,id),'versions',String(index)+'-'+side);
}
export function saveVersions(job,state){
  if(!job.baseline)return null;
  const before=job.baseline, after=capture(job.project,state), files=[];
  delete job.baseline;
  let partial=before.partial||after.partial;
  for(const path of new Set([...before.files.keys(),...after.files.keys()])){
    const a=before.files.get(path),b=after.files.get(path);
    if(a===null||b===null||a?.hash===b?.hash)continue;
    if((!a&&before.partial)||(!b&&after.partial&&existsSync(join(job.project,path)))){partial=true;continue;}
    const index=files.length;
    try{
      for(const [side,record] of [['before',a],['after',b]]){
        if(!record)continue;
        const dest=versionPath(state,job.id,index,side);
        mkdirSync(dirname(dest),{recursive:true});
        writeFileSync(dest,record.data,{flag:'wx'});
      }
      files.push({path,before:a?.hash??null,after:b?.hash??null});
    }catch{partial=true;break;}
  }
  return {files,partial};
}

function target(project,path){
  const full=resolve(project,path);
  if(isAbsolute(path)||path.split(/[\\/]/).some(p=>!p||p.includes(':')||skip.test(p))||relative(project,full)!==path)throw Error('无效的文件路径');
  for(let p=full;p!==project;p=dirname(p)){
    const info=lstatSync(p,{throwIfNoEntry:false});
    if(info && (info.isSymbolicLink()||relative(project,realpathSync.native(p))!==relative(project,p)))throw Error('文件位置已改变');
    if(dirname(p)===p)throw Error('目录已变化');
  }
  return full;
}
export function fingerprint(project,path){
  const full=target(project,path);
  return existsSync(full)?digest(full):null;
}

export function versionInfo(state,row,index,side){
  const file=JSON.parse(row.versions||'null')?.files?.[index];
  if(!Number.isSafeInteger(index)||!file||!['before','after'].includes(side))throw Error('无效版本');
  const path=versionPath(state,row.id,index,side);
  if(file[side] && digest(path)!==file[side])throw Error('版本副本已变更');
  return {file,path};
}

// One explicit file at a time. Refuse to overwrite changes made after the preview.
export function restoreVersion(db,state,row,{index,side,current}){
  db.exec('BEGIN IMMEDIATE');
  try{
    if(db.prepare("SELECT 1 FROM tasks WHERE project_key=? AND status='running'").get(row.project_key))
      throw Error('项目正在执行任务，暂不能恢复');
    const {file,path}=versionInfo(state,row,index,side);
    const dest=target(row.project,file.path);
    // A project can host several independent studies. Invalidate only reviews
    // that used this file, including evidence inherited from earlier rounds.
    const pending=db.prepare("SELECT id,conversation_id FROM tasks WHERE project_key=? AND decision IS NULL AND proposal IS NOT NULL").all(row.project_key);
    const affected=pending.filter(t=>t.conversation_id===row.conversation_id||trackedFiles(db,t).has(fileKey(file.path)));
    if(fingerprint(row.project,file.path)!==current||current===file[side])throw Error('文件已变化或已经是此版本，请重新查看');
    if(current){
      if(statSync(dest).size>limit)throw Error('当前文件超过备份上限');
      const backup=readFileSync(dest);
      if(hash(backup)!==current)throw Error('文件已变化');
      writeFileSync(join(dirname(path),'backup-'+randomUUID()),backup,{flag:'wx'});
    }
    if(file[side]){
      mkdirSync(dirname(dest),{recursive:true});
      const temp=dest+'.'+randomUUID()+'.tmp';
      writeFileSync(temp,readFileSync(path),{flag:'wx'});
      try{
        if(digest(temp)!==file[side]||fingerprint(row.project,file.path)!==current)throw Error('版本已变化');
        renameSync(temp,dest);
      }finally{if(existsSync(temp))unlinkSync(temp);}
    }else unlinkSync(dest);
    db.prepare("INSERT INTO messages VALUES (?,'restore',?,?)").run(row.id,'已恢复'+(side==='before'?'执行前':'执行后')+'版本 · '+file.path,Date.now());
    const invalidate=db.prepare('UPDATE tasks SET proposal=NULL,supervised_at=NULL,reviewer_pid=NULL WHERE id=?');
    for(const task of affected)invalidate.run(task.id);
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
