#!/usr/bin/env node
// MICA v3.7.0 Zero-Dependency Companion MCP Server (Pure Node.js Headless Kernel + optional --open Browser HTTP/SSE Bridge)
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createMicaKernel } from './mica-kernel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

// Parse CLI flags
const argv = process.argv.slice(2);
let cliPort = 0;
let flagOpen = false;
let flagSrc = false;
let flagPlaywrightHeadless = false;
let flagBrowserBridge = false;
let browserCmd = process.env.MICA_BROWSER_CMD || '';
let workspaceRoot = null;
const cliEnv = {};
const envFiles = [];
const roRoots = [];
const tempProfileDirs = [];

function parseEnvFileSync(filePath) {
  const out = {};
  const txt = fsSync.readFileSync(filePath, 'utf8');
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    let key = '', val = '';
    const cshM = line.match(/^setenv\s+([A-Za-z_]\w*)\s+([\s\S]+)$/);
    const shM = !cshM ? line.match(/^(?:export\s+)?([A-Za-z_]\w*)\s*=\s*([\s\S]*)$/) : null;
    if (cshM) { key = cshM[1]; val = cshM[2].trim(); }
    else if (shM) { key = shM[1]; val = shM[2].trim(); }
    else continue;
    if (val.startsWith('"') || val.startsWith("'")) {
      const q = val[0];
      const endQ = val.indexOf(q, 1);
      val = endQ >= 1 ? val.slice(1, endQ) : val.slice(1);
    } else {
      val = val.replace(/\s+#.*$/, '').trim();
    }
    out[key] = val;
  }
  return out;
}

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--port' && argv[i + 1]) cliPort = Number(argv[++i]) || 0;
  else if (a === '--open') { flagOpen = true; flagBrowserBridge = true; }
  else if (a === '--browser') flagBrowserBridge = true;
  else if (a === '--src') flagSrc = true;
  else if (a === '--playwright-headless') { flagPlaywrightHeadless = true; flagBrowserBridge = true; }
  else if (a === '--headless') { /* v3.7: pure Node.js headless kernel is default; flag accepted for backward compatibility */ }
  else if (a === '--browser-cmd' && argv[i + 1]) browserCmd = argv[++i];
  else if (a === '--root' && argv[i + 1]) workspaceRoot = path.resolve(argv[++i]);
  else if (a === '--ro-root' && argv[i + 1]) roRoots.push(path.resolve(argv[++i]));
  else if (a === '--env-file' && argv[i + 1]) envFiles.push(path.resolve(argv[++i]));
  else if (a === '--env' && argv[i + 1]) {
    const kv = argv[++i];
    const eq = kv.indexOf('=');
    if (eq > 0) cliEnv[kv.slice(0, eq).trim()] = kv.slice(eq + 1);
  }
}

const fileEnv = {};
for (const ef of envFiles) {
  try { Object.assign(fileEnv, parseEnvFileSync(ef)); } catch (err) {
    process.stderr.write(`[mica-mcp] Failed to load --env-file "${ef}": ${err.message}\n`);
  }
}

const TOKEN = crypto.randomBytes(32).toString('hex');
const TOKEN_BUF = Buffer.from(TOKEN, 'utf8');

function verifyToken(candidate) {
  if (typeof candidate !== 'string') return false;
  const buf = Buffer.from(candidate, 'utf8');
  if (buf.length !== TOKEN_BUF.length) return false;
  return crypto.timingSafeEqual(buf, TOKEN_BUF);
}

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const ALLOWED_EXTS = new Set(['.v', '.sv', '.vh', '.svh', '.h', '.json', '.f']);
const RTL_EXTS = new Set(['.v', '.sv', '.vh', '.svh', '.h', '.json']);

function isPathInsideDir(resolved, dir) {
  if (!dir) return false;
  const withSep = dir.endsWith(path.sep) ? dir : dir + path.sep;
  return resolved === dir || resolved.startsWith(withSep);
}

async function resolveSafeFilePath(inputPath, { forWrite = false } = {}) {
  const raw = String(inputPath || '').trim();
  if (!raw) throw new Error('File path cannot be empty');
  const resolved = path.resolve(workspaceRoot || process.cwd(), raw);
  if (workspaceRoot) {
    const allowedWrite = isPathInsideDir(resolved, workspaceRoot);
    const allowedRead = allowedWrite || roRoots.some(r => isPathInsideDir(resolved, r));
    if (forWrite ? !allowedWrite : !allowedRead) {
      throw new Error(`Path "${raw}" escapes allowed --root${!forWrite && roRoots.length ? ' / --ro-root' : ''} directory`);
    }
  }
  if (!forWrite) {
    const st = await fs.stat(resolved);
    if (!st.isFile()) throw new Error(`Not a regular file: "${raw}"`);
  }
  return resolved;
}

// SSE & RPC state
let activeSse = null;
let keepAliveTimer = null;
let rpcSeq = 1;
const pendingRpcs = new Map(); // id -> { resolve, reject, timer }
const connectWaiters = [];
let bridgeUrl = '';
let headlessBrowser = null;
let headlessError = null;
let nodeKernel = null;
let serverListening = false;
const loadedPathMap = new Map();       // absPath -> displayName
const loadedDisplayToAbs = new Map();  // displayName -> absPath
const loadedIncDirs = new Set();       // absolute +incdir+ directories

async function ensureNodeKernel() {
  if (!nodeKernel) {
    nodeKernel = await createMicaKernel({ projectRoot });
  }
  return nodeKernel;
}

