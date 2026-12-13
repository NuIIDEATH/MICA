// ====== grouper.js ======
// Layer 2: Deterministic Protocol Recognition Engine
// Layer 3: Four-Axis Deterministic Non-Protocol Grouping Engine
// ============================================================

const _PROTO_ALIASES = {
  pselx: ['psel', 'pselx'],
  psel: ['psel', 'pselx'],
  aresetn: ['aresetn', 'areset_n'],
  presetn: ['presetn', 'preset_n'],
  hresetn: ['hresetn', 'hreset_n'],
  hready: ['hready', 'hready_in', 'hreadyin'],
  hsel: ['hsel', 'hselx'],
  tx: ['tx', 'txd'],
  rx: ['rx', 'rxd'],
  txd: ['txd', 'tx_data'],
  rxd: ['rxd', 'rx_data'],
  tx_data: ['tx_data', 'txd'],
  rx_data: ['rx_data', 'rxd'],
};

// [v3 #7] Sorted by length descending (two-letter prefixes before single-letter)
const _PROTO_CH_PREFIXES = ['aw', 'ar', 'at', 'cd', 'cr', 'ac', 'tx', 'rx', 'w', 'b', 'r', 'p', 'h', 't'];
const _PROTO_STEM_ABBREV = {
  valid: 'vld',
  ready: 'rdy',
  addr: 'adr',
  strobe: 'strb',
  strb: 'stb',
  response: 'resp',
  enable: 'en',
  select: 'sel',
  selx: 'sel',
  error: 'err',
  slverr: 'err',
  write: 'wr',
  read: 'rd',
};

const _PROTO_KNOWN_STEMS = new Set([
  'valid', 'ready', 'addr', 'data', 'strb', 'last', 'resp', 'prot', 'cache', 'lock',
  'burst', 'size', 'len', 'qos', 'region', 'id', 'user', 'sel', 'selx', 'enable',
  'write', 'slverr', 'trans', 'mastlock', 'keep', 'dest', 'wakeup', 'trace', 'loop',
  'domain', 'snoop', 'bar', 'atop', 'chunkv', 'chunknum', 'chunkstrb', 'tag', 'tagop',
  'poison', 'idunq', 'mmusid', 'mmussidv', 'mmusecsid', 'mpam', 'nsaid', 'subsysid',
  'unique', 'en', 'dv', 'clk', 'resetn', 'reset', 'err', 'req', 'ack',
]);

const _HANDSHAKE_PAIRS = new Set([
  'vld:rdy', 'rdy:vld', 'valid:ready', 'ready:valid',
  'req:ack', 'ack:req', 'push:pop', 'pop:push',
  'en:data', 'data:en', 'addr:data', 'data:addr',
  'tx:rx', 'rx:tx', 'start:done', 'done:start',
  'we:data', 'data:we', 'wr:rd', 'rd:wr',
  'din:dout', 'dout:din', 'start:busy', 'busy:start',
  'done:busy', 'busy:done',
]);

const _CH_STRIP_WORDS = new Set(['wr', 'rd', 'write', 'read', 'aw', 'ar', 'w', 'r', 'b', 'tx', 'rx', 'snp', 'ac', 'cr', 'cd']);
const _BUSKEY_DIR_STOP = new Set(['in', 'out', 'i', 'o']);
const _PROTO_SUPERSET_RANK = {
  ACE5: 70, 'ACE5-Lite': 60, AXI5: 50, AXI4: 40, AXI3: 30, 'AXI5-Lite': 20, 'AXI4-Lite': 10,
  APB5: 30, APB4: 20, APB3: 15, APB: 10,
  'AHB5-Initiator': 40, AHB5: 35, AHB: 20, 'AHB-Lite': 10,
  QSPI: 20, SPI: 10,
  I2C_INT: 20, I2C_EXT: 10,
  'CHI-DVM': 20, 'CHI-NonDVM': 10,
};

class PortGrouper {
  constructor() {
    this.protocols = Object.assign({}, PROTOCOL_DEFS);
    for (const k of Object.keys(this.protocols)) {
      const p = this.protocols[k];
      if (!p.signals) p.signals = Object.keys(p.width || {});
      if (!p.optional) p.optional = p.signals.filter(s => !p.required.includes(s));
      if (!p.global) p.global = [];
    }
    this._customKeys = [];
    this._compiled = null;
    this._globals = { clocks: new Set(), resets: new Set() };
    this._rebuildGlobals();
  }

  _rebuildGlobals() {
    this._globals = { clocks: new Set(['clk', 'clock']), resets: new Set(['rst', 'reset', 'rst_n', 'rstn', 'resetn']) };
    for (const p of Object.values(this.protocols)) {
      for (const s of (p.global || [])) {
        const l = s.toLowerCase();
        if (/clk|clock|tck|rck/i.test(l)) this._globals.clocks.add(l);
        else if (/rst|reset|por/i.test(l)) this._globals.resets.add(l);
      }
    }
  }

  addCustomProtocols(text) {
    for (const k of this._customKeys) delete this.protocols[k];
    this._customKeys = [];
    this._compiled = null;
    if (!text || !text.trim()) {
      this._rebuildGlobals();
      return;
    }
    const blocks = text.split(/\n(?=\[)/);
    for (const block of blocks) {
      const hm = block.match(/^\s*\[(\w+)\]\s*$/m);
      if (!hm) continue;
      const name = hm[1];
      const getVal = key => {
        const m = block.match(new RegExp('^\\s*' + key + '\\s*=\\s*(.+)\\s*$', 'm'));
        return m ? m[1].trim() : '';
      };
      const sigs = getVal('signals').split(/\s+/).filter(Boolean);
      const mstr = getVal('master').split(/\s+/).filter(Boolean);
      const slv = getVal('slave').split(/\s+/).filter(Boolean);
      const mm = getVal('minMatch');
      const family = getVal('family') || name;
      const global = getVal('global').split(/\s+/).filter(Boolean);
      const wStr = getVal('width');
      const width = {};
      if (wStr) {
        for (const w of wStr.split(/\s+/)) {
          const [k, v] = w.split(':');
          if (k && v) width[k] = isNaN(v) ? v : +v;
        }
      } else {
        for (const s of sigs) width[s] = '1';
      }
      const chStr = getVal('channels');
      const channels = chStr
        ? chStr.split('|').map(g => g.split(',').map(s => s.trim()).filter(Boolean)).filter(g => g.length)
        : null;
      if (sigs.length < 2) continue;
      this.protocols[name] = {
        family, signals: sigs, required: sigs, optional: [], global,
        width, masterOuts: new Set(mstr), slaveOuts: new Set(slv),
        minMatch: mm ? parseFloat(mm) : Math.max(0.2, Math.min(0.5, 3 / sigs.length)),
        channels,
      };
      this._customKeys.push(name);
    }
    this._rebuildGlobals();
  }

  _isClock(name) {
    if (typeof classifyInfraKind === 'function') return classifyInfraKind(name) === 'clk';
    const l = String(name || '').toLowerCase();
    if (this._globals.clocks.has(l)) return true;
    if (/block|reclock|clocking/i.test(l)) return false;
    return /(clk|clock)/i.test(l);
  }

  _isReset(name) {
    if (typeof classifyInfraKind === 'function') return classifyInfraKind(name) === 'rst';
    const l = String(name || '').toLowerCase();
    if (this._globals.resets.has(l)) return true;
    if (/burst|first|thirst|worst|interest|verset/i.test(l)) return false;
    return /(rst|reset)/i.test(l);
  }

  // ===== Precompiled protocol signal matcher (Section 4.1) =====
  _generateSignalPatterns(sig) {
    const lower = sig.toLowerCase();
    const seen = new Set();
    const out = [];
    const addPat = toks => {
      const clean = toks.filter(Boolean);
      if (!clean.length) return;
      const key = clean.join('_');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ sig, tokens: clean, charLen: key.length });
    };

