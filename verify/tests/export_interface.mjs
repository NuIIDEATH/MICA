import {createMicaKernel} from '../../scripts/mica-kernel.mjs';
import {writeFileSync} from 'node:fs';

const kernel = await createMicaKernel();
const content = `package types;
  typedef struct packed {logic flag; logic [2:0] data;} word_t;
endpackage
interface bus_if;
  types::word_t d;
  logic ack;
  modport master(output d, input ack);
  modport slave(input d, output ack);
endinterface
module a(bus_if.master m); assign m.d = '0; endmodule
module b(bus_if.slave s); assign s.ack = '0; endmodule`;
const load = kernel.call('loadFiles', {files: [{name:'bus.sv',content}]});
const applied = kernel.call('apply', {ops:[
  ...['bus_if','a','b'].map(module => ({op:'instantiate', module, name:'u_'+module})),
  {op:'connect', src:'u_bus_if.master', dst:'u_a.m'},
  {op:'connect', src:'u_bus_if.slave', dst:'u_b.s'},
  {op:'wrap', name:'box', instanceName:'u_box', instances:['u_bus_if','u_b']},
]});
const output = kernel.call('exportArtifacts', {topName:'soc_top'});
if (!load.ok || !applied.ok || !output.ok) throw Error(applied.error || output.error || 'load failed');
writeFileSync('mica.sv', content+'\n'+output.sv);