async function callEngine(method, params = {}) {
  if (flagBrowserBridge) {
    if (!activeSse && flagPlaywrightHeadless) {
      if (headlessError) throw new Error(`Headless browser failed to start: ${headlessError.message || headlessError}`);
      await waitForBrowser(15000);
      if (headlessError) throw new Error(`Headless browser failed to start: ${headlessError.message || headlessError}`);
    }
    if (activeSse) return await callBrowser(method, params);
    throw new Error(`No MICA browser connected. Open ${bridgeUrl} first.`);
  }
  const kernel = await ensureNodeKernel();
  return kernel.call(method, params);
}

const DOLLAR_SENTINEL = '\x00MICA_DOLLAR\x00';

function expandEnvVars(str, envMap = process.env, filePath = '', lineNo = 0, missingList = null) {
  let cur = String(str || '').replace(/\$\$/g, DOLLAR_SENTINEL);
  const re = /\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}|\$\(([A-Za-z_]\w*)\)|\$([A-Za-z_]\w*)/g;
  for (let round = 0; round < 4; round++) {
    let changed = false;
    const next = cur.replace(re, (m, a, defVal, b, c) => {
      const k = a || b || c;
      if (Object.prototype.hasOwnProperty.call(envMap, k) && envMap[k] !== undefined) {
        const v = String(envMap[k]);
        if (defVal !== undefined && v === '') { changed = true; return defVal; }
        changed = true;
        return v;
      }
      if (defVal !== undefined) { changed = true; return defVal; }
      return m;
    });
    cur = next;
    if (!changed) break;
  }
  let hadMissing = false;
  if (missingList) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(cur)) !== null) {
      const k = m[1] || m[3] || m[4];
      hadMissing = true;
      missingList.push({ var: k, file: filePath, line: lineNo });
    }
  }
  return { text: cur.replaceAll(DOLLAR_SENTINEL, '$'), hadMissing };
}

function mergeDefinesByKey(existingStr, newList) {
  const map = new Map();
  const addRaw = raw => {
    const s = String(raw || '').trim();
    if (!s) return;
    const eq = s.indexOf('=');
    const k = eq >= 0 ? s.slice(0, eq).trim() : s;
    const v = eq >= 0 ? s.slice(eq + 1).trim() : null;
    if (k) map.set(k, v !== null ? `${k}=${v}` : k);
  };
  for (const line of String(existingStr || '').split(/\r?\n/)) addRaw(line);
  for (const item of (newList || [])) addRaw(item);
  return [...map.values()].join('\n');
}

async function parseFilelistRecursive(flAbsPath, opts = {}) {
  const visited = opts.visited || new Set();
  const acc = opts.acc || { files: [], incDirs: [], defines: [], missingEnv: [] };
  const envMap = opts.envMap || process.env;
  const relativeToFile = !!opts.relativeToFile;
  if (visited.has(flAbsPath)) return acc;
  visited.add(flAbsPath);
  const raw = await fs.readFile(flAbsPath, 'utf8');
  const baseDir = path.dirname(flAbsPath);
  const resolveRel = tok => {
    if (path.isAbsolute(tok)) return path.resolve(tok);
    if (relativeToFile) return path.resolve(baseDir, tok);
    const rootCand = path.resolve(workspaceRoot || process.cwd(), tok);
    if (fsSync.existsSync(rootCand)) return rootCand;
    return path.resolve(baseDir, tok);
  };
  // Strip /* ... */ block comments preserving newlines for accurate line numbers
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
  const tokens = [];
  const rawLines = stripped.split(/\r?\n/);
  for (let li = 0; li < rawLines.length; li++) {
    const line = rawLines[li].replace(/(?:\/\/|#).*$/, '').trim();
    if (!line) continue;
    const re = /"([^"]+)"|'([^']+)'|(\S+)/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const exp = expandEnvVars(m[1] || m[2] || m[3], envMap, flAbsPath, li + 1, acc.missingEnv);
      tokens.push(exp);
    }
  }
  for (let i = 0; i < tokens.length; i++) {
    const { text: tok, hadMissing } = tokens[i];
    if ((tok === '-f' || tok === '-F') && i + 1 < tokens.length) {
      const nextTok = tokens[++i];
      if (nextTok.hadMissing) continue;
      const isFUpper = tok === '-F';
      const subCand = path.isAbsolute(nextTok.text)
        ? nextTok.text
        : (isFUpper ? path.resolve(baseDir, nextTok.text) : resolveRel(nextTok.text));
      const subAbs = await resolveSafeFilePath(subCand, { forWrite: false });
      await parseFilelistRecursive(subAbs, { visited, acc, envMap, relativeToFile: isFUpper });
      continue;
    }
    if (hadMissing) continue;
    if (tok.startsWith('+incdir+')) {
      for (const dirPart of tok.slice('+incdir+'.length).split('+').filter(Boolean)) {
        const dAbs = resolveRel(dirPart);
        if (workspaceRoot && !isPathInsideDir(dAbs, workspaceRoot) && !roRoots.some(r => isPathInsideDir(dAbs, r))) continue;
        acc.incDirs.push(dAbs);
      }
      continue;
    }
    if (tok.startsWith('+define+')) {
      for (const defPart of tok.slice('+define+'.length).split('+').filter(Boolean)) {
        acc.defines.push(defPart);
      }
      continue;
    }
    if (tok === '-v' || tok === '-y') { i++; continue; } // skip library flags + arg
    if (tok.startsWith('-') || tok.startsWith('+')) continue; // ignore simulator switches
    const candPath = resolveRel(tok);
    const ext = path.extname(candPath).toLowerCase();
    if (ext === '.f') {
      const subAbs = await resolveSafeFilePath(candPath, { forWrite: false });
      await parseFilelistRecursive(subAbs, { visited, acc, envMap, relativeToFile });
    } else if (RTL_EXTS.has(ext)) {
      const abs = await resolveSafeFilePath(candPath, { forWrite: false });
      if (!acc.files.includes(abs)) acc.files.push(abs);
    }
  }
  return acc;
}

