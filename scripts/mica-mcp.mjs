#!/usr/bin/env node
// MICA v3.6.0 Zero-Dependency Companion MCP Server (stdio JSON-RPC 2.0 + local HTTP/SSE bridge)
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

// Parse CLI flags
const argv = process.argv.slice(2);
let cliPort = 0;
let flagOpen = false;
let flagSrc = false;
let flagHeadless = false;
let workspaceRoot = null;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--port' && argv[i + 1]) cliPort = Number(argv[++i]) || 0;
  else if (a === '--open') flagOpen = true;
  else if (a === '--src') flagSrc = true;
  else if (a === '--headless') flagHeadless = true;
  else if (a === '--root' && argv[i + 1]) workspaceRoot = path.resolve(argv[++i]);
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

const ALLOWED_EXTS = new Set(['.v', '.sv', '.vh', '.svh', '.json']);

async function resolveSafeFilePath(inputPath, { forWrite = false } = {}) {
  const raw = String(inputPath || '').trim();
  if (!raw) throw new Error('File path cannot be empty');
  const resolved = path.resolve(workspaceRoot || process.cwd(), raw);
  if (workspaceRoot) {
    const rootWithSep = workspaceRoot.endsWith(path.sep) ? workspaceRoot : workspaceRoot + path.sep;
    if (resolved !== workspaceRoot && !resolved.startsWith(rootWithSep)) {
      throw new Error(`Path "${raw}" escapes allowed --root directory`);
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
const loadedPathMap = new Map();       // absPath -> displayName
const loadedDisplayToAbs = new Map();  // displayName -> absPath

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
    description: 'Read local RTL (.v/.sv/.vh/.svh) or Wrap (.mica.json) files from disk and load them into the MICA canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Local file paths to load (.v, .sv, .vh, .svh, .mica.json)' },
        autoRebind: { type: 'boolean', description: 'When reloading an existing module with renamed ports, automatically migrate high-confidence (>=70) port renames' },
      },
      required: ['paths'],
      additionalProperties: false,
    },
  },
  {
    name: 'mica_inspect',
    description: 'Get a compact group-level topology summary of loaded modules, instances (including clocks, resets, portGroups with protocol/role/portCount/connectedCount, ungroupedCount), wrappers, connection count, and lint error summary.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'mica_get_instance',
    description: 'Inspect detailed ports, port groups, ties, and connections for one or more canvas instances by instanceName.',
    inputSchema: {
      type: 'object',
      properties: {
        names: { type: 'array', items: { type: 'string' }, description: 'Instance names to query (e.g. ["u_cpu", "u_xbar"])' },
        unconnectedOnly: { type: 'boolean', description: 'Return only unwired ports' },
        portFilter: { type: 'string', description: 'Optional case-insensitive regex to filter port names' },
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
    description: 'Atomically execute declarative canvas ops in a single undoable transaction (with optional dryRun). Supported ops: instantiate, delete_instance, rename_instance, set_params, connect, connect_bus (returns medium + unmatchedSrc/unmatchedDst in opResults), auto_connect (supports categories[] for staged clkrst->protocol->heuristic/ungrouped wiring), disconnect, tie, tie_ports (regex batch tie), set_const_slices, set_dst_fill, expose_top, add_custom_protocol, group_op (auto_group/set_role/create/add_ports/remove_ports/delete/split_slots/merge_slots), tie_group, promote_group_to_top, clear_group_conns, expand_interface (single/dual SV interface unwrap), expand_struct (packed struct unpack/pack User Module), create_user_module, wrap, edit_wrapper, unpack_wrap, set_top_config, layout. Best practice: wire clkrst first to activate CDC detection, then protocol/connect_bus, then disambiguate medium via mica_match_preview, then tie_group/tie_ports/promote_group_to_top & layout.',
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
    description: 'Run full MICA RTL/connectivity validation and return structured blocking errors and warnings.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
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
    if (!activeSse) {
      return {
        ok: true,
        connected: false,
        url: bridgeUrl,
        readOnly: false,
        moduleCount: 0,
        instanceCount: 0,
        connectionCount: 0,
        errorCount: 0,
      };
    }
    const st = await callBrowser('status', {});
    return { ...st, connected: true, url: bridgeUrl };
  }

  if (!activeSse && flagHeadless) {
    if (headlessError) {
      return { ok: false, connected: false, url: bridgeUrl, error: `Headless browser failed to start: ${headlessError.message || headlessError}` };
    }
    await waitForBrowser(15000);
    if (headlessError) {
      return { ok: false, connected: false, url: bridgeUrl, error: `Headless browser failed to start: ${headlessError.message || headlessError}` };
    }
  }
  if (!activeSse) {
    return { ok: false, connected: false, url: bridgeUrl, error: `No MICA browser connected. Open ${bridgeUrl} first.` };
  }

  if (name === 'mica_load_files') {
    const paths = Array.isArray(args.paths) ? args.paths : [];
    if (paths.length === 0) return { ok: false, error: 'paths must be a non-empty array' };
    const resolvedList = [];
    for (const p of paths) {
      const abs = await resolveSafeFilePath(p, { forWrite: false });
      const ext = path.extname(abs).toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) {
        return { ok: false, error: `Unsupported file extension "${ext}" for "${p}"` };
      }
      resolvedList.push(abs);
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
    return await callBrowser('loadFiles', { files, autoRebind: !!args.autoRebind });
  }

  if (name === 'mica_inspect') {
    return await callBrowser('inspect', {});
  }

  if (name === 'mica_get_instance') {
    return await callBrowser('getInstance', {
      names: args.names,
      unconnectedOnly: !!args.unconnectedOnly,
      portFilter: args.portFilter || '',
    });
  }

  if (name === 'mica_match_preview') {
    return await callBrowser('matchPreview', {
      instances: args.instances,
      groupPair: args.groupPair,
      categories: args.categories,
      minScore: args.minScore,
    });
  }

  if (name === 'mica_apply') {
    return await callBrowser('apply', {
      ops: args.ops,
      dryRun: !!args.dryRun,
    });
  }

  if (name === 'mica_lint') {
    return await callBrowser('getErrors', {});
  }

  if (name === 'mica_export') {
    const format = args.format || 'split';
    const extras = Array.isArray(args.extras) ? args.extras : [];
    const outDir = args.outDir ? await resolveSafeFilePath(args.outDir, { forWrite: true }) : null;
    const relPathMap = {};
    if (outDir && extras.includes('filelist')) {
      for (const [disp, abs] of loadedDisplayToAbs.entries()) {
        relPathMap[disp] = path.relative(outDir, abs).replace(/\\/g, '/');
      }
    }
    const art = await callBrowser('exportArtifacts', { format, topName: args.topName, extras, pathMap: relPathMap });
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
        }
      } else {
        const svp = path.join(outDir, `${safeTop}.sv`);
        await fs.writeFile(svp, art.sv || '', 'utf8');
        written.push(svp);
      }
      if (art.micaJson) {
        const jp = path.join(outDir, `${safeTop}.mica.json`);
        await fs.writeFile(jp, JSON.stringify(art.micaJson, null, 2), 'utf8');
        written.push(jp);
      }
    }
    if (art.filelist !== undefined) {
      const fp = path.join(outDir, `${safeTop}.f`);
      await fs.writeFile(fp, art.filelist, 'utf8');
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
      const res = await callBrowser('workspace', { action: 'reset', clearFiles: !!args.clearFiles });
      if (res?.ok && args.clearFiles) {
        loadedPathMap.clear();
        loadedDisplayToAbs.clear();
      }
      return res;
    }
    if (action === 'load') {
      const abs = await resolveSafeFilePath(args.path, { forWrite: false });
      const raw = await fs.readFile(abs, 'utf8');
      const data = JSON.parse(raw);
      const res = await callBrowser('workspace', { action: 'load', data });
      if (res?.ok) {
        loadedPathMap.clear();
        loadedDisplayToAbs.clear();
      }
      return res;
    }
    if (action === 'save') {
      const abs = await resolveSafeFilePath(args.path, { forWrite: true });
      const res = await callBrowser('workspace', { action: 'save', includeSourceFiles: args.includeSourceFiles !== false });
      if (!res?.ok) return res || { ok: false, error: 'Workspace save failed' };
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
          serverInfo: { name: 'mica-mcp', version: '3.6.0' },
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
    if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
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
  server.closeAllConnections?.();
  await new Promise(resolve => server.close(() => resolve()));
}

async function main() {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cliPort, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : cliPort;
  bridgeUrl = `http://127.0.0.1:${actualPort}/?mcp_token=${TOKEN}`;
  process.stderr.write(`[mica-mcp] Bridge listening: ${bridgeUrl}\n`);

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

  if (flagHeadless) {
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
