// ====== port-ir.js ======
// Layer 1: Unified Port Morphological IR (PortMeta) & Token Similarity
// ============================================================

const _TOKEN_CANONICAL = {
  addr: 'address', paddr: 'address', haddr: 'address', address: 'address', adr: 'address',
  wdata: 'wr_data', wrdata: 'wr_data', pwdata: 'wr_data', hwdata: 'wr_data',
  wr_data: 'wr_data', write_data: 'wr_data',
  rdata: 'rd_data', rddata: 'rd_data', prdata: 'rd_data', hrdata: 'rd_data',
  rd_data: 'rd_data', read_data: 'rd_data',
  wstrb: 'wr_strobe', hwstrb: 'wr_strobe', wr_strb: 'wr_strobe',
  pstrb: 'strobe', hstrb: 'strobe', strb: 'strobe', stb: 'strobe',
  prot: 'protection', hprot: 'protection', pprot: 'protection',
  sel: 'select', psel: 'select', pselx: 'select', hsel: 'select', cs: 'select',
  pen: 'enable', penable: 'enable', en: 'enable', enable: 'enable',
  preq: 'request', req: 'request', request: 'request',
  pready: 'ready', rdy: 'ready', ready: 'ready',
  vld: 'valid', valid: 'valid',
  ack: 'acknowledge', acknowledge: 'acknowledge',
  resp: 'response', response: 'response',
  we: 'write_en', wen: 'write_en', wr_en: 'write_en', write_en: 'write_en',
  re: 'read_en', ren: 'read_en', rd_en: 'read_en', read_en: 'read_en',
  oe: 'output_en', oen: 'output_en_n',
  din: 'data_in', data_in: 'data_in',
  dout: 'data_out', data_out: 'data_out',
  rst: 'reset', rstn: 'reset_n', rst_n: 'reset_n',
  hreset: 'reset', hresetn: 'reset_n',
  preset: 'reset', presetn: 'reset_n',
  areset: 'reset', aresetn: 'reset_n',
  atreset: 'reset', atresetn: 'reset_n',
  clk: 'clock', hclk: 'clock', pclk: 'clock', aclk: 'clock',
  atclk: 'clock', tck: 'clock', ref_clk: 'clock', refclk: 'clock',
  wb_clk: 'clock', sd_clk: 'clock', swclk: 'clock',
  sclk: 'clock', scl: 'clock',
  sda: 'data', sda_o: 'data_out', sda_i: 'data_in',
  mosi: 'mosi', miso: 'miso',
  txd: 'tx_data', rxd: 'rx_data',
  tx_en: 'tx_enable', txen: 'tx_enable',
  rx_dv: 'rx_valid', rxdv: 'rx_valid',
  crs: 'carrier', col: 'collision',
  tx_clk: 'tx_clock', rx_clk: 'rx_clock', gtx_clk: 'clock',
  rgmii_clk: 'clock', rmii_clk: 'clock',
  tdi: 'tdi', tdo: 'tdo', tms: 'tms',
  ntrst: 'trst', trst: 'trst', trst_n: 'trst',
  swdio: 'swd_data', swo: 'swd_trace',
  canh: 'can_h', canl: 'can_l',
  irq: 'interrupt', fiq: 'fast_interrupt',
  nirq: 'interrupt_n', nfiq: 'fast_interrupt_n',
  interrupt: 'interrupt', interrupt_n: 'interrupt_n',
  int_ack: 'interrupt_ack', nint_ack: 'interrupt_ack_n',
  int: 'interrupt', nint: 'interrupt_n',
  gpio_i: 'gpio_in', gpio_o: 'gpio_out', gpio_oe: 'gpio_oe',
  in: 'input', out: 'output',
  err: 'error', error: 'error',
  len: 'length', sz: 'size', be: 'byte_enable',
};