async function resolveMissingIncludesFromDisk(resolvedFiles, incDirs) {
  const existing = new Set(resolvedFiles);
  const queue = [...resolvedFiles];
  const extra = [];
  const incRe = /^\s*`include\s+"([^"]+)"/gm;
  while (queue.length) {
    const abs = queue.shift();
    if (/\.json$/i.test(abs)) continue;
    let txt = '';
    try { txt = await fs.readFile(abs, 'utf8'); } catch (_) { continue; }
    const searchDirs = [path.dirname(abs), ...incDirs];
    let m;
    while ((m = incRe.exec(txt)) !== null) {
      const inc = m[1].trim();
      if (!inc) continue;
      for (const dir of searchDirs) {
        const cand = path.resolve(dir, inc);
        if (existing.has(cand)) break;
        try {
          const safe = await resolveSafeFilePath(cand, { forWrite: false });
          if (RTL_EXTS.has(path.extname(safe).toLowerCase())) {
            existing.add(safe);
            extra.push(safe);
            queue.push(safe);
            break;
          }
        } catch (_) {}
      }
    }
  }
  return extra;
}

function notifyConnected() {
  while (connectWaiters.length) {
    const fn = connectWaiters.shift();
    try { fn(); } catch (_) {}
  }
}

function waitForBrowser(timeoutMs = 15000) {
  if (activeSse) return Promise.resolve(true);
  return new Promise(resolve => {
    const t = setTimeout(() => {
      const idx = connectWaiters.indexOf(onConn);
      if (idx >= 0) connectWaiters.splice(idx, 1);
      resolve(false);
    }, timeoutMs);
    const onConn = () => { clearTimeout(t); resolve(true); };
    connectWaiters.push(onConn);
  });
}

function callBrowser(method, params = {}, timeoutMs = 30000) {
  if (!activeSse) {
    return Promise.reject(new Error(`No MICA browser connected. Open ${bridgeUrl} in your browser first.`));
  }
  const id = 'rpc_' + (rpcSeq++);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRpcs.delete(id);
      reject(new Error(`Browser RPC "${method}" timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    pendingRpcs.set(id, { resolve, reject, timer });
    try {
      activeSse.write(`data: ${JSON.stringify({ id, method, params })}\n\n`);
    } catch (err) {
      clearTimeout(timer);
      pendingRpcs.delete(id);
      reject(err);
    }
  });
}

