// ====== matcher.js ======
// Layer 4: Unified Connection & Recommendation Engine (v2)
// Hard Gates (incl. D1 Diff-Pair) + 5-Way Recall + P1 PBE (D6 Guardrails) +
// D4 Runtime Clock-Net CDC + D5 Hub Topology Bias + D7 Top-K Sparse Scaling + 2-Round BP
// ============================================================

const HUNGARIAN_LIMIT = 128;
const SPARSE_TOP_K = 8;

function hungarian(cost) {
  const n = cost.length, m = n > 0 ? cost[0].length : 0;
  if (n === 0 || m === 0) return [];
  const u = Array(n + 1).fill(0), v = Array(m + 1).fill(0);
  const p = Array(m + 1).fill(0), way = Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = Array(m + 1).fill(Infinity);
    const used = Array(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let j1 = 0, delta = Infinity;
      for (let j = 1; j <= m; j++) {
        if (!used[j]) {
          const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const assignment = Array(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    if (p[j] !== 0) assignment[p[j] - 1] = j - 1;
  }
  return assignment;
}

const _ANTI_SEMANTIC_PAIRS = new Set([
  'wdata:rdata', 'rdata:wdata',
  'wr_data:rd_data', 'rd_data:wr_data',
  'pwdata:prdata', 'prdata:pwdata',
  'hwdata:hrdata', 'hrdata:hwdata',
  'waddr:raddr', 'raddr:waddr',
  'awaddr:araddr', 'araddr:awaddr',
  'wen:ren', 'ren:wen',
  'we:re', 're:we',
  'wr_en:rd_en', 'rd_en:wr_en',
  'write_en:read_en', 'read_en:write_en',
  'wstrb:rresp', 'rresp:wstrb',
  'wvalid:rvalid', 'rvalid:wvalid',
  'wready:rready', 'rready:wready',
  'wlast:rlast', 'rlast:wlast',
  'bvalid:rvalid', 'rvalid:bvalid',
  'bready:rready', 'rready:bready',
  'bresp:rresp', 'rresp:bresp',
  'tx_clk:rx_clk', 'rx_clk:tx_clk',
  'txclk:rxclk', 'rxclk:txclk',
]);

const _UART_CROSS_PAIRS = new Set([
  'tx:rx', 'rx:tx', 'txd:rxd', 'rxd:txd', 'tx_data:rx_data', 'rx_data:tx_data',
  'rts:cts', 'cts:rts', 'rts_n:cts_n', 'cts_n:rts_n',
  'dtr:dsr', 'dsr:dtr', 'dtr_n:dsr_n', 'dsr_n:dtr_n',
]);

const _PERSPECTIVE_FLIP = {
  tx: 'rx', rx: 'tx',
  txd: 'rxd', rxd: 'txd',
  tx_data: 'rx_data', rx_data: 'tx_data',
  tx_valid: 'rx_valid', rx_valid: 'tx_valid',
  tx_ready: 'rx_ready', rx_ready: 'tx_ready',
  tx_en: 'rx_en', rx_en: 'tx_en',
  rts: 'cts', cts: 'rts',
  dtr: 'dsr', dsr: 'dtr',
  din: 'dout', dout: 'din',
  data_in: 'data_out', data_out: 'data_in',
  m: 's', s: 'm',
  mst: 'slv', slv: 'mst',
  master: 'slave', slave: 'master',
  src: 'dst', dst: 'src',
};

const _LOCAL_SYNONYMS = {
  we: 'write_en', wen: 'write_en', wr_en: 'write_en', write_en: 'write_en', pwrite: 'write_en',
  re: 'read_en', ren: 'read_en', rd_en: 'read_en', read_en: 'read_en',
  din: 'wr_data', wdata: 'wr_data', wr_data: 'wr_data', wrdata: 'wr_data', pwdata: 'wr_data', hwdata: 'wr_data',
  dout: 'rd_data', rdata: 'rd_data', rd_data: 'rd_data', rddata: 'rd_data', prdata: 'rd_data', hrdata: 'rd_data',
  addr: 'address', adr: 'address', paddr: 'address', haddr: 'address', address: 'address',
  vld: 'valid', valid: 'valid',
  rdy: 'ready', ready: 'ready', pready: 'ready',
  strb: 'strobe', stb: 'strobe', strobe: 'strobe', wstrb: 'strobe',
  en: 'enable', enable: 'enable', penable: 'enable',
  sel: 'select', psel: 'select', pselx: 'select', cs: 'select',
  req: 'request', request: 'request',
  ack: 'acknowledge', acknowledge: 'acknowledge',
  resp: 'response', response: 'response',
  err: 'error', error: 'error',
};

const _HUB_NAME_RE = /(xbar|noc|crossbar|interconnect|matrix|bus_?mux|router|bridge|fabric|switch)/i;

class ConnectionMatcher {
  constructor() {
    // [D6] Session-only in-memory PBE rules (NEVER persisted to localStorage)
    this.sessionRules = {
      templateRules: [],
      localSynonyms: {},
    };
  }

  captureRules() {
    return JSON.parse(JSON.stringify(this.sessionRules));
  }

  restoreRules(snap) {
    if (!snap) {
      this.sessionRules = { templateRules: [], localSynonyms: {} };
      return;
    }
    this.sessionRules = JSON.parse(JSON.stringify(snap));
  }

  // [P1 + D6] PBE Online Rule Mining from user-confirmed / manual connections
  learnConnection(instA, portNameA, instB, portNameB) {
    if (!instA || !instB || !portNameA || !portNameB) return;
    const pA = instA.getPort(portNameA), pB = instB.getPort(portNameB);
    if (!pA || !pB) return;
    const mA = ensurePortMeta(pA, instA.getEvalParams?.() || {});
    const mB = ensurePortMeta(pB, instB.getEvalParams?.() || {});

    const learnDir = (sInst, sMeta, dInst, dMeta) => {
      const sToks = sMeta.tokens;
      const dToks = dMeta.tokens;
      let sufLen = 0;
      while (sufLen < sToks.length && sufLen < dToks.length &&
        sToks[sToks.length - 1 - sufLen] === dToks[dToks.length - 1 - sufLen]) {
        sufLen++;
      }
      if (sufLen >= 1 && sToks.length > sufLen && dToks.length > sufLen) {
        const sPfx = sToks.slice(0, sToks.length - sufLen).join('_');
        const dPfx = dToks.slice(0, dToks.length - sufLen).join('_');

        const sNumM = sPfx.match(/^([a-z_]*)(\d+)(.*)$/);
        const dInstNumM = (dInst.instanceName || '').match(/^(.*?)(\d+)$/);
        let slotTemplate = null;
        if (sNumM && dInstNumM && sNumM[2] === dInstNumM[2]) {
          slotTemplate = {
            srcMod: sInst.moduleName,
            dstMod: dInst.moduleName,
            srcBefore: sNumM[1],
            srcAfter: sNumM[3],
            dstInstPrefix: dInstNumM[1],
            dstPfx: dPfx,
            isSlotRule: true,
          };
        }

        const rule = slotTemplate || {
          srcMod: sInst.moduleName,
          dstMod: dInst.moduleName,
          srcInstId: sInst.id,
          dstInstId: dInst.id,
          srcPfx: sPfx,
          dstPfx: dPfx,
          isSlotRule: false,
        };

        const existing = this.sessionRules.templateRules.find(r =>
          r.isSlotRule === rule.isSlotRule &&
          r.srcMod === rule.srcMod && r.dstMod === rule.dstMod &&
          r.dstPfx === rule.dstPfx &&
          (rule.isSlotRule
            ? (r.srcBefore === rule.srcBefore && r.srcAfter === rule.srcAfter && r.dstInstPrefix === rule.dstInstPrefix)
            : (r.srcInstId === rule.srcInstId && r.dstInstId === rule.dstInstId && r.srcPfx === rule.srcPfx))
        );
        if (existing) existing.hits++;
        else this.sessionRules.templateRules.push({ ...rule, hits: 1 });
      } else if (sToks.length >= 1 && dToks.length >= 1) {
        return { synA: sToks[sToks.length - 1], synB: dToks[dToks.length - 1] };
      }
      return null;
    };

    const s1 = learnDir(instA, mA, instB, mB);
    learnDir(instB, mB, instA, mA);
    // [audit C8] Increment symmetric synonym count ONCE per manual connection so min-support >= 2 is respected
    if (s1 && s1.synA !== s1.synB) {
      const k = s1.synA < s1.synB ? `${s1.synA}|${s1.synB}` : `${s1.synB}|${s1.synA}`;
      this.sessionRules.localSynonyms[k] = (this.sessionRules.localSynonyms[k] || 0) + 1;
    }
  }

  // [D6] Guardrail 1: require min support >= 2 consistent connections
  _checkPbeHit(instA, metaA, instB, metaB) {
    const checkDir = (sInst, sMeta, dInst, dMeta) => {
      const sCore = sMeta.core;
      const dCore = dMeta.core;
      for (const r of this.sessionRules.templateRules) {
        if ((r.hits || 0) < 2) continue; // [D6] min support >= 2
        if (r.srcMod !== sInst.moduleName || r.dstMod !== dInst.moduleName) continue;
        if (r.isSlotRule) {
          const dInstM = (dInst.instanceName || '').match(/^(.*?)(\d+)$/);
          if (!dInstM || dInstM[1] !== r.dstInstPrefix) continue;
          const slot = dInstM[2];
          const expectedSrcPfx = `${r.srcBefore}${slot}${r.srcAfter}`;
          if (sCore.startsWith(expectedSrcPfx + '_') && dCore.startsWith(r.dstPfx + '_')) {
            const sTail = sCore.slice(expectedSrcPfx.length + 1);
            const dTail = dCore.slice(r.dstPfx.length + 1);
            if (sTail && sTail === dTail) return true;
          }
        } else if (r.srcInstId === sInst.id && r.dstInstId === dInst.id) {
          if (sCore.startsWith(r.srcPfx + '_') && dCore.startsWith(r.dstPfx + '_')) {
            const sTail = sCore.slice(r.srcPfx.length + 1);
            const dTail = dCore.slice(r.dstPfx.length + 1);
            if (sTail && sTail === dTail) return true;
          }
        }
      }
      return false;
    };
    return checkDir(instA, metaA, instB, metaB) || checkDir(instB, metaB, instA, metaA);
  }

  // [v3.6 1.1 + P1-06] Evaluate effective bit width of a port slice (handling unpacked / 2D packed / 1D slices)
  _sliceBits(sliceStr, port = null, evalParams = {}) {
    if (!sliceStr) return null;
    if (port && typeof _slicePortShape === 'function' && typeof portWidthBits === 'function') {
      const sh = _slicePortShape(port, sliceStr, evalParams || {});
      const b = portWidthBits({ ...port, width: sh.width, dimensions: sh.dimensions }, evalParams || {});
      if (b != null) return b;
    }
    const m = String(sliceStr).trim().match(/^\[\s*(-?\d+)\s*(?::\s*(-?\d+)\s*)?\]$/);
    if (!m) return null;
    if (m[2] == null) return 1;
    return Math.abs(parseInt(m[1], 10) - parseInt(m[2], 10)) + 1;
  }

  // ===== Section 6.1 + [D1]: Hard Gates =====
  checkHardGates(instA, portA, instB, portB, ctx = {}) {
    if (!portA || !portB) return { ok: false, reason: 'missing_port' };

    // 1. Direction gate
    const dA = portA.direction, dB = portB.direction;
    const dirOk =
      (dA === 'output' && dB === 'input') ||
      (dA === 'input' && dB === 'output') ||
      (dA === 'inout' && dB === 'inout') ||
      (dA === 'interface' && dB === 'interface');
    if (!dirOk) return { ok: false, reason: 'dir_mismatch' };

    // 2. Interface gate
    if (dA === 'interface') {
      if (portA.ifType && portB.ifType && portA.ifType !== portB.ifType) {
        return { ok: false, reason: 'if_type_mismatch' };
      }
      const modA = typeof parser !== 'undefined' ? parser.getModule?.(instA.moduleKey) : null;
      const modB = typeof parser !== 'undefined' ? parser.getModule?.(instB.moduleKey) : null;
      const isIfA = !!(modA?.isInterface || instA.isInterface);
      const isIfB = !!(modB?.isInterface || instB.isInterface);
      if (isIfA && isIfB) return { ok: false, reason: 'both_interface_inst' };
      if (!isIfA && !isIfB) {
        // [mica_wrap 1.2 + micanew P1 #16 + audit C5] Allow complementary modports; block same modport (including monitor<->monitor)
        if (portA.ifModport && portB.ifModport && portA.ifModport === portB.ifModport) {
          return { ok: false, reason: 'same_modport' };
        }
        const ifType = portA.ifType || portB.ifType || '';
        const ifDef = ifType && typeof parser !== 'undefined' ? Object.values(parser.modules || {}).find(m => m.isInterface && m.name === ifType) : null;
        if (ifDef && (ifDef.ports || []).some(p => p.direction !== 'interface')) {
          return { ok: false, reason: 'if_has_ports' };
        }
        return { ok: true };
      }
      if (portA.ifModport && portB.ifModport && portA.ifModport !== portB.ifModport && (isIfA || isIfB)) {
        return { ok: false, reason: 'modport_mismatch' };
      }
      return { ok: true };
    }

    const mA = ensurePortMeta(portA, instA.getEvalParams?.() || {});
    const mB = ensurePortMeta(portB, instB.getEvalParams?.() || {});

    // 2.5 [D1] Differential pair hard gate: p <-> p, n <-> n only; never diffPair <-> single-ended
    if (mA.isDiffPair || mB.isDiffPair) {
      if (!mA.isDiffPair || !mB.isDiffPair || mA.diffPol !== mB.diffPol) {
        return { ok: false, reason: 'diff_pair_mismatch' };
      }
    }

    // 3. Custom SV type gate
    if (mA.type && mB.type && mA.type !== mB.type) {
      return { ok: false, reason: 'type_mismatch' };
    }

    // 3.5 [v3.7 P1-11] Parity/check sideband isolation: never match parity group with non-parity group
    if (ctx?.grpA && ctx?.grpB && !!ctx.grpA.isParitySideband !== !!ctx.grpB.isParitySideband) {
      return { ok: false, reason: 'parity_sideband_mismatch' };
    }
    const _isParName = nm => /(?:^|_)(?:par|parity|chk|check|ecc|crc)(?:$|_|\d)/i.test(String(nm || ''));
    if (_isParName(portA.name) !== _isParName(portB.name)) {
      return { ok: false, reason: 'parity_sideband_mismatch' };
    }

    // 4. Scalar vs Bus isolation (1-bit control vs >1-bit bus; [v3.6 1.1] use per-slot slice width if present)
    const sliceA = ctx?.grpA?.slotMeta?.portSlices?.[portA.name] || null;
    const sliceB = ctx?.grpB?.slotMeta?.portSlices?.[portB.name] || null;
    const effBitsA = sliceA ? (this._sliceBits(sliceA, portA, instA.getEvalParams?.() || {}) ?? mA.bits) : mA.bits;
    const effBitsB = sliceB ? (this._sliceBits(sliceB, portB, instB.getEvalParams?.() || {}) ?? mB.bits) : mB.bits;
    const effScalarA = sliceA ? (effBitsA === 1) : mA.isScalar;
    const effScalarB = sliceB ? (effBitsB === 1) : mB.isScalar;
    if ((effScalarA && effBitsB != null && effBitsB > 1) ||
        (effScalarB && effBitsA != null && effBitsA > 1)) {
      return { ok: false, reason: 'scalar_vs_bus' };
    }

    // 5. Anti-semantic mutual exclusion table (incl. [v3 #3] clk/rst never connects to non-clk/rst)
    if ((mA.infraKind === 'clk' && mB.infraKind !== 'clk') ||
        (mB.infraKind === 'clk' && mA.infraKind !== 'clk') ||
        (mA.infraKind === 'rst' && mB.infraKind !== 'rst') ||
        (mB.infraKind === 'rst' && mA.infraKind !== 'rst')) {
      return { ok: false, reason: 'clk_rst_mismatch' };
    }
    if (this._isAntiSemanticPair(mA, mB)) {
      return { ok: false, reason: 'anti_semantic' };
    }

    return { ok: true };
  }

  _isAntiSemanticPair(mA, mB) {
    const tA = mA.tokens, tB = mB.tokens;
    const lastA = tA[tA.length - 1] || '', lastB = tB[tB.length - 1] || '';
    const last2A = tA.length >= 2 ? `${tA[tA.length - 2]}_${lastA}` : lastA;
    const last2B = tB.length >= 2 ? `${tB[tB.length - 2]}_${lastB}` : lastB;

    if (_ANTI_SEMANTIC_PAIRS.has(`${lastA}:${lastB}`) ||
        _ANTI_SEMANTIC_PAIRS.has(`${last2A}:${last2B}`) ||
        _ANTI_SEMANTIC_PAIRS.has(`${lastA}:${last2B}`) ||
        _ANTI_SEMANTIC_PAIRS.has(`${last2A}:${lastB}`)) {
      return true;
    }

    const hasTxClkA = tA.includes('tx') && tA.some(t => /clk/.test(t));
    const hasRxClkA = tA.includes('rx') && tA.some(t => /clk/.test(t));
    const hasTxClkB = tB.includes('tx') && tB.some(t => /clk/.test(t));
    const hasRxClkB = tB.includes('rx') && tB.some(t => /clk/.test(t));
    if ((hasTxClkA && hasRxClkB) || (hasRxClkA && hasTxClkB)) return true;

    const isAwA = tA.some(t => t === 'aw' || /^aw(?:addr|valid|ready|id|len|size|burst|lock|cache|prot|qos|region|user)$/.test(t));
    const isArA = tA.some(t => t === 'ar' || /^ar(?:addr|valid|ready|id|len|size|burst|lock|cache|prot|qos|region|user)$/.test(t));
    const isAwB = tB.some(t => t === 'aw' || /^aw(?:addr|valid|ready|id|len|size|burst|lock|cache|prot|qos|region|user)$/.test(t));
    const isArB = tB.some(t => t === 'ar' || /^ar(?:addr|valid|ready|id|len|size|burst|lock|cache|prot|qos|region|user)$/.test(t));
    if ((isAwA && isArB) || (isArA && isAwB)) return true;

    return false;
  }

  // ===== Group Prefix/Suffix Stripping =====
  _computeGroupAffixes(inst, portNames) {
    if (!portNames || portNames.length < 2) return { lcp: [], lcs: [] };
    const tokLists = portNames.map(n => {
      const p = inst.getPort(n);
      return p ? ensurePortMeta(p, inst.getEvalParams?.() || {}).tokens : _tokenize(n);
    });
    let lcp = [...tokLists[0]];
    for (let i = 1; i < tokLists.length; i++) {
      let k = 0;
      while (k < lcp.length && k < tokLists[i].length && lcp[k] === tokLists[i][k]) k++;
      lcp = lcp.slice(0, k);
      if (!lcp.length) break;
    }
    const minLen = Math.min(...tokLists.map(t => t.length));
    if (lcp.length >= minLen) lcp = lcp.slice(0, Math.max(0, minLen - 1));

    let lcs = [...tokLists[0]];
    for (let i = 1; i < tokLists.length; i++) {
      let k = 0;
      while (k < lcs.length && k < tokLists[i].length &&
        lcs[lcs.length - 1 - k] === tokLists[i][tokLists[i].length - 1 - k]) k++;
      lcs = lcs.slice(lcs.length - k);
      if (!lcs.length) break;
    }
    if (lcp.length + lcs.length >= minLen) lcs = [];
    return { lcp, lcs };
  }

  _stripAffixes(tokens, affixes) {
    let out = [...tokens];
    if (affixes.lcp.length && out.length > affixes.lcp.length) {
      let ok = true;
      for (let i = 0; i < affixes.lcp.length; i++) {
        if (out[i] !== affixes.lcp[i]) { ok = false; break; }
      }
      if (ok) out = out.slice(affixes.lcp.length);
    }
    if (affixes.lcs.length && out.length > affixes.lcs.length) {
      let ok = true;
      for (let i = 0; i < affixes.lcs.length; i++) {
        if (out[out.length - 1 - i] !== affixes.lcs[affixes.lcs.length - 1 - i]) { ok = false; break; }
      }
      if (ok) out = out.slice(0, out.length - affixes.lcs.length);
    }
    return out.length ? out : tokens;
  }

  _flipPerspective(tokens) {
    const joined = tokens.join('_');
    if (_PERSPECTIVE_FLIP[joined]) return _PERSPECTIVE_FLIP[joined];
    return tokens.map(t => _PERSPECTIVE_FLIP[t] || t).join('_');
  }

  _tokenLcsRatio(a, b) {
    if (!a.length || !b.length) return 0;
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const sim = _tokenSim(a[i - 1], b[j - 1]);
        if (sim >= 0.65) dp[i][j] = dp[i - 1][j - 1] + sim;
        else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
    return dp[m][n] / Math.max(m, n);
  }

  // [D4 + v3.7 P2-02] Runtime canvas clock-net domain resolution (labels net by real driver inst.port or custom netName)
  _getInstClkNet(inst, existingConns) {
    if (!existingConns || !existingConns.length || !inst.clocks || !inst.clocks.length) return null;
    for (const clkName of inst.clocks) {
      const root = this._traceNetRoot(inst.id, clkName, existingConns);
      if (root) return { name: root.label || clkName, net: root.net };
    }
    return null;
  }

  _traceNetRoot(instId, portName, existingConns) {
    if (!existingConns || !existingConns.length) return null;
    const visited = new Set();
    const queue = [`${instId}::${portName}`];
    let root = null;
    let customNet = null;
    let driverLabel = null;
    const _instLabel = (id, pn) => {
      const obj = typeof instances !== 'undefined' && instances ? instances[id] : null;
      return `${obj?.instanceName || id}.${pn}`;
    };
    while (queue.length) {
      const key = queue.shift();
      if (visited.has(key)) continue;
      visited.add(key);
      if (!root || key < root) root = key;
      const [id, pn] = key.split('::');
      if (!driverLabel && typeof instances !== 'undefined' && instances?.[id]?.getPort?.(pn)?.direction === 'output') {
        driverLabel = _instLabel(id, pn);
      }
      for (const c of existingConns) {
        if (c.srcInst === id && c.srcPort === pn) {
          if (!customNet && c.netName && String(c.netName).trim()) customNet = String(c.netName).trim();
          queue.push(`${c.dstInst}::${c.dstPort}`);
        }
        if (c.dstInst === id && c.dstPort === pn) {
          if (!customNet && c.netName && String(c.netName).trim()) customNet = String(c.netName).trim();
          queue.push(`${c.srcInst}::${c.srcPort}`);
        }
      }
    }
    if (visited.size <= 1) return null;
    const [rid, rpn] = root.split('::');
    return { net: root, label: customNet || driverLabel || _instLabel(rid, rpn) };
  }

  // ===== Section 6.3 + [D4/D6]: Explainable Linear Feature Scoring =====
  scorePortPair(instA, portA, instB, portB, ctx = {}) {
    const gate = this.checkHardGates(instA, portA, instB, portB, ctx);
    if (!gate.ok) return { score: -Infinity, reasons: [gate.reason], warnings: [] };

    if (portA.direction === 'interface') {
      // [audit C5] Score SV interfaces using port-name & instance-prefix similarity on top of base 85
      const tA = new Set(_tokenize(portA.name));
      const tB = new Set(_tokenize(portB.name));
      let shared = 0;
      for (const t of tA) if (tB.has(t) && t.length > 1) shared++;
      const simBonus = Math.min(10, shared * 3);
      return { score: 85 + simBonus, rawScore: 85 + simBonus, reasons: ['interface_exact'], warnings: [] };
    }

    const mA = ensurePortMeta(portA, instA.getEvalParams?.() || {});
    const mB = ensurePortMeta(portB, instB.getEvalParams?.() || {});
    const reasons = [];
    const warnings = [];
    let baseScore = 0;
    let pbeRecalled = false;

    // 1. Protocol sigMap exact recall (+90) + [v3 #4] hard-reject mismatched canonical signals in same family
    const gA = ctx.grpA, gB = ctx.grpB;
    let protoHit = false;
    if (gA?.protocol && gB?.protocol) {
      const famA = gA.family || (typeof grouper !== 'undefined' ? grouper.protocols[gA.protocol]?.family : gA.protocol);
      const famB = gB.family || (typeof grouper !== 'undefined' ? grouper.protocols[gB.protocol]?.family : gB.protocol);
      const isUartPeer = famA === 'UART' && famB === 'UART';
      const _CROSS_PAIRS_BY_FAM = {
        UART: _UART_CROSS_PAIRS,
        Wishbone: new Set(['wb_dat_o:wb_dat_i', 'wb_dat_i:wb_dat_o']),
        I2C: new Set(['scl_out:scl_in', 'scl_in:scl_out', 'sda_out:sda_in', 'sda_in:sda_out']),
        I2S: new Set(['sd_out:sd_in', 'sd_in:sd_out']),
        GPIO: new Set(['gpio_o:gpio_i', 'gpio_i:gpio_o']),
      };
      const famCross = _CROSS_PAIRS_BY_FAM[famA];
      const roleCompat = isUartPeer || !gA.role || !gB.role || gA.role !== gB.role || gA.role === 'monitor' || gB.role === 'monitor';
      if (famA && famA === famB && roleCompat) {
        const sigA = gA.sigMap?.[portA.name] || (typeof grouper !== 'undefined' && grouper.protocols[gA.protocol]
          ? grouper._protoSignalMatch(mA.core, grouper.protocols[gA.protocol].signals) : null);
        const sigB = gB.sigMap?.[portB.name] || (typeof grouper !== 'undefined' && grouper.protocols[gB.protocol]
          ? grouper._protoSignalMatch(mB.core, grouper.protocols[gB.protocol].signals) : null);
        if (sigA && sigB) {
          // [mica3 #3 + audit C3] Support direct Master/Slave/Monitor AND protocol crossover pairs (UART, Wishbone, I2C, I2S, GPIO)
          if (sigA === sigB) {
            baseScore = Math.max(baseScore, 90);
            protoHit = true;
            reasons.push(`${gA.protocol}:${sigA}`);
            if (gA.role && gB.role && gA.role !== gB.role) baseScore += 5;
          } else if (famCross && famCross.has(`${sigA}:${sigB}`)) {
            baseScore = Math.max(baseScore, 90);
            protoHit = true;
            reasons.push(`${famA}:${sigA}↔${sigB}`);
          } else {
            // [v3 #4] Hard-block mismatched standard protocol signals (e.g. awqos vs awregion, tstrb vs tkeep)
            return { score: -Infinity, reasons: ['proto_sig_mismatch'], warnings: [] };
          }
        }
      }
    }

    // 2. Stripped local exact / synonym / perspective flip / TF-IDF token similarity
    const localToksA = ctx.affixesA ? this._stripAffixes(mA.tokens, ctx.affixesA) : mA.tokens;
    const localToksB = ctx.affixesB ? this._stripAffixes(mB.tokens, ctx.affixesB) : mB.tokens;
    const localA = localToksA.join('_');
    const localB = localToksB.join('_');

    if (!protoHit) {
      const canonA = _LOCAL_SYNONYMS[localA] || localA;
      const canonB = _LOCAL_SYNONYMS[localB] || localB;
      const synKey = localA < localB ? `${localA}|${localB}` : `${localB}|${localA}`;
      const pbeSynHits = this.sessionRules.localSynonyms[synKey] || 0;

      if (localA === localB) {
        baseScore = Math.max(baseScore, 80);
        reasons.push('local_exact');
      } else if (canonA === canonB) {
        baseScore = Math.max(baseScore, 76);
        reasons.push('local_synonym');
      } else if (this._flipPerspective(localToksA) === localB || this._flipPerspective(localToksB) === localA) {
        baseScore = Math.max(baseScore, 75);
        reasons.push('perspective_flip');
      } else if (mA.infraKind !== 'none' && mA.infraKind === mB.infraKind) {
        // [v3 #3 + mica3 #4] Bus-domain-aware clk/rst qualifiers (aclk!=pclk, aresetn!=presetn); regular token sim + +10 for others
        const idfFn = typeof corpus !== 'undefined' && corpus ? t => corpus.idf(t) : null;
        if (mA.infraKind === 'clk' || mA.infraKind === 'rst') {
          const baseStrip = t => /^(?:clk|clock|rst|reset|rstn|resetn|n|b|l)$/i.test(t);
          const domainMap = {
            aclk: 'axi', aresetn: 'axi', areset: 'axi',
            pclk: 'apb', presetn: 'apb', preset: 'apb',
            hclk: 'ahb', hresetn: 'ahb', hreset: 'ahb',
            sclk: 'spi', tck: 'jtag', trst: 'jtag', ntrst: 'jtag',
            swclk: 'swd', smclk: 'smbus', atclk: 'atb', atresetn: 'atb',
          };
          const extractQuals = toks => {
            const out = [];
            for (const t of toks) {
              if (domainMap[t]) out.push(domainMap[t]);
              else if (!baseStrip(t)) out.push(t);
            }
            return out;
          };
          const qA = extractQuals(localToksA);
          const qB = extractQuals(localToksB);
          if (qA.length === 0 || qB.length === 0) {
            baseScore = Math.max(baseScore, 75);
            reasons.push(`infra:${mA.infraKind}`);
          } else {
            // Compare raw/domain qualifiers directly (without collapsing pclk/aclk via _TOKEN_CANONICAL)
            const setB = new Set(qB);
            let inter = 0;
            for (const q of qA) if (setB.has(q)) inter++;
            const union = new Set([...qA, ...qB]).size;
            const qSim = union > 0 ? inter / union : 0;
            if (qSim >= 0.5) {
              baseScore = Math.max(baseScore, Math.round(70 + qSim * 15));
              reasons.push(`infra:${mA.infraKind}`);
            } else {
              // Conflicting domains/qualifiers (e.g. aclk vs pclk, clk_pcie vs clk_apb) -> keep below medium threshold
              baseScore = Math.max(baseScore, Math.round(qSim * 35));
            }
          }
        } else {
          const softJac = _softJaccard(localToksA, localToksB, idfFn);
          const lcs = this._tokenLcsRatio(localToksA, localToksB);
          const tokScore = Math.round(softJac * 45 + lcs * 20) + 10;
          if (tokScore > baseScore) {
            baseScore = tokScore;
            if (tokScore >= 35) reasons.push(`infra:${mA.infraKind}`);
          }
        }
      } else {
        const idfFn = typeof corpus !== 'undefined' && corpus ? t => corpus.idf(t) : null;
        const softJac = _softJaccard(localToksA, localToksB, idfFn);
        const lcs = this._tokenLcsRatio(localToksA, localToksB);
        const tokScore = Math.round(softJac * 45 + lcs * 20);
        if (tokScore > baseScore) {
          baseScore = tokScore;
          if (tokScore >= 25) reasons.push(`tok_sim:${tokScore}`);
        }
      }

      // 3. [P1 + D6] PBE rule hit (min support >= 2; when PBE is the recall driver, cap final score at <= 75)
      if (baseScore < 75 && (this._checkPbeHit(instA, mA, instB, mB) || pbeSynHits >= 2)) {
        baseScore = 75;
        pbeRecalled = true;
        reasons.push('PBE');
      }
    }

    let score = baseScore;

    // 4. Cross-entity instance prefix bonus (+25)
    if (ctx.instPrefixCrossHit) {
      score += 25;
      reasons.push(`inst(${ctx.instPrefixCrossHit})`);
    }

    // 5. Width exact (+10) or multi-bit width mismatch soft penalty (-15) ([v3.6 1.1 + v3.7 P1-11/P1-13] real src->dst direction + hard cap <=79)
    const sA = ctx.grpA?.slotMeta?.portSlices?.[portA.name] || null;
    const sB = ctx.grpB?.slotMeta?.portSlices?.[portB.name] || null;
    const bitsA = sA ? (this._sliceBits(sA, portA, instA.getEvalParams?.() || {}) ?? mA.bits) : mA.bits;
    const bitsB = sB ? (this._sliceBits(sB, portB, instB.getEvalParams?.() || {}) ?? mB.bits) : mB.bits;
    const widthMismatched = bitsA != null && bitsB != null && bitsA !== bitsB;
    if (bitsA != null && bitsB != null) {
      if (bitsA === bitsB) {
        score += 10;
        reasons.push(`${bitsA}b`);
      } else if (bitsA > 1 && bitsB > 1) {
        score -= 15;
        const aIsSrc = portA.direction === 'output' || portB.direction === 'input';
        const wSrc = aIsSrc ? bitsA : bitsB;
        const wDst = aIsSrc ? bitsB : bitsA;
        warnings.push(`${wSrc}b→${wDst}b`);
      }
    }

    // 6. Parameter symbol match (+10)
    if (mA.paramSymbols.length && mB.paramSymbols.length) {
      const sharedSym = mA.paramSymbols.find(s => mB.paramSymbols.includes(s));
      if (sharedSym) {
        score += 10;
        reasons.push(`param:${sharedSym}`);
      }
    }

    // 7. [D4] Runtime canvas clock-net domain (+10 same net, -25 + CDC warning on different connected nets)
    if (mA.infraKind !== 'clk' && mB.infraKind !== 'clk' && mA.infraKind !== 'rst' && mB.infraKind !== 'rst') {
      const domA = ctx.clkDomA !== undefined ? ctx.clkDomA : this._getInstClkNet(instA, ctx.existingConns);
      const domB = ctx.clkDomB !== undefined ? ctx.clkDomB : this._getInstClkNet(instB, ctx.existingConns);
      if (domA && domB) {
        if (domA.net === domB.net) {
          score += 10;
          reasons.push(`clk_dom:${domA.name}`);
        } else {
          score -= 25;
          warnings.push(`CDC:${domA.name}≠${domB.name}`);
        }
      }
    }

    // 8. Polarity mismatch soft penalty (-35)
    if (!mA.isDiffPair && !mB.isDiffPair && mA.activeLow !== mB.activeLow) {
      const polaritySensitive = mA.infraKind === 'rst' || mB.infraKind === 'rst' ||
        /(?:en|rst|reset|cs|ce|we|oe|irq|valid|vld|ack|req)/.test(mA.core) ||
        /(?:en|rst|reset|cs|ce|we|oe|irq|valid|vld|ack|req)/.test(mB.core);
      if (polaritySensitive) {
        score -= 35;
        warnings.push('pol');
      }
    }

    // 9. Relative declaration order tie-breaker (+3)
    if (ctx.relOrderA != null && ctx.relOrderB != null && Math.abs(ctx.relOrderA - ctx.relOrderB) <= 0.15) {
      score += 3;
    }

    // 10. [P2] Group exclusive context bonus (Round 2 BP)
    if (ctx.exclusiveCtxBonus) {
      score += 15;
      reasons.push('group_ctx_bp');
    }

    // [D6 + v3.7 P1-11] Hard caps: PBE <= 75; resolved width mismatch ALWAYS <= 79 (never auto-connects in high tier)
    let clamped = Math.max(0, Math.min(100, Math.round(score)));
    if (widthMismatched) {
      clamped = Math.min(clamped, 79);
      score = Math.min(score, 79);
    }
    if (pbeRecalled) {
      clamped = Math.min(clamped, 75);
      score = Math.min(score, 75);
    }
    return { score: clamped, rawScore: score, reasons, warnings, pbeRecalled };
  }

  _checkInstPrefixCross(grp, peerInst) {
    if (!grp || !peerInst) return null;
    const stop = new Set(['u', 'i', 'inst', 'mod', 'module', 'top', 'sub', 'axi', 'axi4', 'axi3', 'apb', 'ahb', 'wr', 'rd', 'm', 's', 'mst', 'slv', 'if', 'bus', 'grp', 'cfg', 'ctrl']);
    const peerToks = new Set([
      ..._tokenize(peerInst.instanceName || ''),
      ..._tokenize(peerInst.moduleName || ''),
    ].filter(t => t.length >= 2 && !stop.has(t)));
    if (!peerToks.size) return null;

    const grpToks = [
      ..._tokenize(grp.residualKey || ''),
      ..._tokenize(grp.name || ''),
    ].filter(t => t.length >= 2 && !stop.has(t));

    for (const t of grpToks) {
      if (peerToks.has(t)) return t;
    }
    return null;
  }

  // [D7] Bipartite Solver with HUNGARIAN_LIMIT = 128 + Top-K Sparse Inverted-Index Recall
  _solveBipartite(instA, portsA, instB, portsB, scoreFn) {
    const N = portsA.length, M = portsB.length;
    if (N === 0 || M === 0) return [];

    // Small/medium scale: exact O(N^3) Hungarian
    if (Math.max(N, M) <= HUNGARIAN_LIMIT) {
      const SZ = Math.max(N, M);
      const cost = Array.from({ length: SZ }, () => Array(SZ).fill(1e6));
      const det = Array.from({ length: N }, () => Array(M).fill(null));
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < M; j++) {
          const res = scoreFn(portsA[i], portsB[j], i, j);
          det[i][j] = res;
          if (res.score >= 50) cost[i][j] = -res.rawScore;
        }
      }
      const assign = hungarian(cost);
      const out = [];
      for (let i = 0; i < N; i++) {
        const j = assign[i];
        if (j < 0 || j >= M || cost[i][j] >= 1e6) continue;
        out.push({ i, j, detail: det[i][j] });
      }
      return out;
    }

    // [D7 + v3 #18] Large scale (> 128): Token inverted-index Top-K sparse recall (with canonical & perspective-flip keys)
    const evalA = instA.getEvalParams?.() || {};
    const evalB = instB.getEvalParams?.() || {};
    const invIndex = new Map(); // token/canonical/flip -> [j, ...]
    const byCoreB = new Map();  // exact core -> [j, ...]
    const addInv = (key, j) => {
      if (!key) return;
      if (!invIndex.has(key)) invIndex.set(key, []);
      invIndex.get(key).push(j);
    };
    for (let j = 0; j < M; j++) {
      const mB = ensurePortMeta(portsB[j], evalB);
      if (!byCoreB.has(mB.core)) byCoreB.set(mB.core, []);
      byCoreB.get(mB.core).push(j);
      const seenKeys = new Set();
      for (const tok of mB.tokens) {
        for (const k of [tok, _TOKEN_CANONICAL[tok], _PERSPECTIVE_FLIP[tok]]) {
          if (k && !seenKeys.has(k)) { seenKeys.add(k); addInv(k, j); }
        }
      }
    }

    const sparseEdges = [];
    for (let i = 0; i < N; i++) {
      const mA = ensurePortMeta(portsA[i], evalA);
      const candCounts = new Map();
      // Exact core match first
      for (const j of (byCoreB.get(mA.core) || [])) {
        candCounts.set(j, (candCounts.get(j) || 0) + 10);
      }
      // Shared token/canonical/flip inverted index
      const queryKeys = new Set();
      for (const tok of mA.tokens) {
        queryKeys.add(tok);
        if (_TOKEN_CANONICAL[tok]) queryKeys.add(_TOKEN_CANONICAL[tok]);
        if (_PERSPECTIVE_FLIP[tok]) queryKeys.add(_PERSPECTIVE_FLIP[tok]);
      }
      for (const qk of queryKeys) {
        const list = invIndex.get(qk);
        if (!list || list.length > 256) continue;
        for (const j of list) {
          candCounts.set(j, (candCounts.get(j) || 0) + 1);
        }
      }
      if (!candCounts.size) continue;
      // Pick top SPARSE_TOP_K candidates by token overlap count
      const topCands = [...candCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, SPARSE_TOP_K);

      for (const [j] of topCands) {
        const res = scoreFn(portsA[i], portsB[j], i, j);
        if (res.score >= 50) {
          sparseEdges.push({ i, j, detail: res });
        }
      }
    }

    // Global descending greedy assignment (O(E log E))
    sparseEdges.sort((a, b) => b.detail.rawScore - a.detail.rawScore || b.detail.score - a.detail.score);
    const usedI = new Set(), usedJ = new Set();
    const out = [];
    for (const edge of sparseEdges) {
      if (usedI.has(edge.i) || usedJ.has(edge.j)) continue;
      usedI.add(edge.i);
      usedJ.add(edge.j);
      out.push(edge);
    }
    return out;
  }

  // ===== Match a single Group Pair =====
  matchGroupPair(instA, grpA, instB, grpB, opts = {}) {
    const existingConns = opts.existingConns || (typeof connections !== 'undefined' ? connections : []);
    const blockedA = opts.blockedA || this._getBlockedInputs(instA, existingConns);
    const blockedB = opts.blockedB || this._getBlockedInputs(instB, existingConns);

    const isSlotBlocked = (instObj, grpObj, pn, blockedSet) => {
      const sl = grpObj?.slotMeta?.portSlices?.[pn] || null;
      if (!sl) return blockedSet.has(pn);
      if (blockedSet.has(pn) || blockedSet.has(`${pn}::${sl}`)) return true;
      const isIn = instObj.getPort(pn)?.direction === 'input';
      if (isIn && ((instObj._constSlices?.[pn] || []).some(x => x.slice === sl) || (instObj._sliceTopTies?.[pn] || []).some(x => x.slice === sl))) return true;
      for (const c of existingConns) {
        if (c.dstInst === instObj.id && c.dstPort === pn && (c.dstSlice || null) === sl) {
          if (isIn) return true;
        }
      }
      return false;
    };
    const portsA = (grpA.portNames || []).filter(n => !isSlotBlocked(instA, grpA, n, blockedA)).map(n => instA.getPort(n)).filter(Boolean);
    const portsB = (grpB.portNames || []).filter(n => !isSlotBlocked(instB, grpB, n, blockedB)).map(n => instB.getPort(n)).filter(Boolean);
    if (!portsA.length || !portsB.length) return { high: [], medium: [], all: [], avgScore: 0, matchedRatio: 0 };

    const affixesA = this._computeGroupAffixes(instA, grpA.portNames);
    const affixesB = this._computeGroupAffixes(instB, grpB.portNames);
    const crossHit = this._checkInstPrefixCross(grpA, instB) || this._checkInstPrefixCross(grpB, instA);
    const clkDomA = this._getInstClkNet(instA, existingConns);
    const clkDomB = this._getInstClkNet(instB, existingConns);

    const N = portsA.length, M = portsB.length;
    const solved = this._solveBipartite(instA, portsA, instB, portsB, (pA, pB, i, j) =>
      this.scorePortPair(instA, pA, instB, pB, {
        grpA, grpB, affixesA, affixesB,
        instPrefixCrossHit: crossHit,
        existingConns, clkDomA, clkDomB,
        relOrderA: N > 1 ? i / (N - 1) : 0,
        relOrderB: M > 1 ? j / (M - 1) : 0,
      })
    );

    const matched = [];
    const usedA = new Set(), usedB = new Set();
    const grpCat = (grpA?.protocol && grpB?.protocol) ? 'protocol' : 'heuristic';
    for (const { i, j, detail } of solved) {
      usedA.add(portsA[i].name);
      usedB.add(portsB[j].name);
      const slA = grpA.slotMeta?.portSlices?.[portsA[i].name] || null;
      const slB = grpB.slotMeta?.portSlices?.[portsB[j].name] || null;
      matched.push(this._orientEdge(instA, portsA[i], instB, portsB[j], detail, grpA.name, grpB.name, grpCat, slA, slB));
    }

    // [P2] Round 2 BP: Group -> Port exclusive context bonus for 1..2 leftover ports in locked high-conf group
    const matchedRatio = matched.length / Math.max(1, Math.min(N, M));
    const remA = portsA.filter(p => !usedA.has(p.name));
    const remB = portsB.filter(p => !usedB.has(p.name));
    if (opts.enableRound2 !== false && matchedRatio >= 0.5 && matched.length >= 2 &&
        remA.length >= 1 && remA.length <= 2 && remB.length >= 1 && remB.length <= 2) {
      const r2Solved = this._solveBipartite(instA, remA, instB, remB, (pA, pB) =>
        this.scorePortPair(instA, pA, instB, pB, {
          grpA, grpB, affixesA, affixesB,
          instPrefixCrossHit: crossHit,
          existingConns, clkDomA, clkDomB,
          exclusiveCtxBonus: true,
        })
      );
      for (const { i, j, detail } of r2Solved) {
        const capped = { ...detail, score: Math.min(79, detail.score) };
        const slA = grpA.slotMeta?.portSlices?.[remA[i].name] || null;
        const slB = grpB.slotMeta?.portSlices?.[remB[j].name] || null;
        matched.push(this._orientEdge(instA, remA[i], instB, remB[j], capped, grpA.name, grpB.name, grpCat, slA, slB));
      }
    }

    const highThresh = typeof opts.highThreshold === 'number' ? opts.highThreshold : 80;
    const high = matched.filter(e => e.score >= highThresh);
    const medium = matched.filter(e => e.score >= 50 && e.score < highThresh);
    const avgScore = matched.length ? matched.reduce((s, e) => s + e.score, 0) / matched.length : 0;
    return { high, medium, all: matched, avgScore, matchedRatio, crossHit };
  }

  _orientEdge(instA, portA, instB, portB, detail, grpAName, grpBName, category, sliceA = null, sliceB = null) {
    let srcInst = instA, srcPort = portA, dstInst = instB, dstPort = portB;
    let srcSlice = sliceA || null, dstSlice = sliceB || null;
    if (portA.direction === 'input' && portB.direction === 'output') {
      srcInst = instB; srcPort = portB; dstInst = instA; dstPort = portA;
      srcSlice = sliceB || null; dstSlice = sliceA || null;
    }
    const sm = ensurePortMeta(srcPort, srcInst.getEvalParams?.() || {});
    const dm = ensurePortMeta(dstPort, dstInst.getEvalParams?.() || {});
    const effSrcBits = srcSlice ? (this._sliceBits(srcSlice, srcPort, srcInst.getEvalParams?.() || {}) ?? sm.bits) : sm.bits;
    const effDstBits = dstSlice ? (this._sliceBits(dstSlice, dstPort, dstInst.getEvalParams?.() || {}) ?? dm.bits) : dm.bits;
    let cat = category;
    if (!cat) {
      if (sm.infraKind === 'clk' || sm.infraKind === 'rst' || dm.infraKind === 'clk' || dm.infraKind === 'rst') cat = 'clkrst';
      else cat = 'ungrouped';
    }
    return {
      srcInstId: srcInst.id,
      srcInstName: srcInst.instanceName,
      srcPort: srcPort.name,
      srcDir: srcPort.direction,
      srcBits: effSrcBits,
      srcSlice,
      dstInstId: dstInst.id,
      dstInstName: dstInst.instanceName,
      dstPort: dstPort.name,
      dstDir: dstPort.direction,
      dstBits: effDstBits,
      dstSlice,
      score: detail.score,
      rawScore: detail.rawScore,
      reasons: detail.reasons || [],
      warnings: detail.warnings || [],
      grpA: grpAName || null,
      grpB: grpBName || null,
      category: cat,
    };
  }

  _getBlockedInputs(inst, existingConns, partiallySlicedOut = null) {
    const blocked = new Set();
    for (const c of (existingConns || [])) {
      if (c.dstSlice) {
        if (partiallySlicedOut && c.dstInst === inst.id) {
          const p = inst.getPort(c.dstPort);
          if (p && p.direction === 'input') partiallySlicedOut.add(p.name);
        }
        continue; // [D9] Sliced multi-bit destinations can accept non-overlapping slices
      }
      if (c.srcInst === inst.id) {
        const p = inst.getPort(c.srcPort);
        if (p && p.direction === 'input') blocked.add(p.name);
      }
      if (c.dstInst === inst.id) {
        const p = inst.getPort(c.dstPort);
        if (p && p.direction === 'input') blocked.add(p.name);
      }
    }
    for (const [pn, tv] of Object.entries(inst._ties || {})) {
      if (tv) {
        const p = inst.getPort(pn);
        if (p && p.direction === 'input') blocked.add(pn);
      }
    }
    if (partiallySlicedOut) {
      for (const [pn, list] of Object.entries(inst._constSlices || {})) {
        if (Array.isArray(list) && list.length > 0 && inst.getPort(pn)?.direction === 'input') partiallySlicedOut.add(pn);
      }
      for (const [pn, list] of Object.entries(inst._sliceTopTies || {})) {
        if (Array.isArray(list) && list.length > 0 && inst.getPort(pn)?.direction === 'input') partiallySlicedOut.add(pn);
      }
    }
    return blocked;
  }

  _isBroadcastSource(inst, port) {
    if (!port || port.direction !== 'output') return false;
    const m = ensurePortMeta(port, inst.getEvalParams?.() || {});
    if (m.infraKind === 'clk' || m.infraKind === 'rst') return true;
    // [audit C6] Restrict DFT broadcast to control signals (never daisy-chained scan_out/tdo/done/fail)
    if (m.infraKind === 'dft') {
      return !/(?:scan_?out|so\d*$|tdo|done|fail|pass)/i.test(port.name);
    }
    if (/(?:crg|ccu|pll|clkgen|rstgen)/i.test(inst.moduleName || '') ||
        /(?:crg|ccu|pll|clkgen|rstgen)/i.test(inst.instanceName || '')) {
      // Never broadcast scalar outputs belonging to a protocol bus group (e.g. APB pready/pslverr)
      const inProtoGrp = (inst.portGroups || []).some(g => g.protocol && g.portNames?.includes(port.name));
      if (inProtoGrp) return false;
      return m.infraKind !== 'none' || m.isScalar;
    }
    return false;
  }

  // [D5 + audit C4 + v3.6 P2-07] Hub / Matrix / Crossbar role detection (dedup channel-split WR/RD siblings by residualKey)
  _isHubInstance(inst) {
    if (!inst) return false;
    if (_HUB_NAME_RE.test(inst.moduleName || '') || _HUB_NAME_RE.test(inst.instanceName || '')) {
      return true;
    }
    if ((inst.portGroups || []).some(g => g.slotMeta && g.slotMeta.slotCount >= 2)) {
      return true;
    }
    const famKeys = new Map();
    for (const g of (inst.portGroups || [])) {
      if (!g.protocol) continue;
      const fam = g.family || (typeof grouper !== 'undefined' ? grouper.protocols[g.protocol]?.family : g.protocol);
      if (!fam) continue;
      const rk = g.residualKey || g.name.replace(/^(?:WR|RD|SNP)_/i, '');
      if (!famKeys.has(fam)) famKeys.set(fam, new Set());
      famKeys.get(fam).add(rk);
      if (famKeys.get(fam).size >= 2) return true;
    }
    return false;
  }

  // ===== Section 6.5, 6.6 + [D5/D7]: Multi-Instance Unified Auto-Connect =====
  matchInstances(instList, opts = {}) {
    const existingConns = opts.existingConns || (typeof connections !== 'undefined' ? connections : []);
    // Ensure differential pairs are annotated on all participating instances
    for (const inst of instList) {
      if (inst && typeof annotateDiffPairs === 'function') {
        annotateDiffPairs(inst.ports, inst.getEvalParams?.() || {});
      }
    }

    // Sort deterministically by canvas spatial order (y, x, instanceName)
    const sortedInsts = [...instList].filter(Boolean).sort((a, b) =>
      (a.y - b.y) || (a.x - b.x) || (a.instanceName || '').localeCompare(b.instanceName || '')
    );

    // [D5] Detect Hub instances for K >= 3 topology bias
    const hubIds = new Set();
    for (const inst of sortedInsts) {
      if (this._isHubInstance(inst)) hubIds.add(inst.id);
    }
    const hasHubTopology = sortedInsts.length >= 3 && hubIds.size >= 1 && hubIds.size < sortedInsts.length;

    const highThresh = typeof opts.highThreshold === 'number' ? opts.highThreshold : 80;
    const high = [];
    const medium = [];
    const usedInputs = new Map();
    const usedScalarIf = new Map();
    const _isScalarNonMonIf = (instId, portName) => {
      const p = _getInst(instId)?.getPort?.(portName);
      return !!(p && p.direction === 'interface' && !(p.dimensions || []).length && !/monitor/i.test(p.ifModport || ''));
    };
    const _isMonIf = (instId, portName) => {
      const p = _getInst(instId)?.getPort?.(portName);
      return !!(p && p.direction === 'interface' && /monitor/i.test(p.ifModport || ''));
    };
    const instMap = new Map(sortedInsts.map(i => [i.id, i]));
    const _getInst = id => instMap.get(id) || (typeof instances !== 'undefined' ? instances[id] : null);
    const partiallySlicedInputs = new Map();
    for (const inst of sortedInsts) {
      const partSet = new Set();
      usedInputs.set(inst.id, this._getBlockedInputs(inst, existingConns, partSet));
      partiallySlicedInputs.set(inst.id, partSet);
      const ifSet = new Set();
      for (const [pn, tv] of Object.entries(inst._ties || {})) {
        if (tv && _isScalarNonMonIf(inst.id, pn)) ifSet.add(pn);
      }
      usedScalarIf.set(inst.id, ifSet);
    }
    const usedGroupKeys = new Set();
    const emittedPairs = new Set();
    // [mica4 P1-11 + audit C8 + mican P2-11 + v3.6 P1-07] Pre-populate emittedPairs and usedScalarIf (slice-aware)
    for (const ec of (existingConns || [])) {
      const sSl = ec.srcSlice || '';
      const dSl = ec.dstSlice || '';
      emittedPairs.add(`${ec.srcInst}.${ec.srcPort}${sSl}->${ec.dstInst}.${ec.dstPort}${dSl}`);
      const sp = _getInst(ec.srcInst)?.getPort?.(ec.srcPort);
      const dp = _getInst(ec.dstInst)?.getPort?.(ec.dstPort);
      if (sp && dp && (sp.direction === 'inout' || sp.direction === 'interface' || dp.direction === 'inout' || dp.direction === 'interface')) {
        emittedPairs.add(`${ec.dstInst}.${ec.dstPort}${dSl}->${ec.srcInst}.${ec.srcPort}${sSl}`);
      }
      if (!ec.dstSlice && !ec.srcSlice && !_isMonIf(ec.srcInst, ec.srcPort) && !_isMonIf(ec.dstInst, ec.dstPort)) {
        if (_isScalarNonMonIf(ec.srcInst, ec.srcPort)) usedScalarIf.get(ec.srcInst)?.add(ec.srcPort);
        if (_isScalarNonMonIf(ec.dstInst, ec.dstPort)) usedScalarIf.get(ec.dstInst)?.add(ec.dstPort);
      }
    }

    const addEdgeIfFree = (edge, bucket) => {
      const sSl = edge.srcSlice || '';
      const dSl = edge.dstSlice || '';
      const pairKey = `${edge.srcInstId}.${edge.srcPort}${sSl}->${edge.dstInstId}.${edge.dstPort}${dSl}`;
      const revKey = `${edge.dstInstId}.${edge.dstPort}${dSl}->${edge.srcInstId}.${edge.srcPort}${sSl}`;
      if (emittedPairs.has(pairKey) || ((edge.srcDir === 'inout' || edge.srcDir === 'interface') && emittedPairs.has(revKey))) return false;
      const involvesMonIf = _isMonIf(edge.srcInstId, edge.srcPort) || _isMonIf(edge.dstInstId, edge.dstPort);
      const dstKey = dSl ? `${edge.dstPort}::${dSl}` : edge.dstPort;
      const srcKey = sSl ? `${edge.srcPort}::${sSl}` : edge.srcPort;
      if (edge.dstDir === 'input' && (usedInputs.get(edge.dstInstId)?.has(edge.dstPort) || (dSl && usedInputs.get(edge.dstInstId)?.has(dstKey)))) return false;
      if (edge.srcDir === 'input' && (usedInputs.get(edge.srcInstId)?.has(edge.srcPort) || (sSl && usedInputs.get(edge.srcInstId)?.has(srcKey)))) return false;
      if (!involvesMonIf) {
        if (_isScalarNonMonIf(edge.dstInstId, edge.dstPort) && usedScalarIf.get(edge.dstInstId)?.has(edge.dstPort)) return false;
        if (_isScalarNonMonIf(edge.srcInstId, edge.srcPort) && usedScalarIf.get(edge.srcInstId)?.has(edge.srcPort)) return false;
      }
      emittedPairs.add(pairKey);
      if (edge.srcDir === 'inout' || edge.srcDir === 'interface') emittedPairs.add(revKey);
      if (bucket === high) {
        if (edge.dstDir === 'input') usedInputs.get(edge.dstInstId)?.add(dstKey);
        if (edge.srcDir === 'input') usedInputs.get(edge.srcInstId)?.add(srcKey);
        if (!involvesMonIf && _isScalarNonMonIf(edge.dstInstId, edge.dstPort)) usedScalarIf.get(edge.dstInstId)?.add(edge.dstPort);
        if (!involvesMonIf && _isScalarNonMonIf(edge.srcInstId, edge.srcPort)) usedScalarIf.get(edge.srcInstId)?.add(edge.srcPort);
      }
      bucket.push(edge);
      return true;
    };

    // ===== Phase A: 1-to-N Broadcast Topology (Clock / Reset / DFT / CRG) =====
    const _CRG_STOP = new Set(['clk', 'clock', 'rst', 'reset', 'rstn', 'resetn', 'n', 'b', 'l', 'i', 'o', 'in', 'out', 'u', 'inst', 'sys', 'core', 'top', 'sub']);
    const _splitTokNum = t => {
      const m = String(t || '').match(/^([a-z]+?)(\d+)$/);
      return m ? { base: m[1], num: m[2] } : { base: String(t || ''), num: null };
    };
    const _mergeAlphaNumToks = toks => {
      const merged = [];
      for (let i = 0; i < toks.length; i++) {
        if (/^[a-z]+$/.test(toks[i]) && i + 1 < toks.length && /^\d+$/.test(toks[i + 1])) {
          merged.push(toks[i] + toks[i + 1]);
          i++;
        } else {
          merged.push(toks[i]);
        }
      }
      return merged;
    };
    const _srcPrefixAlignBonus = (srcPortName, dstInstObj) => {
      const sRaw = _mergeAlphaNumToks(_tokenize(srcPortName)).filter(t => t.length >= 2 && !_CRG_STOP.has(t.replace(/\d+$/, '')));
      if (!sRaw.length) return 0;
      const dRaw = [
        ..._mergeAlphaNumToks(_tokenize(dstInstObj.instanceName || '')),
        ..._mergeAlphaNumToks(_tokenize(dstInstObj.moduleName || '')),
      ].filter(t => t.length >= 2 && !_CRG_STOP.has(t.replace(/\d+$/, '')));
      if (!dRaw.length) return 0;
      const dExact = new Set(dRaw);
      if (sRaw.some(t => dExact.has(t))) return 12;
      const dParsed = dRaw.map(_splitTokNum);
      for (const st of sRaw) {
        const sp = _splitTokNum(st);
        if (sp.base.length < 2 || _CRG_STOP.has(sp.base)) continue;
        const sameBase = dParsed.filter(dp => dp.base === sp.base);
        if (!sameBase.length) continue;
        // [v3.7 P1-02] Reject numbered CRG clock if dst has any conflicting number for the same base (no fallback to unnumbered moduleName)
        if (sp.num !== null && sameBase.some(dp => dp.num !== null && dp.num !== sp.num)) continue;
        return 6;
      }
      return 0;
    };
    for (const srcInst of sortedInsts) {
      const bcastPorts = srcInst.ports.filter(p => this._isBroadcastSource(srcInst, p));
      if (!bcastPorts.length) continue;
      // [v3.7 P1-13] Count broadcast outputs per infraKind to detect multi-output CRGs
      const kindCounts = new Map();
      for (const sp of bcastPorts) {
        const sm = ensurePortMeta(sp, srcInst.getEvalParams?.() || {});
        kindCounts.set(sm.infraKind, (kindCounts.get(sm.infraKind) || 0) + 1);
      }
      for (const dstInst of sortedInsts) {
        if (dstInst.id === srcInst.id) continue;
        const dstBlocked = usedInputs.get(dstInst.id);
        const dstInputs = dstInst.ports.filter(p => p.direction === 'input' && !dstBlocked.has(p.name));
        for (const dp of dstInputs) {
          const dm = ensurePortMeta(dp, dstInst.getEvalParams?.() || {});
          let bestEdge = null;
          let bestSrcPort = null;
          let bestEffRaw = -Infinity;
          let bestAlignBonus = 0;
          for (const sp of bcastPorts) {
            const sm = ensurePortMeta(sp, srcInst.getEvalParams?.() || {});
            // [v3 #3] Strict infraKind equality on 1-to-N broadcast (prevents sys_clk -> sys_clk_en)
            if (sm.infraKind !== dm.infraKind) continue;
            const res = this.scorePortPair(srcInst, sp, dstInst, dp, { existingConns });
            const alignBonus = _srcPrefixAlignBonus(sp.name, dstInst);
            const effRaw = res.rawScore + alignBonus;
            if (res.score >= 50 && (!bestEdge || effRaw > bestEffRaw)) {
              const bCat = (sm.infraKind === 'clk' || sm.infraKind === 'rst') ? 'clkrst' : 'ungrouped';
              bestEdge = this._orientEdge(srcInst, sp, dstInst, dp, res, null, null, bCat);
              bestEdge.reasons.push('broadcast_1toN');
              if (alignBonus > 0) bestEdge.reasons.push('crg_inst_prefix');
              bestSrcPort = sp;
              bestEffRaw = effRaw;
              bestAlignBonus = alignBonus;
            }
          }
          if (bestEdge && bestSrcPort) {
            // [v3.7 P1-13 + P1-04] Multi-output CRG: keep high if source port prefix hits dst instance name, else demote generic match to medium
            if ((kindCounts.get(dm.infraKind) || 0) >= 2 && bestEdge.score >= highThresh) {
              const exactNonGeneric = bestSrcPort.name.toLowerCase() === dp.name.toLowerCase() && !/^(?:clk|clock|rst|rst_n|rstn|reset|reset_n|aresetn|presetn|hresetn|aclk|pclk|hclk)$/.test(dp.name.toLowerCase());
              if (bestAlignBonus <= 0 && !exactNonGeneric) {
                bestEdge.score = Math.min(bestEdge.score, highThresh - 1);
                if (!bestEdge.warnings.includes('multi_crg_ambiguous')) bestEdge.warnings.push('multi_crg_ambiguous');
              }
            }
            if (bestEdge.score >= highThresh) addEdgeIfFree(bestEdge, high);
            else addEdgeIfFree(bestEdge, medium);
          }
        }
      }
    }

    // ===== Phase B: Round 1 & Round 2 Group <-> Port Bidirectional Matching (with D5 Hub Bias) =====
    const seedGroupPairs = new Set();
    // Track per-group external peer wire counts so already-occupied point-to-point bus groups
    // (e.g. u_fifo.S_AXI already wired to u_dma) are not backwards-paired with another peer (u_bridge.M_AXIL).
    const grpPeerCounts = new Map(); // "instId::grpName" -> Map<otherInstId, count>
    const _getInstById = id => sortedInsts.find(x => x.id === id) || (typeof instances !== 'undefined' && instances ? instances[id] : null);
    const recordGrpPeer = (instObj, portName, portSlice, otherInstId, otherPortName, otherSlice) => {
      if (!instObj || !otherInstId || otherInstId === instObj.id) return;
      const g = (instObj.portGroups || []).find(gr => gr.portNames.includes(portName) && (!gr.slotMeta || (gr.slotMeta.portSlices?.[portName] || null) === (portSlice || null)));
      if (!g) return;
      // [micav P2-04] Exclude passive monitor peers so attaching a monitor never locks out master/slave bus groups
      const otherInst = _getInstById(otherInstId);
      const otherGrp = otherInst ? (otherInst.portGroups || []).find(gr => gr.portNames.includes(otherPortName) && (!gr.slotMeta || (gr.slotMeta.portSlices?.[otherPortName] || null) === (otherSlice || null))) : null;
      if (otherGrp?.role === 'monitor') return;
      const gk = `${instObj.id}::${g.name}`;
      let pm = grpPeerCounts.get(gk);
      if (!pm) { pm = new Map(); grpPeerCounts.set(gk, pm); }
      pm.set(otherInstId, (pm.get(otherInstId) || 0) + 1);
    };
    for (const c of existingConns) {
      const iA = sortedInsts.find(x => x.id === c.srcInst);
      const iB = sortedInsts.find(x => x.id === c.dstInst);
      if (iA) recordGrpPeer(iA, c.srcPort, c.srcSlice, c.dstInst, c.dstPort, c.dstSlice);
      if (iB) recordGrpPeer(iB, c.dstPort, c.dstSlice, c.srcInst, c.srcPort, c.srcSlice);
      if (!iA || !iB) continue;
      const gA = iA.portGroups.find(g => g.portNames.includes(c.srcPort) && (!g.slotMeta || (g.slotMeta.portSlices?.[c.srcPort] || null) === (c.srcSlice || null)));
      const gB = iB.portGroups.find(g => g.portNames.includes(c.dstPort) && (!g.slotMeta || (g.slotMeta.portSlices?.[c.dstPort] || null) === (c.dstSlice || null)));
      if (gA && gB) {
        seedGroupPairs.add(`${iA.id}::${gA.name}|${iB.id}::${gB.name}`);
        seedGroupPairs.add(`${iB.id}::${gB.name}|${iA.id}::${gA.name}`);
      }
    }
    const isOccupiedByOther = (instId, grpName, peerInstId) => {
      const pm = grpPeerCounts.get(`${instId}::${grpName}`);
      if (!pm) return false;
      for (const [otherId, cnt] of pm.entries()) {
        if (otherId !== peerInstId && cnt >= 2) return true;
      }
      return false;
    };

    const groupCandidates = [];
    for (let i = 0; i < sortedInsts.length; i++) {
      for (let j = i + 1; j < sortedInsts.length; j++) {
        const instA = sortedInsts[i], instB = sortedInsts[j];
        const grpsA = (instA.portGroups || []).filter(g => g.portNames.length >= 2);
        const grpsB = (instB.portGroups || []).filter(g => g.portNames.length >= 2);
        const isAHub = hubIds.has(instA.id), isBHub = hubIds.has(instB.id);
        let topoBias = 0;
        if (hasHubTopology) {
          if (isAHub !== isBHub) topoBias = 15;       // Leaf <-> Hub: +15
          else if (!isAHub && !isBHub) topoBias = -20; // Leaf <-> Leaf: -20
        }

        for (let gi = 0; gi < grpsA.length; gi++) {
          for (let gj = 0; gj < grpsB.length; gj++) {
            const gA = grpsA[gi], gB = grpsB[gj];
            if (gA.role !== 'monitor' && gB.role !== 'monitor') {
              if (isOccupiedByOther(instA.id, gA.name, instB.id) || isOccupiedByOther(instB.id, gB.name, instA.id)) continue;
            }
            if (gA.protocol && gB.protocol) {
              const famA = gA.family || (typeof grouper !== 'undefined' ? grouper.protocols[gA.protocol]?.family : gA.protocol);
              const famB = gB.family || (typeof grouper !== 'undefined' ? grouper.protocols[gB.protocol]?.family : gB.protocol);
              if (famA && famB && famA !== famB) continue;
              // [v3 #4] Allow UART peer-to-peer (master <-> master)
              if (famA !== 'UART' && gA.role && gB.role && gA.role === gB.role && gA.role !== 'monitor') continue;
            }
            const res = this.matchGroupPair(instA, gA, instB, gB, {
              existingConns,
              blockedA: usedInputs.get(instA.id),
              blockedB: usedInputs.get(instB.id),
              enableRound2: true,
              highThreshold: highThresh,
            });
            if (!res.all.length) continue;
            const hasSeed = seedGroupPairs.has(`${instA.id}::${gA.name}|${instB.id}::${gB.name}`);
            const roleBonus = (gA.protocol && gB.protocol && gA.role && gB.role && gA.role !== gB.role) ? 15 : 0;
            const crossBonus = res.crossHit ? 30 : 0;
            const seedBonus = hasSeed ? 40 : 0;
            const grpScore = res.matchedRatio * res.avgScore + roleBonus + crossBonus + seedBonus + topoBias;
            const spatialDist = Math.abs(gi - gj);
            groupCandidates.push({
              instA, gA, instB, gB, res, grpScore, spatialDist,
              isLeafToLeaf: hasHubTopology && !isAHub && !isBHub,
            });
          }
        }
      }
    }

    groupCandidates.sort((a, b) =>
      (b.grpScore - a.grpScore) ||
      (b.res.high.length - a.res.high.length) ||
      (a.spatialDist - b.spatialDist)
    );

    for (const gc of groupCandidates) {
      const kA = `${gc.instA.id}::${gc.gA.name}`;
      const kB = `${gc.instB.id}::${gc.gB.name}`;
      // [mica3 #8] Allow Monitor groups to attach to an already-paired Master/Slave group
      if ((gc.gB.role !== 'monitor' && usedGroupKeys.has(kA)) ||
          (gc.gA.role !== 'monitor' && usedGroupKeys.has(kB))) continue;
      const res = this.matchGroupPair(gc.instA, gc.gA, gc.instB, gc.gB, {
        existingConns,
        blockedA: usedInputs.get(gc.instA.id),
        blockedB: usedInputs.get(gc.instB.id),
        enableRound2: true,
        highThreshold: highThresh,
      });
      if (!res.all.length) continue;
      if (res.high.length > 0) {
        // [v3 P2 + audit C5] Monitor groups never lock out peer OR themselves so monitor can bind to BOTH master and slave
        if (gc.gA.role !== 'monitor' && gc.gB.role !== 'monitor') {
          usedGroupKeys.add(kA);
          usedGroupKeys.add(kB);
        }
      }
      for (const e of res.high) addEdgeIfFree(e, high);
      for (const e of res.medium) addEdgeIfFree(e, medium);
    }

    // ===== Phase C: Remaining Ungrouped / Leftover Ports (with D7 Top-K Sparse Scaling) =====
    const groupedPortMap = new Map();
    for (const inst of sortedInsts) {
      const s = new Set();
      for (const g of (inst.portGroups || [])) {
        if (usedGroupKeys.has(`${inst.id}::${g.name}`) || g.slotMeta) {
          for (const pn of g.portNames) s.add(pn);
        }
      }
      groupedPortMap.set(inst.id, s);
    }

    const pairEdgeCandidates = [];
    for (let i = 0; i < sortedInsts.length; i++) {
      for (let j = i + 1; j < sortedInsts.length; j++) {
        const instA = sortedInsts[i], instB = sortedInsts[j];
        const bA = usedInputs.get(instA.id), bB = usedInputs.get(instB.id);
        const psA = partiallySlicedInputs.get(instA.id), psB = partiallySlicedInputs.get(instB.id);
        const gSetA = groupedPortMap.get(instA.id), gSetB = groupedPortMap.get(instB.id);
        const freeA = instA.ports.filter(p => !gSetA.has(p.name) && (p.direction !== 'input' || (!bA.has(p.name) && !psA?.has(p.name))));
        const freeB = instB.ports.filter(p => !gSetB.has(p.name) && (p.direction !== 'input' || (!bB.has(p.name) && !psB?.has(p.name))));
        if (!freeA.length || !freeB.length) continue;

        const clkDomA = this._getInstClkNet(instA, existingConns);
        const clkDomB = this._getInstClkNet(instB, existingConns);
        const solved = this._solveBipartite(instA, freeA, instB, freeB, (pA, pB) => {
          // [micav P1-01] Block Phase C leakage from occupied non-monitor bus groups skipped in Phase B
          const gA = (instA.portGroups || []).find(gr => gr.portNames.includes(pA.name));
          const gB = (instB.portGroups || []).find(gr => gr.portNames.includes(pB.name));
          if ((gA && gA.role !== 'monitor' && gB?.role !== 'monitor' && isOccupiedByOther(instA.id, gA.name, instB.id)) ||
              (gB && gB.role !== 'monitor' && gA?.role !== 'monitor' && isOccupiedByOther(instB.id, gB.name, instA.id))) {
            return { score: -Infinity, reasons: ['group_occupied'], warnings: [] };
          }
          if (!_isMonIf(instA.id, pA.name) && !_isMonIf(instB.id, pB.name)) {
            if ((_isScalarNonMonIf(instA.id, pA.name) && usedScalarIf.get(instA.id)?.has(pA.name)) ||
                (_isScalarNonMonIf(instB.id, pB.name) && usedScalarIf.get(instB.id)?.has(pB.name))) {
              return { score: -Infinity, reasons: ['if_already_wired'], warnings: [] };
            }
          }
          return this.scorePortPair(instA, pA, instB, pB, { existingConns, clkDomA, clkDomB });
        });
        for (const { i: ai, j: bi, detail } of solved) {
          pairEdgeCandidates.push(this._orientEdge(instA, freeA[ai], instB, freeB[bi], detail, null, null));
        }
      }
    }

    pairEdgeCandidates.sort((a, b) => b.score - a.score || b.rawScore - a.rawScore);
    for (const e of pairEdgeCandidates) {
      if (e.score >= highThresh) addEdgeIfFree(e, high);
      else if (e.score >= 50) addEdgeIfFree(e, medium);
    }

    return {
      high,
      medium,
      hasHub: hasHubTopology,
      requiresPreview: sortedInsts.length >= 3 || medium.length > 0,
    };
  }
}

const matcher = new ConnectionMatcher();
