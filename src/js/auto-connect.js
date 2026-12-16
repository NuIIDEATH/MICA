// ====== auto-connect.js ======
// Unified Auto-Connect entry point + [D5] Dry-Run Preview Confirmation Modal UI
// ============================================================

document.getElementById('btn-auto-connect').addEventListener('click', () => {
  if (typeof guardReadOnly === 'function' && guardReadOnly()) return;
  const ids = [...getSelectedIds()];
  if (ids.length < 2) {
    toast('Select 2+ instances (Ctrl+click)', 'error');
    return;
  }
  const instList = ids.map(id => instances[id]).filter(Boolean);
  if (instList.length < 2) return;

  const names = instList.map(i => i.instanceName).join(', ');
  logMsg(`Auto-connect: [${names}]`);

  const res = matcher.matchInstances(instList, { existingConns: connections });
  const totalCands = res.high.length + res.medium.length;
  if (totalCands === 0) {
    toast('No matching pairs found', 'info', 2000);
    logMsg('Auto-connect result: 0 wires');
    return;
  }

  // [D5] Dry-Run Preview Modal: trigger when K>=3 with Hub/groups/complex wiring OR any medium-conf candidate
  const hasWarnings = res.high.some(e => e.warnings && e.warnings.length > 0);
  const shouldPreview = res.medium.length > 0 || hasWarnings || (instList.length >= 3 && (res.hasHub || res.high.length > 2));
  if (shouldPreview) {
    showAutoConnectConfirmModal([...res.high, ...res.medium], `Auto-Connect Preview (${res.high.length} high, ${res.medium.length} med)`);
    return;
  }

  // Fast path: K=2 (or simple broadcast) with all high-confidence matches
  saveSnapshot();
  const beforeLen = connections.length;
  for (const e of res.high) {
    const prevN = connections.length;
    addConnection(e.srcInstId, e.srcPort, e.dstInstId, e.dstPort, { skipSnapshot: true, fromAutoConnect: true, srcSlice: e.srcSlice || null, dstSlice: e.dstSlice || null });
    if (connections.length > prevN) {
      const tags = [...e.reasons, ...e.warnings].join(', ');
      logMsg(`  ${e.srcInstName}.${e.srcPort} → ${e.dstInstName}.${e.dstPort} [${tags}] (${e.score})`);
    }
  }
  const total = Math.max(0, connections.length - beforeLen);
  refreshConnectionWarnings();
  renderAllInstances();
  renderAllConnectionsRaf();
  updateProps();
  toast(`Auto-connected ${total} signal(s)`, 'success');
  logMsg(`Auto-connect result: ${total} wire(s)`);
});

function autoConnectPair(sa, da) {
  if (!sa || !da) return 0;
  const res = matcher.matchInstances([sa, da], { existingConns: connections });
  const beforeLen = connections.length;
  for (const e of res.high) {
    const prevN = connections.length;
    addConnection(e.srcInstId, e.srcPort, e.dstInstId, e.dstPort, { skipSnapshot: true, fromAutoConnect: true, srcSlice: e.srcSlice || null, dstSlice: e.dstSlice || null });
    if (connections.length > prevN) {
      const tags = [...e.reasons, ...e.warnings].join(', ');
      logMsg(`  ${e.srcInstName}.${e.srcPort} → ${e.dstInstName}.${e.dstPort} [${tags}] (${e.score})`);
    }
  }
  return Math.max(0, connections.length - beforeLen);
}