function readJsonBody(req, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

const distHtmlPath = path.join(projectRoot, 'dist', 'MICA.html');
const siblingHtmlPath = path.join(__dirname, 'MICA.html');
const rootHtmlPath = path.join(projectRoot, 'MICA.html');
const srcRoot = path.join(projectRoot, 'src');

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${cliPort || 80}`);
    const pathname = decodeURIComponent(url.pathname);

    // 1. SSE command stream
    if (req.method === 'GET' && pathname === '/events') {
      if (!verifyToken(url.searchParams.get('token'))) {
        res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
        return;
      }
      if (activeSse) {
        try { activeSse.end(); } catch (_) {}
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store',
        'Connection': 'keep-alive',
      });
      res.write(': connected\n\n');
      activeSse = res;
      if (keepAliveTimer) clearInterval(keepAliveTimer);
      keepAliveTimer = setInterval(() => {
        if (activeSse) {
          try { activeSse.write(': ping\n\n'); } catch (_) {}
        }
      }, 20000);
      notifyConnected();
      req.on('close', () => {
        if (activeSse === res) {
          activeSse = null;
          if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
          for (const [id, entry] of pendingRpcs.entries()) {
            clearTimeout(entry.timer);
            pendingRpcs.delete(id);
            entry.reject(new Error('Browser SSE connection closed before replying'));
          }
        }
      });
      return;
    }

    // 2. RPC reply endpoint
    if (req.method === 'POST' && pathname === '/reply') {
      if (!verifyToken(url.searchParams.get('token'))) {
        res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
        return;
      }
      const msg = await readJsonBody(req);
      const entry = pendingRpcs.get(msg?.id);
      if (entry) {
        clearTimeout(entry.timer);
        pendingRpcs.delete(msg.id);
        if (msg.ok) entry.resolve(msg.result);
        else entry.reject(new Error(msg.error || 'Browser RPC failed'));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      return;
    }

    // 3. Serve MICA HTML (dist/MICA.html -> sibling MICA.html -> root MICA.html, or src/* when --src)
    let useSrc = flagSrc;
    let resolvedHtmlPath = distHtmlPath;
    if (!useSrc) {
      let found = false;
      for (const cand of [distHtmlPath, siblingHtmlPath, rootHtmlPath]) {
        try { await fs.access(cand); resolvedHtmlPath = cand; found = true; break; } catch (_) {}
      }
      if (!found) useSrc = true;
    }
    if (!useSrc && (pathname === '/' || pathname === '/MICA.html')) {
      const body = await fs.readFile(resolvedHtmlPath);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    if (useSrc) {
      const rel = pathname === '/' ? '/MICA.html' : pathname;
      const target = path.resolve(srcRoot, `.${rel}`);
      if (!target.startsWith(srcRoot + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
        return;
      }
      const body = await fs.readFile(target);
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[path.extname(target)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(body);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  } catch (err) {
    const code = err.code === 'ENOENT' ? 404 : 500;
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(err.message);
  }
});

// MCP Tool definitions (9 high-density tools)
const TOOLS = [
  {
    name: 'mica_status',
    description: 'Get MICA canvas bridge connection status, local URL, read-only state, and counts of modules/instances/connections/errors.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'mica_load_files',
    description: 'Read local RTL (.v/.sv/.vh/.svh/.h), Wrap (.mica.json), or native .f filelist (-f/+incdir+/+define+/$ENV) from disk and load into MICA. Returns only modules from loaded files with file-level isFileTop detection.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Local file paths to load (.v, .sv, .vh, .svh, .h, .mica.json, or .f filelist)' },
        filelist: { type: 'string', description: 'Optional path to a .f filelist (recursively parses -f/-F, +incdir+, +define+, $ENV/${ENV:-default}/$(ENV))' },
        env: { type: 'object', additionalProperties: { type: 'string' }, description: 'Optional environment variable overrides for .f filelist expansion (highest priority over --env / --env-file / process.env)' },
        autoRebind: { type: 'boolean', description: 'When reloading an existing module with renamed ports, automatically migrate high-confidence (>=70) port renames' },
        topOnly: { type: 'boolean', description: 'Filter returned modules list to file-level top modules only (isFileTop: true)' },
        headerOnly: { type: 'boolean', description: 'Force header-only lazy parsing (skips module body scan; auto-enabled for files > 2MB)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'mica_inspect',
    description: 'Get a compact group-level topology summary of loaded modules, instances (including clocks, resets, portGroups with protocol/role/portCount/connectedCount/slotMeta, ungroupedCount), wrappers, connection count, and lint error summary.',
    inputSchema: {
      type: 'object',
      properties: {
        summaryOnly: { type: 'boolean', description: 'Omit per-module params and per-instance portGroups details for large SoCs' },
        limit: { type: 'number', description: 'Max number of modules/instances to return' },
        offset: { type: 'number', description: 'Number of leading modules/instances to skip for pagination (default 0)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'mica_get_instance',
    description: 'Inspect detailed ports, port groups (with slotMeta), clockGroups/resetGroups, portOverrides, ties, and connections for one or more canvas instances by instanceName.',
    inputSchema: {
      type: 'object',
      properties: {
        names: { type: 'array', items: { type: 'string' }, description: 'Instance names to query (e.g. ["u_cpu", "u_xbar"])' },
        unconnectedOnly: { type: 'boolean', description: 'Return only unwired ports' },
        portFilter: { type: 'string', description: 'Optional case-insensitive regex to filter port names' },
        summaryOnly: { type: 'boolean', description: 'Return only groups, clocks/resets, and port/connection counts without full port list' },
        limit: { type: 'number', description: 'Max number of ports to return per instance' },
        offset: { type: 'number', description: 'Number of leading ports to skip for pagination (default 0)' },
      },
      required: ['names'],
      additionalProperties: false,
    },
  },
  {
    name: 'mica_match_preview',
    description: 'Read-only deterministic candidate recall & scoring via ConnectionMatcher (supports instances[] or groupPair, optional categories/minScore). Use to review high/medium candidates, polarity/width/CDC warnings, and PBE suggestions after demonstrating 2 manual connects. Recommended workflow: (1) load & instantiate (+ add_custom_protocol/group_op if needed), (2) auto_connect clkrst first to activate runtime CDC detection, (3) connect_bus or auto_connect protocol, (4) mica_match_preview to disambiguate medium/warnings, (5) tie_group/promote_group_to_top -> layout -> mica_lint -> mica_export.',
    inputSchema: {
      type: 'object',
      properties: {
        instances: { type: 'array', items: { type: 'string' }, description: 'Instance names to match across (mutually exclusive with groupPair)' },
        groupPair: {
          type: 'object',
          properties: {
            src: { type: 'string', description: 'Source group as "instName.groupName"' },
            dst: { type: 'string', description: 'Destination group as "instName.groupName"' },
          },
          required: ['src', 'dst'],
          additionalProperties: false,
        },
        categories: {
          type: 'array',
          items: { type: 'string', enum: ['clkrst', 'protocol', 'heuristic', 'ungrouped'] },
          description: 'Optional category filter',
        },
        minScore: { type: 'number', description: 'Minimum candidate score (default 50)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'mica_apply',
    description: 'Atomically execute declarative canvas ops in a single undoable transaction (with optional dryRun). Returns all blocking newErrors + warningSummary + up to 10 warning samples. Supported ops & key fields: instantiate({module,name?,params?}), delete_instance({name}), rename_instance({name,newName}), set_params({name,params}), set_port_meta({target:"inst.port",kind?:"clk"|"rst"|"normal",activeLow?:bool}), connect({src,dst,srcSlice?,dstSlice?,invert?,netName?}), connect_pattern({srcInst,dstInst,srcPattern,dstTemplate,srcSlice?,dstSlice?,invert?}), connect_bus({src:"i.g",dst:"i.g",includeMedium?}), auto_connect({instances?,categories?,minScore?}), disconnect({src,dst}), tie({target,value}), tie_ports({pattern,value,instances?}), set_const_slices({target,slices}), set_dst_fill({target,fill:"0"|"1"}), expose_top({target,topName}), add_custom_protocol({definition}), group_op({instance,action:"auto_group"|"set_role"|"create"|"rename"|"add_ports"|"remove_ports"|"delete"|"split_slots"|"merge_slots",targetKind?:"port"|"clk"|"rst",group?,newName?,protocol?,role?,ports?,slotCount?,order?}), tie_group({target,value}), promote_group_to_top({target,prefix?}), clear_group_conns({target}), expand_interface({mode:"single"|"dual",target?,src?,dst?,name?}), expand_struct({target,name?}), create_user_module({name,ports,content?}), wrap({name,instanceName?,instances,params?,portRenames?}), edit_wrapper({name,newName?,newInstanceName?,collapsed?,params?,portRenames?}), unpack_wrap({name}), set_top_config({topName?,topParams?,defines?,unconnInput?:"empty"|"tie"|"block",exportPortOrder?:"decl"|"group"}), layout({direction?,density?,scope?}).',
    inputSchema: {
      type: 'object',
      properties: {
        ops: {
          type: 'array',
          items: { type: 'object' },
          description: 'Ordered list of declarative ops (each with "op" field)',
        },
        dryRun: { type: 'boolean', description: 'Simulate ops and return error delta without mutating canvas or undo stack' },
      },
      required: ['ops'],
      additionalProperties: false,
    },
  },
  {
    name: 'mica_lint',
    description: 'Run full MICA RTL/connectivity validation and return structured blocking errors, warningSummary, and warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        severity: { type: 'string', enum: ['all', 'blocking'], description: 'Filter output: "all" (default) or "blocking" only' },
        limit: { type: 'number', description: 'Max number of blocking/warning items to return' },
        offset: { type: 'number', description: 'Number of leading error/warning items to skip for pagination (default 0)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'mica_export',
    description: 'Export generated SystemVerilog (.sv) and .mica.json (or .zip) artifacts from MICA directly to a local directory.',
    inputSchema: {
      type: 'object',
      properties: {
        outDir: { type: 'string', description: 'Optional target output directory on local disk; omit to return generated SV inline' },
        format: { type: 'string', enum: ['zip', 'sv', 'split'], description: 'Export format: split (per-module .sv + .mica.json, default), sv (single .sv + .mica.json), or zip (.zip bundle)' },
        topName: { type: 'string', description: 'Optional top module name override for exported artifacts' },
        extras: {
          type: 'array',
          items: { type: 'string', enum: ['filelist', 'connectivity', 'manifest'] },
          description: 'Optional extra downstream artifacts: filelist (<top>.f), connectivity (<top>_connectivity.md/.csv), manifest (connectivity_manifest.json)',
        },
        force: { type: 'boolean', description: 'Bypass unconnInput="block" export gate when true' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'mica_workspace',
    description: 'Manage MICA workspace lifecycle: reset canvas (optionally clearing loaded RTL files), load a saved .mica.json workspace from local disk, or save the current workspace to disk.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['reset', 'load', 'save'], description: 'Workspace action: reset, load, or save' },
        clearFiles: { type: 'boolean', description: 'For action="reset": also clear loaded RTL files and path mappings (default: false)' },
        path: { type: 'string', description: 'For action="load" or "save": local file path to .json / .mica.json (restricted to --root)' },
        includeSourceFiles: { type: 'boolean', description: 'For action="save": include RTL source text in saved workspace (default: true)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
];

async function executeTool(name, args = {}) {
  if (name === 'mica_status') {
    if (flagBrowserBridge && !activeSse) {
      return {
        ok: true,
        connected: false,
        engine: 'browser',
        url: bridgeUrl,
        readOnly: false,
        moduleCount: 0,
        instanceCount: 0,
        connectionCount: 0,
        errorCount: 0,
      };
    }
    const st = await callEngine('status', {});
    return { ...st, connected: true, engine: flagBrowserBridge ? 'browser' : 'node-kernel', ...(bridgeUrl ? { url: bridgeUrl } : {}) };
  }

  if (name === 'mica_load_files') {
    const rawPaths = Array.isArray(args.paths) ? [...args.paths] : [];
    if (args.filelist) rawPaths.unshift(args.filelist);
    if (rawPaths.length === 0) return { ok: false, error: 'Provide non-empty paths[] or filelist' };
    const resolvedList = [];
    const flDefines = [];
    const flIncDirs = [];
    const missingEnvAll = [];
    const envMap = {
      ...process.env,
      ...fileEnv,
      ...cliEnv,
      ...(args.env && typeof args.env === 'object' ? args.env : {}),
    };
    for (const rawP of rawPaths) {
      const expP = expandEnvVars(rawP, envMap, '<args>', 0, missingEnvAll);
      if (expP.hadMissing) continue;
      const p = expP.text;
      const abs = await resolveSafeFilePath(p, { forWrite: false });
      const ext = path.extname(abs).toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) {
        return { ok: false, error: `Unsupported file extension "${ext}" for "${p}"` };
      }
      if (ext === '.f') {
        const parsed = await parseFilelistRecursive(abs, { envMap });
        for (const me of parsed.missingEnv) missingEnvAll.push(me);
        for (const fAbs of parsed.files) if (!resolvedList.includes(fAbs)) resolvedList.push(fAbs);
        for (const d of parsed.incDirs) { flIncDirs.push(d); loadedIncDirs.add(d); }
        for (const def of parsed.defines) flDefines.push(def);
      } else {
        if (!resolvedList.includes(abs)) resolvedList.push(abs);
      }
    }
    if (missingEnvAll.length > 0) {
      return {
        ok: false,
        error: 'Unresolved environment variables in filelist',
        missingEnvVars: [...new Set(missingEnvAll.map(x => x.var))],
        locations: missingEnvAll,
      };
    }
    // Resolve `include files from +incdir+ and sibling directories
    const extraIncFiles = await resolveMissingIncludesFromDisk(resolvedList, [...loadedIncDirs]);
    for (const ef of extraIncFiles) if (!resolvedList.includes(ef)) resolvedList.unshift(ef);
    if (resolvedList.length === 0) return { ok: false, error: 'No RTL files found in paths / filelist' };
    // Apply deduplicated +define+ flags from .f before parsing RTL files (without pushing extra Undo records)
    if (flDefines.length > 0) {
      if (!flagBrowserBridge) {
        const kernel = await ensureNodeKernel();
        const cur = await callEngine('inspect', { summaryOnly: true });
        const existingDefs = String(cur?.defines || '').trim();
        const merged = mergeDefinesByKey(existingDefs, flDefines);
        if (merged !== existingDefs) {
          kernel.setDefinesSilent(merged);
        }
      } else {
        const cur = await callEngine('inspect', { summaryOnly: true });
        const existingDefs = String(cur?.defines || '').trim();
        const merged = mergeDefinesByKey(existingDefs, flDefines);
        if (merged !== existingDefs) {
          await callEngine('setDefines', { defines: merged });
        }
      }
    }
    // Disambiguate colliding basenames across both current batch and previously loaded files
    const batchBaseCounts = new Map();
    for (const abs of resolvedList) {
      const b = path.basename(abs);
      batchBaseCounts.set(b, (batchBaseCounts.get(b) || 0) + 1);
    }
    const files = [];
    for (const abs of resolvedList) {
      let displayName = loadedPathMap.get(abs);
      if (!displayName) {
        const parts = abs.split(path.sep).filter(Boolean);
        let k = 1;
        while (k <= parts.length) {
          const cand = parts.slice(-k).join('/');
          const existingAbs = loadedDisplayToAbs.get(cand);
          const batchConflict = k === 1 && (batchBaseCounts.get(cand) || 0) > 1;
          const batchSuffixConflict = k > 1 && resolvedList.some(o => o !== abs && o.split(path.sep).filter(Boolean).slice(-k).join('/') === cand);
          if ((!existingAbs || existingAbs === abs) && !batchConflict && !batchSuffixConflict) {
            displayName = cand;
            break;
          }
          k++;
        }
        if (!displayName) displayName = abs;
        loadedPathMap.set(abs, displayName);
        loadedDisplayToAbs.set(displayName, abs);
      }
      const content = await fs.readFile(abs, 'utf8');
      files.push({ name: displayName, content });
    }
    const res = await callEngine('loadFiles', {
      files,
      autoRebind: !!args.autoRebind,
      topOnly: !!args.topOnly,
      headerOnly: !!args.headerOnly,
    });
    if (res?.ok && (flIncDirs.length > 0 || flDefines.length > 0)) {
      res.filelistMeta = { incDirs: [...new Set(flIncDirs)], defines: flDefines, extraIncludesLoaded: extraIncFiles.length };
    }
    return res;
  }

  if (name === 'mica_inspect') {
    return await callEngine('inspect', {
      summaryOnly: !!args.summaryOnly,
      limit: args.limit,
      offset: args.offset,
    });
  }

  if (name === 'mica_get_instance') {
    return await callEngine('getInstance', {
      names: args.names,
      unconnectedOnly: !!args.unconnectedOnly,
      portFilter: args.portFilter || '',
      summaryOnly: !!args.summaryOnly,
      limit: args.limit,
      offset: args.offset,
    });
  }

  if (name === 'mica_match_preview') {
    return await callEngine('matchPreview', {
      instances: args.instances,
      groupPair: args.groupPair,
      categories: args.categories,
      minScore: args.minScore,
    });
  }

  if (name === 'mica_apply') {
    return await callEngine('apply', {
      ops: args.ops,
      dryRun: !!args.dryRun,
    });
  }

  if (name === 'mica_lint') {
    return await callEngine('getErrors', {
      severity: args.severity || 'all',
      limit: args.limit,
      offset: args.offset,
    });
  }

  if (name === 'mica_export') {
    const format = args.format || 'split';
    const extras = Array.isArray(args.extras) ? args.extras : [];
    const outDir = args.outDir ? await resolveSafeFilePath(args.outDir, { forWrite: true }) : null;
    // [v3.7 4.1] MCP filelist strictly emits absolute paths
    const absPathMap = {};
    if (extras.includes('filelist')) {
      for (const [disp, abs] of loadedDisplayToAbs.entries()) {
        absPathMap[disp] = abs;
      }
    }
    const art = await callEngine('exportArtifacts', {
      format,
      topName: args.topName,
      extras,
      force: !!args.force,
      pathMap: absPathMap,
      absOnly: loadedDisplayToAbs.size > 0,
      incDirs: [...loadedIncDirs],
      onlyInstantiated: true,
    });
    if (!art?.ok) return art || { ok: false, error: 'Export failed' };
    if (!outDir) {
      return {
        ok: true,
        topName: art.topName,
        topPortCount: art.topPortCount || 0,
        format,
        sv: art.sv || '',
        files: art.files || undefined,
        ...(art.filelist !== undefined ? { filelist: art.filelist } : {}),
        ...(art.connectivityMd !== undefined ? { connectivityMd: art.connectivityMd, connectivityCsv: art.connectivityCsv } : {}),
        ...(art.manifest !== undefined ? { manifest: art.manifest } : {}),
      };
    }
    await fs.mkdir(outDir, { recursive: true });
    const written = [];
    const writtenSvAbs = [];
    const safeTop = String(art.topName || 'soc_top').replace(/[^a-zA-Z0-9_.-]/g, '_');

    if (format === 'zip') {
      if (!art.zipBase64) return { ok: false, error: 'ZIP payload unavailable (fflate not loaded)' };
      const zp = path.join(outDir, `${safeTop}.zip`);
      await fs.writeFile(zp, Buffer.from(art.zipBase64, 'base64'));
      written.push(zp);
    } else if (format === 'sv') {
      const svp = path.join(outDir, `${safeTop}.sv`);
      await fs.writeFile(svp, art.sv || '', 'utf8');
      written.push(svp);
      writtenSvAbs.push(svp);
      if (art.micaJson) {
        const jp = path.join(outDir, `${safeTop}.mica.json`);
        await fs.writeFile(jp, JSON.stringify(art.micaJson, null, 2), 'utf8');
        written.push(jp);
      }
    } else {
      // 'split': per-module .sv files + .mica.json
      const fileEntries = Object.entries(art.files || {});
      if (fileEntries.length > 0) {
        for (const [fn, content] of fileEntries) {
          const safeFn = path.basename(fn);
          const fp = path.join(outDir, safeFn);
          await fs.writeFile(fp, content, 'utf8');
          written.push(fp);
          writtenSvAbs.push(fp);
        }
      } else {
        const svp = path.join(outDir, `${safeTop}.sv`);
        await fs.writeFile(svp, art.sv || '', 'utf8');
        written.push(svp);
        writtenSvAbs.push(svp);
      }
      if (art.micaJson) {
        const jp = path.join(outDir, `${safeTop}.mica.json`);
        await fs.writeFile(jp, JSON.stringify(art.micaJson, null, 2), 'utf8');
        written.push(jp);
      }
    }
    if (art.filelist !== undefined) {
      // Ensure generated SV entries in .f use real written paths on disk (no phantom paths for zip); keep relative source RTL when loaded from workspace
      const flLines = art.filelist.split(/\r?\n/).filter(l => l.trim().length > 0);
      const genRelSet = new Set([...Object.keys(art.files || {}), `${safeTop}.sv`]);
      const headerAndSrc = loadedDisplayToAbs.size > 0
        ? flLines.filter(l => l.startsWith('//') || l.startsWith('+incdir+') || path.isAbsolute(l))
        : flLines.filter(l => !genRelSet.has(l));
      const zipNote = format === 'zip' ? [`// Generated SV bundled in: ${path.join(outDir, `${safeTop}.zip`)}`] : [];
      const finalFl = [...headerAndSrc, ...zipNote, ...writtenSvAbs].join('\n') + '\n';
      const fp = path.join(outDir, `${safeTop}.f`);
      await fs.writeFile(fp, finalFl, 'utf8');
      written.push(fp);
    }
    if (art.connectivityMd !== undefined) {
      const mp = path.join(outDir, `${safeTop}_connectivity.md`);
      await fs.writeFile(mp, art.connectivityMd, 'utf8');
      written.push(mp);
    }
    if (art.connectivityCsv !== undefined) {
      const cp = path.join(outDir, `${safeTop}_connectivity.csv`);
      await fs.writeFile(cp, art.connectivityCsv, 'utf8');
      written.push(cp);
    }
    if (art.manifest !== undefined) {
      const mfp = path.join(outDir, 'connectivity_manifest.json');
      await fs.writeFile(mfp, JSON.stringify(art.manifest, null, 2), 'utf8');
      written.push(mfp);
    }
    return {
      ok: true,
      topName: art.topName,
      topPortCount: art.topPortCount || 0,
      format,
      writtenFiles: written,
    };
  }

  if (name === 'mica_workspace') {
    const action = String(args.action || '').trim().toLowerCase();
    if (action === 'reset') {
      const res = await callEngine('workspace', { action: 'reset', clearFiles: !!args.clearFiles });
      if (res?.ok && args.clearFiles) {
        loadedPathMap.clear();
        loadedDisplayToAbs.clear();
        loadedIncDirs.clear();
      }
      return res;
    }
    if (action === 'load') {
      const abs = await resolveSafeFilePath(args.path, { forWrite: false });
      const raw = await fs.readFile(abs, 'utf8');
      const data = JSON.parse(raw);
      // [micas #2] Recover external RTL sourceFiles & disk path mappings from lightweight sourceFileRefs
      const restoredMap = new Map();
      const missingSourceFileRefs = [];
      if (Array.isArray(data.sourceFileRefs) && data.sourceFileRefs.length > 0) {
        if (!data.sourceFiles || typeof data.sourceFiles !== 'object') data.sourceFiles = {};
        for (const ref of data.sourceFileRefs) {
          const dispName = typeof ref === 'string' ? ref : String(ref?.name || '').trim();
          const refPath = typeof ref === 'string' ? ref : String(ref?.path || ref?.name || '').trim();
          if (!dispName || !refPath) continue;
          try {
            const safeAbs = await resolveSafeFilePath(refPath, { forWrite: false });
            restoredMap.set(dispName, safeAbs);
            if (!Object.prototype.hasOwnProperty.call(data.sourceFiles, dispName) || !data.sourceFiles[dispName]) {
              data.sourceFiles[dispName] = await fs.readFile(safeAbs, 'utf8');
            }
          } catch (_) {
            if (!Object.prototype.hasOwnProperty.call(data.sourceFiles, dispName) || !data.sourceFiles[dispName]) {
              missingSourceFileRefs.push(refPath);
            }
          }
        }
      }
      const res = await callEngine('workspace', { action: 'load', data });
      if (res?.ok) {
        loadedPathMap.clear();
        loadedDisplayToAbs.clear();
        loadedIncDirs.clear();
        for (const [disp, absP] of restoredMap.entries()) {
          loadedDisplayToAbs.set(disp, absP);
          loadedPathMap.set(absP, disp);
        }
        if (missingSourceFileRefs.length > 0) res.missingSourceFileRefs = missingSourceFileRefs;
      }
      return res;
    }
    if (action === 'save') {
      const abs = await resolveSafeFilePath(args.path, { forWrite: true });
      const includeSrc = args.includeSourceFiles !== false;
      const res = await callEngine('workspace', { action: 'save', includeSourceFiles: includeSrc });
      if (!res?.ok) return res || { ok: false, error: 'Workspace save failed' };
      if (!includeSrc && res.data && loadedDisplayToAbs.size > 0) {
        const rawRefs = Array.isArray(res.data.sourceFileRefs) && res.data.sourceFileRefs.length > 0
          ? res.data.sourceFileRefs
          : [...loadedDisplayToAbs.keys()];
        res.data.sourceFileRefs = rawRefs.map(r => {
          const disp = typeof r === 'string' ? r : String(r?.name || '');
          const absP = loadedDisplayToAbs.get(disp);
          if (!absP) return typeof r === 'string' ? { name: disp, path: disp } : r;
          const savedPath = (workspaceRoot && isPathInsideDir(absP, workspaceRoot))
            ? path.relative(workspaceRoot, absP)
            : absP;
          return { name: disp, path: savedPath };
        });
      }
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, JSON.stringify(res.data, null, 2), 'utf8');
      return { ok: true, action: 'save', path: abs };
    }
    return { ok: false, error: `Unknown workspace action: ${action}` };
  }

  return { ok: false, error: `Unknown tool: ${name}` };
}

