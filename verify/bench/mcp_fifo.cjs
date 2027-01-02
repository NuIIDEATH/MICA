// Local test transport: named pipes for MCP on hosts without Node socketpair stdio.
const fs = require('node:fs'), cp = require('node:child_process'), path=require('node:path');
const orig = cp.spawn;
cp.spawn = function (program,args,opts) {
  if (!args?.[0]?.endsWith('/scripts/mica-mcp.mjs')) return orig(program,args,opts);
  const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mica-stdio-'));
  const fifo = ['in','out','err'].map(name=>path.join(base,name));
  cp.execFileSync('mkfifo',fifo,{stdio:'inherit'});
  const keep = fifo.map(f=>fs.openSync(f,'r+'));
  const child = fifo.map((f,i)=>fs.openSync(f,i?'w':'r'));
  const parent = fifo.map((f,i)=>fs.openSync(f,i?'r':'w'));
  const proc = orig(program,args,{...opts,stdio:child});
  for(const fd of [...child,...keep]) fs.closeSync(fd);
  for(const f of fifo) fs.unlinkSync(f);
  fs.rmdirSync(base);
  proc.stdin=fs.createWriteStream(null,{fd:parent[0]});
  proc.stdout=fs.createReadStream(null,{fd:parent[1]});
  proc.stderr=fs.createReadStream(null,{fd:parent[2]});
  proc.stderr.resume();
  return proc;
};
require('node:module').syncBuiltinESMExports();