const _TOKEN_ABBREV = {
  vld: 'valid', rdy: 'ready', resp: 'response',
  en: 'enable', req: 'request', ack: 'acknowledge',
  wen: 'write_en', ren: 'read_en', we: 'write_en', re: 'read_en',
  adr: 'address', off: 'offset',
  len: 'length', sz: 'size', be: 'byte_enable',
  stb: 'strobe', strb: 'strobe', cyc: 'cycle',
  err: 'error', ok: 'okay', typ: 'type',
  wr: 'write', rd: 'read',
  cfg: 'config', ctrl: 'control', stat: 'status',
  din: 'wdata', dout: 'rdata',
};

function _tokenSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ca = _TOKEN_CANONICAL[a] || a;
  const cb = _TOKEN_CANONICAL[b] || b;
  if (ca === cb) return 0.85;
  if (_TOKEN_ABBREV[a] === cb || _TOKEN_ABBREV[b] === ca || _TOKEN_ABBREV[a] === b || _TOKEN_ABBREV[b] === a) return 0.65;
  // Special din <-> wdata / we <-> wr_en equivalence
  if ((a === 'din' && (b === 'wdata' || b === 'wr_data')) || (b === 'din' && (a === 'wdata' || a === 'wr_data'))) return 0.85;
  if ((a === 'dout' && (b === 'rdata' || b === 'rd_data')) || (b === 'dout' && (a === 'rdata' || a === 'rd_data'))) return 0.85;
  return 0;
}

function _softJaccard(setA, setB, idfFn) {
  const arrA = Array.isArray(setA) ? setA : [...setA];
  const arrB = Array.isArray(setB) ? setB : [...setB];
  if (!arrA.length || !arrB.length) return 0;
  const wOf = idfFn ? t => Math.max(0.1, idfFn(t)) : () => 1;
  let m = 0, t = 0;
  for (const a of arrA) {
    const wa = wOf(a);
    let best = 0;
    for (const b of arrB) {
      const s = _tokenSim(a, b);
      if (s > best) best = s;
    }
    m += best * wa;
    t += wa;
  }
  for (const b of arrB) {
    const wb = wOf(b);
    let best = 0;
    for (const a of arrA) best = Math.max(best, _tokenSim(a, b));
    if (best < 1) t += (1 - best) * wb;
  }
  return t === 0 ? 0 : m / t;
}

function _splitCamelCase(name) {
  const s = String(name || '');
  if (!/[a-z]/.test(s)) return s; // All-uppercase non-camelCase: 100% aligned with lowercase tokenization
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z](?![nbpx](?:$|_|\d))[a-z]|[A-Z][a-z]{2,})/g, '$1_$2');
}

function _splitCompactPhy(rawToks) {
  if (rawToks.length === 1 && rawToks[0].length >= 6) {
    const m = rawToks[0].match(/^(m|s|ch|ln|p)(\d+)(tx|rx)(data|ckp|ckn|clk|vld|trk|rdy)(\d*)$/);
    if (m) {
      const out = [m[1] + m[2], m[3], m[4]];
      if (m[5]) out.push(m[5]);
      return out;
    }
  }
  return rawToks;
}

// Non-destructive tokenizer: preserves original RTL words (never splits pwdata/prdata/hwdata/txd)
function _tokenize(name) {
  const snake = _splitCamelCase(name).toLowerCase();
  const raw = _splitCompactPhy(snake.split('_').filter(Boolean));
  return raw.map(t => (t === 'pselx' ? 'psel' : t));
}

function _isParityPort(name) {
  const bare = String(name || '')
    .replace(/^(?:i|o|in|out|io)_/i, '')
    .replace(/_(?:i|o|in|out|io)(?:_\d+)?$/i, '')
    .replace(/_\d+$/, '');
  return /(?:^|_)(?:par|parity|chk\d*|check|ecc|crc)(?:$|_|\d)|(?:chk\d*|par)$/i.test(bare);
}

