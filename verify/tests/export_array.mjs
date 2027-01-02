import {createMicaKernel} from '../../scripts/mica-kernel.mjs';
import {writeFileSync} from 'node:fs';

const kernel=await createMicaKernel();
const content=`package cfg;
typedef struct packed {logic [1:0] v; logic tag;} word_t;
endpackage
interface link;
  cfg::word_t d;
  logic ready;
  modport m(output d, input ready);
  modport s(input d, output ready);
endinterface
module master(link.m p[1:0]);assign p[0].d=0;assign p[1].d=0;endmodule
module slave(link.s p);assign p.ready=1;endmodule`;
const ops=[{op:'instantiate',module:'master',name:'a'}];
for (const i of [0,1]) ops.push(
  {op:'instantiate',module:'slave',name:'s'+i},
  {op:'instantiate',module:'link',name:'bus'+i},
  {op:'connect',src:'bus'+i+'.m',dst:'a.p',dstSlice:'['+i+']'},
  {op:'connect',src:'bus'+i+'.s',dst:'s'+i+'.p'},
);
for (const [method,arg] of [['loadFiles',{files:[{name:'ip.sv',content}]}],['apply',{ops}],['exportArtifacts',{topName:'chip'}]]) {
  const out=kernel.call(method,arg);
  if (!out.ok) throw Error(JSON.stringify(out).slice(0,700));
  if (method==='exportArtifacts') writeFileSync('array.sv', content+'\n'+out.sv);
}
