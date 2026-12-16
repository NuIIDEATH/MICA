#!/usr/bin/env node
// MICA v3.7.2 Zero-Dependency Companion MCP Server (Pure Node.js Headless Kernel + optional --open Browser HTTP/SSE Bridge)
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

const _safeRealpathSync = d => {
  if (!d) return '';
  try { return fsSync.realpathSync(d); } catch (_) { return d; }
};
const realWorkspaceRoot = _safeRealpathSync(workspaceRoot);
const realRoRoots = roRoots.map(_safeRealpathSync);

function isPathInsideDir(resolved, dir) {
  if (!dir) return false;
  const withSep = dir.endsWith(path.sep) ? dir : dir + path.sep;
  return resolved === dir || resolved.startsWith(withSep);
}

async function _resolveRealPathForWrite(resolved, depth = 0) {
  if (depth > 16) throw new Error(`Symlink loop detected while resolving "${resolved}"`);
  let cur = resolved;
  const tail = [];
  while (true) {
    try {
      const realAnc = await fs.realpath(cur);
      return tail.length ? path.join(realAnc, ...tail.reverse()) : realAnc;
    } catch (_) {
      try {
        const lst = await fs.lstat(cur);
        if (lst.isSymbolicLink()) {
          const linkTarget = await fs.readlink(cur);
          const nextAbs = path.resolve(path.dirname(cur), linkTarget);
          const nextFull = tail.length ? path.join(nextAbs, ...tail.reverse()) : nextAbs;
          return await _resolveRealPathForWrite(nextFull, depth + 1);
        }
      } catch (_) {}
      const parent = path.dirname(cur);
      if (parent === cur) return resolved;
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

async function resolveSafeFilePath(inputPath, { forWrite = false } = {}) {
  const raw = String(inputPath || '').trim();
  if (!raw) throw new Error('File path cannot be empty');
  const resolved = path.resolve(workspaceRoot || process.cwd(), raw);
  if (!forWrite) {
    const st = await fs.stat(resolved);
    if (!st.isFile()) throw new Error(`Not a regular file: "${raw}"`);
    const real = await fs.realpath(resolved);
    if (workspaceRoot) {
      const allowedRead = isPathInsideDir(real, realWorkspaceRoot) || realRoRoots.some(r => isPathInsideDir(real, r));
      if (!allowedRead) {
        throw new Error(`Path "${raw}" escapes allowed --root${roRoots.length ? ' / --ro-root' : ''} directory`);
      }
    }
    return resolved;
  }
  if (workspaceRoot) {
    const realWrite = await _resolveRealPathForWrite(resolved);
    if (!isPathInsideDir(realWrite, realWorkspaceRoot)) {
      throw new Error(`Path "${raw}" escapes allowed --root directory`);
    }
  }
  return resolved;
}

async function resolveSafeDirPath(inputPath) {
  const raw = String(inputPath || '').trim();
  if (!raw) throw new Error('Directory path cannot be empty');
  const resolved = path.resolve(workspaceRoot || process.cwd(), raw);
  const st = await fs.stat(resolved);
  if (!st.isDirectory()) throw new Error(`Not a directory: "${raw}"`);
  const real = await fs.realpath(resolved);
  if (workspaceRoot) {
    const allowedRead = isPathInsideDir(real, realWorkspaceRoot) || realRoRoots.some(r => isPathInsideDir(real, r));
    if (!allowedRead) {
      throw new Error(`Directory "${raw}" escapes allowed --root${roRoots.length ? ' / --ro-root' : ''} directory`);
    }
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
  const acc = opts.acc || { files: [], incDirs: [], defines: [], missingEnv: [], skippedLibFlags: [], skippedIncDirs: [] };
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
  const _resolveFlFile = async (cand, rawTok, lineNo) => {
    try {
      return await resolveSafeFilePath(cand, { forWrite: false });
    } catch (err) {
      throw new Error(`Failed to resolve "${rawTok}" at ${flAbsPath}:${lineNo}: ${err.message}`);
    }
  };
  // Strip /* ... */ block comments preserving newlines for accurate line numbers
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
  const tokens = [];
  const rawLines = stripped.split(/\r?\n/);
  const _stripFlLineComment = s => {
    let inQ = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQ) {
        if (ch === '\\' && inQ === '"') { i++; continue; }
        if (ch === inQ) inQ = null;
        continue;
      }
      if (ch === '"' || ch === "'") { inQ = ch; continue; }
      const atBoundary = i === 0 || /\s/.test(s[i - 1]);
      if (atBoundary && (ch === '#' || (ch === '/' && s[i + 1] === '/'))) {
        return s.slice(0, i);
      }
    }
    return s;
  };
  for (let li = 0; li < rawLines.length; li++) {
    const line = _stripFlLineComment(rawLines[li]).trim();
    if (!line) continue;
    const re = /"([^"]+)"|'([^']+)'|(\S+)/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const exp = expandEnvVars(m[1] || m[2] || m[3], envMap, flAbsPath, li + 1, acc.missingEnv);
      tokens.push({ ...exp, lineNo: li + 1 });
    }
  }
  for (let i = 0; i < tokens.length; i++) {
    const { text: tok, hadMissing, lineNo } = tokens[i];
    if ((tok === '-f' || tok === '-F') && i + 1 < tokens.length) {
      const nextTok = tokens[++i];
      if (nextTok.hadMissing) continue;
      const isFUpper = tok === '-F';
      const subCand = path.isAbsolute(nextTok.text)
        ? nextTok.text
        : (isFUpper ? path.resolve(baseDir, nextTok.text) : resolveRel(nextTok.text));
      const subAbs = await _resolveFlFile(subCand, nextTok.text, nextTok.lineNo);
      await parseFilelistRecursive(subAbs, { visited, acc, envMap, relativeToFile: isFUpper });
      continue;
    }
    if (hadMissing) continue;
    if (tok.startsWith('+incdir+')) {
      for (const dirPart of tok.slice('+incdir+'.length).split('+').filter(Boolean)) {
        const dAbs = resolveRel(dirPart);
        const realD = _safeRealpathSync(dAbs);
        if (workspaceRoot && !isPathInsideDir(realD, realWorkspaceRoot) && !realRoRoots.some(r => isPathInsideDir(realD, r))) {
          acc.skippedIncDirs.push(`${dirPart} (${path.basename(flAbsPath)}:${lineNo})`);
          continue;
        }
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
    if ((tok === '-incdir' || tok === '-I') && i + 1 < tokens.length) {
      const nextTok = tokens[++i];
      if (!nextTok.hadMissing) {
        const dAbs = resolveRel(nextTok.text);
        const realD = _safeRealpathSync(dAbs);
        if (!workspaceRoot || isPathInsideDir(realD, realWorkspaceRoot) || realRoRoots.some(r => isPathInsideDir(realD, r))) {
          acc.incDirs.push(dAbs);
        } else {
          acc.skippedIncDirs.push(`${nextTok.text} (${path.basename(flAbsPath)}:${lineNo})`);
        }
      }
      continue;
    }
    if (tok.startsWith('-I') && tok.length > 2) {
      const dAbs = resolveRel(tok.slice(2));
      const realD = _safeRealpathSync(dAbs);
      if (!workspaceRoot || isPathInsideDir(realD, realWorkspaceRoot) || realRoRoots.some(r => isPathInsideDir(realD, r))) {
        acc.incDirs.push(dAbs);
      } else {
        acc.skippedIncDirs.push(`${tok.slice(2)} (${path.basename(flAbsPath)}:${lineNo})`);
      }
      continue;
    }
    if (tok === '-D' && i + 1 < tokens.length) {
      const nextTok = tokens[++i];
      if (!nextTok.hadMissing && nextTok.text) acc.defines.push(nextTok.text);
      continue;
    }
    if (tok.startsWith('-D') && tok.length > 2) {
      acc.defines.push(tok.slice(2));
      continue;
    }
    if (tok === '-v' || tok === '-y') {
      const argTok = i + 1 < tokens.length ? tokens[++i].text : '';
      acc.skippedLibFlags.push(`${tok} ${argTok} (${path.basename(flAbsPath)}:${lineNo})`.trim());
      continue;
    }
    if (tok.startsWith('-') || tok.startsWith('+')) continue; // ignore simulator switches
    const candPath = resolveRel(tok);
    const ext = path.extname(candPath).toLowerCase();
    if (ext === '.f') {
      const subAbs = await _resolveFlFile(candPath, tok, lineNo);
      await parseFilelistRecursive(subAbs, { visited, acc, envMap, relativeToFile });
    } else if (RTL_EXTS.has(ext)) {
      const abs = await _resolveFlFile(candPath, tok, lineNo);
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
  const _incBaseDir = (absFile, normInc) => {
    const normAbs = absFile.replace(/\\/g, '/');
    if (normInc.includes('/') && normAbs.endsWith('/' + normInc)) {
      const base = normAbs.slice(0, normAbs.length - normInc.length).replace(/\/+$/, '');
      return path.resolve(base || '/');
    }
    return path.dirname(absFile);
  };
  while (queue.length) {
    const abs = queue.shift();
    if (/\.json$/i.test(abs)) continue;
    let txt = '';
    try { txt = await fs.readFile(abs, 'utf8'); } catch (_) { continue; }
    txt = txt.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
    const searchDirs = [path.dirname(abs), ...incDirs, ...loadedIncDirs];
    let m;
    while ((m = incRe.exec(txt)) !== null) {
      const inc = m[1].trim().replace(/\\/g, '/');
      if (!inc) continue;
      let resolvedHit = false;
      for (const dir of searchDirs) {
        const cand = path.resolve(dir, inc);
        if (existing.has(cand)) {
          loadedIncDirs.add(_incBaseDir(cand, inc));
          resolvedHit = true;
          break;
        }
        try {
          const safe = await resolveSafeFilePath(cand, { forWrite: false });
          if (RTL_EXTS.has(path.extname(safe).toLowerCase())) {
            existing.add(safe);
            extra.push(safe);
            queue.push(safe);
            loadedIncDirs.add(_incBaseDir(safe, inc));
            resolvedHit = true;
            break;
          }
        } catch (_) {}
      }
      if (!resolvedHit) {
        const incBase = inc.split('/').pop();
        let suffixHit = null, baseHit = null;
        const knownFiles = new Set([...existing, ...loadedPathMap.keys()]);
        for (const exAbs of knownFiles) {
          const nEx = exAbs.replace(/\\/g, '/');
          if (nEx.endsWith('/' + inc)) { suffixHit = exAbs; break; }
          if (!baseHit && path.basename(exAbs) === incBase) baseHit = exAbs;
        }
        const hitAbs = suffixHit || baseHit;
        if (hitAbs) loadedIncDirs.add(_incBaseDir(hitAbs, inc));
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
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch (_) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bad Request');
      return;
    }

    // 1. SSE command stream
    if (req.method === 'GET' && pathname === '/events') {
      if (!verifyToken(url.searchParams.get('token'))) {
        res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
        return;
      }
      if (activeSse) {
        try { activeSse.write('event: superseded\ndata: {}\n\n'); activeSse.end(); } catch (_) {}
        for (const [id, entry] of pendingRpcs.entries()) {
          clearTimeout(entry.timer);
          pendingRpcs.delete(id);
          entry.reject(new Error('Browser SSE connection superseded before replying'));
        }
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
    description: 'Read local RTL (.v/.sv/.vh/.svh/.h), Wrap (.mica.json), or native .f filelist (-f/+incdir+/+define+/$ENV) from disk and load into MICA. Returns only modules from loaded files with cross-file isTop detection.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Local file paths to load (.v, .sv, .vh, .svh, .h, .mica.json, or .f filelist)' },
        filelist: { type: 'string', description: 'Optional path to a .f filelist (recursively parses -f/-F, +incdir+, +define+, $ENV/${ENV:-default}/$(ENV))' },
        env: { type: 'object', additionalProperties: { type: 'string' }, description: 'Optional environment variable overrides for .f filelist expansion (highest priority over --env / --env-file / process.env)' },
        autoRebind: { type: 'boolean', description: 'When reloading an existing module with renamed ports, automatically migrate high-confidence (>=70) port renames' },
        topOnly: { type: 'boolean', description: 'Filter returned modules list to cross-file top-level modules only (isTop: true)' },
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
        topOnly: { type: 'boolean', description: 'Return only cross-file top-level modules (via getModuleHierarchy)' },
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
        unconnectedOnly: { type: 'boolean', description: 'Return only unbound ports (excluding wired, tied, floated, exposed, and sliced ports)' },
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
    description: 'Read-only deterministic candidate recall & scoring via ConnectionMatcher (supports instances[] or groupPair, optional categories/minScore). Recommended workflow: (1) mica_load_files -> instantiate -> audit & adjust metadata/groups (set_port_meta/group_op, default syncPeers:true), (2) mica_match_preview(categories:["clkrst"]) -> auto_connect clkrst, (3) connect_bus / auto_connect protocol / connect_pattern, (4) tie/tie_ports/tie_group/wrap/layout, (5) mica_lint -> mica_export(filelistMode:"self"|"standalone").',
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
    description: 'Atomically execute declarative canvas ops in a single undoable transaction (with optional dryRun). Returns all blocking newErrors + warningSummary + up to 10 warning samples. Supported ops & key fields: instantiate({module,name?,params?}), delete_instance({name}), rename_instance({name,newName}), set_params({name,params}), set_port_meta({target:"inst.port",kind?:"clk"|"rst"|"normal",activeLow?:bool,syncPeers?:bool(default true)}), connect({src,dst,srcSlice?,dstSlice?,invert?,netName?}), edit_connection({src,dst,srcSlice?,dstSlice?,newSrcSlice?,newDstSlice?,invert?,netName?}), connect_pattern({srcInst,dstInst,srcPattern,dstTemplate,srcSlice?,dstSlice?,invert?}), connect_bus({src:"i.g",dst:"i.g",includeMedium?}), auto_connect({instances?,categories?,minScore?}), disconnect({src?,dst?,srcSlice?,dstSlice?,netName?}), tie({target,value}), tie_ports({pattern,value:"0"|"1"|"float"|"top"|"top:<sharedName>"|"",instances?}), set_const_slices({target,slices}), set_dst_fill({target,fill:"0"|"1"}), expose_top({target,topName}), add_custom_protocol({definition}), group_op({instance,action:"auto_group"|"set_role"|"create"|"rename"|"add_ports"|"remove_ports"|"delete"|"split_slots"|"merge_slots",targetKind?:"port"|"clk"|"rst",group?,newName?,protocol?,role?,ports?,slotCount?,order?,syncPeers?:bool(default true)}), tie_group({target,value}), promote_group_to_top({target,prefix?}), clear_group_conns({target}), expand_interface({mode:"single"|"dual",target?,src?,dst?,name?}), expand_struct({target,name?}), create_user_module({name,ports,content?,instanceName?,params?,imports?} — auto-instantiates u_<name>), edit_user_module({name,content?,addPorts?,removePorts?,updatePorts?,imports?,params?}), wrap({name,instanceName?,instances,params?,portRenames?}), edit_wrapper({name,newName?,newInstanceName?,collapsed?,params?,portRenames?}), delete_wrapper({name}), unpack_wrap({name}), set_top_config({topName?,topParams?,defines?,unconnInput?:"empty"|"tie"|"block",exportPortOrder?:"decl"|"group"}), layout({direction?,density?,scope?}).',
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
        filelistMode: {
          type: 'string',
          enum: ['self', 'standalone'],
          description: 'Filelist (.f) export mode: "self" (default — MICA-generated .sv only, relative paths, no upstream IP/+incdir+/+define+) or "standalone" (+define+, +incdir+, instantiated upstream RTL + generated .sv)',
        },
        force: { type: 'boolean', description: 'Bypass all blocking lint errors during export when true' },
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
    const prevIncDirs = new Set(loadedIncDirs);
    const _restoreIncDirs = () => {
      loadedIncDirs.clear();
      for (const d of prevIncDirs) loadedIncDirs.add(d);
    };
    try {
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
    const flWarnings = [];
    for (const rawP of rawPaths) {
      const expP = expandEnvVars(rawP, envMap, '<args>', 0, missingEnvAll);
      if (expP.hadMissing) continue;
      const p = expP.text;
      const abs = await resolveSafeFilePath(p, { forWrite: false });
      const ext = path.extname(abs).toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) {
        _restoreIncDirs();
        return { ok: false, error: `Unsupported file extension "${ext}" for "${p}"` };
      }
      if (ext === '.f') {
        const parsed = await parseFilelistRecursive(abs, { envMap });
        for (const me of parsed.missingEnv) missingEnvAll.push(me);
        for (const fAbs of parsed.files) if (!resolvedList.includes(fAbs)) resolvedList.push(fAbs);
        for (const d of parsed.incDirs) { flIncDirs.push(d); loadedIncDirs.add(d); }
        for (const def of parsed.defines) flDefines.push(def);
        for (const sf of (parsed.skippedLibFlags || [])) flWarnings.push(`Skipped library flag: ${sf}`);
        for (const sd of (parsed.skippedIncDirs || [])) flWarnings.push(`Skipped out-of-root incdir: ${sd}`);
      } else {
        if (!resolvedList.includes(abs)) resolvedList.push(abs);
      }
    }
    if (missingEnvAll.length > 0) {
      _restoreIncDirs();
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
    if (resolvedList.length === 0) {
      _restoreIncDirs();
      return { ok: false, error: 'No RTL files found in paths / filelist' };
    }
    // Apply deduplicated +define+ flags from .f before parsing RTL files (with rollback on loadFiles failure)
    let definesChanged = false;
    let prevDefinesVal = '';
    let hadPriorRtlForDefs = false;
    const _applyDefines = async (val, useApply) => {
      if (useApply) {
        const r = await callEngine('apply', { ops: [{ op: 'set_top_config', defines: val }] });
        if (r && r.ok === false) throw new Error(r.error || 'Failed to apply +define+ flags');
      } else if (!flagBrowserBridge) {
        const kernel = await ensureNodeKernel();
        kernel.setDefinesSilent(val);
      } else {
        await callEngine('setDefines', { defines: val });
      }
    };
    if (flDefines.length > 0) {
      const cur = await callEngine('inspect', { summaryOnly: true });
      hadPriorRtlForDefs = loadedPathMap.size > 0 || (Array.isArray(cur?.modules) && cur.modules.length > 0);
      prevDefinesVal = String(cur?.defines || '').trim();
      const merged = mergeDefinesByKey(prevDefinesVal, flDefines);
      if (merged !== prevDefinesVal) {
        await _applyDefines(merged, hadPriorRtlForDefs);
        definesChanged = true;
      }
    }
    // Disambiguate colliding basenames across both current batch and previously loaded files
    const batchBaseCounts = new Map();
    for (const abs of resolvedList) {
      const b = path.basename(abs);
      batchBaseCounts.set(b, (batchBaseCounts.get(b) || 0) + 1);
    }
    const files = [];
    const newlyMapped = [];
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
        newlyMapped.push([abs, displayName]);
      }
      const content = await fs.readFile(abs, 'utf8');
      files.push({ name: displayName, content });
    }
    let res;
    try {
      res = await callEngine('loadFiles', {
        files,
        autoRebind: !!args.autoRebind,
        topOnly: !!args.topOnly,
        headerOnly: !!args.headerOnly,
      });
    } catch (err) {
      for (const [abs, disp] of newlyMapped) { loadedPathMap.delete(abs); loadedDisplayToAbs.delete(disp); }
      if (definesChanged) { try { await _applyDefines(prevDefinesVal, hadPriorRtlForDefs); } catch (_) {} }
      _restoreIncDirs();
      throw err;
    }
    if (!res?.ok) {
      for (const [abs, disp] of newlyMapped) { loadedPathMap.delete(abs); loadedDisplayToAbs.delete(disp); }
      if (definesChanged) { try { await _applyDefines(prevDefinesVal, hadPriorRtlForDefs); } catch (_) {} }
      _restoreIncDirs();
      return res;
    }
    if (flIncDirs.length > 0 || flDefines.length > 0 || flWarnings.length > 0) {
      res.filelistMeta = {
        incDirs: [...new Set(flIncDirs)],
        defines: flDefines,
        extraIncludesLoaded: extraIncFiles.length,
        ...(flWarnings.length > 0 ? { warnings: flWarnings } : {}),
      };
    }
    return res;
    } catch (err) {
      _restoreIncDirs();
      throw err;
    }
  }

  if (name === 'mica_inspect') {
    return await callEngine('inspect', {
      summaryOnly: !!args.summaryOnly,
      topOnly: !!args.topOnly,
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
    const filelistMode = String(args.filelistMode || 'self').trim().toLowerCase();
    const outDir = args.outDir ? await resolveSafeFilePath(args.outDir, { forWrite: true }) : null;
    // [v3.7 4.1 + v3.7.1 P1-3] standalone emits absolute paths; self emits relative generated .sv only
    const absPathMap = {};
    if (extras.includes('filelist') && filelistMode === 'standalone') {
      for (const [disp, abs] of loadedDisplayToAbs.entries()) {
        absPathMap[disp] = abs;
      }
    }
    const _relWorkspacePath = p => {
      if (!realWorkspaceRoot) return p;
      const realP = _safeRealpathSync(p);
      return isPathInsideDir(realP, realWorkspaceRoot) ? path.relative(realWorkspaceRoot, realP) : p;
    };
    const getDiskMetaForWorkspace = () => {
      const meta = {};
      if (loadedDisplayToAbs.size > 0) {
        const pathMapOut = {};
        for (const [disp, absP] of loadedDisplayToAbs.entries()) {
          pathMapOut[disp] = _relWorkspacePath(absP);
        }
        meta.sourceFilePaths = pathMapOut;
      }
      if (loadedIncDirs.size > 0) {
        meta.incDirs = [...loadedIncDirs].map(d => _relWorkspacePath(d));
      }
      return meta;
    };
    const diskMeta = getDiskMetaForWorkspace();
    const art = await callEngine('exportArtifacts', {
      format,
      topName: args.topName,
      extras,
      filelistMode,
      force: !!args.force,
      pathMap: absPathMap,
      absOnly: filelistMode === 'standalone' && loadedDisplayToAbs.size > 0,
      incDirs: filelistMode === 'standalone' ? [...loadedIncDirs] : [],
      onlyInstantiated: true,
      diskMeta,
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

    const attachDiskMetaToWorkspace = data => {
      if (!data || typeof data !== 'object') return data;
      if (loadedDisplayToAbs.size > 0) {
        const pathMapOut = {};
        for (const [disp, absP] of loadedDisplayToAbs.entries()) {
          pathMapOut[disp] = _relWorkspacePath(absP);
        }
        data.sourceFilePaths = pathMapOut;
      }
      if (loadedIncDirs.size > 0) {
        data.incDirs = [...loadedIncDirs].map(d => _relWorkspacePath(d));
      }
      return data;
    };
    const safeWriteExportFile = async (fp, content, enc) => {
      const safeFp = await resolveSafeFilePath(fp, { forWrite: true });
      await fs.writeFile(safeFp, content, enc);
      return safeFp;
    };
    if (format === 'zip') {
      if (!art.zipBase64) return { ok: false, error: 'ZIP payload unavailable (fflate not loaded)' };
      const zp = await safeWriteExportFile(path.join(outDir, `${safeTop}.zip`), Buffer.from(art.zipBase64, 'base64'));
      written.push(zp);
    } else if (format === 'sv') {
      const svp = await safeWriteExportFile(path.join(outDir, `${safeTop}.sv`), art.sv || '', 'utf8');
      written.push(svp);
      writtenSvAbs.push(svp);
      if (art.micaJson) {
        attachDiskMetaToWorkspace(art.micaJson);
        const jp = await safeWriteExportFile(path.join(outDir, `${safeTop}.mica.json`), JSON.stringify(art.micaJson, null, 2), 'utf8');
        written.push(jp);
      }
    } else {
      // 'split': per-module .sv files + .mica.json
      const fileEntries = Object.entries(art.files || {});
      if (fileEntries.length > 0) {
        for (const [fn, content] of fileEntries) {
          const safeFn = path.basename(fn);
          const fp = await safeWriteExportFile(path.join(outDir, safeFn), content, 'utf8');
          written.push(fp);
          writtenSvAbs.push(fp);
        }
      } else {
        const svp = await safeWriteExportFile(path.join(outDir, `${safeTop}.sv`), art.sv || '', 'utf8');
        written.push(svp);
        writtenSvAbs.push(svp);
      }
      if (art.micaJson) {
        attachDiskMetaToWorkspace(art.micaJson);
        const jp = await safeWriteExportFile(path.join(outDir, `${safeTop}.mica.json`), JSON.stringify(art.micaJson, null, 2), 'utf8');
        written.push(jp);
      }
    }
    if (art.filelist !== undefined) {
      let finalFl;
      const zipNote = format === 'zip' ? [`// Generated SV bundled in: ${path.join(outDir, `${safeTop}.zip`)}`] : [];
      const genSvNames = writtenSvAbs.length > 0
        ? writtenSvAbs.map(p => path.basename(p))
        : (Object.keys(art.files || {}).length > 0 ? Object.keys(art.files) : [`${safeTop}.sv`]);
      if (filelistMode !== 'standalone') {
        const selfHeader = `// MICA v3.7.2 generated filelist (self) for ${art.topName || safeTop}`;
        finalFl = [selfHeader, ...zipNote, ...genSvNames].join('\n') + '\n';
      } else {
        // Standalone: emit +define+, +incdir+, absolute upstream RTL, and real written SV paths
        const flLines = art.filelist.split(/\r?\n/).filter(l => l.trim().length > 0);
        const genRelSet = new Set([...Object.keys(art.files || {}), `${safeTop}.sv`]);
        const headerAndSrc = loadedDisplayToAbs.size > 0
          ? flLines.filter(l => l.startsWith('//') || l.startsWith('+define+') || l.startsWith('+incdir+') || path.isAbsolute(l))
          : flLines.filter(l => !genRelSet.has(l));
        const svEntries = writtenSvAbs.length > 0 ? writtenSvAbs : genSvNames;
        finalFl = [...headerAndSrc, ...zipNote, ...svEntries].join('\n') + '\n';
      }
      const fp = await safeWriteExportFile(path.join(outDir, `${safeTop}.f`), finalFl, 'utf8');
      written.push(fp);
    }
    if (art.connectivityMd !== undefined) {
      const mp = await safeWriteExportFile(path.join(outDir, `${safeTop}_connectivity.md`), art.connectivityMd, 'utf8');
      written.push(mp);
    }
    if (art.connectivityCsv !== undefined) {
      const cp = await safeWriteExportFile(path.join(outDir, `${safeTop}_connectivity.csv`), art.connectivityCsv, 'utf8');
      written.push(cp);
    }
    if (art.manifest !== undefined) {
      const mfp = await safeWriteExportFile(path.join(outDir, 'connectivity_manifest.json'), JSON.stringify(art.manifest, null, 2), 'utf8');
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
      if (data.sourceFilePaths && typeof data.sourceFilePaths === 'object' && !Array.isArray(data.sourceFilePaths)) {
        for (const [dispName, refPath] of Object.entries(data.sourceFilePaths)) {
          if (!dispName || !refPath || restoredMap.has(dispName)) continue;
          try {
            const safeAbs = await resolveSafeFilePath(String(refPath), { forWrite: false });
            restoredMap.set(dispName, safeAbs);
          } catch (_) {
            // Ignore moved/out-of-sandbox paths when embedded sourceFiles already exist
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
        // [v3.7.1 P1-3] Restore persisted incDirs from .mica.json
        if (Array.isArray(data.incDirs)) {
          for (const rawDir of data.incDirs) {
            if (!rawDir) continue;
            try {
              const safeDir = await resolveSafeDirPath(String(rawDir));
              loadedIncDirs.add(safeDir);
            } catch (_) {
              // Skip non-existent or out-of-sandbox incDirs safely
            }
          }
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
      const _wsRelPath = p => {
        if (!realWorkspaceRoot) return p;
        const realP = _safeRealpathSync(p);
        return isPathInsideDir(realP, realWorkspaceRoot) ? path.relative(realWorkspaceRoot, realP) : p;
      };
      if (!includeSrc && res.data && loadedDisplayToAbs.size > 0) {
        const rawRefs = Array.isArray(res.data.sourceFileRefs) && res.data.sourceFileRefs.length > 0
          ? res.data.sourceFileRefs
          : [...loadedDisplayToAbs.keys()];
        res.data.sourceFileRefs = rawRefs.map(r => {
          const disp = typeof r === 'string' ? r : String(r?.name || '');
          const absP = loadedDisplayToAbs.get(disp);
          if (!absP) return typeof r === 'string' ? { name: disp, path: disp } : r;
          return { name: disp, path: _wsRelPath(absP) };
        });
      }
      // [v3.7.1 P1-11] Always persist disk path mapping so full workspaces also round-trip standalone .f absolute paths
      if (res.data && loadedDisplayToAbs.size > 0) {
        const pathMapOut = {};
        for (const [disp, absP] of loadedDisplayToAbs.entries()) {
          pathMapOut[disp] = _wsRelPath(absP);
        }
        res.data.sourceFilePaths = pathMapOut;
      }
      // [v3.7.1 P1-3] Persist loadedIncDirs into .mica.json for standalone .f round-trip
      if (res.data && loadedIncDirs.size > 0) {
        res.data.incDirs = [...loadedIncDirs].map(d => _wsRelPath(d));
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
          serverInfo: { name: 'mica-mcp', version: '3.7.2' },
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
      const parts = [];
      for (const m of browserCmd.trim().matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
        parts.push(m[1] ?? m[2] ?? m[3]);
      }
      if (parts.length > 0) {
        spawn(parts[0], [...parts.slice(1), url], { detached: true, stdio: 'ignore' }).unref();
      }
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