// Extract parameter identifier symbols from width and dimension expressions.
function _extractParamSymbols(widthStr, dims) {
  const syms = new Set();
  const skip = new Set(['clog2', 'ceil', 'floor', 'pow', 'sqrt', 'max', 'min', 'abs', 'signed', 'unsigned']);
  const scan = expr => {
    if (!expr) return;
    // Strip Verilog sized literals like 32'hFF, 8'b0, 'd16
    const cleaned = String(expr).replace(/(?:\d[\d_]*)?'[sS]?[bBoOdDhH][0-9a-fA-F_xXzZ?]+/g, ' ');
    const re = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;
    let m;
    while ((m = re.exec(cleaned)) !== null) {
      const id = m[1];
      if (!skip.has(id.toLowerCase())) syms.add(id);
    }
  };
  scan(widthStr);
  for (const d of (dims || [])) scan(d);
  return [...syms];
}

// Self-contained width evaluation fallback when render.js portWidthBits is not loaded (e.g. Node tests)
function _evalPortBitsFallback(port, params) {
  if (typeof portWidthBits === 'function') return portWidthBits(port, params);
  if (!port) return 1;
  const evalSimple = expr => {
    if (expr == null || !String(expr).trim()) return null;
    if (typeof _resolveExpr === 'function') return _resolveExpr(expr, params);
    let s = String(expr).trim().replace(/`(\w+)/g, '$1');
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== '' && v != null) {
          s = s.replace(new RegExp('\\b' + k + '\\b', 'g'), `(${v})`);
        }
      }
    }
    if (!/^[\d\s+\-*/%()]+$/.test(s)) return null;
    try {
      const v = Function(`"use strict"; return (${s});`)();
      return Number.isFinite(v) ? Math.trunc(v) : null;
    } catch {
      return null;
    }
  };
  const rangeBits = r => {
    const parts = typeof _splitTopColon === 'function' ? _splitTopColon(r) : (() => { const m = String(r).match(/^(.+?):(.+)$/); return m ? [m[1], m[2]] : null; })();
    if (!parts) return null;
    const hi = evalSimple(parts[0]), lo = evalSimple(parts[1]);
    return (hi !== null && lo !== null) ? Math.abs(hi - lo) + 1 : null;
  };
  let bits = 1;
  if (port.type) {
    const intBits = typeof _builtinTypeBits === 'function' ? _builtinTypeBits(port.type) : null;
    if (intBits) {
      bits = intBits;
    } else {
      const cleanT = typeof _normalizePortType === 'function'
        ? _normalizePortType(port.type)
        : String(port.type).replace(/\b(?:wire|reg|logic|bit|byte|shortint|int|integer|longint|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      if (cleanT) {
        const st = typeof parser !== 'undefined' && typeof parser.getStruct === 'function' ? parser.getStruct(cleanT) : null;
        if (st && typeof st.totalBits === 'number' && st.totalBits > 0) bits = st.totalBits;
        else return null;
      }
    }
  }
  if (port.width) {
    const brs = typeof _extractTopBrackets === 'function' ? _extractTopBrackets(port.width) : [];
    for (const b of brs) {
      const c = b.inner.trim();
      if (!c) continue;
      const rb = rangeBits(c);
      if (rb !== null) bits *= rb;
      else {
        const sv = evalSimple(c);
        if (sv !== null && sv >= 0) bits *= sv;
        else return null;
      }
    }
  }
  for (const dim of (port.dimensions || [])) {
    const db = rangeBits(dim);
    if (db !== null) bits *= db;
    else {
      const sv = evalSimple(dim);
      if (sv !== null && sv >= 0) bits *= sv;
      else return null;
    }
  }
  return bits;
}

// Infrastructure classifier (Section 3.3 + v3.7.1 P1-9/P1-10/P2-8)
const _INFRA_CLK_KW = new Set([
  'clk', 'clock', 'tck', 'sclk', 'pclk', 'hclk', 'aclk', 'refclk',
  'atclk', 'swclk', 'gtxclk', 'rgmiiclk', 'rmiiclk', 'txclk', 'rxclk',
  'wbclk', 'sdclk', 'mclk', 'bclk', 'dclk', 'fclk', 'sysclk',
]);
const _INFRA_RST_KW = new Set([
  'rst', 'reset', 'por', 'arst', 'srst', 'rstn', 'resetn',
  'aresetn', 'presetn', 'hresetn', 'atresetn', 'areset', 'preset', 'hreset',
  'nrst', 'nreset', 'trst', 'ntrst', 'sysrst', 'sysrstn',
]);
const _INFRA_DFT_KW = new Set([
  'scan', 'mbist', 'bist', 'atpg', 'jtag', 'dft', 'occ',
]);
const _INFRA_PWR_KW = new Set([
  'iso', 'ret', 'pwr', 'sleep', 'wake', 'clamp', 'pd_en', 'pg_ok', 'pwr_iso', 'pwr_en', 'pwr_ok', 'pwr_good',
]);
const _INFRA_DBG_KW = new Set([
  'dbg', 'debug', 'trace', 'probe', 'obs',
]);
const _INFRA_IRQ_KW = new Set([
  'irq', 'intr', 'interrupt', 'fiq', 'nmi', 'nirq', 'nfiq',
]);
const _INFRA_IRQ_EXCL = new Set(['interval', 'internal']);

const _INFRA_CTRL_DATA_HEAD = new Set([
  'en', 'enable', 'cfg', 'config', 'ctrl', 'sel', 'mux', 'div', 'cnt', 'count',
  'timer', 'time', 'ovrd', 'override', 'disable', 'gt', 'qactive', 'switch',
  'valid', 'vld', 'ready', 'rdy', 'req', 'ack', 'set', 'clr', 'wen',
  'detected', 'complete', 'error', 'err', 'status', 'stat', 'holdoff', 'initiated',
  'done', 'mask', 'cause', 'delay', 'force', 'mode', 'bypass', 'ratio',
  'period', 'freq', 'phase', 'lock', 'mon', 'good', 'ok', 'active', 'vec',
  'data', 'wdata', 'rdata', 'addr', 'irq', 'intr', 'gate', 'ret', 'strap',
  'pulse', 'trim', 'cal', 'off', 'on', 'rom', 'ram', 'sram', 'fifo', 'mem',
  'sd', 'dslp', 'iso', 'clamp', 'sleep', 'wake', 'dwn', 'down', 'up',
  'boot', 'frac', 'fb', 'vco', 'pd', 'pg',
]);
const _INFRA_CLK_LEFT_NONCLK = new Set([
  'dslp', 'sram', 'wdata', 'rdata', 'irq',
  'stopstate', 'ulps', 'request', 'not', 'force',
]);
const _INFRA_CLK_BLOCK_NEXT = new Set([
  'rst', 'rsts', 'reset', 'resets', 'gen', 'mgr', 'ctrl', 'cfg', 'mux',
  'div', 'unit', 'blk', 'tree', 'mon', 'top', 'ss', 'subsys',
]);

function classifyInfraKind(portName, tokens, bits = null) {
  const lower = String(portName || '').toLowerCase();
  const bareLower = lower.replace(/^(?:i|o|in|out|io)_/, '').replace(/_(?:i|o|in|out|io)$/, '');
  if (_INFRA_CLK_KW.has(lower) || _INFRA_CLK_KW.has(bareLower)) return 'clk';
  if (_INFRA_RST_KW.has(lower) || _INFRA_RST_KW.has(bareLower)) return 'rst';

  const toks = tokens || _tokenize(portName);
  const baseToks = toks.map(t => t.replace(/\d+$/, ''));
  const isMultiBit = bits != null && bits > 1;
  const _isClkCoreTok = t =>
    _INFRA_CLK_KW.has(t) ||
    /^(?:[a-z]+)?clk(?:p|n)?$/.test(t) ||
    t === 'clock' ||
    t === 'ckp' || t === 'ckn' ||
    /^(?:tx|rx|ref|sys|ddr|dram|phy|io|mem)ck[pn]$/.test(t);
  const _isRstCoreTok = t => _INFRA_RST_KW.has(t) || /^(?:[a-z]+)?(?:rst|reset)(?:n|b|l)?$/.test(t);

  // Strip a single leading direction affix (when called directly without buildPortMeta's stripped tokens)
  const trimmed = [...toks];
  if (trimmed.length > 1 && /^(?:i|o|in|out|io)$/.test(trimmed[0])) trimmed.shift();
  // Strip trailing non-core modifiers (digits, dir, polarity, sync/divN/lN/freq; standalone 'div' stays)
  let hadDiffPol = false;
  while (trimmed.length > 1) {
    const tail = trimmed[trimmed.length - 1];
    if (/^\d+$/.test(tail) || /^(?:i|o|in|out|io)$/.test(tail) || /^(?:n|b|l|p|pos|neg)$/.test(tail) ||
        /^(?:sync|async|pipe|gated|src|root|pre|post)$/.test(tail) ||
        /^(?:div|l)\d+$/.test(tail) || /^\d+(?:mhz|khz|ghz|m|k|g|x)$/.test(tail)) {
      if (/^(?:p|n|pos|neg)$/.test(tail)) hadDiffPol = true;
      trimmed.pop();
    } else {
      break;
    }
  }
  const trimmedBase = trimmed.map(t => t.replace(/\d+$/, ''));
  const headTok = trimmed[trimmed.length - 1] || '';
  const headBase = trimmedBase[trimmedBase.length - 1] || '';
  const tailPair = trimmedBase.length >= 2 ? (trimmedBase[trimmedBase.length - 2] + '_' + headBase) : '';

  const isCtrlDataTail = _INFRA_CTRL_DATA_HEAD.has(headTok) || _INFRA_CTRL_DATA_HEAD.has(headBase) ||
    tailPair === 'pwr_dwn' || tailPair === 'in_progress';

  if (!isCtrlDataTail) {
    // Rule A: Rightmost Head Noun directly is reset or clock
    if (_isRstCoreTok(headBase) && !/burst|first|thirst|worst|interest|verset/.test(lower)) {
      if (!isMultiBit || trimmedBase.length <= 2) return 'rst';
    }
    const isDiffCkHead = headBase === 'ck' && hadDiffPol &&
      trimmedBase.slice(0, -1).some(t => /^(?:ddr|dram|ref|phy|mem|tx|rx|sys|io|serdes|pcie|pll|crg)$/.test(t));
    if ((_isClkCoreTok(headBase) || isDiffCkHead) && !/block|reclock|clocking/.test(lower)) {
      const leftToks = trimmedBase.slice(0, -1);
      const leftStr = leftToks.join('_');
      const hasNonClkLeft = leftToks.some(t => _INFRA_CLK_LEFT_NONCLK.has(t)) ||
        /(?:^|_)(?:mem_sd|pwr_dwn)(?:$|_)/.test(leftStr);
      if (!hasNonClkLeft && (!isMultiBit || trimmedBase.length <= 2)) return 'clk';
    }

    // Rule B: Bounded non-head match (1-bit only) for prefix-style clk_axi / crg_clk_axi / rstn_link0 / rb_clk_rsts_soft_rstn_link0
    if (!isMultiBit && trimmedBase.length >= 2) {
      for (let i = trimmedBase.length - 2; i >= 0; i--) {
        const dist = (trimmedBase.length - 1) - i;
        if (dist > 2) break; // Never backtrack past 2 trailing domain qualifiers
        const tb = trimmedBase[i];
        let rightBlocked = false;
        for (let j = i + 1; j < trimmedBase.length; j++) {
          if (_INFRA_CTRL_DATA_HEAD.has(trimmed[j]) || _INFRA_CTRL_DATA_HEAD.has(trimmedBase[j])) {
            rightBlocked = true; break;
          }
        }
        if (rightBlocked) continue;
        if (_isRstCoreTok(tb) && !/burst|first|thirst|worst|interest|verset/.test(lower)) {
          return 'rst';
        }
        if (_isClkCoreTok(tb) && !/block|reclock|clocking/.test(lower)) {
          if (_INFRA_CLK_BLOCK_NEXT.has(trimmedBase[i + 1])) continue;
          const leftToks = trimmedBase.slice(0, i);
          const leftStr = leftToks.join('_');
          const hasRegOrNonClkLeft =
            leftToks.some(t => _INFRA_CLK_LEFT_NONCLK.has(t) || t === 'rb' || t === 'reg' || t === 'csr') ||
            /(?:^|_)(?:mem_sd|pwr_dwn)(?:$|_)/.test(leftStr);
          if (!hasRegOrNonClkLeft && (i === 0 || (dist === 1 && i <= 2))) {
            return 'clk';
          }
        }
      }
    }
  }

  // 3. DFT check
  if (baseToks.some(t => _INFRA_DFT_KW.has(t)) || /(?:^|_)test_mode(?:$|_)/.test(lower)) return 'dft';
  // 4. Power check
  if (baseToks.some(t => _INFRA_PWR_KW.has(t)) || /(?:^|_)(?:pd_en|pd_req|pd_ack|pg_ok|pg_good|pwr_iso|pwr_en|pwr_ok)(?:$|_)/.test(lower)) return 'pwr';
  // 5. Debug check
  if (baseToks.some(t => _INFRA_DBG_KW.has(t))) return 'dbg';
  // 6. IRQ check
  if (!baseToks.some(t => _INFRA_IRQ_EXCL.has(t)) && !/interval|internal/.test(lower)) {
    if (baseToks.some(t => _INFRA_IRQ_KW.has(t)) || /(?:^|_)int_req(?:$|_)/.test(lower)) return 'irq';
  }
  return 'none';
}

// [v3.7.1 P2-2] Lightweight lexical-only token extractor for CorpusStats (no width/param/infra overhead)
function _extractPortTokens(name, direction = '') {
  const snake = _splitCamelCase(name || '').toLowerCase();
  const rawTokens = _splitCompactPhy(snake.split('_').filter(Boolean));
  const isChisel = (rawTokens[0] === 'io' && direction !== 'inout' && rawTokens.length >= 3 && !/^\d+$/.test(rawTokens[1])) ||
    rawTokens.includes('bits') || rawTokens.includes('payload');
  const coreTokens = [...rawTokens];
  if (coreTokens.length > 1) {
    const first = coreTokens[0];
    if (first === 'i' || first === 'in' || first === 'o' || first === 'out' ||
        (first === 'io' && direction === 'inout' && !/^\d+$/.test(coreTokens[1]))) {
      coreTokens.shift();
    }
  }
  if (coreTokens.length > 1) {
    const last = coreTokens[coreTokens.length - 1];
    if (last === 'i' || last === 'in' || last === 'o' || last === 'out' || last === 'io') {
      coreTokens.pop();
    }
  }
  let tokens = coreTokens;
  if (isChisel) {
    tokens = coreTokens.filter((t, idx) => !(idx === 0 && t === 'io') && t !== 'bits' && t !== 'payload');
    if (!tokens.length) tokens = coreTokens;
  }
  return tokens;
}

function buildPortMeta(port, evalParams, override = null) {
  const raw = port.name || '';
  const lower = raw.toLowerCase();
  const snake = _splitCamelCase(raw).toLowerCase();
  const rawTokens = _splitCompactPhy(snake.split('_').filter(Boolean));

  // Check if Chisel / SpinalHDL style ([v3 #11] io_ requires >=3 tokens & non-numeric 2nd token so io_0..3/io_en stay intact)
  const isChisel = (rawTokens[0] === 'io' && port.direction !== 'inout' && rawTokens.length >= 3 && !/^\d+$/.test(rawTokens[1])) ||
    rawTokens.includes('bits') || rawTokens.includes('payload');

  // Strip ONLY explicit direction affixes: ^(i|o|in|out|io)_ and _(i|o|in|out|io)$
  // NEVER strip m_/s_/mst_/slv_
  let dirAffix = null;
  let coreTokens = [...rawTokens];

  if (coreTokens.length > 1) {
    const first = coreTokens[0];
    if (first === 'i' || first === 'in') {
      dirAffix = 'in';
      coreTokens.shift();
    } else if (first === 'o' || first === 'out') {
      dirAffix = 'out';
      coreTokens.shift();
    } else if (first === 'io' && port.direction === 'inout' && !/^\d+$/.test(coreTokens[1])) {
      dirAffix = 'io';
      coreTokens.shift();
    }
  }
  if (coreTokens.length > 1) {
    const last = coreTokens[coreTokens.length - 1];
    if (last === 'i' || last === 'in') {
      if (!dirAffix) dirAffix = 'in';
      coreTokens.pop();
    } else if (last === 'o' || last === 'out') {
      if (!dirAffix) dirAffix = 'out';
      coreTokens.pop();
    } else if (last === 'io') {
      if (!dirAffix) dirAffix = 'io';
      coreTokens.pop();
    }
  }

  // Chisel / SpinalHDL framework token folding
  let tokens = [...coreTokens];
  if (isChisel) {
    tokens = tokens.filter((t, idx) => {
      if (idx === 0 && t === 'io') return false;
      if (t === 'bits' || t === 'payload') return false;
      return true;
    });
    if (!tokens.length) tokens = [...coreTokens];
  }

  const core = tokens.join('_');

  // [D1] Differential pair check: never treat _n/_c/_neg of a diff pair as activeLow
  const isDiffPair = !!port._diffPair?.isDiffPair;
  const diffPol = port._diffPair?.diffPol || null;

  // Polarity detection: override > isDiffPair (D1) > bodyPolarity > explicit suffix/internal-reset > explicit prefix > inlineComment
  let activeLow = false;
  if (override && typeof override.activeLow === 'boolean') {
    activeLow = override.activeLow;
  } else if (isDiffPair) {
    activeLow = false;
  } else if (port.bodyPolarity === 'low') {
    activeLow = true;
  } else if (port.bodyPolarity === 'high') {
    activeLow = false;
  } else if (/(?:_n|_b|_l|_neg|rstn|resetn)$/i.test(core)) {
    activeLow = true;
  } else if (/(?:^|_)(?:rst|reset)_(?:n|b|l)(?:$|_)|(?:^|_)[a-z0-9]*(?:rstn|resetn)(?:$|_)/i.test(core)) {
    activeLow = true;
  } else if (/(?:^|_)n(?:rst|reset|cs|ce|we|oe|irq)/i.test(core)) {
    activeLow = true;
  } else if (/active\s*[-_]?\s*low|\blow\s*active\b/i.test(port.inlineComment || '')) {
    activeLow = true;
  }

  const bits = port.direction === 'interface' ? null : _evalPortBitsFallback(port, evalParams || {});
  const dims = [...(port.dimensions || [])];
  const isScalar = bits === 1 && dims.length === 0;
  const paramSymbols = _extractParamSymbols(port.width, dims);
  const type = port.type || '';
  const pkgIdx = type.indexOf('::');
  const typePkg = pkgIdx >= 0 ? type.slice(0, pkgIdx) : '';
  let infraKind = port.direction === 'interface' ? 'none' : classifyInfraKind(raw, tokens, bits);
  if (override && override.kind) {
    infraKind = override.kind === 'normal' ? 'none' : override.kind;
  }

  const meta = {
    raw,
    lower,
    dirAffix,
    activeLow,
    _overrideActiveLow: !!(override && typeof override.activeLow === 'boolean'),
    isDiffPair,
    diffPol,
    core,
    tokens,
    rawTokens,
    bits,
    isScalar,
    paramSymbols,
    type,
    typePkg,
    dims,
    infraKind,
    declIndex: port.declIndex != null ? port.declIndex : 0,
    lineNo: port.lineNo != null ? port.lineNo : 1,
    softBlockId: port.softBlockId != null ? port.softBlockId : 0,
    hardBlockId: port.hardBlockId != null ? port.hardBlockId : 0,
    blockBanner: port.blockBanner || '',
    inlineComment: port.inlineComment || '',
    subInstId: port.subInstId || (port.cooccurInsts && port.cooccurInsts.length === 1 ? port.cooccurInsts[0] : null),
    cooccurInsts: new Set(port.cooccurInsts || []),
    pragmaBus: port.pragmaBus || null,
  };
  return meta;
}

// [D1] Module-level differential pair prescan
function annotateDiffPairs(ports, evalParams, portOverrides = null) {
  if (!ports || !ports.length) return;
  for (const p of ports) {
    delete p._diffPair;
    if (p._meta) { p._meta.isDiffPair = false; p._meta.diffPol = null; }
  }

  const stripDir = name => {
    let s = String(name || '').toLowerCase();
    s = s.replace(/^(?:i|o|in|out|io)_/, '').replace(/_(?:i|o|in|out|io)$/, '');
    return s;
  };

  const parseDiff = noDir => {
    // Underscore-separated pairs: (_p,_n), (_pos,_neg), (_t,_c) and infix index (_p_7,_n_7)
    let m = noDir.match(/^(.+)_(p|n)$/);
    if (m) return { stem: m[1], pol: m[2] === 'p' ? 'p' : 'n', kind: 'pn' };
    m = noDir.match(/^(.+)_(p|n)_((?:ln|lane)_?\d+|\d+)$/);
    if (m) return { stem: m[1] + '_' + m[3], pol: m[2] === 'p' ? 'p' : 'n', kind: 'pn_idx' };
    m = noDir.match(/^(.+)_(pos|neg)$/);
    if (m) return { stem: m[1], pol: m[2] === 'pos' ? 'p' : 'n', kind: 'posneg' };
    m = noDir.match(/^(.+)_(pos|neg)_((?:ln|lane)_?\d+|\d+)$/);
    if (m) return { stem: m[1] + '_' + m[3], pol: m[2] === 'pos' ? 'p' : 'n', kind: 'posneg_idx' };
    m = noDir.match(/^(.+)_(t|c)$/);
    if (m) return { stem: m[1], pol: m[2] === 't' ? 'p' : 'n', kind: 'tc' };
    // Compact PHY clock pair (e.g. m0rxckp / m0rxckn)
    m = noDir.match(/^([a-z]+\d+(?:tx|rx))ck(p|n)$/);
    if (m) return { stem: m[1] + '_ck', pol: m[2] === 'p' ? 'p' : 'n', kind: 'compact_ck' };
    // Compact whitelist ([v3 #11]: require start or underscore boundary before tx|rx|clk|ck|dqs|d so rdp/rdn/idp/idn are not misclassified)
    m = noDir.match(/^(?:(.+)_)?(tx|rx|clk|ck|dqs|d)(p|n)$/);
    if (m) return { stem: (m[1] ? m[1] + '_' : '') + m[2], pol: m[3] === 'p' ? 'p' : 'n', kind: 'compact' };
    return null;
  };

  const groups = new Map(); // `${kind}|${stem}|${dir}|${bits}` -> { p: [], n: [] }
  for (const port of ports) {
    if (port.direction === 'interface') continue;
    const noDir = stripDir(port.name);
    const parsed = parseDiff(noDir);
    if (!parsed) continue;
    const bits = _evalPortBitsFallback(port, evalParams || {});
    const key = `${parsed.kind}|${parsed.stem}|${port.direction}|${bits == null ? (port.width || '') : bits}`;
    if (!groups.has(key)) groups.set(key, { p: [], n: [] });
    groups.get(key)[parsed.pol].push(port);
  }

  for (const pair of groups.values()) {
    if (pair.p.length > 0 && pair.n.length > 0) {
      for (const p of pair.p) {
        p._diffPair = { isDiffPair: true, diffPol: 'p' };
        const hasOv = !!(p._meta?._overrideActiveLow || (portOverrides && typeof portOverrides[p.name]?.activeLow === 'boolean'));
        if (p._meta) { p._meta.isDiffPair = true; p._meta.diffPol = 'p'; if (!hasOv) p._meta.activeLow = false; }
      }
      for (const n of pair.n) {
        n._diffPair = { isDiffPair: true, diffPol: 'n' };
        const hasOv = !!(n._meta?._overrideActiveLow || (portOverrides && typeof portOverrides[n.name]?.activeLow === 'boolean'));
        if (n._meta) { n._meta.isDiffPair = true; n._meta.diffPol = 'n'; if (!hasOv) n._meta.activeLow = false; }
      }
    }
  }
}

function ensurePortMeta(port, evalParams, force, override = null) {
  if (!port) return null;
  if (!port._meta || force) {
    port._meta = buildPortMeta(port, evalParams, override);
  }
  return port._meta;
}