    // 1. Tight form (and underscore-split if sig itself contains '_')
    addPat(lower.split('_'));

    // 2. Built-in aliases
    if (_PROTO_ALIASES[lower]) {
      for (const al of _PROTO_ALIASES[lower]) addPat(al.split('_'));
    }

    // 3. Channel-split & abbreviated forms
    if (!lower.includes('_')) {
      for (const ch of _PROTO_CH_PREFIXES) {
        if (lower.startsWith(ch) && lower.length > ch.length) {
          const stem = lower.slice(ch.length);
          if (_PROTO_KNOWN_STEMS.has(stem)) {
            addPat([ch, stem]);
            const ab = _PROTO_STEM_ABBREV[stem];
            if (ab) {
              addPat([ch + ab]);
              addPat([ch, ab]);
            }
            break; // [v3 #7] Only break when a valid stem actually matched
          }
        }
      }
      // Whole-word abbrev (e.g. valid -> vld)
      if (_PROTO_STEM_ABBREV[lower]) {
        addPat([_PROTO_STEM_ABBREV[lower]]);
      }
    } else {
      // Multi-part signal with underscore: try abbreviating last token
      const parts = lower.split('_');
      const last = parts[parts.length - 1];
      if (_PROTO_STEM_ABBREV[last]) {
        addPat([...parts.slice(0, -1), _PROTO_STEM_ABBREV[last]]);
      }
      // Also tight form without underscores (e.g. tx_data -> txdata)
      addPat([parts.join('')]);
    }

