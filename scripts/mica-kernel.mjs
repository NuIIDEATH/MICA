#!/usr/bin/env node
// MICA v3.7.1 Pure Node.js Headless Kernel (Zero Browser / Zero Playwright Dependency)
// Loads core MICA engine scripts into an isolated node:vm context and exposes the MICA API.

import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

// Core scripts in exact dependency order declared by src/MICA.html (excluding browser-only UI/DOM files)
const KERNEL_SCRIPTS = [
  'src/js/protocols.js',
  'src/js/vendor/fflate.js',
  'src/js/utils.js',
  'src/js/port-ir.js',
  'src/js/corpus.js',
  'src/js/parser.js',
  'src/js/grouper.js',
  'src/js/matcher.js',
  'src/js/state.js',
  'src/js/instance.js',
  'src/js/selection.js',
  'src/js/instances.js',
  'src/js/connections.js',
  'src/js/render.js',
  'src/js/validation.js',
  'src/js/wrapper.js',
  'src/js/persistence.js',
  'src/js/export.js',
  'src/js/layout.js',
  'src/js/api.js',
];

function extractScriptsFromHtml(html) {
  const scripts = [];
  const re = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const body = m[1];
    if (!body || !body.trim()) continue;
    // Skip Prism syntax highlighter and purely interactive UI scripts if bundled
    if (/Prism\s*=(?!=)/.test(body) && body.length > 5000 && !/class VerilogParser/.test(body) && !/function escHtml/.test(body)) continue;
    scripts.push(body);
  }
  return scripts;
}

export async function createMicaKernel(opts = {}) {
  const rootDir = opts.projectRoot || projectRoot;
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    TextEncoder,
    TextDecoder,
    URL,
    Uint8Array,
    Int32Array,
    Float64Array,
    ArrayBuffer,
    DataView,
    btoa: str => Buffer.from(String(str), 'binary').toString('base64'),
    atob: b64 => Buffer.from(String(b64), 'base64').toString('binary'),
    // Default configuration globals (normally declared in ui.js)
    confTopName: 'soc_top',
    confTopMode: 'inst',
    confCustomName: '',
    confExportMode: 'auto',
    confTheme: 'dark',
    confShowGrid: true,
    confLayoutDensity: 'normal',
    confLayoutDir: 'lr',
    confWireFocus: 'dim',
    confClkRstStyle: 'stub',
    confWireStyle: 'bezier',
    confUnconnInput: 'empty',
    confExportPortOrder: 'decl',
    confLooseGroups: false,
    confTightThresh: 0.5,
    confLooseThresh: 0.15,
    confDbscanThresh: 0.65,
    confUserModName: 'user_mod',
    confUserModTrunc: 'trunc_low',
    confUserModPad: 'pad0_high',
    confTopPrefixI: false,
    confTopPrefixO: false,
    confTopSuffixI: false,
    confTopSuffixO: false,
    confCustomProto: '',
    confDefines: '',
    confTopParams: [],
    minimapVisible: false,
    bottomVisible: false,
    connIdCounter: 0,
    instHueCounter: 0,
    undoStack: [],
    redoStack: [],
    MAX_UNDO: 50,
    waypoints: [],
    clearAllWaypoints: () => { sandbox.waypoints.length = 0; },
    applyTransform: () => {},
    renderMinimap: () => {},
    resizeCanvasExtent: () => {},
    liftSelectedInstance: () => {},
    _saveConf: () => {},
    _parseTopParamsText: text => {
      const out = [];
      for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('//')) continue;
        const m = line.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
        if (m) out.push({ name: m[1], default: m[2].trim() });
      }
      return out;
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);

  // Prefer modular src/js/* when present; fallback to bundled HTML if distributed standalone
  let loadedFromSrc = false;
  try {
    await fs.access(path.join(rootDir, 'src', 'js', 'api.js'));
    loadedFromSrc = true;
  } catch (_) {}

  if (loadedFromSrc) {
    for (const rel of KERNEL_SCRIPTS) {
      const abs = path.join(rootDir, rel);
      const code = await fs.readFile(abs, 'utf8');
      vm.runInContext(code, ctx, { filename: rel });
    }
  } else {
    // Standalone fallback: extract inline scripts from dist/MICA.html or sibling MICA.html
    const cands = [
      path.join(rootDir, 'dist', 'MICA.html'),
      path.join(__dirname, 'MICA.html'),
      path.join(rootDir, 'MICA.html'),
    ];
    let html = null;
    for (const c of cands) {
      try { html = await fs.readFile(c, 'utf8'); break; } catch (_) {}
    }
    if (!html) throw new Error('Cannot locate MICA source scripts or bundled MICA.html');
    // Skip browser-only interactive scripts by signature when running standalone HTML
    const scripts = extractScriptsFromHtml(html);
    for (let i = 0; i < scripts.length; i++) {
      const s = scripts[i];
      if (/canvasWrap\.addEventListener\('dragover'/.test(s)) continue; // canvas.js
      if (/btn-auto-connect/.test(s) && /showAutoConnectConfirmModal/.test(s)) continue; // auto-connect.js
      if (/btn-toggle-all-groups/.test(s)) continue; // events.js
      if (/Prism\.languages\.verilog\s*=/.test(s) && !/function escHtml/.test(s)) continue; // prism-verilog.js
      if (/function showConfDialog/.test(s)) continue; // ui.js
      vm.runInContext(s, ctx, { filename: `bundled_script_${i}.js` });
    }
  }

  if (!ctx.MICA) {
    throw new Error('MICA kernel failed to initialize window.MICA / globalThis.MICA');
  }

  return {
    MICA: ctx.MICA,
    context: ctx,
    setDefinesSilent(merged) {
      ctx.__micaPendingDefines = String(merged || '');
      vm.runInContext(`confDefines = __micaPendingDefines; parser.setDefines?.(confDefines); delete globalThis.__micaPendingDefines;`, ctx);
    },
    call(method, args = {}) {
      const m = ctx.MICA;
      if (method === 'status') return m.status();
      if (method === 'loadFiles') return m.loadFiles(args.files || [], { autoRebind: !!args.autoRebind, topOnly: !!args.topOnly, headerOnly: !!args.headerOnly });
      if (method === 'inspect') return m.inspect({ summaryOnly: !!args.summaryOnly, topOnly: !!args.topOnly, limit: args.limit, offset: args.offset });
      if (method === 'getInstance') return m.getInstance(args.names, { unconnectedOnly: !!args.unconnectedOnly, portFilter: args.portFilter, summaryOnly: !!args.summaryOnly, limit: args.limit, offset: args.offset });
      if (method === 'matchPreview') return m.matchPreview(args || {});
      if (method === 'getErrors') return m.getErrors({ severity: args.severity, limit: args.limit, offset: args.offset });
      if (method === 'apply') return m.apply(args.ops || [], { dryRun: !!args.dryRun });
      if (method === 'exportArtifacts') return m.exportArtifacts(args || {});
      if (method === 'workspace') return m.workspace(args || {});
      if (method === 'setDefines') return m.setDefines(args.defines);
      throw new Error(`Unknown MICA kernel method: ${method}`);
    },
  };
}