function sendJsonRpc(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleJsonRpcMessage(req) {
  if (!req || typeof req !== 'object') return;
  const hasId = Object.prototype.hasOwnProperty.call(req, 'id') && req.id !== undefined;
  const method = req.method;

  if (method === 'initialize') {
    if (hasId) {
      sendJsonRpc({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: req.params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'mica-mcp', version: '3.7.0' },
        },
      });
    }
    return;
  }

  if (method === 'notifications/initialized' || String(method || '').startsWith('notifications/')) {
    return;
  }

  if (method === 'ping') {
    if (hasId) sendJsonRpc({ jsonrpc: '2.0', id: req.id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    if (hasId) sendJsonRpc({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    try {
      const tName = req.params?.name;
      const tArgs = req.params?.arguments || {};
      const result = await executeTool(tName, tArgs);
      if (hasId) {
        sendJsonRpc({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: result && result.ok === false,
          },
        });
      }
    } catch (err) {
      if (hasId) {
        sendJsonRpc({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err.message || String(err) }, null, 2) }],
            isError: true,
          },
        });
      }
    }
    return;
  }

  if (hasId) {
    sendJsonRpc({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

function openDefaultBrowser(url) {
  try {
    if (browserCmd) {
      const parts = browserCmd.trim().split(/\s+/);
      spawn(parts[0], [...parts.slice(1), url], { detached: true, stdio: 'ignore' }).unref();
      return;
    }
    if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      // [v3.7 4.2] Linux NFS + VNC compatible: prefer Firefox with /tmp profile & software GL to avoid NFS locks
      let hasFirefox = false;
      try { execFileSync('which', ['firefox'], { stdio: 'ignore' }); hasFirefox = true; } catch (_) {}
      if (hasFirefox) {
        const tmpProf = path.join(os.tmpdir(), `mica-ff-profile-${process.pid}`);
        fsSync.mkdirSync(tmpProf, { recursive: true });
        if (!tempProfileDirs.includes(tmpProf)) tempProfileDirs.push(tmpProf);
        const env = {
          ...process.env,
          LIBGL_ALWAYS_SOFTWARE: '1',
          MOZ_DISABLE_CONTENT_SANDBOX: '1',
          MOZ_ENABLE_WAYLAND: '0',
          MOZ_WEBRENDER: '0',
        };
        spawn('firefox', ['--no-remote', '--profile', tmpProf, url], { detached: true, stdio: 'ignore', env }).unref();
      } else {
        spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      }
    }
  } catch (err) {
    process.stderr.write(`[mica-mcp] Failed to auto-open browser: ${err.message}\n`);
  }
}

async function launchHeadless(url) {
  let pw;
  try {
    pw = await import('@playwright/test');
  } catch (_) {
    pw = await import('playwright');
  }
  headlessBrowser = await pw.chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  headlessBrowser.on('disconnected', () => { headlessBrowser = null; });
  const ctx = await headlessBrowser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const connected = await waitForBrowser(15000);
  if (!connected) {
    throw new Error('Headless browser failed to establish SSE connection to MICA bridge');
  }
}

async function shutdown() {
  if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
  for (const [, entry] of pendingRpcs.entries()) {
    clearTimeout(entry.timer);
    entry.reject(new Error('MCP server shutting down'));
  }
  pendingRpcs.clear();
  if (activeSse) { try { activeSse.end(); } catch (_) {} activeSse = null; }
  if (headlessBrowser) {
    try { await headlessBrowser.close(); } catch (_) {}
    headlessBrowser = null;
  }
  if (serverListening) {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(() => resolve()));
    serverListening = false;
  }
  for (const dir of tempProfileDirs.splice(0)) {
    try { await fs.rm(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function main() {
  if (flagBrowserBridge) {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(cliPort, '127.0.0.1', () => {
        server.off('error', reject);
        serverListening = true;
        resolve();
      });
    });
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : cliPort;
    bridgeUrl = `http://127.0.0.1:${actualPort}/?mcp_token=${TOKEN}`;
    process.stderr.write(`[mica-mcp] Browser bridge listening: ${bridgeUrl}\n`);
  } else {
    await ensureNodeKernel();
    process.stderr.write('[mica-mcp] Pure Node.js headless kernel ready (zero browser dependency).\n');
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain = Promise.resolve();
  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      sendJsonRpc({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `Parse error: ${err.message}` },
      });
      return;
    }
    chain = chain.then(() => handleJsonRpcMessage(parsed)).catch(err => {
      process.stderr.write(`[mica-mcp] Unhandled RPC error: ${err.stack || err.message}\n`);
    });
  });

  rl.on('close', () => {
    chain.finally(() => shutdown().finally(() => process.exit(0)));
  });

  if (flagPlaywrightHeadless) {
    launchHeadless(bridgeUrl)
      .then(() => process.stderr.write('[mica-mcp] Headless browser connected.\n'))
      .catch(err => {
        headlessError = err;
        notifyConnected();
        process.stderr.write(`[mica-mcp] Headless launch error: ${err.message}\n`);
      });
  } else if (flagOpen) {
    openDefaultBrowser(bridgeUrl);
  }

  process.on('SIGINT', () => { shutdown().finally(() => process.exit(0)); });
  process.on('SIGTERM', () => { shutdown().finally(() => process.exit(0)); });
}

main().catch(err => {
  process.stderr.write(`[mica-mcp] Fatal startup error: ${err.stack || err.message}\n`);
  shutdown().finally(() => process.exit(1));
});
