import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {idPattern} from './protocol.mjs';

// Each print request runs one turn. Follow-ups use the exact native conversation.
export async function agyTurn(executable,job,prompt,onInit,onText,onAction){
  job.signal?.throwIfAborted();
  const deny=['mcp(*)'];
  if(job.mode==='read-only')deny.push('write_file(*)','command(*)','execute_url(*)');
  const full=job.mode==='full-access'&&!!job.teamKind;
  const settings={permissions:{deny},...(!full&&{toolPermission:'request-review'})};
  const access=full?['--mode','auto','--dangerously-skip-permissions']:['--sandbox','--mode',job.mode==='read-only'?'plan':'accept-edits'];
  const args=['--print-timeout','0',...access,
    '--settings',JSON.stringify(settings),'--input-format','stream-json','--output-format','stream-json'];
  if(job.choice){
    args.push('--model',job.choice.model);
    if(job.choice.effort&&!job.choice.embedded)args.push('--effort',job.choice.effort);
  }
  if(job.threadId)args.push('--conversation',job.threadId);
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^CODEX_|^OPENAI_/i.test(k)));
  const child=spawn(executable,args,{cwd:job.project,env,windowsHide:true,signal:job.signal});
  job.child=child;
  let result,diagnostic='',init=false,spawnError;
  const closed=new Promise(resolve=>child.once('close',resolve));
  child.on('error',e=>{spawnError=e;});
  child.stdin.on('error',e=>{spawnError=e;});
  child.stderr.setEncoding('utf8');
  child.stderr.on('data',s=>{diagnostic=(diagnostic+s).slice(-1000);});
  const stream=createInterface({input:child.stdout});
  const content='Local bridge assignment. Stay within the current project. '+
    (job.mode==='read-only'?'Read only. Do not change files.':'Only make the requested edits.')+'\n'+prompt;
  child.stdin.end(JSON.stringify({event:'user',message:{content}})+'\n');
  let body='';
  try{
    for await(const line of stream){
      if(!line.trim())continue;
      const event=JSON.parse(line);
      if(event.event==='init'){
        const id=event.conversation_id;
        if(!idPattern.test(id)||job.threadId && job.threadId!==id)throw Error('Antigravity session mismatch.');
        const field=v=>typeof v==='string'&&v.length<=150?v:null;
        onInit(id,{model:field(event.model)||field(event.model_id),effort:field(event.effort)||field(event.reasoning_effort)});
        init=true;
      }
      const step=event.step_update;
      if(step?.step_type==='agent_response'){
        body+=step.text_delta||'';
        if(body)onText(body,step.state==='DONE');
        if(step.state==='DONE')body='';
      }
      if(step?.step_type==='tool')onAction(step);
      if(event.event==='result')result=event.result;
    }
    const code=await closed;
    if(job.interruptRequested)return;
    if(spawnError)throw spawnError;
    if(!init||code!==0||result?.status!=='SUCCESS')throw Error(result?.error||diagnostic||'Antigravity terminated without a result.');
    return result.response?.trim()||body.trim();
  }finally{
    if(child.exitCode===null && !child.killed)child.kill();
    job.child=null;
  }
}