// [D5] Dry-Run Preview & Medium-Confidence Confirmation Modal
// Groups by (srcInst ↔ dstInst); high (>=80) checked by default, medium (50-79) unchecked by default
function showAutoConnectConfirmModal(candidates, title = 'Auto-Connect Preview') {
  if (!candidates || !candidates.length) return;
  if (typeof showModal !== 'function') return;

  // Group candidates by unordered instance pair
  const pairGroups = new Map();
  candidates.forEach((c, idx) => {
    const a = c.srcInstName || c.srcInstId;
    const b = c.dstInstName || c.dstInstId;
    const pairKey = a < b ? `${a} ↔ ${b}` : `${b} ↔ ${a}`;
    if (!pairGroups.has(pairKey)) pairGroups.set(pairKey, []);
    pairGroups.get(pairKey).push({ c, idx });
  });

  let sectionsHtml = '';
  for (const [pairLabel, items] of pairGroups.entries()) {
    const hiCnt = items.filter(x => x.c.score >= 80).length;
    const medCnt = items.length - hiCnt;
    const rowsHtml = items.map(({ c, idx }) => {
      const isHigh = c.score >= 80;
      const wSrc = c.srcBits != null ? `${c.srcBits}b` : '?';
      const wDst = c.dstBits != null ? `${c.dstBits}b` : '?';
      const widthBadge = wSrc === wDst
        ? `<span style="color:var(--success);font-size:10px">${wSrc}</span>`
        : `<span style="color:var(--warning);font-size:10px">${wSrc}→${wDst}</span>`;
      const reasonTags = (c.reasons || []).slice(0, 3).map(r =>
        `<span style="background:rgba(97,175,239,.15);color:var(--accent);padding:1px 4px;border-radius:3px;font-size:9px">${escHtml(r)}</span>`
      ).join(' ');
      const warnTags = (c.warnings || []).map(w =>
        `<span style="background:rgba(224,108,117,.18);color:var(--danger);padding:1px 4px;border-radius:3px;font-size:9px">⚠ ${escHtml(w)}</span>`
      ).join(' ');
      const cat = c.category || 'ungrouped';
      const hasW = (c.warnings && c.warnings.length > 0) ? '1' : '0';
      return `<label class="ac-cand-row" data-cat="${escHtml(cat)}" style="display:flex;align-items:center;gap:6px;padding:4px 6px;border-bottom:1px solid var(--border);font-size:11px;cursor:pointer">
        <input type="checkbox" class="ac-cand-cb" data-idx="${idx}" data-cat="${escHtml(cat)}" data-high="${isHigh ? '1' : '0'}" data-warn="${hasW}" ${isHigh ? 'checked' : ''} onchange="_updateAcConfirmCount(this.closest('.modal-overlay'))" style="margin:0;cursor:pointer">
        <span style="min-width:30px;text-align:center;font-weight:600;color:${isHigh ? 'var(--success)' : 'var(--warning)'};font-size:10px">${c.score}</span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
          <b>${escHtml(c.srcInstName)}</b>.${escHtml(c.srcPort)}${c.srcSlice ? `<span style="color:var(--accent2)">${escHtml(c.srcSlice)}</span>` : ''}
          <span style="color:var(--accent)">→</span>
          <b>${escHtml(c.dstInstName)}</b>.${escHtml(c.dstPort)}${c.dstSlice ? `<span style="color:var(--accent2)">${escHtml(c.dstSlice)}</span>` : ''}
        </span>
        ${widthBadge}
        <span style="display:flex;gap:3px;flex-wrap:wrap;justify-content:flex-end">${reasonTags} ${warnTags}</span>
      </label>`;
    }).join('');

    sectionsHtml += `<details class="ac-sec-details" open style="margin-bottom:6px;border:1px solid var(--border);border-radius:4px;background:var(--bg1)">
      <summary style="padding:5px 8px;font-size:11px;font-weight:600;cursor:pointer;background:var(--bg2);display:flex;justify-content:space-between">
        <span>${escHtml(pairLabel)}</span>
        <span style="font-size:10px;color:#888;font-weight:400">${hiCnt} high / ${medCnt} med</span>
      </summary>
      <div>${rowsHtml}</div>
    </details>`;
  }

  // [mica4 4.2] Category filter checkboxes (Clk/Rst, Protocol, Heuristic, Ungrouped)
  const catDefs = [
    ['clkrst', 'Clk/Rst'],
    ['protocol', 'Protocol'],
    ['heuristic', 'Heuristic'],
    ['ungrouped', 'Ungrouped'],
  ];
  const catCounts = Object.fromEntries(catDefs.map(([k]) => [k, candidates.filter(c => (c.category || 'ungrouped') === k).length]));
  const catFiltersHtml = catDefs.filter(([k]) => catCounts[k] > 0).map(([k, lbl]) =>
    `<label style="display:inline-flex;align-items:center;gap:3px;font-size:10px;cursor:pointer;padding:1px 5px;border:1px solid var(--border);border-radius:3px;background:var(--bg2)"><input type="checkbox" class="ac-cat-cb" data-cat="${k}" checked onchange="const ov=this.closest('.modal-overlay'),show=this.checked;ov.querySelectorAll('.ac-cand-row[data-cat=\\'${k}\\']').forEach(r=>{r.style.display=show?'flex':'none';if(!show){const cb=r.querySelector('.ac-cand-cb');if(cb)cb.checked=false;}});ov.querySelectorAll('.ac-sec-details').forEach(d=>{d.style.display=[...d.querySelectorAll('.ac-cand-row')].some(r=>r.style.display!=='none')?'':'none';});_updateAcConfirmCount(ov);" style="margin:0;cursor:pointer">${lbl} (${catCounts[k]})</label>`
  ).join(' ');

  const bodyHtml = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:11px;color:#8a92a0;flex-wrap:wrap;gap:4px">
      <span>High (≥80) pre-checked; Medium (50–79) unchecked. Confirm commits in 1 undo step.</span>
      <span style="display:flex;gap:4px">
        <button type="button" class="mica-btn sm" onclick="const ov=this.closest('.modal-overlay');ov.querySelectorAll('.ac-cand-row').forEach(r=>{const cb=r.querySelector('.ac-cand-cb');if(cb)cb.checked=(r.style.display!=='none'&&cb.dataset.high==='1'&&cb.dataset.warn==='0');});_updateAcConfirmCount(ov)">Safe High</button>
        <button type="button" class="mica-btn sm" onclick="const ov=this.closest('.modal-overlay');ov.querySelectorAll('.ac-cat-cb').forEach(cb=>cb.checked=true);ov.querySelectorAll('.ac-cand-row').forEach(r=>r.style.display='flex');ov.querySelectorAll('.ac-sec-details').forEach(d=>d.style.display='');ov.querySelectorAll('.ac-cand-cb').forEach(cb=>cb.checked=true);_updateAcConfirmCount(ov)">All</button>
        <button type="button" class="mica-btn sm" onclick="const ov=this.closest('.modal-overlay');ov.querySelectorAll('.ac-cand-cb').forEach(cb=>cb.checked=false);_updateAcConfirmCount(ov)">None</button>
      </span>
    </div>
    ${catFiltersHtml ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${catFiltersHtml}</div>` : ''}
    <div style="max-height:360px;overflow-y:auto">${sectionsHtml}</div>
  `;

  window._pendingAcCandidates = candidates;
  const initChecked = candidates.filter(c => c.score >= 80).length;
  const actionsHtml = `
    <button type="button" onclick="this.closest('.modal-overlay').remove();window._pendingAcCandidates=null">Cancel</button>
    <button type="button" id="ac-confirm-btn" class="primary" onclick="_applyAutoConnectCandidates(this)">Confirm (${initChecked})</button>
  `;
  showModal(`🧲 ${title}`, bodyHtml, actionsHtml);
}
function _updateAcConfirmCount(ov) {
  if (!ov) return;
  const n = ov.querySelectorAll('.ac-cand-cb:checked').length;
  const btn = ov.querySelector('#ac-confirm-btn');
  if (btn) btn.textContent = `Confirm (${n})`;
}

function _applyAutoConnectCandidates(btn) {
  if (typeof guardReadOnly === 'function' && guardReadOnly()) return;
  const cands = window._pendingAcCandidates || [];
  const overlay = btn.closest('.modal-overlay');
  const checked = [...overlay.querySelectorAll('.ac-cand-cb:checked')]
    .filter(cb => cb.closest('.ac-cand-row')?.style.display !== 'none')
    .map(cb => +cb.dataset.idx);
  overlay.remove();
  window._pendingAcCandidates = null;
  if (!checked.length) return;

  saveSnapshot(); // Single snapshot for the entire batch
  const beforeLen = connections.length;
  const appliedDstInputs = new Set();
  const appliedDstSlicedBase = new Set();
  for (const idx of checked) {
    const e = cands[idx];
    if (!e) continue;
    const dstP = instances[e.dstInstId]?.getPort?.(e.dstPort);
    if (dstP?.direction === 'input') {
      const baseKey = `${e.dstInstId}::${e.dstPort}`;
      const dk = e.dstSlice ? `${baseKey}::${e.dstSlice}` : baseKey;
      if (appliedDstInputs.has(dk) || appliedDstInputs.has(baseKey) || (!e.dstSlice && appliedDstSlicedBase.has(baseKey))) continue;
      appliedDstInputs.add(dk);
      if (e.dstSlice) appliedDstSlicedBase.add(baseKey);
    }
    const prevN = connections.length;
    addConnection(e.srcInstId, e.srcPort, e.dstInstId, e.dstPort, { skipSnapshot: true, fromAutoConnect: true, srcSlice: e.srcSlice || null, dstSlice: e.dstSlice || null });
    if (connections.length > prevN) {
      const sInst = instances[e.srcInstId], dInst = instances[e.dstInstId];
      const isStdOrBcast = e.category === 'protocol' || e.category === 'clkrst' || e.reasons?.includes('broadcast_1toN') || e.reasons?.some(r => /^proto:/i.test(r));
      if (sInst && dInst && !isStdOrBcast && e.score < 80) matcher.learnConnection(sInst, e.srcPort, dInst, e.dstPort);
      const tags = [...e.reasons, ...e.warnings].join(', ');
      logMsg(`  [Confirmed] ${e.srcInstName}.${e.srcPort} → ${e.dstInstName}.${e.dstPort} [${tags}] (${e.score})`);
    }
  }
  const applied = Math.max(0, connections.length - beforeLen);
  if (applied === 0) {
    if (typeof undoStack !== 'undefined' && undoStack.length > 0) {
      undoStack.pop();
      if (typeof updateUndoButtons === 'function') updateUndoButtons();
    }
    toast('No new signals connected', 'info');
    return;
  }
  refreshConnectionWarnings();
  renderAllInstances();
  renderAllConnectionsRaf();
  updateProps();
  toast(`Connected ${applied} signal(s)`, 'success');
}
