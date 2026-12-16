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
    const mA = ensurePortMeta(pA, instA.getEvalParams?.() || {}, false, instA._portOverrides?.[portNameA] || null);
    const mB = ensurePortMeta(pB, instB.getEvalParams?.() || {}, false, instB._portOverrides?.[portNameB] || null);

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

  _getEvalParams(inst, evalParamsMap) {
    if (!inst) return {};
    if (evalParamsMap) {
      let ep = evalParamsMap.get(inst.id);
      if (!ep) { ep = inst.getEvalParams?.() || {}; evalParamsMap.set(inst.id, ep); }
      return ep;
    }
    return inst.getEvalParams?.() || {};
  }

  _portMeta(inst, port, evalParamsMap) {
    if (!port) return null;
    return port._meta || ensurePortMeta(port, this._getEvalParams(inst, evalParamsMap), false, inst._portOverrides?.[port.name] || null);
  }

  // [v3.6 1.1 + P1-06] Evaluate effective bit width of a port slice (handling unpacked / 2D packed / 1D slices)
  _sliceBits(sliceStr, port = null, evalParams = {}) {
    if (!sliceStr) return null;
    if (port && typeof _slicePortShape === 'function' && typeof portWidthBits === 'function') {
      const sh = _slicePortShape(port, sliceStr, evalParams || {});
      const type = typeof _preservePortTypeForSlice === 'function' ? _preservePortTypeForSlice(port, sliceStr) : port.type;
      const b = portWidthBits({ ...port, type, width: sh.width, dimensions: sh.dimensions }, evalParams || {});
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

    const mA = this._portMeta(instA, portA, ctx?.evalParamsMap);
    const mB = this._portMeta(instB, portB, ctx?.evalParamsMap);

    // 2.5 [D1] Differential pair hard gate: p <-> p, n <-> n only; never diffPair <-> single-ended
    if (mA.isDiffPair || mB.isDiffPair) {
      if (!mA.isDiffPair || !mB.isDiffPair || mA.diffPol !== mB.diffPol) {
        return { ok: false, reason: 'diff_pair_mismatch' };
      }
    }

    const sliceA = ctx?.grpA?.slotMeta?.portSlices?.[portA.name] || null;
    const sliceB = ctx?.grpB?.slotMeta?.portSlices?.[portB.name] || null;
    const typeOf = (p, slice) => typeof _effectiveSlicedType === 'function'
      ? _effectiveSlicedType(p, slice) : String(p.type || '').trim();
    if (typeOf(portA, sliceA) !== typeOf(portB, sliceB)) {
      return { ok: false, reason: 'type_mismatch' };
    }

    // 3.5 [v3.7 P1-11] Parity/check sideband isolation: never match parity group with non-parity group
    if (ctx?.grpA && ctx?.grpB && !!ctx.grpA.isParitySideband !== !!ctx.grpB.isParitySideband) {
      return { ok: false, reason: 'parity_sideband_mismatch' };
    }
    if (_isParityPort(portA.name) !== _isParityPort(portB.name)) {
      return { ok: false, reason: 'parity_sideband_mismatch' };
    }

    // 4. Scalar vs Bus isolation (1-bit control vs >1-bit bus; [v3.6 1.1] use per-slot slice width if present)
    const effBitsA = sliceA ? (this._sliceBits(sliceA, portA, this._getEvalParams(instA, ctx?.evalParamsMap)) ?? mA.bits) : mA.bits;
    const effBitsB = sliceB ? (this._sliceBits(sliceB, portB, this._getEvalParams(instB, ctx?.evalParamsMap)) ?? mB.bits) : mB.bits;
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
  _computeGroupAffixes(inst, portNames, evalParamsMap = null) {
    if (!portNames || portNames.length < 2) return { lcp: [], lcs: [] };
    const tokLists = portNames.map(n => {
      const p = inst.getPort(n);
      return p ? this._portMeta(inst, p, evalParamsMap).tokens : _tokenize(n);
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

  // [D4 + v3.7 P2-02 + v3.7.1 P1-3 + v3.7.2 Phase 2.2] Runtime canvas clock-net domain resolution
  _getInstClkNets(inst, existingConns, connAdj = null, netRootCache = null) {
    if (!existingConns || !existingConns.length || !inst.clocks || !inst.clocks.length) return [];
    const out = [];
    for (const clkName of inst.clocks) {
      const ck = `${inst.id}::${clkName}`;
      let root = netRootCache ? netRootCache.get(ck) : undefined;
      if (root === undefined) {
        root = this._traceNetRoot(inst.id, clkName, connAdj || existingConns);
        if (netRootCache) netRootCache.set(ck, root || null);
      }
      if (root) out.push({ port: clkName, name: root.label || clkName, net: root.net });
    }
    return out;
  }

  _getInstClkNet(inst, existingConns) {
    const nets = this._getInstClkNets(inst, existingConns);
    return nets.length ? nets[0] : null;
  }

  _traceNetRoot(instId, portName, existingConnsOrAdj) {
    if (!existingConnsOrAdj) return null;
    const isMap = existingConnsOrAdj instanceof Map;
    if (!isMap && !existingConnsOrAdj.length) return null;
    const endpoint = (id, pn, sl) => id+'::'+pn+(sl ? '::'+sl.replace(/\s+/g,'') : '');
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
      const sep = key.indexOf('::');
      const id = key.slice(0, sep);
      const [pn,...suffix] = key.slice(sep + 2).split('::');
      const slice = suffix.join('::');
      if (!driverLabel && typeof instances !== 'undefined' && instances?.[id]?.getPort?.(pn)?.direction === 'output') {
        driverLabel = _instLabel(id, pn)+slice;
      }
      const relConns = isMap ? (existingConnsOrAdj.get(id) || []) : existingConnsOrAdj;
      for (const c of relConns) {
        if (endpoint(c.srcInst,c.srcPort,c.srcSlice) === key) {
          if (!customNet && c.netName && String(c.netName).trim()) customNet = String(c.netName).trim();
          queue.push(endpoint(c.dstInst,c.dstPort,c.dstSlice));
        }
        if (endpoint(c.dstInst,c.dstPort,c.dstSlice) === key) {
          if (!customNet && c.netName && String(c.netName).trim()) customNet = String(c.netName).trim();
          queue.push(endpoint(c.srcInst,c.srcPort,c.srcSlice));
        }
      }
    }
    if (visited.size <= 1) return null;
    const sepR = root.indexOf('::');
    const rid = root.slice(0, sepR), rpn = root.slice(sepR + 2).replace('::[','[');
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

    const mA = this._portMeta(instA, portA, ctx?.evalParamsMap);
    const mB = this._portMeta(instB, portB, ctx?.evalParamsMap);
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
        MDIO: new Set(['mdio_o:mdio_i', 'mdio_i:mdio_o']),
        ULPI: new Set(['ulpi_data_o:ulpi_data_i', 'ulpi_data_i:ulpi_data_o']),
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
          // [v3.7.1 P1-6] Fast O(|TA|+|TB|) token-overlap check before allocating DP tables
          let hasOverlap = false;
          for (let ia = 0; ia < localToksA.length && !hasOverlap; ia++) {
            for (let ib = 0; ib < localToksB.length; ib++) {
              if (_tokenSim(localToksA[ia], localToksB[ib]) > 0) { hasOverlap = true; break; }
            }
          }
          const softJac = hasOverlap ? _softJaccard(localToksA, localToksB, idfFn) : 0;
          const lcs = hasOverlap ? this._tokenLcsRatio(localToksA, localToksB) : 0;
          const tokScore = Math.round(softJac * 45 + lcs * 20) + 10;
          if (tokScore > baseScore) {
            baseScore = tokScore;
            if (tokScore >= 35) reasons.push(`infra:${mA.infraKind}`);
          }
        }
      } else {
        let hasOverlap = false;
        for (let ia = 0; ia < localToksA.length && !hasOverlap; ia++) {
          for (let ib = 0; ib < localToksB.length; ib++) {
            if (_tokenSim(localToksA[ia], localToksB[ib]) > 0) { hasOverlap = true; break; }
          }
        }
        if (hasOverlap) {
          const idfFn = typeof corpus !== 'undefined' && corpus ? t => corpus.idf(t) : null;
          const softJac = _softJaccard(localToksA, localToksB, idfFn);
          const lcs = this._tokenLcsRatio(localToksA, localToksB);
          const tokScore = Math.round(softJac * 45 + lcs * 20);
          if (tokScore > baseScore) {
            baseScore = tokScore;
            if (tokScore >= 25) reasons.push(`tok_sim:${tokScore}`);
          }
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
    const bitsA = sA ? (this._sliceBits(sA, portA, this._getEvalParams(instA, ctx?.evalParamsMap)) ?? mA.bits) : mA.bits;
    const bitsB = sB ? (this._sliceBits(sB, portB, this._getEvalParams(instB, ctx?.evalParamsMap)) ?? mB.bits) : mB.bits;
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

    // 7. [D4 + v3.7.1 P1-3] Runtime canvas clock-net domain (+10 same net, -25 + CDC warning only when connected clock domains are disjoint)
    if (mA.infraKind !== 'clk' && mB.infraKind !== 'clk' && mA.infraKind !== 'rst' && mB.infraKind !== 'rst') {
      const rawA = ctx.clkDomA !== undefined ? ctx.clkDomA : this._getInstClkNets(instA, ctx.existingConns);
      const rawB = ctx.clkDomB !== undefined ? ctx.clkDomB : this._getInstClkNets(instB, ctx.existingConns);
      const domsA = Array.isArray(rawA) ? rawA : (rawA ? [rawA] : []);
      const domsB = Array.isArray(rawB) ? rawB : (rawB ? [rawB] : []);
      if (domsA.length && domsB.length) {
        const _pickProtoDom = (doms, grp) => {
          const fam = String(grp?.family || grp?.protocol || '').toUpperCase();
          let re = null;
          if (/^APB/.test(fam)) re = /(?:^|_)pclk(?:$|_|\d)/i;
          else if (/^(?:AXI|ACE)/.test(fam)) re = /(?:^|_)aclk(?:$|_|\d)/i;
          else if (/^AHB/.test(fam)) re = /(?:^|_)hclk(?:$|_|\d)/i;
          if (!re) return null;
          return doms.find(d => d.port && re.test(d.port)) || null;
        };
        const pDomA = _pickProtoDom(domsA, ctx.grpA);
        const pDomB = _pickProtoDom(domsB, ctx.grpB);
        if (pDomA && pDomB) {
          if (pDomA.net === pDomB.net) {
            score += 10;
            reasons.push(`clk_dom:${pDomA.name}`);
          } else {
            score -= 25;
            warnings.push(`CDC:${pDomA.name}≠${pDomB.name}`);
          }
        } else {
          const netsB = new Map(domsB.map(d => [d.net, d]));
          const shared = domsA.find(d => netsB.has(d.net));
          if (shared) {
            score += 10;
            reasons.push(`clk_dom:${shared.name}`);
          } else {
            score -= 25;
            warnings.push(`CDC:${domsA[0].name}≠${domsB[0].name}`);
          }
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

  // [D7 + v3.7.1 P1-6] Bipartite Solver with Compressed Submatrix Hungarian + Top-K Sparse Inverted-Index Recall
  _solveBipartite(instA, portsA, instB, portsB, scoreFn, evalParamsMap = null) {
    const N = portsA.length, M = portsB.length;
    if (N === 0 || M === 0) return [];

    // Small/medium scale: compressed exact Hungarian over active rows/cols with score >= 50
    if (Math.max(N, M) <= HUNGARIAN_LIMIT) {
      const activeRowSet = new Set();
      const activeColSet = new Set();
      const validEdges = []; // { i, j, res }
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < M; j++) {
          const res = scoreFn(portsA[i], portsB[j], i, j);
          if (res.score >= 50) {
            activeRowSet.add(i);
            activeColSet.add(j);
            validEdges.push({ i, j, res });
          }
        }
      }
      if (!validEdges.length) return [];
      const activeRows = [...activeRowSet];
      const activeCols = [...activeColSet];
      const rIdx = new Map(activeRows.map((v, k) => [v, k]));
      const cIdx = new Map(activeCols.map((v, k) => [v, k]));
      const SZ = Math.max(activeRows.length, activeCols.length);
      const cost = Array.from({ length: SZ }, () => Array(SZ).fill(1e6));
      const det = Array.from({ length: activeRows.length }, () => Array(activeCols.length).fill(null));
      for (const e of validEdges) {
        const ri = rIdx.get(e.i), ci = cIdx.get(e.j);
        cost[ri][ci] = -e.res.rawScore;
        det[ri][ci] = e.res;
      }
      const assign = hungarian(cost);
      const out = [];
      for (let ri = 0; ri < activeRows.length; ri++) {
        const ci = assign[ri];
        if (ci < 0 || ci >= activeCols.length || cost[ri][ci] >= 1e6) continue;
        out.push({ i: activeRows[ri], j: activeCols[ci], detail: det[ri][ci] });
      }
      return out;
    }

    // [D7 + v3 #18] Large scale (> 128): Token inverted-index Top-K sparse recall (with canonical & perspective-flip keys)
    const invIndex = new Map(); // token/canonical/flip -> [j, ...]
    const byCoreB = new Map();  // exact core -> [j, ...]
    const addInv = (key, j) => {
      if (!key) return;
      if (!invIndex.has(key)) invIndex.set(key, []);
      invIndex.get(key).push(j);
    };
    for (let j = 0; j < M; j++) {
      const mB = this._portMeta(instB, portsB[j], evalParamsMap);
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
      const mA = this._portMeta(instA, portsA[i], evalParamsMap);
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
    const evalParamsMap = opts.evalParamsMap || new Map();
    const blockedA = opts.blockedA || this._getBlockedInputs(instA, existingConns);
    const blockedB = opts.blockedB || this._getBlockedInputs(instB, existingConns);
    const blockedSlotsA = opts.blockedSlotsA || null;
    const blockedSlotsB = opts.blockedSlotsB || null;
    const partiallySlicedA = opts.partiallySlicedA || null;
    const partiallySlicedB = opts.partiallySlicedB || null;

    const isSlotBlocked = (instObj, grpObj, pn, blockedSet, slotSet, partialSet) => {
      const sl = grpObj?.slotMeta?.portSlices?.[pn] || null;
      if (!sl) {
        if (blockedSet.has(pn)) return true;
        if (partialSet?.has(pn)) return true;
        if (!partialSet && instObj.getPort(pn)?.direction === 'input') {
          if ((instObj._constSlices?.[pn]?.length || 0) > 0 || (instObj._sliceTopTies?.[pn]?.length || 0) > 0) return true;
          if ((existingConns || []).some(c => c.dstInst === instObj.id && c.dstPort === pn && !!c.dstSlice)) return true;
        }
        return false;
      }
      if (blockedSet.has(pn) || blockedSet.has(`${pn}::${sl}`)) return true;
      if (slotSet) return slotSet.has(`${pn}::${sl}`);
      const isIn = instObj.getPort(pn)?.direction === 'input';
      if (isIn && ((instObj._constSlices?.[pn] || []).some(x => x.slice === sl) || (instObj._sliceTopTies?.[pn] || []).some(x => x.slice === sl))) return true;
      for (const c of existingConns) {
        if (c.dstInst === instObj.id && c.dstPort === pn && (c.dstSlice || null) === sl) {
          if (isIn) return true;
        }
      }
      return false;
    };
    const portsA = (grpA.portNames || []).filter(n => !isSlotBlocked(instA, grpA, n, blockedA, blockedSlotsA, partiallySlicedA)).map(n => instA.getPort(n)).filter(Boolean);
    const portsB = (grpB.portNames || []).filter(n => !isSlotBlocked(instB, grpB, n, blockedB, blockedSlotsB, partiallySlicedB)).map(n => instB.getPort(n)).filter(Boolean);
    if (!portsA.length || !portsB.length) return { high: [], medium: [], all: [], avgScore: 0, matchedRatio: 0 };

    const affixesA = opts.affixesA || this._computeGroupAffixes(instA, grpA.portNames, evalParamsMap);
    const affixesB = opts.affixesB || this._computeGroupAffixes(instB, grpB.portNames, evalParamsMap);
    const crossHit = opts.crossHit !== undefined ? opts.crossHit : (this._checkInstPrefixCross(grpA, instB) || this._checkInstPrefixCross(grpB, instA));
    const clkDomA = opts.clkDomA !== undefined ? opts.clkDomA : this._getInstClkNets(instA, existingConns);
    const clkDomB = opts.clkDomB !== undefined ? opts.clkDomB : this._getInstClkNets(instB, existingConns);

    const N = portsA.length, M = portsB.length;
    const solved = this._solveBipartite(instA, portsA, instB, portsB, (pA, pB, i, j) =>
      this.scorePortPair(instA, pA, instB, pB, {
        grpA, grpB, affixesA, affixesB,
        instPrefixCrossHit: crossHit,
        existingConns, clkDomA, clkDomB, evalParamsMap,
        relOrderA: N > 1 ? i / (N - 1) : 0,
        relOrderB: M > 1 ? j / (M - 1) : 0,
      })
    , evalParamsMap);

    const matched = [];
    const usedA = new Set(), usedB = new Set();
    const grpCat = (grpA?.protocol && grpB?.protocol) ? 'protocol' : 'heuristic';
    for (const { i, j, detail } of solved) {
      usedA.add(portsA[i].name);
      usedB.add(portsB[j].name);
      const slA = grpA.slotMeta?.portSlices?.[portsA[i].name] || null;
      const slB = grpB.slotMeta?.portSlices?.[portsB[j].name] || null;
      matched.push(this._orientEdge(instA, portsA[i], instB, portsB[j], detail, grpA.name, grpB.name, grpCat, slA, slB, evalParamsMap));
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
          existingConns, clkDomA, clkDomB, evalParamsMap,
          exclusiveCtxBonus: true,
        })
      , evalParamsMap);
      for (const { i, j, detail } of r2Solved) {
        const capped = { ...detail, score: Math.min(79, detail.score) };
        const slA = grpA.slotMeta?.portSlices?.[remA[i].name] || null;
        const slB = grpB.slotMeta?.portSlices?.[remB[j].name] || null;
        matched.push(this._orientEdge(instA, remA[i], instB, remB[j], capped, grpA.name, grpB.name, grpCat, slA, slB, evalParamsMap));
      }
    }

    const highThresh = typeof opts.highThreshold === 'number' ? opts.highThreshold : 80;
    const high = matched.filter(e => e.score >= highThresh);
    const medium = matched.filter(e => e.score >= 50 && e.score < highThresh);
    const avgScore = matched.length ? matched.reduce((s, e) => s + e.score, 0) / matched.length : 0;
    return { high, medium, all: matched, avgScore, matchedRatio, crossHit };
  }

  _orientEdge(instA, portA, instB, portB, detail, grpAName, grpBName, category, sliceA = null, sliceB = null, evalParamsMap = null) {
    let srcInst = instA, srcPort = portA, dstInst = instB, dstPort = portB;
    let srcSlice = sliceA || null, dstSlice = sliceB || null;
    if (portA.direction === 'input' && portB.direction === 'output') {
      srcInst = instB; srcPort = portB; dstInst = instA; dstPort = portA;
      srcSlice = sliceB || null; dstSlice = sliceA || null;
    }
    const sm = this._portMeta(srcInst, srcPort, evalParamsMap);
    const dm = this._portMeta(dstInst, dstPort, evalParamsMap);
    const effSrcBits = srcSlice ? (this._sliceBits(srcSlice, srcPort, this._getEvalParams(srcInst, evalParamsMap)) ?? sm.bits) : sm.bits;
    const effDstBits = dstSlice ? (this._sliceBits(dstSlice, dstPort, this._getEvalParams(dstInst, evalParamsMap)) ?? dm.bits) : dm.bits;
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

  _isBroadcastSource(inst, port, evalParamsMap = null) {
    if (!port || port.direction !== 'output') return false;
    const m = this._portMeta(inst, port, evalParamsMap);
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
    // [v3.7.1 P1-6] Scoped read-only caches (evalParamsMap, clkDomMap, blockedSlotSets, grpMetaCache)
    const evalParamsMap = new Map();
    const sortedInsts = [...instList].filter(Boolean).sort((a, b) =>
      (a.y - b.y) || (a.x - b.x) || (a.instanceName || '').localeCompare(b.instanceName || '')
    );
    for (const inst of sortedInsts) {
      const ep = this._getEvalParams(inst, evalParamsMap);
      if (typeof annotateDiffPairs === 'function') annotateDiffPairs(inst.ports, ep, inst._portOverrides || null);
      for (const p of inst.ports) if (!p._meta) ensurePortMeta(p, ep, false, inst._portOverrides?.[p.name] || null);
    }

    // [v3.7.1 P1-6] Category phase-level short-circuit routing
    const catSet = Array.isArray(opts.categories) && opts.categories.length > 0
      ? new Set(opts.categories.map(c => String(c).toLowerCase()))
      : null;
    const wantClkRst = !catSet || catSet.has('clkrst');
    const wantProto = !catSet || catSet.has('protocol');
    const wantHeur = !catSet || catSet.has('heuristic');
    const wantUng = !catSet || catSet.has('ungrouped');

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
    const blockedSlotSets = new Map();
    const clkDomMap = new Map();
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
    const connAdj = new Map();
    const netRootCache = new Map();
    for (const c of existingConns) {
      let a = connAdj.get(c.srcInst); if (!a) { a = []; connAdj.set(c.srcInst, a); } a.push(c);
      if (c.dstInst !== c.srcInst) {
        let b = connAdj.get(c.dstInst); if (!b) { b = []; connAdj.set(c.dstInst, b); } b.push(c);
      }
    }
    const partiallySlicedInputs = new Map();
    for (const inst of sortedInsts) {
      const partSet = new Set();
      usedInputs.set(inst.id, this._getBlockedInputs(inst, existingConns, partSet));
      partiallySlicedInputs.set(inst.id, partSet);
      clkDomMap.set(inst.id, this._getInstClkNets(inst, existingConns, connAdj, netRootCache));
      const sSet = new Set();
      for (const [pn, list] of Object.entries(inst._constSlices || {})) {
        if (inst.getPort(pn)?.direction === 'input' && Array.isArray(list)) {
          for (const x of list) if (x?.slice) sSet.add(`${pn}::${x.slice}`);
        }
      }
      for (const [pn, list] of Object.entries(inst._sliceTopTies || {})) {
        if (inst.getPort(pn)?.direction === 'input' && Array.isArray(list)) {
          for (const x of list) if (x?.slice) sSet.add(`${pn}::${x.slice}`);
        }
      }
      blockedSlotSets.set(inst.id, sSet);
      const ifSet = new Set();
      for (const [pn, tv] of Object.entries(inst._ties || {})) {
        if (tv && _isScalarNonMonIf(inst.id, pn)) ifSet.add(pn);
      }
      usedScalarIf.set(inst.id, ifSet);
    }
    const usedGroupKeys = new Set();
    const emittedPairs = new Set();
    // [mica4 P1-11 + audit C8 + mican P2-11 + v3.6 P1-07] Pre-populate emittedPairs, blockedSlotSets and usedScalarIf (slice-aware)
    for (const ec of (existingConns || [])) {
      const sSl = ec.srcSlice || '';
      const dSl = ec.dstSlice || '';
      emittedPairs.add(`${ec.srcInst}.${ec.srcPort}${sSl}->${ec.dstInst}.${ec.dstPort}${dSl}`);
      const sp = _getInst(ec.srcInst)?.getPort?.(ec.srcPort);
      const dp = _getInst(ec.dstInst)?.getPort?.(ec.dstPort);
      if (dSl && dp?.direction === 'input') blockedSlotSets.get(ec.dstInst)?.add(`${ec.dstPort}::${dSl}`);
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
      if (edge.dstDir === 'input') {
        const uDst = usedInputs.get(edge.dstInstId);
        const pDst = partiallySlicedInputs.get(edge.dstInstId);
        if (uDst?.has(edge.dstPort)) return false;
        if (!dSl && pDst?.has(edge.dstPort)) return false;
        if (dSl && (uDst?.has(dstKey) || blockedSlotSets.get(edge.dstInstId)?.has(dstKey))) return false;
      }
      if (edge.srcDir === 'input') {
        const uSrc = usedInputs.get(edge.srcInstId);
        const pSrc = partiallySlicedInputs.get(edge.srcInstId);
        if (uSrc?.has(edge.srcPort)) return false;
        if (!sSl && pSrc?.has(edge.srcPort)) return false;
        if (sSl && (uSrc?.has(srcKey) || blockedSlotSets.get(edge.srcInstId)?.has(srcKey))) return false;
      }
      if (!involvesMonIf) {
        if (_isScalarNonMonIf(edge.dstInstId, edge.dstPort) && usedScalarIf.get(edge.dstInstId)?.has(edge.dstPort)) return false;
        if (_isScalarNonMonIf(edge.srcInstId, edge.srcPort) && usedScalarIf.get(edge.srcInstId)?.has(edge.srcPort)) return false;
      }
      emittedPairs.add(pairKey);
      if (edge.srcDir === 'inout' || edge.srcDir === 'interface') emittedPairs.add(revKey);
      if (bucket === high) {
        if (edge.dstDir === 'input') {
          usedInputs.get(edge.dstInstId)?.add(dstKey);
          if (dSl) {
            partiallySlicedInputs.get(edge.dstInstId)?.add(edge.dstPort);
            blockedSlotSets.get(edge.dstInstId)?.add(dstKey);
          }
        }
        if (edge.srcDir === 'input') {
          usedInputs.get(edge.srcInstId)?.add(srcKey);
          if (sSl) {
            partiallySlicedInputs.get(edge.srcInstId)?.add(edge.srcPort);
            blockedSlotSets.get(edge.srcInstId)?.add(srcKey);
          }
        }
        if (!involvesMonIf && _isScalarNonMonIf(edge.dstInstId, edge.dstPort)) usedScalarIf.get(edge.dstInstId)?.add(edge.dstPort);
        if (!involvesMonIf && _isScalarNonMonIf(edge.srcInstId, edge.srcPort)) usedScalarIf.get(edge.srcInstId)?.add(edge.srcPort);
      }
      bucket.push(edge);
      return true;
    };

    // ===== Phase A: 1-to-N Broadcast Topology (Clock / Reset / DFT / CRG) =====
    if (wantClkRst) {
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
    // [v3.7.1 P1-5] Multi-link CRG numbered-domain hard-conflict intercept + multi-token affinity weighting
    const _dstCrgInfoCache = new Map();
    const _getDstCrgInfo = dstInstObj => {
      let info = _dstCrgInfoCache.get(dstInstObj.id);
      if (info) return info;
      const dInstToks = _mergeAlphaNumToks(_tokenize(dstInstObj.instanceName || '')).filter(t => t.length >= 2 && !_CRG_STOP.has(t.replace(/\d+$/, '')));
      const dModToks = _mergeAlphaNumToks(_tokenize(dstInstObj.moduleName || '')).filter(t => t.length >= 2 && !_CRG_STOP.has(t.replace(/\d+$/, '')));
      const numByBase = new Map(); // base -> Set<num> (instanceName takes priority over moduleName)
      for (const dt of dInstToks) {
        const dp = _splitTokNum(dt);
        if (dp.num !== null && dp.base.length >= 2 && !_CRG_STOP.has(dp.base)) {
          if (!numByBase.has(dp.base)) numByBase.set(dp.base, new Set());
          numByBase.get(dp.base).add(dp.num);
        }
      }
      for (const dt of dModToks) {
        const dp = _splitTokNum(dt);
        if (dp.num !== null && dp.base.length >= 2 && !_CRG_STOP.has(dp.base) && !numByBase.has(dp.base)) {
          numByBase.set(dp.base, new Set([dp.num]));
        }
      }
      const dAll = [...new Set([...dInstToks, ...dModToks])];
      const dExact = new Set(dAll);
      const dBases = new Set(dAll.map(t => _splitTokNum(t).base).filter(b => b.length >= 2 && !_CRG_STOP.has(b)));
      info = { dExact, dBases, numByBase };
      _dstCrgInfoCache.set(dstInstObj.id, info);
      return info;
    };
    const _srcPrefixAlignBonus = (srcPortName, dstInstObj) => {
      const sRaw = [...new Set(_mergeAlphaNumToks(_tokenize(srcPortName)).filter(t => t.length >= 2 && !_CRG_STOP.has(t.replace(/\d+$/, ''))))];
      if (!sRaw.length) return 0;
      const { dExact, dBases, numByBase } = _getDstCrgInfo(dstInstObj);
      if (!dExact.size) return 0;
      // Step 1: Hard numbered-domain conflict intercept (e.g. link0 vs link2 -> return null to skip candidate)
      for (const st of sRaw) {
        const sp = _splitTokNum(st);
        if (sp.num !== null && sp.base.length >= 2 && !_CRG_STOP.has(sp.base)) {
          const dstNums = numByBase.get(sp.base);
          if (dstNums && dstNums.size > 0 && !dstNums.has(sp.num)) return null;
        }
      }
      // Step 2: Multi-token weighted affinity (exact numbered +12, other shared domain tokens +6, cap +28)
      let bonus = 0;
      for (const st of sRaw) {
        const sp = _splitTokNum(st);
        if (sp.num !== null && dExact.has(st)) {
          bonus += 12;
        } else if (dExact.has(st) || (sp.base.length >= 2 && !_CRG_STOP.has(sp.base) && dBases.has(sp.base))) {
          bonus += 6;
        }
      }
      return Math.min(28, bonus);
    };
    // [v3.7.2 P1-10] Broadcast source classification & cross-source per-dst-pin selection
    const _CRG_NAME_RE = /(?:^|_)(?:crg|ccu|cmu|rcu|crm|pll|clk_?gen|rst_?gen|clk_?rst|clock_?ctrl|reset_?ctrl)(?:$|_|\d)/i;
    const _REGBANK_NAME_RE = /(?:^|_)(?:csr|reg_?bank|reg_?file|reg_?blk|regfile|regbank|regs|cfg_?reg|rb)(?:$|_|\d)/i;
    const _SOFT_RST_RE = /(?:^|_)(?:sw|soft|reg|csr|rb|cfg|force|warm|local|sub)_?(?:rst|reset|rstn|resetn)|(?:^|_)(?:rst|reset|rstn|resetn)_(?:sw|soft|reg|csr|force)(?:$|_)/i;
    const _GENERIC_CLK_RST_RE = /^(?:rst|rst_n|rstn|reset|reset_n|aresetn|presetn|hresetn|clk|clock|aclk|pclk|hclk|sclk)$/;
    const _classifyBroadcastSource = (instObj, bPorts) => {
      const modN = instObj.moduleName || '', instN = instObj.instanceName || '';
      const totalOuts = (instObj.ports || []).filter(p => p.direction === 'output').length || 1;
      let clkRstOuts = 0;
      for (const bp of bPorts) {
        const bm = this._portMeta(instObj, bp, evalParamsMap);
        if (bm.infraKind === 'clk' || bm.infraKind === 'rst') clkRstOuts++;
      }
      const ratio = clkRstOuts / totalOuts;
      if (_CRG_NAME_RE.test(modN) || _CRG_NAME_RE.test(instN) || (clkRstOuts >= 2 && ratio >= 0.45)) {
        return { cls: 'crg', ratio };
      }
      const hasSlaveBus = (instObj.portGroups || []).some(g => g.role === 'slave' && /^(?:APB|AXI|AHB|OBI|Wishbone|TileLink)/i.test(g.protocol || ''));
      if (_REGBANK_NAME_RE.test(modN) || _REGBANK_NAME_RE.test(instN) || ((instObj.ports || []).length >= 32 && hasSlaveBus && ratio < 0.20)) {
        return { cls: 'regbank', ratio };
      }
      return { cls: 'normal', ratio };
    };
    const _CLS_RANK = { crg: 0, normal: 1, regbank: 2 };
    const bcastSources = [];
    let hasCrgClkSrc = false, hasCrgRstSrc = false;
    for (const srcInst of sortedInsts) {
      const bcastPorts = srcInst.ports.filter(p => this._isBroadcastSource(srcInst, p, evalParamsMap));
      if (!bcastPorts.length) continue;
      const kindCounts = new Map();
      for (const sp of bcastPorts) {
        const sm = this._portMeta(srcInst, sp, evalParamsMap);
        kindCounts.set(sm.infraKind, (kindCounts.get(sm.infraKind) || 0) + 1);
      }
      const { cls, ratio } = _classifyBroadcastSource(srcInst, bcastPorts);
      if (cls === 'crg') {
        if ((kindCounts.get('clk') || 0) > 0) hasCrgClkSrc = true;
        if ((kindCounts.get('rst') || 0) > 0) hasCrgRstSrc = true;
      }
      bcastSources.push({ srcInst, bcastPorts, kindCounts, cls, ratio });
    }
    bcastSources.sort((a, b) => _CLS_RANK[a.cls] - _CLS_RANK[b.cls]);
    const _busDomainSet = toks => {
      const s = new Set();
      for (const t of (toks || [])) {
        if (/^(?:aclk|aresetn|areset|axi\d*)$/.test(t)) s.add('axi');
        else if (/^(?:pclk|presetn|preset|apb\d*)$/.test(t)) s.add('apb');
        else if (/^(?:hclk|hresetn|hreset|ahb\d*)$/.test(t)) s.add('ahb');
        else if (/^(?:sclk|spi\d*)$/.test(t)) s.add('spi');
        else if (/^(?:tck|trst|ntrst|jtag)$/.test(t)) s.add('jtag');
      }
      return s;
    };
    for (const dstInst of sortedInsts) {
      const dstBlocked = usedInputs.get(dstInst.id);
      const dstPartial = partiallySlicedInputs.get(dstInst.id);
      const dstInputs = dstInst.ports.filter(p => p.direction === 'input' && !dstBlocked.has(p.name) && !dstPartial?.has(p.name));
      for (const dp of dstInputs) {
        const dm = this._portMeta(dstInst, dp, evalParamsMap);
        if (catSet && !wantUng && dm.infraKind !== 'clk' && dm.infraKind !== 'rst') continue;
        const dstIsGeneric = _GENERIC_CLK_RST_RE.test(dm.core);
        const dstBusDom = _busDomainSet(dm.tokens);
        let bestEdge = null;
        let bestSrcInst = null;
        let bestSrcPort = null;
        let bestKindCounts = null;
        let bestEffRaw = -Infinity;
        let bestAlignBonus = 0;
        let bestWarnTag = null;
        let bestIsWeak = true;
        for (const { srcInst, bcastPorts, kindCounts, cls, ratio } of bcastSources) {
          if (dstInst.id === srcInst.id) continue;
          for (const sp of bcastPorts) {
            const sm = this._portMeta(srcInst, sp, evalParamsMap);
            // [v3 #3] Strict infraKind equality on 1-to-N broadcast (prevents sys_clk -> sys_clk_en)
            if (sm.infraKind !== dm.infraKind) continue;
            const isSoftOrRegRst = _SOFT_RST_RE.test(sp.name);
            const isWeakSrc = cls === 'regbank' || (cls === 'normal' && ratio < 0.20) || (cls !== 'crg' && isSoftOrRegRst);
            if (isWeakSrc && dstIsGeneric) {
              if ((dm.infraKind === 'clk' && hasCrgClkSrc) || (dm.infraKind === 'rst' && hasCrgRstSrc)) continue;
            }
            const alignBonus = _srcPrefixAlignBonus(sp.name, dstInst);
            if (alignBonus === null) continue; // [v3.7.1 P1-5] Hard-skip numbered domain conflict
            const res = this.scorePortPair(srcInst, sp, dstInst, dp, { existingConns, evalParamsMap });
            const srcBusDom = _busDomainSet(sm.tokens);
            const busDomConflict = srcBusDom.size > 0 && dstBusDom.size > 0 && ![...srcBusDom].some(x => dstBusDom.has(x));
            const isStdBusClkRst = dstIsGeneric && !(isWeakSrc && dstIsGeneric);
            const canBoost = alignBonus > 0 && isStdBusClkRst && !busDomConflict && res.score > -Infinity;
            const hasPolWarn = Array.isArray(res.warnings) && res.warnings.includes('pol');
            let effScore = canBoost
              ? (hasPolWarn ? Math.min(79, Math.max(res.score, 65) + alignBonus) : Math.min(100, Math.max(res.score, 75) + alignBonus))
              : res.score;
            const effRaw = canBoost
              ? (hasPolWarn ? Math.min(79, Math.max(res.rawScore, 65) + alignBonus) : Math.max(res.rawScore, 75) + alignBonus)
              : res.rawScore + alignBonus;
            let warnTag = null;
            const candIsWeak = !!(isWeakSrc && dstIsGeneric);
            if (candIsWeak) {
              effScore = Math.min(effScore, highThresh - 1);
              warnTag = cls === 'regbank' ? 'regbank_rst_src' : 'non_crg_bcast_src';
            }
            const betterTier = bestEdge && !candIsWeak && bestIsWeak;
            const sameTierBetter = bestEdge && (candIsWeak === bestIsWeak) && effRaw > bestEffRaw;
            if (effScore >= 50 && (!bestEdge || betterTier || sameTierBetter)) {
              const bCat = (sm.infraKind === 'clk' || sm.infraKind === 'rst') ? 'clkrst' : 'ungrouped';
              bestEdge = this._orientEdge(srcInst, sp, dstInst, dp, res, null, null, bCat, null, null, evalParamsMap);
              bestEdge.score = effScore;
              bestEdge.rawScore = effRaw;
              bestEdge.reasons.push('broadcast_1toN');
              if (alignBonus > 0) bestEdge.reasons.push('crg_inst_prefix');
              bestSrcInst = srcInst;
              bestSrcPort = sp;
              bestKindCounts = kindCounts;
              bestEffRaw = effRaw;
              bestAlignBonus = alignBonus;
              bestWarnTag = warnTag;
              bestIsWeak = candIsWeak;
            }
          }
        }
        if (bestEdge && bestSrcInst && bestSrcPort) {
          if (bestWarnTag && !bestEdge.warnings.includes(bestWarnTag)) bestEdge.warnings.push(bestWarnTag);
          // [v3.7 P1-13 + P1-04] Multi-output CRG: keep high if source port prefix hits dst instance name, else demote generic match to medium
          if ((bestKindCounts.get(dm.infraKind) || 0) >= 2 && bestEdge.score >= highThresh) {
            const bestSrcMeta = this._portMeta(bestSrcInst, bestSrcPort, evalParamsMap);
            const exactNonGeneric = bestSrcMeta.core === dm.core && !_GENERIC_CLK_RST_RE.test(dm.core);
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
    } // end Phase A

    // ===== Phase B: Round 1 & Round 2 Group <-> Port Bidirectional Matching (with D5 Hub Bias) =====
    const seedGroupPairs = new Set();
    // Track per-group external peer wire counts so already-occupied point-to-point bus groups
    // (e.g. u_fifo.S_AXI already wired to u_dma) are not backwards-paired with another peer (u_bridge.M_AXIL).
    const grpPeerCounts = new Map(); // "instId::grpName" -> Map<otherInstId, count>
    const _getInstById = id => instMap.get(id) || (typeof instances !== 'undefined' && instances ? instances[id] : null);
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
      const iA = instMap.get(c.srcInst);
      const iB = instMap.get(c.dstInst);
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

    if (wantProto || wantHeur) {
    // [v3.7.1 P1-6] Precompute per-group affixes, direction summary, and normalized token sets for O(1) Phase B pre-filter
    const _GRP_TOK_STOP = new Set(['i', 'o', 'in', 'out', 'io', 'n', 'p', 'b', 'l']);
    const grpMetaCache = new Map();
    const _getGrpMeta = (inst, g) => {
      const k = `${inst.id}::${g.name}`;
      let m = grpMetaCache.get(k);
      if (m) return m;
      const affixes = this._computeGroupAffixes(inst, g.portNames, evalParamsMap);
      let hasIn = false, hasOut = false, hasBidir = false;
      const normTokSet = new Set();
      for (const pn of (g.portNames || [])) {
        const p = inst.getPort(pn);
        if (!p) continue;
        if (p.direction === 'input') hasIn = true;
        else if (p.direction === 'output') hasOut = true;
        else hasBidir = true;
        const pm = this._portMeta(inst, p, evalParamsMap);
        if (!pm) continue;
        const localToks = this._stripAffixes(pm.tokens, affixes);
        const localStr = localToks.join('_');
        const addNorm = tok => {
          if (!tok || _GRP_TOK_STOP.has(tok)) return;
          normTokSet.add(tok);
          if (_TOKEN_CANONICAL[tok]) normTokSet.add(_TOKEN_CANONICAL[tok]);
          if (typeof _TOKEN_ABBREV !== 'undefined' && _TOKEN_ABBREV[tok]) normTokSet.add(_TOKEN_ABBREV[tok]);
          if (_PERSPECTIVE_FLIP[tok]) normTokSet.add(_PERSPECTIVE_FLIP[tok]);
        };
        for (const t of localToks) addNorm(t);
        for (const t of pm.tokens) addNorm(t);
        if (_LOCAL_SYNONYMS[localStr]) normTokSet.add(_LOCAL_SYNONYMS[localStr]);
        const flipped = this._flipPerspective(localToks);
        if (flipped) normTokSet.add(flipped);
        if (localStr) normTokSet.add(localStr);
      }
      m = { affixes, hasIn, hasOut, hasBidir, normTokSet };
      grpMetaCache.set(k, m);
      return m;
    };
    const _setsIntersect = (sA, sB) => {
      const [small, large] = sA.size <= sB.size ? [sA, sB] : [sB, sA];
      for (const t of small) if (large.has(t)) return true;
      return false;
    };
    const hasActivePbe = (this.sessionRules.templateRules || []).some(r => (r.hits || 0) >= 2) ||
      Object.values(this.sessionRules.localSynonyms || {}).some(v => v >= 2);

    const groupCandidates = [];
    for (let i = 0; i < sortedInsts.length; i++) {
      for (let j = i + 1; j < sortedInsts.length; j++) {
        const instA = sortedInsts[i], instB = sortedInsts[j];
        const grpsA = (instA.portGroups || []).filter(g => g.portNames.length >= 2 && (!catSet || wantHeur || !!g.protocol));
        const grpsB = (instB.portGroups || []).filter(g => g.portNames.length >= 2 && (!catSet || wantHeur || !!g.protocol));
        if (!grpsA.length || !grpsB.length) continue;
        const isAHub = hubIds.has(instA.id), isBHub = hubIds.has(instB.id);
        let topoBias = 0;
        if (hasHubTopology) {
          if (isAHub !== isBHub) topoBias = 15;       // Leaf <-> Hub: +15
          else if (!isAHub && !isBHub) topoBias = -20; // Leaf <-> Leaf: -20
        }

        for (let gi = 0; gi < grpsA.length; gi++) {
          for (let gj = 0; gj < grpsB.length; gj++) {
            const gA = grpsA[gi], gB = grpsB[gj];
            const isProtoPair = !!(gA.protocol && gB.protocol);
            if (isProtoPair && !wantProto) continue;
            if (!isProtoPair && !wantHeur) continue;
            if (gA.role !== 'monitor' && gB.role !== 'monitor') {
              if (isOccupiedByOther(instA.id, gA.name, instB.id) || isOccupiedByOther(instB.id, gB.name, instA.id)) continue;
            }
            if (isProtoPair) {
              const famA = gA.family || (typeof grouper !== 'undefined' ? grouper.protocols[gA.protocol]?.family : gA.protocol);
              const famB = gB.family || (typeof grouper !== 'undefined' ? grouper.protocols[gB.protocol]?.family : gB.protocol);
              if (famA && famB && famA !== famB) continue;
              // [v3 #4] Allow UART peer-to-peer (master <-> master)
              if (famA !== 'UART' && gA.role && gB.role && gA.role === gB.role && gA.role !== 'monitor') continue;
            }
            const gmA = _getGrpMeta(instA, gA);
            const gmB = _getGrpMeta(instB, gB);
            // Hard direction-compatibility skip
            if (!((gmA.hasOut && gmB.hasIn) || (gmA.hasIn && gmB.hasOut) || gmA.hasBidir || gmB.hasBidir)) continue;
            const hasSeed = seedGroupPairs.has(`${instA.id}::${gA.name}|${instB.id}::${gB.name}`);
            const crossHit = this._checkInstPrefixCross(gA, instB) || this._checkInstPrefixCross(gB, instA);
            // Unified token pre-filter for non-same-family-protocol pairs (zero recall loss)
            if (!isProtoPair && !hasActivePbe && !hasSeed && !crossHit && !_setsIntersect(gmA.normTokSet, gmB.normTokSet)) continue;

            const res = this.matchGroupPair(instA, gA, instB, gB, {
              existingConns,
              blockedA: usedInputs.get(instA.id),
              blockedB: usedInputs.get(instB.id),
              blockedSlotsA: blockedSlotSets.get(instA.id),
              blockedSlotsB: blockedSlotSets.get(instB.id),
              partiallySlicedA: partiallySlicedInputs.get(instA.id),
              partiallySlicedB: partiallySlicedInputs.get(instB.id),
              affixesA: gmA.affixes,
              affixesB: gmB.affixes,
              crossHit,
              clkDomA: clkDomMap.get(instA.id),
              clkDomB: clkDomMap.get(instB.id),
              evalParamsMap,
              enableRound2: true,
              highThreshold: highThresh,
            });
            if (!res.all.length) continue;
            const roleBonus = (isProtoPair && gA.role && gB.role && gA.role !== gB.role) ? 15 : 0;
            const crossBonus = res.crossHit ? 30 : 0;
            const seedBonus = hasSeed ? 40 : 0;
            const grpScore = res.matchedRatio * res.avgScore + roleBonus + crossBonus + seedBonus + topoBias;
            const spatialDist = Math.abs(gi - gj);
            groupCandidates.push({
              instA, gA, instB, gB, gmA, gmB, crossHit, res, grpScore, spatialDist,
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
      let needsRecompute = false;
      const bA = usedInputs.get(gc.instA.id), bB = usedInputs.get(gc.instB.id);
      const bsA = blockedSlotSets.get(gc.instA.id), bsB = blockedSlotSets.get(gc.instB.id);
      const psA = partiallySlicedInputs.get(gc.instA.id), psB = partiallySlicedInputs.get(gc.instB.id);
      const monitorPair=gc.gA.role==='monitor'||gc.gB.role==='monitor';
      for (const e of gc.res.all) {
        if (!monitorPair && (usedScalarIf.get(e.srcInstId)?.has(e.srcPort) || usedScalarIf.get(e.dstInstId)?.has(e.dstPort))) {
          needsRecompute = true; break;
        }
        const dk = e.dstSlice ? `${e.dstPort}::${e.dstSlice}` : e.dstPort;
        const sk = e.srcSlice ? `${e.srcPort}::${e.srcSlice}` : e.srcPort;
        if (e.dstDir === 'input') {
          const b = e.dstInstId === gc.instA.id ? bA : bB;
          const bs = e.dstInstId === gc.instA.id ? bsA : bsB;
          const ps = e.dstInstId === gc.instA.id ? psA : psB;
          if (b?.has(dk) || b?.has(e.dstPort) || bs?.has(dk) || (!e.dstSlice && ps?.has(e.dstPort))) { needsRecompute = true; break; }
        }
        if (e.srcDir === 'input') {
          const b = e.srcInstId === gc.instA.id ? bA : bB;
          const bs = e.srcInstId === gc.instA.id ? bsA : bsB;
          const ps = e.srcInstId === gc.instA.id ? psA : psB;
          if (b?.has(sk) || b?.has(e.srcPort) || bs?.has(sk) || (!e.srcSlice && ps?.has(e.srcPort))) { needsRecompute = true; break; }
        }
      }
      const res = needsRecompute ? this.matchGroupPair(gc.instA, gc.gA, gc.instB, gc.gB, {
        existingConns,
        blockedA: monitorPair ? bA : new Set([...bA, ...usedScalarIf.get(gc.instA.id)]),
        blockedB: monitorPair ? bB : new Set([...bB, ...usedScalarIf.get(gc.instB.id)]),
        blockedSlotsA: bsA,
        blockedSlotsB: bsB,
        partiallySlicedA: psA,
        partiallySlicedB: psB,
        affixesA: gc.gmA.affixes,
        affixesB: gc.gmB.affixes,
        crossHit: gc.crossHit,
        clkDomA: clkDomMap.get(gc.instA.id),
        clkDomB: clkDomMap.get(gc.instB.id),
        evalParamsMap,
        enableRound2: true,
        highThreshold: highThresh,
      }) : gc.res;
      if (!res.all.length) continue;
      let addedHigh=0;
      for (const e of res.high) if(addEdgeIfFree(e, high))addedHigh++;
      if (addedHigh > 0) {
        // [v3 P2 + audit C5] Monitor groups never lock out peer OR themselves so monitor can bind to BOTH master and slave
        if (gc.gA.role !== 'monitor' && gc.gB.role !== 'monitor') {
          usedGroupKeys.add(kA);
          usedGroupKeys.add(kB);
        }
      }

      for (const e of res.medium) addEdgeIfFree(e, medium);
    }
    } // end Phase B

    // ===== Phase C: Remaining Ungrouped / Leftover Ports (with D7 Top-K Sparse Scaling) =====
    if (wantUng) {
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
        const _allowInPhaseC = (instObj, p) => {
          const pm = this._portMeta(instObj, p, evalParamsMap);
          if (pm && (pm.infraKind === 'clk' || pm.infraKind === 'rst')) {
            return wantClkRst && p.direction === 'inout';
          }
          return true;
        };
        const freeA = instA.ports.filter(p => !gSetA.has(p.name) && _allowInPhaseC(instA, p) && (p.direction !== 'input' || (!bA.has(p.name) && !psA?.has(p.name))));
        const freeB = instB.ports.filter(p => !gSetB.has(p.name) && _allowInPhaseC(instB, p) && (p.direction !== 'input' || (!bB.has(p.name) && !psB?.has(p.name))));
        if (!freeA.length || !freeB.length) continue;

        const clkDomA = clkDomMap.get(instA.id);
        const clkDomB = clkDomMap.get(instB.id);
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
          return this.scorePortPair(instA, pA, instB, pB, { existingConns, clkDomA, clkDomB, evalParamsMap });
        }, evalParamsMap);
        for (const { i: ai, j: bi, detail } of solved) {
          pairEdgeCandidates.push(this._orientEdge(instA, freeA[ai], instB, freeB[bi], detail, null, null, null, null, null, evalParamsMap));
        }
      }
    }

    pairEdgeCandidates.sort((a, b) => b.score - a.score || b.rawScore - a.rawScore);
    for (const e of pairEdgeCandidates) {
      if (e.score >= highThresh) addEdgeIfFree(e, high);
      else if (e.score >= 50) addEdgeIfFree(e, medium);
    }
    } // end Phase C

    return {
      high,
      medium,
      hasHub: hasHubTopology,
      requiresPreview: sortedInsts.length >= 3 || medium.length > 0,
    };
  }
}

const matcher = new ConnectionMatcher();
