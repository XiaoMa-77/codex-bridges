import { openSync, readSync, closeSync, mkdirSync, copyFileSync, constants, writeFileSync, realpathSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export async function preview(path) {
  if(!/\.(pdf|docx|pptx|xlsx)$/i.test(path))return;
  try {
    const {stdout}=await promisify(execFile)('python',['-I',join(import.meta.dirname,'extract.py'),path],
      {windowsHide:true,timeout:20000,cwd:import.meta.dirname,maxBuffer:400000});
    return JSON.parse(stdout);
  } catch { return null; } // Missing optional reader or unsupported document. Keep the original available.
}

export const folder=(state,id)=>join(state,'tasks',id);
function save(root,name,data){
  writeFileSync(join(root,'context',name),data,{flag:'wx',mode:0o600});
}
export function digest(path){
  const fd=openSync(path,'r');
  try{
    const hash=createHash('sha256'), buffer=Buffer.allocUnsafe(256*1024);
    let length;
    while((length=readSync(fd,buffer))>0)hash.update(buffer.subarray(0,length));
    return hash.digest('hex');
  }finally{closeSync(fd);}
}

function copy(root,project,file,section){
  const path=realpathSync(resolve(project,file.path));
  const rel=relative(project,path);
  if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep)||rel!==file.path)throw Error('File location changed.');
  const stat=statSync(path);
  if(!stat.isFile()||stat.size!==file.bytes||stat.mtimeMs!==file.modified)throw Error('File changed: '+rel);
  const dest=join(root,section,rel);
  mkdirSync(dirname(dest),{recursive:true});
  copyFileSync(path,dest,constants.COPYFILE_EXCL);
  return dest;
}

export function startArchive(job,args,transfer) {
  const root=job.folder;
  mkdirSync(dirname(root),{recursive:true});
  mkdirSync(root);
  for(const dir of ['inputs','outputs','context'])mkdirSync(join(root,dir));
  save(root,'request.md',args.prompt);
  save(root,'criteria.md',args.criteria||'');
  save(root,'background.md',args.context||'');
  if(transfer)save(root,'history.json',transfer);
  for(const file of job.files)copy(root,job.project,file,'inputs');
  save(root,'inputs.json',JSON.stringify(job.files,null,2));
}

export function addArchive(job,files,prompt) {
  const batch=randomUUID();
  for(const file of files){
    file.batch=batch;
    copy(job.folder,job.project,file,join('inputs',batch));
  }
  save(job.folder,batch+'.json',JSON.stringify({prompt,files},null,2));
}

export function archiveOutputs(job,result,files) {
  try{
    save(job.folder,'response.md',result||'');
    for(const file of files){
      try { file.sha256=digest(copy(job.folder,job.project,file,'outputs')); file.archived=true; }
      catch { file.archived=false; }
    }
    save(job.folder,'outputs.json',JSON.stringify(files,null,2));
  }catch{ for(const file of files) file.archived??=false; }
}
