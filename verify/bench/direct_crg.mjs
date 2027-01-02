/** Measure a real kernel edit/save/restore/export cycle on the scaled CRG fixture. */
import {createMicaKernel} from '../../scripts/mica-kernel.mjs';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const [root, count] = process.argv.slice(2);
const copies = Number(count);
if (!root || !Number.isSafeInteger(copies) || copies < 1) throw Error('Expected CRG root and positive copy count');
const base = JSON.parse(readFileSync('ops.json','utf8'));
const modules = new Set(base.filter(op=>op.op==='instantiate').map(op=>op.module));
const files = [...modules].map(name=>({
  name: name+'.sv', content: readFileSync(join(root,name,'rtl',name+'.sv'),'utf8'),
}));
const ops = base.filter(op=>op.op==='set_top_config');
for (let i=0; i<copies; ++i) {
  const prefix = 'bank'+i+'__';
  for (const op of base) {
    if (op.op==='set_top_config') continue;
    const next = {...op};
    for (const key of ['name','src','dst','target']) if (key in op) next[key]=prefix+op[key];
    if (op.op==='tie') next.value=op.value.replace(/^top:/,'top:'+prefix);
    ops.push(next);
  }
}
const metrics = {copies, instances:ops.filter(o=>o.op==='instantiate').length, ops:ops.length};
let kernel = await createMicaKernel();
function call(label, method, params) {
  const start = performance.now();
  const result = kernel.call(method,params);
  metrics[label+'_ms'] = Math.round(performance.now()-start);
  if (!result.ok) throw Error(label+' '+JSON.stringify(result).slice(0,900));
  console.error(label,metrics[label+'_ms'],'ms');
  return result;
}
call('load','loadFiles',{files});
call('apply','apply',{ops});
const config={topName:'direct_top'};
const before=call('export','exportArtifacts',config).sv;
const workspace=JSON.stringify(call('save','workspace',{action:'save',includeSourceFiles:true}).data);
metrics.workspace_bytes=Buffer.byteLength(workspace);
kernel=await createMicaKernel();
call('restore','workspace',{action:'load',data:JSON.parse(workspace)});
const after=call('reexport','exportArtifacts',config).sv;
if(!after || before!==after) throw Error('Workspace round-trip changed exported RTL');
writeFileSync('direct.sv',after);
metrics.rtl_bytes=Buffer.byteLength(after);
metrics.peak_rss_kib=process.resourceUsage().maxRSS;
writeFileSync('metrics.json',JSON.stringify(metrics,null,2)+'\n');
console.log(JSON.stringify(metrics));
