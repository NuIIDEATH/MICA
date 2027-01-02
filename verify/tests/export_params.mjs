import {createMicaKernel} from '../../scripts/mica-kernel.mjs';
import {writeFileSync} from 'node:fs';

const content=`module src(output [7:0] y); assign y = 8'h96; endmodule
module dst #(parameter L=2)(input [L-1:0][7:0] a,output [L-1:0][7:0] z);
assign z=a;
endmodule`;
for (const fill of ['0','1']) {
  const k=await createMicaKernel();
  const ops=[
    {op:'set_top_config',unconnInput:'block',topParams:{N:2}},
    {op:'instantiate',module:'src',name:'s'},
    {op:'instantiate',module:'dst',name:'d',params:{L:'N'}},
    {op:'connect',src:'s.y',dst:'d.a',dstSlice:'[0]'},
    {op:'set_dst_fill',target:'d.a',fill},
    {op:'tie',target:'d.z',value:'top:z'},
    {op:'wrap',name:'lanes',instanceName:'u_lanes',instances:['s','d'],params:{N:2}},
  ];
  for (const [method,params] of [['loadFiles',{files:[{name:'ip.sv',content}]}],['apply',{ops}],['exportArtifacts',{topName:'chip'}]]) {
    const out=k.call(method,params);
    if (!out.ok) throw Error(JSON.stringify(out).slice(0,700));
    if (method==='exportArtifacts') writeFileSync('params'+fill+'.sv',content+'\n'+out.sv);
  }
}
