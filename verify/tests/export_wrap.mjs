import {createMicaKernel} from '../../scripts/mica-kernel.mjs';
import {writeFileSync} from 'node:fs';
const k=await createMicaKernel();
const content=`package cfg;
typedef struct packed {logic [2:0] hi; logic [4:0] lo;} packet_t;
endpackage
module sender(output cfg::packet_t y); assign y='0; endmodule
module receiver(input cfg::packet_t a); endmodule`;
const l=k.call('loadFiles',{files:[{name:'ip.sv',content}]});
const a=k.call('apply',{ops:[
{op:'set_top_config',unconnInput:'block'},
{op:'instantiate',module:'sender',name:'s'},
{op:'instantiate',module:'receiver',name:'d'},
{op:'connect',src:'s.y',dst:'d.a'},
{op:'wrap',name:'send_wrap',instanceName:'u_send',instances:['s']},
{op:'wrap',name:'recv_wrap',instanceName:'u_recv',instances:['d']},
]});
const x=k.call('exportArtifacts',{topName:'soc_top'});
if(!l.ok||!a.ok||!x.ok)throw Error(a.error||x.error||'load failed');
writeFileSync('mica.sv',content+'\n'+x.sv);
