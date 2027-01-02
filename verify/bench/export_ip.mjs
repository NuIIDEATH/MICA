import {createMicaKernel} from '../../scripts/mica-kernel.mjs';
import {readFileSync, writeFileSync} from 'node:fs';
import {basename} from 'node:path';

const kernel = await createMicaKernel();
const {paths,ops} = JSON.parse(readFileSync('design.json','utf8'));
const files=paths.map(path=>({name:basename(path),content:readFileSync(path,'utf8')}));
for(const [method, params] of [['loadFiles',{files}],['apply',{ops}],['exportArtifacts',{topName:'integration'}]]) {
  const result=kernel.call(method,params);
  if (!result.ok) throw Error(JSON.stringify(result).slice(0,1200));
  if (method==='exportArtifacts') writeFileSync('integration.sv',result.sv);
}
