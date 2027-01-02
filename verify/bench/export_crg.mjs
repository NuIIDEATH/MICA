import {createMicaKernel} from '../../scripts/mica-kernel.mjs';
import {readFileSync, writeFileSync} from 'node:fs';

const kernel = await createMicaKernel();
function call(method, params) {
  const result = kernel.call(method, params);
  if (!result.ok) throw Error(JSON.stringify(result).slice(0, 1200));
  return result;
}

const content = readFileSync('ports.sv', 'utf8');
call('loadFiles', {files: [{name: 'ports.sv', content}]});
const ops = JSON.parse(readFileSync('ops.json', 'utf8'));
call('apply', {ops});
const rtl = call('exportArtifacts', {topName: 'mica_crg_top'}).sv;
writeFileSync('mica_crg_top.sv', rtl);
