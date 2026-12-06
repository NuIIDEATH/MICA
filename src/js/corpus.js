// ====== corpus.js ======
// Layer 1 [P1]: Dual-layer TF-IDF (Corpus IDF + Intra-module Specificity)
// ============================================================

class CorpusStats {
  constructor() {
    this._modTokens = new Map(); // modKey -> Set<string>
    this._docFreq = new Map();   // token -> number of modules containing token
  }

  _extractModTokens(modDef) {
    const toks = new Set();
    if (!modDef || !Array.isArray(modDef.ports)) return toks;
    for (const p of modDef.ports) {
      if (p.direction === 'interface') continue;
      const meta = typeof buildPortMeta === 'function' ? buildPortMeta(p, {}) : null;
      const list = meta ? meta.tokens : (typeof _tokenize === 'function' ? _tokenize(p.name) : p.name.toLowerCase().split('_').filter(Boolean));
      for (const t of list) toks.add(t);
    }
    return toks;
  }

  updateModule(modKey, modDef) {
    if (!modKey) return;
    this.removeModule(modKey);
    const toks = this._extractModTokens(modDef);
    this._modTokens.set(modKey, toks);
    for (const t of toks) {
      this._docFreq.set(t, (this._docFreq.get(t) || 0) + 1);
    }
  }

  removeModule(modKey) {
    const prev = this._modTokens.get(modKey);
    if (!prev) return;
    for (const t of prev) {
      const next = (this._docFreq.get(t) || 1) - 1;
      if (next <= 0) this._docFreq.delete(t);
      else this._docFreq.set(t, next);
    }
    this._modTokens.delete(modKey);
  }

  rebuild(modulesObj) {
    this._modTokens.clear();
    this._docFreq.clear();
    if (!modulesObj) return;
    for (const [k, mod] of Object.entries(modulesObj)) {
      if (k.startsWith('__user__::')) continue;
      this.updateModule(k, mod);
    }
  }

  idf(token) {
    const M = this._modTokens.size;
    // [D6] Cold-start gate: when <5 modules loaded, use built-in RTL low-specificity stop-weight table
    if (M < 5) {
      const stop = CorpusStats.RTL_STOP_TOKENS;
      return stop.has(String(token || '').toLowerCase()) ? 0.25 : 1.0;
    }
    const df = this._docFreq.get(token) || 0;
    return 1.0 + Math.log((M + 1) / (df + 1));
  }

  // Intra-module specificity weights for single-module port grouping
  computeIntraWeights(ports, evalParams) {
    const N = ports ? ports.length : 0;
    const counts = new Map();
    const freqs = new Map();
    const weights = new Map();
    if (N === 0) return { counts, freqs, weights };

    for (const p of ports) {
      const meta = typeof ensurePortMeta === 'function' ? ensurePortMeta(p, evalParams) : null;
      const uniq = new Set(meta ? meta.tokens : _tokenize(p.name));
      for (const t of uniq) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }

    for (const [t, c] of counts.entries()) {
      const f = c / N;
      freqs.set(t, f);
      if (f > 0.75) {
        weights.set(t, 0.1);
      } else if (c >= 2 && c <= 0.5 * N) {
        weights.set(t, 1 + Math.log(N / c));
      } else {
        weights.set(t, 0.5 + 0.5 * Math.log(Math.max(1, N / Math.max(1, c))));
      }
    }
    return { counts, freqs, weights };
  }
}

CorpusStats.RTL_STOP_TOKENS = new Set([
  'io', 'top', 'sys', 'mod', 'u', 'reg', 'wire', 'sig', 'bus', 'if', 'intf',
  'port', 'data', 'addr', 'valid', 'ready', 'en', 'clk', 'rst',
]);

const corpus = new CorpusStats();
