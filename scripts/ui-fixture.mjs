import {mkdirSync,writeFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openStore,reserveTask} from '../src/store.mjs';
import {serveMonitor} from '../src/monitor.mjs';
if(!process.argv[2])throw Error('Pass a temporary fixture directory');
// Production resolves allowed roots to native canonical paths. Windows CI temp directories may use short names or junctions.
const home=realpathSync.native(process.argv[2]);
const state=join(home,'state');mkdirSync(state);
const root=join(home,'projects');mkdirSync(root);
const db=openStore(state);
const now=Date.now();
const pair={codex:{model:'gpt-6.3-astra',effort:'high'},antigravity:{model:'gemini-4-neon',effort:'high',embedded:true}};
const specs=[
  {title:'导航实验复现与结果复核',folder:'Navigation-Research',status:'completed',age:4,assignment:'请复核新一轮导航实验。确认评估协议一致、统计结果可复现，并给出是否进入全量实验的建议。',criteria:'1. 检查评估协议与采样配置一致性。\n2. 核对每轮实验的 SR / SPL 统计。\n3. 输出独立复核结论，不修改实验结果。\n4. 全程只读。\n5. Produces a publication-grade figure with readable labels and a clear hierarchy.\n6. Panel B: Show each stage with clear visual alignment and detailed annotations.\n7. Visually inspect rendered figures before delivery.'},
  {title:'模型选择与角色切换',folder:'Collaboration',status:'completed',decision:'accept',age:35,assignment:'验证双方模型与思考强度能独立切换。'},
  {title:'科研数据整理',folder:'Dataset',status:'completed',decision:'accept',age:66,assignment:'整理实验明细与汇总统计。'},
  {title:'界面布局与响应式检查',folder:'Workspace-UI',status:'completed',decision:'accept',age:98,assignment:'核对宽屏、笔记本与手机端界面布局。'},
  {title:'历史实验断点续作',folder:'Experiment-Runner',status:'interrupted',age:194,assignment:'从最新已保存检查点恢复实验。'},
  {title:'文件版本与回滚验证',folder:'Version-Control',status:'completed',decision:'accept',age:352,assignment:'比较新旧文件，确认回滚和历史记录。'},
  {title:'模块消融实验方案',folder:'Ablation',status:'completed',decision:'accept',age:1120,assignment:'讨论可复现的消融实验分组。'},
  {title:'多 Agent 交叉审查',folder:'Review',status:'completed',age:1770,assignment:'独立检查实现与验收条件。'},
];
let featured;
for(const [index,s] of specs.entries()){
 const id=randomUUID(),project=join(root,s.folder);mkdirSync(project);
 reserveTask(db,{id,project,key:project,conversation:id,mode:'read-only',worker:'codex',owner:'preview',criteria:s.criteria||'1. 确认任务结果可复现。\n2. 保留历史记录。',requestId:null,requestHash:null},s.assignment);
 const created=now-s.age*60000,finished=created+Math.min(90000,s.age*30000);
 const result=index===0?'**复核完成：可以先进入 200 集验证。**\n\n已核对三个实验配置。使用相同的场景、目标序列和评价标准，能够确保对照公平。\n\n- 运行记录完整，异常退出可追溯。\n- 建议保留固定采样列表，完成后再比较 SR 与 SPL。\n- 实验结果需要单独记录，不覆盖原始数据。':'已完成检查，详细记录已保存。';
 const activity=[{id:'read',type:'commandExecution',label:'检查实验配置',startedAt:created+1200,endedAt:created+6500,durationMs:5300,exitCode:0,status:'completed'},{id:'test',type:'commandExecution',label:'验证结果统计',startedAt:created+10000,endedAt:created+27000,durationMs:17000,exitCode:0,status:'completed'}];
 const proposal=index===0?JSON.stringify({id:randomUUID(),kind:'ready',evidence:'已独立复核统计口径与运行记录。验收条件均满足，建议确认后开始下一阶段。',at:finished+8000}):null;
 db.prepare('UPDATE tasks SET created=?,updated=?,launching=?,started=?,first_output=?,finished=?,status=?,phase=?,result=?,error=?,proposal=?,decision=?,reviewed=?,model=?,effort=?,model_choices=?,activity=? WHERE id=?').run(created,finished,created+200,created+1100,created+5000,finished,s.status,'finished',result,s.status==='interrupted'?'用户暂停，等待续作。':null,proposal,s.decision||null,s.decision?finished+18000:null,pair.codex.model,'high',JSON.stringify(pair),JSON.stringify(activity),id);
 db.prepare('INSERT INTO session_meta(id,title) VALUES(?,?)').run(id,s.title);
 db.prepare('INSERT INTO rooms(id,models,next_worker,pinned) VALUES(?,?,?,?)').run(id,JSON.stringify(pair),'codex',index===0?1:0);
 if(index===0){
  featured=id;
  db.prepare('UPDATE tasks SET native_thread=? WHERE id=?').run(randomUUID(),id);
  db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run(id,'progress','已读取实验配置和汇总记录，正在对照评估条件。',created+5600);
  db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run(id,'user','请重点检查各组的评估口径是否一致，暂时不要修改代码。',created+9000);
  db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run(id,'progress','已确认配置一致，正在逐项核对统计。',created+17000);
 }
}
db.close();
const catalog=async(_,agent)=>({options:(agent==='codex'?['gpt-6.3-astra','gpt-6.2-astra']:['gemini-4-neon','claude-opus-5-5']).map(id=>({id,name:id,efforts:['low','medium','high','xhigh'],preferred:'high'}))});
const {origin,token}=await serveMonitor(()=>({state,roots:[root],codex:'preview-only',agy:'preview-only'}),{port:0,catalog,deliver:async()=>({error:'Preview only: no real AI calls.'}),review:async({assistant})=>'已由 '+assistant+' 只读核对样例数据。',supervise:false});
writeFileSync(join(home,'preview.json'),JSON.stringify({origin,token,featured,state}), 'utf8');
console.log('Browser fixture ready; synthetic data only.');