    return out;
  }

  _ensureCompiled() {
    if (this._compiled) return this._compiled;
    const compiled = {};
    for (const [protoName, pdef] of Object.entries(this.protocols)) {
      const globalSet = new Set((pdef.global || []).map(s => s.toLowerCase()).filter(s => /clk|clock|rst|reset|por/i.test(s)));
      const nonGlobalSigs = (pdef.signals || []).filter(s => !globalSet.has(s.toLowerCase()));
      const allPatterns = [];
      for (const sig of nonGlobalSigs) {
        allPatterns.push(...this._generateSignalPatterns(sig));
      }
      // Sort by character length descending, then token count descending
      allPatterns.sort((a, b) => b.charLen - a.charLen || b.tokens.length - a.tokens.length);
      compiled[protoName] = {
        pdef,
        globalSet,
        nonGlobalRequired: (pdef.required || []).filter(s => !globalSet.has(s.toLowerCase())),
        nonGlobalOptional: (pdef.optional || []).filter(s => !globalSet.has(s.toLowerCase())),
        patterns: allPatterns,
      };
    }
    this._compiled = compiled;
    return compiled;
  }

  // Match compiled patterns against a port's token array with strict word-boundary alignment
  _matchTokensWithPatterns(tokens, patterns) {
    if (!tokens || !tokens.length) return null;
    for (const pat of patterns) {
      const plen = pat.tokens.length;
      if (plen > tokens.length) continue;
      // Prefer rightmost (suffix) match if multiple positions match, because RTL puts signal at the end
      for (let i = tokens.length - plen; i >= 0; i--) {
        // [v3 #16] Single-token short signals (<=3 chars) must match at tail or only followed by an index/role token
        if (plen === 1 && pat.charLen <= 3 && i + 1 < tokens.length) {
          const tail = tokens.slice(i + 1);
          const tailOnlyIdx = tail.every(t => /^\d+$/.test(t) || /^[ms]\d*$/.test(t) || /^(?:in|out|i|o|n|b)$/.test(t));
          if (!tailOnlyIdx) continue;
        }
        let ok = true;
        for (let k = 0; k < plen; k++) {
          if (tokens[i + k] !== pat.tokens[k]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          const rawResidual = [...tokens.slice(0, i), ...tokens.slice(i + plen)];
          // [D2] Strip standalone direction tokens (in/out/i/o) from busKey; NEVER strip tx/rx
          const residualTokens = rawResidual.filter(t => !_BUSKEY_DIR_STOP.has(t));
          return {
            sig: pat.sig,
            matchStart: i,
            matchLen: plen,
            residualTokens,
            residualKey: residualTokens.join('_'),
          };
        }
      }
    }
    return null;
  }

  // Backward-compatible helper used by instance.js & tests
  _bareSignalName(portName, _prefix) {
    const meta = buildPortMeta({ name: portName, direction: 'inout' }, {});
    return meta.core;
  }

  _protoSignalMatch(portBare, protoSignals, consumed) {
    if (!portBare || !protoSignals || !protoSignals.length) return null;
    const meta = buildPortMeta({ name: portBare, direction: 'inout' }, {});
    const patterns = [];
    for (const sig of protoSignals) {
      if (consumed && consumed.has(sig)) continue;
      patterns.push(...this._generateSignalPatterns(sig));
    }
    patterns.sort((a, b) => b.charLen - a.charLen || b.tokens.length - a.tokens.length);
    const hit = this._matchTokensWithPatterns(meta.tokens, patterns);
    return hit ? hit.sig : null;
  }

  // Compatibility stub for legacy unit test
  _bigrams(s) {
    const r = new Set();
    const str = String(s || '');
    for (let i = 0; i < str.length - 1; i++) r.add(str.slice(i, i + 2));
    return r;
  }

  _hierarchicalGroups(sim, indices, threshold) {
    const clusters = indices.map(i => new Set([i]));
    while (clusters.length > 1) {
      let bestSim = -1, bi = -1, bj = -1;
      for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
          let minS = Infinity;
          for (const a of clusters[i]) {
            for (const b of clusters[j]) {
              if (sim[a][b] < minS) minS = sim[a][b];
            }
          }
          if (minS > bestSim) { bestSim = minS; bi = i; bj = j; }
        }
      }
      if (bestSim < threshold || bi < 0) break;
      for (const x of clusters[bj]) clusters[bi].add(x);
      clusters.splice(bj, 1);
    }
    return clusters.filter(c => c.size >= 2);
  }

  // ===== Public API =====
  groupPorts(ports, opts = {}) {
    return this._groupPortsPipeline(ports, { ...opts, heuristicOnly: false });
  }

  groupPortsProtocol(ports, opts = {}) {
    return this._groupPortsPipeline(ports, { ...opts, heuristicOnly: false, protocolAndInfraOnly: !!opts.protocolOnly });
  }

  heuristicGroup(ports, existingGroups = [], clocks = [], resets = [], opts = {}) {
    const assigned = new Set();
    for (const g of existingGroups) {
      for (const n of (g.portNames || [])) assigned.add(n);
    }
    for (const c of clocks) assigned.add(c);
    for (const r of resets) assigned.add(r);
    const ungrouped = ports.filter(p => !assigned.has(p.name) && p.direction !== 'interface');
    return this._groupPortsPipeline(ungrouped, { ...opts, heuristicOnly: true }).groups;
  }

  // ===== Main Layer 2 + Layer 3 Pipeline =====
  _groupPortsPipeline(ports, opts = {}) {
    const result = { clocks: [], resets: [], groups: [], ungrouped: [] };
    if (!ports || !ports.length) return result;

    const evalParams = opts.evalParams || {};
    const layoutStyle = opts.layoutStyle || 'grouped';
    const splitChannels = opts.splitChannels !== false;

    // [D1] Module-level differential pair prescan before building PortMeta
    if (typeof annotateDiffPairs === 'function') annotateDiffPairs(ports, evalParams);

    // Ensure PortMeta IR for every port
    const entries = ports.map((p, idx) => {
      const meta = ensurePortMeta(p, evalParams, !!opts.forceMeta);
      if (p.declIndex == null) meta.declIndex = idx;
      return { p, meta };
    });

    // Separate clocks and resets first (unless port has explicit pragmaBus)
    const activeEntries = [];
    for (const e of entries) {
      if (e.p.direction === 'interface') {
        result.ungrouped.push(e.p);
        continue;
      }
      if (!e.meta.pragmaBus && e.meta.infraKind === 'clk') {
        result.clocks.push(e.p);
        continue;
      }
      if (!e.meta.pragmaBus && e.meta.infraKind === 'rst') {
        result.resets.push(e.p);
        continue;
      }
      activeEntries.push(e);
    }

    const assignedPorts = new Set();

    // ===== Layer 2: Deterministic Protocol Recognition =====
    if (!opts.heuristicOnly && activeEntries.length >= 1) {
      const absorbedClocks = new Set();
      const protoGroups = this._detectProtocolGroups(activeEntries, layoutStyle, splitChannels, result.clocks, absorbedClocks);
      for (const g of protoGroups) {
        result.groups.push(g);
        for (const pn of g.portNames) assignedPorts.add(pn);
      }
      if (absorbedClocks.size > 0) {
        result.clocks = result.clocks.filter(p => !absorbedClocks.has(p.name));
      }
    }

    // Remaining ports after Layer 2
    const remaining = activeEntries.filter(e => !assignedPorts.has(e.p.name));

    if (!opts.protocolAndInfraOnly && remaining.length >= 2) {
      // Extract non-clk/rst/irq infrastructure groups (dft, pwr, dbg); keep irq with its peripheral group (D3)
      const infraBuckets = new Map();
      const nonInfra = [];
      for (const e of remaining) {
        if (e.meta.infraKind !== 'none' && e.meta.infraKind !== 'irq') {
          if (!infraBuckets.has(e.meta.infraKind)) infraBuckets.set(e.meta.infraKind, []);
          infraBuckets.get(e.meta.infraKind).push(e);
        } else {
          nonInfra.push(e);
        }
      }
      for (const [kind, list] of infraBuckets.entries()) {
        if (list.length >= 2) {
          list.sort((a, b) => a.meta.declIndex - b.meta.declIndex);
          const gname = this._uniqueGroupName(result.groups, kind.toUpperCase());
          result.groups.push({
            name: gname,
            role: null,
            protocol: null,
            family: null,
            origin: 'auto',
            locked: false,
            infraKind: kind,
            residualKey: kind,
            portNames: list.map(e => e.p.name),
            sigMap: {},
          });
          for (const e of list) assignedPorts.add(e.p.name);
        } else {
          nonInfra.push(...list);
        }
      }

      // ===== Layer 3: Four-Axis Non-Protocol Grouping =====
      if (nonInfra.length >= 2) {
        const l3Groups = this._groupNonProtocolFourAxis(nonInfra, layoutStyle, evalParams, result.groups);
        for (const g of l3Groups) {
          result.groups.push(g);
          for (const pn of g.portNames) assignedPorts.add(pn);
        }
      }
    }

    // Collect ungrouped
    for (const e of activeEntries) {
      if (!assignedPorts.has(e.p.name)) result.ungrouped.push(e.p);
    }

    return result;
  }

  _uniqueGroupName(existingGroups, baseName) {
    const clean = String(baseName || 'GRP').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'GRP';
    const used = new Set(existingGroups.map(g => g.name));
    if (!used.has(clean)) return clean;
    let idx = 2;
    while (used.has(`${clean}_${idx}`)) idx++;
    return `${clean}_${idx}`;
  }

  // ===== Layer 2 Implementation =====
  _detectProtocolGroups(entries, layoutStyle, splitChannels, clockPorts = [], absorbedClocks = null) {
    const compiled = this._ensureCompiled();
    const candidates = [];
    const clockList = clockPorts || [];

    // 0. [P1] Pragma-locked buckets (highest priority)
    const pragmaBuckets = new Map();
    const nonPragmaEntries = [];
    for (const e of entries) {
      if (e.meta.pragmaBus) {
        const pb = e.meta.pragmaBus;
        const bkey = `${pb.proto}||${pb.busName}`;
        if (!pragmaBuckets.has(bkey)) {
          pragmaBuckets.set(bkey, { proto: pb.proto, busName: pb.busName, items: [] });
        }
        const pdef = this.protocols[pb.proto];
        let sig = pb.sigName;
        if (pdef && !pdef.signals.includes(sig)) {
          const matched = this._protoSignalMatch(sig, pdef.signals);
          if (matched) sig = matched;
        }
        pragmaBuckets.get(bkey).items.push({ entry: e, sig, residualKey: pb.busName.toLowerCase() });
      } else {
        nonPragmaEntries.push(e);
      }
    }

    for (const bucket of pragmaBuckets.values()) {
      if (bucket.items.length < 2) continue;
      const pdef = this.protocols[bucket.proto] || null;
      const sigMap = {};
      for (const it of bucket.items) sigMap[it.entry.p.name] = it.sig;
      const roleInfo = pdef ? this._evalDirectionScore(bucket.items, pdef) : { role: null, rDir: 1 };
      candidates.push({
        protoName: bucket.proto,
        family: pdef ? pdef.family : bucket.proto,
        residualKey: bucket.busName,
        items: bucket.items,
        sigMap,
        role: roleInfo.role,
        score: 1000 + bucket.items.length,
        isPragma: true,
      });
    }

    // Map residualKey -> all raw matched AXI/general signals across protocols for illegal-signal cross-check
    const allResidualSignals = new Map(); // residualKey -> Set<sig>
    const protoRawBuckets = new Map();    // protoName -> Map<residualKey, items[]>

    for (const [protoName, comp] of Object.entries(compiled)) {
      const buckets = new Map();
      for (const e of nonPragmaEntries) {
        let hit = this._matchTokensWithPatterns(e.meta.tokens, comp.patterns);
        // Also try rawTokens when direction suffix (_in/_out) is part of the canonical signal name (e.g. I2C_INT scl_in/scl_out)
        if (!hit && e.meta.rawTokens && e.meta.rawTokens.length !== e.meta.tokens.length) {
          hit = this._matchTokensWithPatterns(e.meta.rawTokens, comp.patterns);
        }
        if (!hit) continue;
        const rk = hit.residualKey;
        if (!buckets.has(rk)) buckets.set(rk, []);
        buckets.get(rk).push({ entry: e, sig: hit.sig, residualKey: rk });

        if (!allResidualSignals.has(rk)) allResidualSignals.set(rk, new Set());
        allResidualSignals.get(rk).add(hit.sig);
      }
      if (buckets.size > 0) protoRawBuckets.set(protoName, buckets);
    }

    // For each protocol, perform cross-channel merge, 1D window split, and hardware scoring
    for (const [protoName, buckets] of protoRawBuckets.entries()) {
      const comp = compiled[protoName];
      const pdef = comp.pdef;

      // Cross-channel merge (Section 4.2 step 4)
      let bucketList = [...buckets.entries()].map(([rk, items]) => ({ residualKey: rk, items }));
      if (pdef.channels && pdef.channels.length > 1 && bucketList.length > 1) {
        bucketList = this._mergeCrossChannelBuckets(bucketList, pdef);
      }

      // No-prefix multi-instance 1D window split (Section 4.2 step 5)
      const splitList = [];
      for (const b of bucketList) {
        const splitted = this._splitDuplicateSignalBucket(b, comp, layoutStyle);
        splitList.push(...splitted);
      }

      // Hardware hard constraint scoring ([mica3 #1 + mican P2-09] allowSingle supports 2-wire & 3-wire SWD/SMBus with residualKey clock matching)
      const matchedSingleClks = new Set();
      for (const b of splitList) {
        let matchedGlobalClk = null;
        if (comp.nonGlobalRequired.length === 1 && b.items.length >= 1) {
          const rkLower = String(b.residualKey || '').toLowerCase();
          for (const gs of (pdef.global || [])) {
            const gsl = gs.toLowerCase();
            const availClks = clockList.filter(cp => !matchedSingleClks.has(cp.name) && (cp.name.toLowerCase() === gsl || cp.name.toLowerCase().endsWith('_' + gsl)));
            const exactRk = rkLower
              ? availClks.find(cp => cp.name.toLowerCase().startsWith(rkLower + '_'))
              : availClks.find(cp => cp.name.toLowerCase() === gsl);
            const foundClk = exactRk || availClks[0] || null;
            if (foundClk) {
              matchedGlobalClk = { port: foundClk, sig: gs };
              break;
            }
          }
        }
        const allowSingle = !!matchedGlobalClk;
        if (b.items.length < 2 && !allowSingle) continue;
        const scored = this._scoreProtocolCandidate(protoName, comp, b, layoutStyle, allResidualSignals, allowSingle);
        if (scored) {
          if (matchedGlobalClk) matchedSingleClks.add(matchedGlobalClk.port.name);
          scored.matchedGlobalClk = matchedGlobalClk;
          candidates.push(scored);
        }
      }
    }

    // [D2] Global conflict resolution with superset priority & descending score
    candidates.sort((a, b) => {
      if (a.isPragma !== b.isPragma) return a.isPragma ? -1 : 1;
      // Same family with >=80% port overlap -> superset protocol wins when it has no higher illegal penalty
      if (a.family && a.family === b.family && a.protoName !== b.protoName) {
        const setA = new Set(a.items.map(it => it.entry.p.name));
        const setB = new Set(b.items.map(it => it.entry.p.name));
        let inter = 0;
        for (const n of setA) if (setB.has(n)) inter++;
        const minSz = Math.min(setA.size, setB.size);
        if (minSz > 0 && inter / minSz >= 0.8) {
          const rA = _PROTO_SUPERSET_RANK[a.protoName] || 0;
          const rB = _PROTO_SUPERSET_RANK[b.protoName] || 0;
          // Prefer superset when it matches strictly more ports or has strictly higher coverage/optional signals
          if (rA !== rB && Math.abs((a.pIllegal || 0) - (b.pIllegal || 0)) < 5) {
            if (a.items.length > b.items.length && rA > rB) return -1;
            if (b.items.length > a.items.length && rB > rA) return 1;
          }
        }
      }
      return b.score - a.score || b.items.length - a.items.length;
    });
    const usedPorts = new Set();
    const finalGroups = [];

    for (const cand of candidates) {
      const availItems = cand.items.filter(it => !usedPorts.has(it.entry.p.name));
      const minItems = cand.allowSingle ? 1 : 2;
      if (availItems.length < minItems) continue;
      // Re-verify if partially consumed
      if (availItems.length < cand.items.length && !cand.isPragma) {
        const comp = compiled[cand.protoName];
        const reqSet = new Set(comp.nonGlobalRequired);
        const matchedReq = new Set(availItems.filter(it => reqSet.has(it.sig)).map(it => it.sig));
        if (matchedReq.size < minItems) continue;
      }

      for (const it of availItems) usedPorts.add(it.entry.p.name);
      const pdef = this.protocols[cand.protoName];
      const baseName = this._formatProtoGroupName(cand.residualKey, cand.protoName, cand.isPragma);

      // Channel splitting (Section 4.4 step 2)
      if (splitChannels && pdef && pdef.channels && pdef.channels.length > 1 && !cand.isPragma) {
        const chGroups = this._splitByChannels(availItems, pdef, cand.protoName, cand.residualKey, finalGroups);
        if (chGroups) {
          finalGroups.push(...chGroups);
          continue;
        }
      }

      const sigMap = {};
      for (const it of availItems) sigMap[it.entry.p.name] = it.sig;
      const portNames = availItems.map(it => it.entry.p.name);
      // [mica3 #1] For 2-wire single-non-global protocols (e.g. SWD swclk+swdio), absorb dedicated clock into group
      if (cand.allowSingle && portNames.length === 1 && cand.matchedGlobalClk) {
        const clkP = cand.matchedGlobalClk.port;
        portNames.unshift(clkP.name);
        sigMap[clkP.name] = cand.matchedGlobalClk.sig;
        if (absorbedClocks) absorbedClocks.add(clkP.name);
      }
      const gname = this._uniqueGroupName(finalGroups, baseName);
      finalGroups.push({
        name: gname,
        role: cand.role,
        protocol: cand.protoName,
        family: cand.family,
        origin: 'auto',
        locked: false,
        residualKey: cand.residualKey,
        portNames,
        sigMap,
      });
    }

    return finalGroups;
  }

  _stripChannelWords(rk) {
    return rk.split('_').filter(t => t && !_CH_STRIP_WORDS.has(t)).join('_');
  }

  _mergeCrossChannelBuckets(bucketList, pdef) {
    const merged = [];
    const consumed = new Set();

    const blockBounds = items => {
      let minH = Infinity, maxH = -Infinity;
      for (const it of items) {
        const h = it.entry.meta.hardBlockId;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
      return { minH, maxH };
    };

    for (let i = 0; i < bucketList.length; i++) {
      if (consumed.has(i)) continue;
      const cur = {
        residualKey: bucketList[i].residualKey,
        items: [...bucketList[i].items],
      };
      const baseStripped = this._stripChannelWords(cur.residualKey);

      for (let j = i + 1; j < bucketList.length; j++) {
        if (consumed.has(j)) continue;
        const other = bucketList[j];
        if (this._stripChannelWords(other.residualKey) !== baseStripped) continue;

        const b1 = blockBounds(cur.items);
        const b2 = blockBounds(other.items);
        const blockGap = Math.min(Math.abs(b1.maxH - b2.minH), Math.abs(b2.maxH - b1.minH));
        if (blockGap > 1) continue;

        // Disjoint signal sets check
        const s1 = new Set(cur.items.map(it => it.sig));
        const disjoint = other.items.every(it => !s1.has(it.sig));
        if (!disjoint) continue;

        // Compatible direction roles check
        const r1 = this._evalDirectionScore(cur.items, pdef).role;
        const r2 = this._evalDirectionScore(other.items, pdef).role;
        if (r1 && r2 && r1 !== r2 && r1 !== 'monitor' && r2 !== 'monitor') continue;

        cur.items.push(...other.items);
        cur.sourceResidualKeys = Array.from(new Set([...(cur.sourceResidualKeys || [cur.residualKey]), ...(other.sourceResidualKeys || [other.residualKey])]));
        cur.residualKey = baseStripped || cur.residualKey;
        consumed.add(j);
      }
      merged.push(cur);
    }
    return merged;
  }

  _splitDuplicateSignalBucket(bucket, comp, layoutStyle) {
    const reqSet = new Set(comp.nonGlobalRequired);
    const sigCounts = new Map();
    for (const it of bucket.items) {
      if (!reqSet.has(it.sig)) continue;
      sigCounts.set(it.sig, (sigCounts.get(it.sig) || 0) + 1);
    }
    let maxK = 1;
    for (const c of sigCounts.values()) if (c > maxK) maxK = c;
    if (maxK < 2) return [bucket];

    const sorted = [...bucket.items].sort((a, b) => a.entry.meta.declIndex - b.entry.meta.declIndex);

    if (layoutStyle === 'dir_split') {
      // Pair by occurrence order per signal
      const buckets = Array.from({ length: maxK }, (_, k) => ({
        residualKey: bucket.residualKey ? `${bucket.residualKey}_${k}` : `inst${k}`,
        sourceResidualKeys: bucket.sourceResidualKeys || [bucket.residualKey],
        items: [],
      }));
      const seenPerSig = new Map();
      for (const it of sorted) {
        const idx = seenPerSig.get(it.sig) || 0;
        seenPerSig.set(it.sig, idx + 1);
        buckets[Math.min(idx, maxK - 1)].items.push(it);
      }
      return buckets.filter(b => b.items.length >= 2);
    }

    // Grouped mode: 1D contiguous window split (cut whenever a required signal repeats or hardBlock changes with overlap)
    const windows = [];
    let cur = [];
    let curSigs = new Set();
    for (const it of sorted) {
      if (curSigs.has(it.sig)) {
        windows.push(cur);
        cur = [];
        curSigs = new Set();
      }
      cur.push(it);
      curSigs.add(it.sig);
    }
    if (cur.length) windows.push(cur);
    return windows
      .filter(w => w.length >= 2)
      .map((items, k) => ({
        residualKey: bucket.residualKey ? `${bucket.residualKey}_${k}` : `inst${k}`,
        sourceResidualKeys: bucket.sourceResidualKeys || [bucket.residualKey],
        items,
      }));
  }

  _evalDirectionScore(items, pdef) {
    const mOuts = pdef.masterOuts || new Set();
    const sOuts = pdef.slaveOuts || new Set();
    let dirChecked = 0, mHit = 0, sHit = 0, allInput = true;
    for (const it of items) {
      const dir = it.entry.p.direction;
      if (dir !== 'input') allInput = false;
      const inM = mOuts.has(it.sig);
      const inS = sOuts.has(it.sig);
      if (!inM && !inS) continue;
      dirChecked++;
      if (dir === 'inout') { mHit++; sHit++; continue; }
      if ((inM && dir === 'output') || (inS && dir === 'input')) mHit++;
      if ((inS && dir === 'output') || (inM && dir === 'input')) sHit++;
    }
    if (dirChecked === 0) return { rDir: 0.8, role: allInput ? 'monitor' : null };
    const rM = mHit / dirChecked;
    const rS = sHit / dirChecked;
    const rMon = allInput ? 1.0 : 0.0;
    const rDir = Math.max(rM, rS, 0.9 * rMon);
    let role = null;
    if (rM >= 0.8 && rM >= rS) role = 'master';
    else if (rS >= 0.8 && rS > rM) role = 'slave';
    else if (allInput) role = 'monitor';
    return { rDir, role };
  }

  _evalWidthScore(items, pdef) {
    const wSpec = pdef.width || {};
    let totalW = 0, earnedW = 0;
    const bySig = new Map();
    for (const it of items) bySig.set(it.sig, it.entry);

    for (const it of items) {
      const spec = wSpec[it.sig];
      if (spec == null) continue;
      const bits = it.entry.meta.bits;
      if (bits == null) {
        totalW += 1;
        earnedW += 0.7; // neutral for unresolved parameter
        continue;
      }
      if (spec === '1') {
        totalW += 1;
        earnedW += (bits === 1 ? 1.0 : -0.5);
      } else if (typeof spec === 'number') {
        // Fixed bit-width (e.g. awlen: 4 vs 8, awlock: 2 vs 1, bresp: 2)
        totalW += 1.5;
        earnedW += (bits === spec ? 1.5 : -0.75);
      } else if (spec === 'D/8') {
        const dataSig = ['wdata', 'pwdata', 'hwdata', 'tdata', 'wb_dat_o', 'sram_wdata', 'dfi_wrdata', 'mdata', 'atdata'].find(k => bySig.has(k));
        const wdataBits = dataSig ? bySig.get(dataSig).meta.bits : null;
        totalW += 1;
        if (wdataBits != null && wdataBits === bits * 8) earnedW += 1.2;
        else if (wdataBits == null) earnedW += 0.7;
        else earnedW += 0.2;
      } else {
        // Symbolic width like 'A', 'D', 'I', 'U'
        totalW += 0.5;
        earnedW += (bits >= 1 ? 0.5 : 0);
      }
    }
    if (totalW === 0) return 0.8;
    return Math.max(0, Math.min(1.2, earnedW / totalW));
  }

  _scoreProtocolCandidate(protoName, comp, bucket, layoutStyle, allResidualSignals, allowSingle = false) {
    const pdef = comp.pdef;
    const items = bucket.items;
    const reqSet = new Set(comp.nonGlobalRequired);
    const optSet = new Set(comp.nonGlobalOptional);

    // Deduplicate signals inside bucket
    const uniqMatchedReq = new Set();
    const uniqMatchedOpt = new Set();
    const sigMap = {};
    for (const it of items) {
      sigMap[it.entry.p.name] = it.sig;
      if (reqSet.has(it.sig)) uniqMatchedReq.add(it.sig);
      else if (optSet.has(it.sig)) uniqMatchedOpt.add(it.sig);
    }

    const rCov = comp.nonGlobalRequired.length > 0 ? uniqMatchedReq.size / comp.nonGlobalRequired.length : 0;
    const minReq = allowSingle ? 1 : 2;
    if (uniqMatchedReq.size < minReq || rCov < (pdef.minMatch || 0.3)) return null;

    // Direction consistency
    const { rDir, role } = this._evalDirectionScore(items, pdef);
    if (rDir < 0.6) return null;

    // Width consistency
    const rWidth = this._evalWidthScore(items, pdef);

    // Position compactness & short-protocol false-positive guard (T09)
    let rPos = 1.0;
    let pPos = 0;
    if (layoutStyle === 'grouped') {
      let minD = Infinity, maxD = -Infinity, minH = Infinity, maxH = -Infinity;
      for (const it of items) {
        const d = it.entry.meta.declIndex;
        const h = it.entry.meta.hardBlockId;
        if (d < minD) minD = d;
        if (d > maxD) maxD = d;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
      const span = maxD - minD + 1;
      rPos = Math.min(1.0, items.length / Math.max(1, span));
      // [D2] Short-protocol (N <= 2) anti-false-positive guard: require span density >= 0.5
      if (items.length <= 2 && rPos < 0.5) {
        return null;
      }
      if (items.length <= 3 && span > 20 && (maxH - minH) >= 2) {
        return null;
      }
    }

    // Optional signal coverage
    const rOpt = comp.nonGlobalOptional.length > 0 ? uniqMatchedOpt.size / comp.nonGlobalOptional.length : 0;

    // Illegal / mutually exclusive signal penalties (Section 4.3 step 5)
    let pIllegal = 0;
    const siblingSigs = new Set(items.map(it => it.sig));
    for (const rk of new Set([bucket.residualKey, ...(bucket.sourceResidualKeys || [])])) {
      const s = allResidualSignals.get(rk);
      if (s) for (const sig of s) siblingSigs.add(sig);
    }
    const hasAny = list => list.some(s => siblingSigs.has(s));

    if (protoName === 'AXI4-Lite') {
      if (hasAny(['awlen', 'arlen', 'wlast', 'rlast', 'awburst', 'arburst', 'awsize', 'arsize', 'wid'])) {
        pIllegal += 30;
      }
    } else if (protoName === 'AXI4') {
      if (hasAny(['wid'])) pIllegal += 30;
      if (hasAny(['awdomain', 'awsnoop', 'ardomain', 'arsnoop', 'acvalid'])) pIllegal += 25;
      if (hasAny(['awtrace', 'awloop', 'awidunq', 'awmmusid', 'awtagop', 'awchunkv'])) pIllegal += 20;
      // Check AXI3 width markers (awlen=4 or awlock=2)
      for (const it of items) {
        if ((it.sig === 'awlen' || it.sig === 'arlen') && it.entry.meta.bits === 4) pIllegal += 15;
        if ((it.sig === 'awlock' || it.sig === 'arlock') && it.entry.meta.bits === 2) pIllegal += 15;
      }
    } else if (protoName === 'AXI3') {
      if (hasAny(['awqos', 'awregion', 'arqos', 'arregion', 'awdomain', 'awsnoop', 'awtrace', 'awidunq'])) {
        pIllegal += 25;
      }
      let hasAxi3Marker = hasAny(['wid']);
      for (const it of items) {
        if ((it.sig === 'awlen' || it.sig === 'arlen') && it.entry.meta.bits === 8) pIllegal += 15;
        if ((it.sig === 'awlock' || it.sig === 'arlock') && it.entry.meta.bits === 1) pIllegal += 10;
        if ((it.sig === 'awlen' || it.sig === 'arlen') && it.entry.meta.bits === 4) hasAxi3Marker = true;
        if ((it.sig === 'awlock' || it.sig === 'arlock') && it.entry.meta.bits === 2) hasAxi3Marker = true;
      }
      // Without explicit AXI3 markers (wid / 4-bit len / 2-bit lock), prefer AXI4 on ties
      if (!hasAxi3Marker) pIllegal += 1.5;
    } else if (protoName === 'AXI5') {
      if (hasAny(['awdomain', 'awsnoop', 'ardomain', 'arsnoop', 'acvalid', 'crvalid', 'cdvalid'])) {
        pIllegal += 30;
      }
      if (hasAny(['wid'])) pIllegal += 30;
    }

    // [D2] Information-weighted protocol score: cov_req * log2(1 + N_matched) * 40 + W_width + W_dir + W_pos - P_illegal
    const infoGain = Math.log2(1 + items.length);
    const score = rCov * infoGain * 40 + 25 * rDir + 20 * rWidth + 10 * rPos + 5 * rOpt - pIllegal - pPos + uniqMatchedReq.size * 0.25;
    if (score < 20) return null;

    return {
      protoName,
      family: pdef.family || protoName,
      residualKey: bucket.residualKey,
      items,
      sigMap,
      role,
      score,
      pIllegal,
      allowSingle,
      isPragma: false,
    };
  }

  _formatProtoGroupName(residualKey, protoName, isPragma) {
    if (isPragma) return residualKey;
    const rk = String(residualKey || '').trim();
    if (!rk) return protoName;
    // Avoid duplicating protocol family name if residualKey already contains it (e.g. m0_axi + AXI4 -> M0_AXI4)
    const fam = (this.protocols[protoName]?.family || protoName).toLowerCase();
    const toks = rk.split('_').filter(t => t && t.toLowerCase() !== fam && t.toLowerCase() !== protoName.toLowerCase());
    if (!toks.length) return protoName;
    return `${toks.join('_').toUpperCase()}_${protoName}`;
  }

  _splitByChannels(items, pdef, protoName, residualKey, existingGroups) {
    const chBuckets = new Map();
    for (const it of items) {
      const sig = it.sig.toLowerCase();
      let placed = false;
      for (const grp of pdef.channels) {
        // Match longest channel prefix first
        const sortedCh = [...grp].sort((a, b) => b.length - a.length);
        if (sortedCh.some(ch => sig.startsWith(ch))) {
          const gk = grp.join('');
          if (!chBuckets.has(gk)) chBuckets.set(gk, []);
          chBuckets.get(gk).push(it);
          placed = true;
          break;
        }
      }
      if (!placed) {
        if (!chBuckets.has('_')) chBuckets.set('_', []);
        chBuckets.get('_').push(it);
      }
    }

    const validCh = [...chBuckets.entries()].filter(([, list]) => list.length >= 2);
    if (validCh.length <= 1) return null;

    const fam = (pdef.family || protoName).toLowerCase();
    const rkToks = String(residualKey || '').split('_').filter(t => t && t.toLowerCase() !== fam && t.toLowerCase() !== protoName.toLowerCase());
    const pfx = rkToks.length ? rkToks.join('_').toUpperCase() + '_' : '';

    const out = [];
    for (const [gk, list] of validCh) {
      const chLabel = gk === 'awwb' ? 'WR' : gk === 'arr' ? 'RD' : gk === 'accrcd' ? 'SNP' : gk.toUpperCase();
      const gname = this._uniqueGroupName([...existingGroups, ...out], `${pfx}${chLabel}_${protoName}`);
      const sigMap = {};
      for (const it of list) sigMap[it.entry.p.name] = it.sig;
      const role = this._evalDirectionScore(list, pdef).role;
      out.push({
        name: gname,
        role,
        protocol: protoName,
        family: pdef.family || protoName,
        origin: 'auto',
        locked: false,
        residualKey,
        channel: chLabel,
        portNames: list.map(it => it.entry.p.name),
        sigMap,
      });
    }
    return out;
  }

  // ===== Layer 3: Four-Axis Non-Protocol Grouping (Section 5 + v2 D3/D4/D7) =====
  _groupNonProtocolFourAxis(entries, layoutStyle, evalParams, existingGroups) {
    const outGroups = [];
    let rem = [...entries];

    // [D4] Priority 1 (right after protocol groups): Sub-module instantiation co-occurrence
    if (rem.length >= 2) {
      const cooc = this._axisCooccur(rem, [...existingGroups, ...outGroups]);
      outGroups.push(...cooc.groups);
      rem = cooc.remaining;
    }

    // Axis 1: Template Slot Factorization (with D3 multi-stem slot threshold)
    if (rem.length >= 4) {
      const ax1 = this._axis1TemplateSlots(rem, [...existingGroups, ...outGroups]);
      outGroups.push(...ax1.groups);
      rem = ax1.remaining;
    }

    // Axis 2: Bidirectional Affix Trie (Prefix Trie vs Suffix Trie)
    if (rem.length >= 2) {
      const ax2 = this._axis2AffixTrie(rem, layoutStyle, evalParams, [...existingGroups, ...outGroups]);
      outGroups.push(...ax2.groups);
      rem = ax2.remaining;
    }

    // Axis 3: Source Layout Blocks
    if (rem.length >= 2) {
      const ax3 = this._axis3SourceBlocks(rem, layoutStyle, [...existingGroups, ...outGroups]);
      outGroups.push(...ax3.groups);
      rem = ax3.remaining;
    }

    // Axis 4: Controlled Single-Round Agglomeration (with D7 <=128 pool cap)
    if (rem.length >= 2) {
      const ax4 = this._axis4SingleRoundAgglom(rem, layoutStyle, evalParams, [...existingGroups, ...outGroups]);
      outGroups.push(...ax4.groups);
    }

    return outGroups;
  }

  // Axis 1: Template Slot Factorization (Section 5.1 + [D3] multi-stem slot threshold)
  _axis1TemplateSlots(entries, existingGroups) {
    const isIdxTok = t => /^\d+$/.test(t) || /^[a-z]+\d+$/.test(t);
    const stemToSlotVals = new Map(); // stem -> Map<slotVal, entry[]>
    for (const e of entries) {
      const toks = e.meta.tokens;
      for (let i = 0; i < toks.length; i++) {
        if (!isIdxTok(toks[i])) continue;
        const stem = [...toks.slice(0, i), '$', ...toks.slice(i + 1)].join('_');
        if (!stemToSlotVals.has(stem)) stemToSlotVals.set(stem, new Map());
        const m = stemToSlotVals.get(stem);
        if (!m.has(toks[i])) m.set(toks[i], []);
        m.get(toks[i]).push(e);
      }
    }

    // [D3] Track BOTH entries AND distinct stems per slot value
    const slotBuckets = new Map(); // slotVal -> { entries: Set<entry>, stems: Set<string> }
    for (const [stem, valMap] of stemToSlotVals.entries()) {
      if (valMap.size < 2) continue;
      for (const [val, list] of valMap.entries()) {
        if (!slotBuckets.has(val)) slotBuckets.set(val, { entries: new Set(), stems: new Set() });
        const b = slotBuckets.get(val);
        b.stems.add(stem);
        for (const e of list) b.entries.add(e);
      }
    }

    // [D3] Require >=2 distinct slot values AND >=2 distinct stems per slot (prevents splitting dma_irq_0..3)
    const validSlots = [...slotBuckets.entries()].filter(([, b]) => b.entries.size >= 2 && b.stems.size >= 2);
    if (validSlots.length < 2) return { groups: [], remaining: entries };

    validSlots.sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));

    const used = new Set();
    const groups = [];
    for (const [slotVal, bucket] of validSlots) {
      const list = [...bucket.entries].filter(e => !used.has(e.p.name));
      if (list.length < 2) continue;
      list.sort((a, b) => a.meta.declIndex - b.meta.declIndex);
      for (const e of list) used.add(e.p.name);
      const gname = this._uniqueGroupName([...existingGroups, ...groups], slotVal.toUpperCase());
      groups.push({
        name: gname,
        role: null,
        protocol: null,
        family: null,
        origin: 'auto',
        locked: false,
        residualKey: slotVal,
        portNames: list.map(e => e.p.name),
        sigMap: {},
      });
    }

    return {
      groups,
      remaining: entries.filter(e => !used.has(e.p.name)),
    };
  }

  // Axis 2: Bidirectional Affix Trie (Section 5.2)
  _axis2AffixTrie(entries, layoutStyle, evalParams, existingGroups) {
    const intra = typeof corpus !== 'undefined' && corpus
      ? corpus.computeIntraWeights(entries.map(e => e.p), evalParams)
      : { freqs: new Map() };

    const isUbiquitous = t => entries.length > 14 && (intra.freqs.get(t) || 0) > 0.75;

    const runTrie = reverse => {
      const root = { children: new Map(), items: [], token: '' };
      for (const e of entries) {
        let toks = e.meta.tokens.filter(t => !isUbiquitous(t));
        if (toks.length < 2) continue;
        if (reverse) toks = [...toks].reverse();
        let node = root;
        for (const t of toks) {
          if (!node.children.has(t)) node.children.set(t, { children: new Map(), items: [], token: t });
          node = node.children.get(t);
          node.items.push(e);
        }
      }

      const groups = [];
      const collect = (node, path) => {
        for (const [tok, child] of node.children.entries()) {
          const cnt = child.items.length;
          if (cnt < 2) continue;
          const nextPath = [...path, tok];
          if (cnt <= 14) {
            groups.push({ path: nextPath, items: child.items });
          } else {
            // Auto-expand one level down when > 14 ports
            const beforeLen = groups.length;
            collect(child, nextPath);
            if (groups.length === beforeLen) {
              // Children were all singletons — keep parent group
              groups.push({ path: nextPath, items: child.items });
            }
          }
        }
      };
      collect(root, []);

      // Evaluate partition quality: covered ports + span density + param symbol consistency
      let covered = 0, densitySum = 0, paramSum = 0;
      for (const g of groups) {
        covered += g.items.length;
        if (layoutStyle === 'grouped') {
          let minD = Infinity, maxD = -Infinity;
          for (const e of g.items) {
            if (e.meta.declIndex < minD) minD = e.meta.declIndex;
            if (e.meta.declIndex > maxD) maxD = e.meta.declIndex;
          }
          densitySum += g.items.length / Math.max(1, maxD - minD + 1);
        } else {
          densitySum += 1;
        }
        const syms = g.items.flatMap(e => e.meta.paramSymbols);
        if (syms.length >= 2) {
          const freq = new Map();
          for (const s of syms) freq.set(s, (freq.get(s) || 0) + 1);
          const maxF = Math.max(...freq.values());
          paramSum += maxF / syms.length;
        }
      }
      const avgDensity = groups.length ? densitySum / groups.length : 0;
      const avgParam = groups.length ? paramSum / groups.length : 0;
      const quality = covered * 2 + avgDensity * 5 + avgParam * 3;
      return { groups, quality, reverse };
    };

    const pref = runTrie(false);
    const suff = runTrie(true);
    const best = pref.quality >= suff.quality ? pref : suff;
    if (!best.groups.length) return { groups: [], remaining: entries };

    const used = new Set();
    const out = [];
    for (const g of best.groups) {
      const list = g.items.filter(e => !used.has(e.p.name));
      if (list.length < 2) continue;
      list.sort((a, b) => a.meta.declIndex - b.meta.declIndex);
      for (const e of list) used.add(e.p.name);
      const rawPath = best.reverse ? [...g.path].reverse() : g.path;
      const baseName = rawPath.join('_').toUpperCase();
      const gname = this._uniqueGroupName([...existingGroups, ...out], baseName);
      out.push({
        name: gname,
        role: null,
        protocol: null,
        family: null,
        origin: 'auto',
        locked: false,
        residualKey: rawPath.join('_'),
        portNames: list.map(e => e.p.name),
        sigMap: {},
      });
    }

    return {
      groups: out,
      remaining: entries.filter(e => !used.has(e.p.name)),
    };
  }

  // [D4] Sub-module instantiation co-occurrence grouping (Wrapper strong cohesion)
  _axisCooccur(entries, existingGroups) {
    const out = [];
    const used = new Set();
    const byInst = new Map();
    for (const e of entries) {
      for (const subInst of e.meta.cooccurInsts) {
        if (!byInst.has(subInst)) byInst.set(subInst, []);
        byInst.get(subInst).push(e);
      }
    }
    const instCandidates = [...byInst.entries()]
      .filter(([, list]) => list.length >= 2)
      .sort((a, b) => b[1].length - a[1].length);

    for (const [subInst, list] of instCandidates) {
      const avail = list.filter(e => !used.has(e.p.name));
      if (avail.length < 2) continue;
      avail.sort((a, b) => a.meta.declIndex - b.meta.declIndex);
      for (const e of avail) used.add(e.p.name);
      const gname = this._uniqueGroupName([...existingGroups, ...out], subInst.toUpperCase());
      out.push({
        name: gname,
        role: null,
        protocol: null,
        family: null,
        origin: 'auto',
        locked: false,
        residualKey: subInst,
        portNames: avail.map(e => e.p.name),
        sigMap: {},
      });
    }
    return { groups: out, remaining: entries.filter(e => !used.has(e.p.name)) };
  }

  // Axis 3: Source Layout Blocks (Section 5.3)
  _axis3SourceBlocks(entries, layoutStyle, existingGroups) {
    const out = [];
    const used = new Set();
    if (layoutStyle === 'grouped' && entries.length >= 2) {
      const byHard = new Map();
      for (const e of entries) {
        const hid = e.meta.hardBlockId;
        if (!byHard.has(hid)) byHard.set(hid, []);
        byHard.get(hid).push(e);
      }

      const emitBlock = (list, fallbackId) => {
        if (list.length < 2 || list.length > 12) return;
        list.sort((a, b) => a.meta.declIndex - b.meta.declIndex);
        const banner = list.find(e => e.meta.blockBanner)?.meta.blockBanner || '';
        const baseName = banner
          ? banner.replace(/[^A-Za-z0-9_\s&/-]+/g, '').trim().slice(0, 28)
          : `BLOCK_${fallbackId}`;
        const gname = this._uniqueGroupName([...existingGroups, ...out], baseName);
        for (const e of list) used.add(e.p.name);
        out.push({
          name: gname,
          role: null,
          protocol: null,
          family: null,
          origin: 'auto',
          locked: false,
          residualKey: banner || `block_${fallbackId}`,
          portNames: list.map(e => e.p.name),
          sigMap: {},
        });
      };

      for (const [hid, list] of byHard.entries()) {
        if (list.length >= 2 && list.length <= 12) {
          emitBlock(list, hid);
        } else if (list.length > 12) {
          const bySoft = new Map();
          for (const e of list) {
            const sid = e.meta.softBlockId;
            if (!bySoft.has(sid)) bySoft.set(sid, []);
            bySoft.get(sid).push(e);
          }
          for (const [sid, slist] of bySoft.entries()) {
            emitBlock(slist, `${hid}_${sid}`);
          }
        }
      }
    }

    return {
      groups: out,
      remaining: entries.filter(e => !used.has(e.p.name)),
    };
  }

  // Axis 4: Controlled Single-Round Agglomeration (Section 5.4 + [D7] <=128 cap)
  _axis4SingleRoundAgglom(entries, layoutStyle, evalParams, existingGroups) {
    // [D7] Performance cap: when >128 residual ports remain, bucket by first token prefix (O(P) instead of O(P^2))
    if (entries.length > 128) {
      const buckets = new Map();
      for (const e of entries) {
        const key = e.meta.tokens[0] || '';
        if (!key) continue;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(e);
      }
      const groups = [];
      const used = new Set();
      for (const [tok, list] of buckets.entries()) {
        if (list.length < 2) continue;
        list.sort((a, b) => a.meta.declIndex - b.meta.declIndex);
        for (const e of list) used.add(e.p.name);
        const gname = this._uniqueGroupName([...existingGroups, ...groups], tok.toUpperCase());
        groups.push({
          name: gname, role: null, protocol: null, family: null,
          origin: 'auto', locked: false, residualKey: tok,
          portNames: list.map(e => e.p.name), sigMap: {},
        });
      }
      return { groups, remaining: entries.filter(e => !used.has(e.p.name)) };
    }
    const intra = typeof corpus !== 'undefined' && corpus
      ? corpus.computeIntraWeights(entries.map(e => e.p), evalParams)
      : { weights: new Map() };
    const idfFn = t => intra.weights.get(t) || 1.0;

    const pairs = [];
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i].meta, b = entries[j].meta;
        const tokSim = _softJaccard(a.tokens, b.tokens, idfFn);
        let pairBonus = 0;
        for (const ta of a.tokens) {
          for (const tb of b.tokens) {
            if (_HANDSHAKE_PAIRS.has(`${ta}:${tb}`)) { pairBonus = 1.0; break; }
          }
          if (pairBonus > 0) break;
        }
        const sharedParam = a.paramSymbols.some(s => b.paramSymbols.includes(s)) ? 1.0 : 0.0;
        let dPos = 1.0;
        if (layoutStyle === 'grouped') {
          const delta = Math.abs(a.declIndex - b.declIndex);
          dPos = Math.exp(-delta / 12);
          if (a.hardBlockId !== b.hardBlockId) dPos *= 0.5;
        }
        const sim = (0.45 * tokSim + 0.35 * pairBonus + 0.20 * sharedParam) * dPos;
        if (sim >= 0.65) pairs.push({ i, j, sim });
      }
    }

    if (!pairs.length) return { groups: [], remaining: entries };
    pairs.sort((a, b) => b.sim - a.sim);

    const parent = entries.map((_, i) => i);
    const find = x => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const size = entries.map(() => 1);
    for (const { i, j } of pairs) {
      const ri = find(i), rj = find(j);
      if (ri !== rj && size[ri] + size[rj] <= 8) {
        parent[rj] = ri;
        size[ri] += size[rj];
      }
    }

    const clusters = new Map();
    for (let i = 0; i < entries.length; i++) {
      const r = find(i);
      if (!clusters.has(r)) clusters.set(r, []);
      clusters.get(r).push(entries[i]);
    }

    const groups = [];
    const used = new Set();
    for (const list of clusters.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.meta.declIndex - b.meta.declIndex);
      for (const e of list) used.add(e.p.name);
      // Name by most frequent shared token or first port prefix
      const common = list[0].meta.tokens.find(t => list.every(e => e.meta.tokens.includes(t)));
      const baseName = (common || list[0].meta.tokens[0] || 'GRP').toUpperCase();
      const gname = this._uniqueGroupName([...existingGroups, ...groups], baseName);
      groups.push({
        name: gname,
        role: null,
        protocol: null,
        family: null,
        origin: 'auto',
        locked: false,
        residualKey: common || '',
        portNames: list.map(e => e.p.name),
        sigMap: {},
      });
    }

    return {
      groups,
      remaining: entries.filter(e => !used.has(e.p.name)),
    };
  }
}
