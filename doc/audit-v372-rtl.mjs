// Optional second-pass check. Requires verilator on PATH.
import {createMicaKernel} from '../scripts/mica-kernel.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'mica-rtl-'));
try{
  const k=await createMicaKernel();
  const apply=(...ops)=>{
    const r=k.call('apply',{ops});
    assert.ok(r.ok,r.error);
  };
  const load=(name,content)=>{
    assert.ok(k.call('loadFiles',{files:[{name,content}]}).ok);
    writeFileSync(join(dir,name),content);
  };
  load('cfg.sv','package cfg; parameter int W=8; endpackage');
  const leaf='module leaf(output logic y); assign y = cfg::W > 0; endmodule';
  load('ip.sv',leaf);
  apply({op:'create_user_module',name:'glue',instanceName:'u_a',params:{W:8},
    ports:[{name:'y',direction:'output'}],content:"assign y = 1'b1;"},
    {op:'instantiate',module:'glue',name:'u_b'},
    {op:'delete_instance',name:'u_a'},
    {op:'instantiate',module:'leaf',name:'u_leaf'},
    {op:'tie',target:'u_leaf.y',value:'top:status'},
    {op:'tie',target:'u_b.y',value:'top:ready'});
  const exp=opts=>k.call('exportArtifacts',{extras:['filelist'],filelistMode:'standalone',...opts});
  for(const topName of ['glue','leaf'])assert.equal(exp({topName}).ok,false);
  assert.equal(k.call('apply',{ops:[{op:'edit_user_module',name:'glue',params:[{name:'W'},{name:'W'}]}]}).ok,false);
  load('ip.sv','module replacement(); endmodule');
  assert.equal(exp().ok,false);
  load('ip.sv',leaf);
  for(const format of ['split','sv']){
    const r=exp({format,topName:'audit_top'});
    assert.ok(r.ok,r.error);
    assert.match(r.sv,/assign y = 1'b1;/);
    assert.match(r.filelist,/cfg\.sv\nip\.sv/);
    const files=format==='split'?r.files:{'audit_top.sv':r.sv};
    for(const [name,body] of Object.entries(files))writeFileSync(join(dir,name),body);
    writeFileSync(join(dir,'audit.f'),r.filelist);
    execFileSync('verilator',['--lint-only','--top-module','audit_top','-Werror-UNDRIVEN','-f','audit.f'],{cwd:dir,stdio:'inherit'});
    console.log(format,'PASS');
  }
}finally{
  rmSync(dir,{recursive:true,force:true});
}
