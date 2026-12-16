// Run from the repository root with node test/kernel-regressions.mjs.
import assert from 'node:assert/strict';
// Failed checks exit with a nonzero status. Each case uses an isolated in-memory project.
import vm from 'node:vm';
import {createMicaKernel} from '../scripts/mica-kernel.mjs';
async function project(){
  const k=await createMicaKernel({projectRoot:process.cwd()});
  const call=(method,args)=>k.call(method,args);
  const run=code=>vm.runInContext(code,k.context);
  const apply=(...ops)=>call('apply',{ops});
  const load=(content,name='ip.sv')=>call('loadFiles',{files:[{name,content}]});
  const exp=(opts={})=>call('exportArtifacts',opts);
  return {call,run,apply,load,exp};
}
const create={op:'create_user_module',name:'glue',instanceName:'u_a',ports:[{name:'y',direction:'output'}],content:"assign y = 1'b1;"};
const leaf={op:'instantiate',module:'leaf',name:'u_leaf'};
const rtl='module leaf(output logic y); endmodule';
const checks={
  A1:r=>r.before===1&&r.error&&r.after===1,
  A2:r=>!r.ok&&r.files.length===0&&r.blocked,
  A3:r=>r.created&&r.deleted&&r.before.split('endmodule')[0]===r.after.split('endmodule')[0]&&r.after.includes(create.content),
  A4:r=>r.reload&&r.modules.join()==='replacement'&&r.blocked,
  A5:r=>r.loaded&&/cfg\.sv\nip\.sv\nsoc_top\.sv/.test(r.full)&&/missing sources/.test(r.lightError),
  A6:r=>!r.apply&&/Duplicate parameter/.test(r.error),
  A7:r=>r.loaded&&r.live===null,
  A8:r=>!r.ok&&r.blocked,
  A9:r=>r.ok&&r.before.join()!==r.after.join()&&r.before.join()===r.undo.join(),
  A10:r=>r.first.includes('needed.svh')&&r.resolved.includes('needed.svh')&&!r.missing.length,
  A11:r=>r.init&&r.connect&&r.before.includes('output status')&&r.after.includes('assign status ='),
  A12:r=>r.ok&&!r.dirty&&!r.undo,
  A13:r=>r.readOnly&&r.saved===undefined,
  A14:r=>r.ok&&!r.export&&/Blocked/.test(r.error),
  A15:r=>r.failed&&r.source==='module parent(); endmodule'&&!r.children.length,
  A16:r=>r.readOnly&&!r.ok&&r.defines!=='WIDTH=32'
};
function report(id,result){
  assert.ok(checks[id](result),id+' '+JSON.stringify(result));
  console.log(id,'PASS');
}
{
  const {call,apply,run}=await project();
  apply(create);
  const before=run('Object.keys(instances).length');
  const r=call('workspace',{action:'load',data:{...call('workspace',{action:'save'}).data,connections:{}}});
  report('A1',{before,error:r.error,after:run('Object.keys(instances).length')});
}
{
  const {apply,exp}=await project();
  apply(create);
  const r=exp({topName:'glue'});
  report('A2',{ok:r.ok,blocked:r.blockingCount>0,definitions:r.sv?.match(/module glue\b/g)?.length,files:Object.keys(r.files||{}),split:r.files?.['glue.sv']});
}
{
  const {apply,exp}=await project();
  const result=apply(create,{op:'instantiate',module:'glue',name:'u_b'});
  const before=exp().sv;
  const del=apply({op:'delete_instance',name:'u_a'});
  const after=exp().sv;
  report('A3',{created:result.ok,deleted:del.ok,before,after});
}
{
  const {load,apply,run,exp}=await project();
  load(rtl);apply(leaf);
  const r=load('module replacement(); endmodule');
  report('A4',{reload:r.ok,modules:run('parser.getModules().map(m=>m.name)'),blocked:exp().blockingCount>0});
}
{
  const {load,apply,exp,call}=await project();
  load('package cfg; parameter int W=8; endpackage','cfg.sv');
  load('module leaf(output logic y); assign y = cfg::W > 0; endmodule');
  apply(leaf);
  const opts={extras:['filelist'],filelistMode:'standalone',onlyInstantiated:true};
  const full=exp(opts);
  const data=call('workspace',{action:'save',includeSourceFiles:false}).data;
  const loaded=call('workspace',{action:'load',data});
  report('A5',{full:full.filelist,loaded:loaded.ok,lightError:exp(opts).error});
}
{
  const {apply,exp}=await project();
  const r=apply({...create,params:[{name:'W',default:8},{name:'W',default:16}]});
  const out=exp();
  report('A6',{apply:r.ok,error:r.error,export:out.ok,sv:out.sv});
}
{
  const {load,apply,call,run}=await project();
  load(rtl);apply(leaf);
  const data=call('workspace',{action:'save'}).data;
  const id=Object.keys(data.instances)[0];
  const loaded=call("workspace",{action:"load",data}).ok;
  data.instances[id].params.W='42';
  report('A7',{loaded,live:run("Object.values(instances)[0].params.W")??null});
}
{
  const {load,apply,exp}=await project();
  load(rtl);apply(leaf,{op:'set_top_config',topName:'leaf'});
  const out=exp();
  report('A8',{blocked:out.blockingCount>0,ok:out.ok,sv:out.sv});
}
{
  const {load,apply,run}=await project();
  load(rtl);apply(leaf);
  const state=()=>run('[confLayoutDir,confLayoutDensity]');
  const before=state();
  const result=apply({op:'layout',direction:'tb',density:'compact'});
  const after=state();
  run('undo()');
  report('A9',{ok:result.ok,before,after,undo:state()});
}
{
  const {load,run}=await project();
  const first=load('`include "needed.svh"\n'+rtl);
  load('parameter int W=4;','needed.svh');
  load('`include "needed.svh"\n'+rtl);
  report('A10',{first:first.missingIncludes,resolved:run("parser.fileIncludes['ip.sv']"),missing:run('parser.missingIncludes')});
}
{
  const {load,apply,exp}=await project();
  load(rtl+'\nmodule sink(input logic a); endmodule');
  const r=apply(leaf,{op:'instantiate',module:'sink',name:'u_sink'},{op:'tie',target:'u_leaf.y',value:'top:status'});
  const before=exp().sv;
  const c=apply({op:'connect',src:'u_leaf.y',dst:'u_sink.a'});
  report('A11',{init:r.ok,connect:c.ok,before,after:exp().sv});
}
{
  const {load,apply,run,call}=await project();
  load(rtl);apply(leaf);
  const res=call('workspace',{action:'reset',clearFiles:true});
  report('A12',{ok:res.ok,dirty:run('_isDirty'),undo:run('undoStack.length')});
}
{
  const {apply,run}=await project();
  apply(create);
  run(`globalThis.localStorage={setItem(k,v){globalThis.saved=JSON.parse(v)},removeItem(){globalThis.saved=null}};
    globalThis.setTimeout=fn=>{globalThis.tick=fn;return 1};
    _scheduleAutoSave();
    _viewStack.push({});
    confTopName="child_view";
    tick();`);
  report('A13',run('({readOnly:isReadOnlyView(),saved:globalThis.saved?.configuration.topName})'));
}
{
  const {load,apply,exp}=await project();
  load(rtl+'\nmodule sink(input logic a); endmodule');
  const r=apply(leaf,{op:'instantiate',module:'sink',name:'u_sink'},
    {op:'connect',src:'u_leaf.y',dst:'u_sink.a'},
    {op:'edit_connection',src:'u_leaf.y',dst:'u_sink.a',newDstSlice:'[7:0]'});
  const e=exp();
  report('A14',{ok:r.ok,export:e.ok,sv:e.sv,error:e.error});
}
{
  const {call,load,run}=await project();
  const header=content=>({name:'parent.sv',content});
  call('loadFiles',{headerOnly:true,files:[header('module parent(); endmodule')]});
  const failed=call('loadFiles',{headerOnly:true,files:[
    header('module parent(); leaf ghost(); endmodule'),{name:'bad.json',content:'{'}
  ]});
  load(rtl);
  report('A15',{failed:!failed.ok,source:run("parser.sourceFiles['parent.sv']"),
    children:run("parser.getModules().find(m=>m.name==='parent').subModules")});
}
{
  const {call,run}=await project();
  run('_viewStack.push({})');
  const result=call('setDefines',{defines:'WIDTH=32'});
  report('A16',{readOnly:run('isReadOnlyView()'),ok:result.ok,defines:run('confDefines')});
}
