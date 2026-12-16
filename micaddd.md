# MICA v3.7.2 (v5) 全库 30 文件终审完整问题与修复规格

> **范围**：基于最新全库 30 个文件逐行复审结果，完整覆盖剩余的 **6 项 P1 级缺陷** 与 **21 项 P2 级问题**。每项均写明 **涉及文件与位置**、**具体问题（根因与后果）** 以及 **精确改法（可直接落地的代码或步骤）**。

---

## 一、P1 级缺陷详解（6 项）

### P1-01：`export.js` `_genFilelist(..., { collectSources: true })` 两处正则丢失反斜杠，导致 `exportWrapperSubtree` 漏收独立宏头文件

* **涉及文件**：`src/js/export.js`（`_genFilelist`，约第 1006 行、第 1010 行）
* **具体问题**：
  * 在 `if (opts.collectSources)` 分支中，扫描独立 `.vh`/`.svh`/`.h` 宏定义与引用时，两处正则写成了 `/^s*`defines+(w+)/gm` 与 ``/`(?:(?:ifdef|ifndef|elsif)s+)?(w+)/g``，`\s` 与 `\w` 的反斜杠全部丢失，实际匹配的是字面量字符 `s` 和 `w`。
  * **后果**：调用 `exportWrapperSubtree()` 导出 Wrapper 子树时，未被显式 `` `include `` 但被子模块引用的独立宏头文件完全不会被收入 `needed`，随后被从 `payload.sourceFiles` 中删除，导致导出的 `.mica.json` 重新加载时丢失宏定义。
* **改法**：
```js
// src/js/export.js (_genFilelist -> if (opts.collectSources))
if (opts.collectSources) {
  const macroFiles = new Map();
  for (const fn of allSrcFiles) {
    if (!/\.(?:vh|svh|h)$/i.test(fn)) continue;
    for (const m of _stripClean(parser.sourceFiles[fn]).matchAll(/^\s*`define\s+(\w+)/gm)) {
      macroFiles.set(m[1], fn);
    }
  }
  const pending = new Set([...needed, ...includedHeaders]);
  for (const fn of pending) {
    for (const m of _stripClean(parser.sourceFiles[fn] || '').matchAll(/`(?:(?:ifdef|ifndef|elsif)\s+)?(\w+)/g)) {
      const dep = macroFiles.get(m[1]);
      if (dep && !pending.has(dep)) {
        addFileWithIncludes(dep);
        pending.add(dep);
        for (const inc of includedHeaders) pending.add(inc);
      }
    }
  }
}
```

---

### P1-02：`grouper.js` `splitGroupIntoSlots()` 对“结构体/内置整型的一维 packed 数组”误走 `packed1d` 切片，生成越界非法 SV

* **涉及文件**：`src/js/grouper.js`（`splitGroupIntoSlots` 约第 727-736 行、`_tryAutoSplitFlattenedGroup` 约第 786 行）
* **具体问题**：
  * 代码仅在 `packedBrackets.length >= 2` 时识别为 `packed2d` 元素下标（`[0]`、`[1]`…）。
  * 若端口为 `input int [3:0] data` 或 `input pkt_t [3:0] req`（仅有一层 `[3:0]` 括号，内层 32-bit 位宽由 `int` 或 `pkt_t` 承载），`packedBrackets.length === 1` 会落入 `packed1d` 分支。
  * **后果**：算法计算出 `bits = 4 * 32 = 128`、`w = 32`，生成切片 `data[31:0]`、`data[63:32]`、`data[95:64]`、`data[127:96]`，在 `[3:0]` 维度上全部越界，直接触发校验报错并导出非法 RTL。
* **改法**：
  * 在 `splitGroupIntoSlots()` 与 `_tryAutoSplitFlattenedGroup()` 中，先判断端口是否带有多比特内层类型：
```js
const hasMultiBitElemType = port => {
  if (!port?.type) return false;
  const ib = typeof _builtinTypeBits === 'function' ? _builtinTypeBits(port.type) : null;
  if (ib && ib > 1) return true;
  const st = typeof parser !== 'undefined' && typeof parser.getStruct === 'function'
    ? parser.getStruct(port.type)
    : null;
  return !!(st && typeof st.totalBits === 'number' && st.totalBits > 1);
};
```
  * 将两处的 `if (packedBrackets.length >= 2)` 条件放宽为：
```js
if (packedBrackets.length >= 2 || (packedBrackets.length === 1 && hasMultiBitElemType(p))) {
  const p0 = parseOuterDim(packedBrackets[0]);
  if (p0 && p0.count === N) {
    divPorts.push({ p, w: 1, lo: p0.lo, mode: 'packed2d' });
    continue;
  }
}
```

---

### P1-03：`persistence.js` `_collectWrapMeta()` 与 `utils.js` `_deriveLegacyWrapMeta()` 对带切片的顶层绑定保留原类型，导致位宽膨胀与 `portSignature` 漂移

* **涉及文件**：`src/js/persistence.js`（`_collectWrapMeta` 约第 58 行）、`src/js/utils.js`（`_deriveLegacyWrapMeta` 约第 279 行）
* **具体问题**：
  * 处理 `_sliceTopTies`（如 `input int x` 的 `[7:0]` 导出到 `top:x_lo`）时，两处都直接写了 `type: rp.type || ''` / `type: p.type || ''`，未像 `export.js` 那样调用 `_sliceExportType(rp, slice)` / `_preservePortTypeForSlice(p, slice)` 剥离被位切片后的内置整型或结构体类型。
  * **后果**：导出的 `.sv` 为 `input [7:0] x_lo`，但 `.mica.json` 的 `wrapMeta.ports` 却记成 `{ width: '[7:0]', type: 'int' }`；重新打开后既会触发永久的 `Wrap JSON out of sync` 告警，再次实例化为 Wrap 模块时 `x_lo` 还会被按 `int [7:0]` 算成 **256-bit**。
* **改法**：
  * `src/js/persistence.js` 第 58 行：
```js
const effType = slice && typeof _sliceExportType === 'function'
  ? _sliceExportType(rp, slice)
  : (rp.type || '');
portsMap.set(tn, {
  name: tn, direction: dir, width: sh.width || '',
  dimensions: [...(sh.dimensions || [])], type: effType,
  ifType: rp.ifType || '', ifModport: rp.ifModport || '',
  isClk: !!p.isClk, isRst: !!p.isRst
});
```
  * `src/js/utils.js` 第 279 行：
```js
const effType = slice && typeof _preservePortTypeForSlice === 'function'
  ? _preservePortTypeForSlice(p, slice)
  : (p.type || '');
portsMap.set(tn, {
  name: tn, direction: dir, width: sh?.width || '',
  dimensions: [...(sh?.dimensions || [])], type: effType,
  ifType: p.ifType || '', ifModport: p.ifModport || ''
});
```

---

### P1-04：`render.js` `_cleanDirectionBindings()` 改端口方向为 `output` 或 `interface` 时未清理自定义 tie 表达式，可导出非法 SV

* **涉及文件**：`src/js/render.js`（`_cleanDirectionBindings`，约第 1019-1028 行）
* **具体问题**：
  * 当端口从 `input` 改为 `output` 或 `interface` 时，`dir !== 'input'` 分支仅清理了 `_tiesKind` 为 `'0'`/`'1'` 的 tie，遗漏了用户自定义表达式 tie（`_tiesKind === 'U'` 或 `'?'`，如 `8'hFF`），也未在改为 `interface` 时清理 `_sliceTopTies`。
  * **后果**：已绑自定义常量表达式的 `input` 端口改为 `output` 或 `interface` 后，导出会直接生成非法的 `.out_port(8'hFF)`。
* **改法**：
```js
function _cleanDirectionBindings(inst, pn, dir) {
  const tv = inst._ties?.[pn];
  const isTop = typeof tv === 'string' && tv.startsWith('top:');
  if (dir !== 'output') {
    if (tv === 'float') { delete inst._ties[pn]; delete inst._tiesKind?.[pn]; }
    if (inst._exposeTop) delete inst._exposeTop[pn];
  }
  if (dir !== 'input') {
    if (tv && !isTop && !(dir === 'output' && tv === 'float')) {
      delete inst._ties[pn];
      delete inst._tiesKind?.[pn];
    }
    if (inst._constSlices) delete inst._constSlices[pn];
    if (inst._dstDefaultFill) delete inst._dstDefaultFill[pn];
  }
  if (dir === 'interface') {
    if (inst._sliceTopTies) delete inst._sliceTopTies[pn];
  }
}
```

---

### P1-05：`api.js` + `state.js` + `export.js` — `dryRun: true` 仍有 3 处真实 UI/状态副作用泄漏，且 `_expand*` 自定义名称缺标识符校验

* **涉及文件**：`src/js/api.js`（`add_custom_protocol` 约第 597 行）、`src/js/state.js`（`unpackWrapToLocal` 约第 664 行）、`src/js/export.js`（`_expandSingleInterfaceToUserMod` 第 1125 行、`_expandDualInterfaceConn` 第 1172 行、`_expandStructPortToUserMod` 第 1218 行）
* **具体问题**：
  1. `api.js` `add_custom_protocol` 调用 `autoGroupAll(true)` 未传 `{ deferRender: true }`，在浏览器桥接下执行 `dryRun: true` 会直接触发全画布 DOM 重绘并让画布停留在预览态。
  2. `state.js` `unpackWrapToLocal()` 第 664 行无守卫调用 `deleteWaypoint(waypoints[i])`，`dryRun: true` 会把画布上实时挂在该 Wrap 实例的 Waypoint 永久销毁（无法随 `rollback` 恢复）。
  3. `export.js` 三个 `_expand*` 函数在 `if (!_micaPreview)` 之外调用了 `refreshModuleList()`，导致 `dryRun: true` 改写左侧模块树；且传入自定义 `opts.name` 时未校验 `_SV_ID_RE`（`_expandDualInterfaceConn` 允许数字开头如 `"123"` → `"123_1"`）。
* **改法**：
  1. `src/js/api.js` 第 597 行：改为 `autoGroupAll(true, { deferRender: true });`（非 dryRun 由 `_apply` 末尾统一渲染）。
  2. `src/js/state.js` 第 664 行：改为 `if (!opts.deferRender && !(typeof _micaPreview !== 'undefined' && _micaPreview) && typeof waypoints !== 'undefined') { ... }`。
  3. `src/js/export.js` 三个 `_expand*` 函数：
     * 将 `refreshModuleList()` 移入 `if (typeof _micaPreview === 'undefined' || !_micaPreview) { refreshModuleList(); renderAllInstances(); updateProps(); }`。
     * 对 `customNm` / `customBase` 校验：若传入非空自定义名且 `!_SV_ID_RE.test(customNm)`，在 `_expandDualInterfaceConn` 返回 `{ ok: false, error: ... }`，在另外两个函数返回 `null`（或在 `api.js` 入口前置校验 `if (op.name && !_SV_ID_RE.test(String(op.name).trim())) throw new Error(...)`）。

---

### P1-06：`state.js` `unpackWrapToLocal()` 拆包两处缺陷：`_foldSlice1D()` 漏判单层 packed 类型数组 + 4 处 `addConnection` 污染 PBE 学习规则

* **涉及文件**：`src/js/state.js`（`unpackWrapToLocal`，约第 569、581、603、614、615 行）
* **具体问题**：
  1. `_foldSlice1D()` 仅在 `hasUnpacked || packedCnt >= 2` 时将单下标叠加子切片拼接为 `[2][0]`；若内部端口为 `int [3:0] arr` 或 `pkt_t [3:0] arr`（`packedCnt === 1`，内层位宽来自类型），外部叠加 `[0]` 会被错折成 `[2]`（1-bit 变 32-bit），叠加 `[7:0]` 则返回 `null` 并由 `composeSlice` 静默丢弃外层切片。
  2. 重建内部连线与重连外部连线的 4 处 `addConnection(...)` 均未传 `fromAutoConnect: true`，每次拆包都会将子系统内全部连线喂给 `matcher.learnConnection()`，污染当前会话的 PBE 规则。
* **改法**：
  1. `_foldSlice1D()` 增加内层多比特类型判断：
```js
const hasMultiBitType = !!(targetPort?.type && (
  (typeof _builtinTypeBits === 'function' && _builtinTypeBits(targetPort.type) > 1) ||
  (typeof parser !== 'undefined' && parser.getStruct?.(targetPort.type)?.totalBits > 1)
));
if (bm[2] == null && (hasUnpacked || packedCnt >= 2 || (packedCnt >= 1 && hasMultiBitType))) {
  return `${baseSl.trim()}${subSl.trim()}`;
}
```
  2. `unpackWrapToLocal()` 中第 569、603、614、615 行的 4 处 `addConnection(...)` 选项对象均补加 `fromAutoConnect: true`。

---

## 二、P2 级问题与优化详解（21 项）

### A. 状态卫生与边界一致性（8 项）

* **P2-01：`api.js` `workspace(reset, { clearFiles: true })` 漏清 `externalPackageFiles` 与底部面板；`promote_group_to_top` 缺守卫**
  * **问题**：`clearFiles: true` 未清空 `parser.externalPackageFiles = {}`，也未调用 `updateBottomSource()` / `renderOutline()` / `renderTopPorts()`，导致浏览器 Source RTL 标签页残留已删源码；第 696 行裸调 `_allocUniqueTopName(...)` 缺少 `typeof` 守卫。
  * **改法**：在 `clearFiles` 分支加 `parser.externalPackageFiles = {};`，重置末尾补调 `updateBottomSource?.()`、`renderOutline?.()`、`renderTopPorts?.()`；第 696 行改为 `if (pfx && typeof _allocUniqueTopName === 'function') topNm = _allocUniqueTopName(inst, p, usedTop, topNm);`。

* **P2-02：`render.js` `_collectUsedTopNames()` 混合方向覆盖、`_bpApply()` 计数不准、批处理隐藏 User Module 参数与 `Splice` 按钮未按切片后位宽判断**
  * **问题**：
    1. `_collectUsedTopNames()` 遇到同顶层名既有 `output` 又有 `input` 时，后遍历的 `input` 会把 `used.directions.get(name)` 覆盖成 `'input'`，导致 `_allocUniqueTopName()` 误判可继续共享。
    2. `_bpApply()` 仅判断 `if (addConnection(...)) na++`，去重返回已有连接对象也会计入，且零变更时仍压空快照。
    3. `_renderBatchPropsHTML()` 过滤 `nonUser` 隐藏了多选参数化 User Module 的公共参数栏。
    4. `_renderConnectionPropsHTML()` 的 `🎨 Splice` 按钮比较未切片的 `sb !== db`，即使已用 `srcSlice` 对齐位宽仍显示；`✂️ Slice` 按钮未排除 2D packed 端口。
  * **改法**：
    1. `_collectUsedTopNames()` 新增辅助 `markDir(name, dir)`：若已有方向且 `prev !== dir`，记为 `'mixed'`。
    2. `_bpApply()` 改用 `const before = captureState(); ... const beforeLen = connections.length; ... const na = connections.length - beforeLen;` 并在 `na || nd` 时才 `saveSnapshot({ before })`。
    3. `_renderBatchPropsHTML()` 直接对全部 `selInsts` 求 `Object.keys(inst.params || {})` 交集。
    4. `_renderConnectionPropsHTML()` 计算 `effSb` / `effDb`（考虑 `srcSlice`/`dstSlice`）后再判断是否显示 `Splice`，并对 `✂️ Slice` 补 `_extractTopBrackets(sp.width).length <= 1`。

* **P2-03：`validation.js` `interface` 数组范围切片未比元素长度；`scanErrors()` `✂️ Slice` 未排除 2D packed 端口**
  * **问题**：Check 3.5 对 `interface` 仅比了 `sd.length !== dd.length`，`axi_if a[3:0]` 切片 `[1:0]`（2 元素）连向 `axi_if b[3:0]`（4 元素）不报错；`scanErrors()` 的 `✂️ Slice` 按钮对 2D packed 端口会生成越界切片。
  * **改法**：`interface` 切片分支逐维对比解析后的维度大小（`sd[i]` 与 `_dimBits(dd[i], _epOf(di))`）；`scanErrors()` 补 `(!spObj?.width || _extractTopBrackets(spObj.width).length <= 1)` 守卫。

* **P2-04：`parser.js` `constructor()` 未初始化 `externalPackageFiles`；`_findEndinterface()` 未跳过字符串字面量**
  * **问题**：`constructor()` 未初始化 `this.externalPackageFiles = {}`；`_findEndinterface()` 仅用 `/\bendinterface\b/g`，若接口内存在 `$display("endinterface")` 会提前截断。
  * **改法**：`constructor()` 补 `this.externalPackageFiles = {};`；`_findEndinterface()` 参照 `_findEndmodule()` 改用 `/"|\bendinterface\b/g` 跳过字符串字面量。

* **P2-05：`matcher.js` `_traceNetRoot()` 无驱动端 fallback 带 `::`；`_portMeta()` 漏传 `_portOverrides`**
  * **问题**：`_traceNetRoot()` 第 260 行对带切片的 `root` 拆分后 `rpn` 含 `::[0]`，无驱动端时会拼出 `u_a.clk::[0]`；`_portMeta()` 兜底调 `ensurePortMeta()` 漏传 `inst._portOverrides?.[port.name] || null`。
  * **改法**：`_traceNetRoot()` 拆分 `root` 时将 `::` 后的切片直接拼在端口名后（去掉 `::`）；`_portMeta()` 补传 `false, inst._portOverrides?.[port.name] || null`。

* **P2-06：`export.js` 5 处低频边缘问题**
  * **问题**：
    1. `setUserModuleBody()` 第 285 行未判空 `mod`，异常状态下会抛 `TypeError`。
    2. `_genFilelist('standalone')` 在 `onlyInstantiated: true` 下不会自动纳入纯 `` `define `` 的 `.sv` 文件（非 `.vh/.svh/.h`、无 module/package/unitParams）。
    3. `exportWrapperSubtree()` 对混合 `srcSlice` 跨边界入线的 `wrapMeta.ports` 按内部单引脚位宽而非父模块实际边界位宽记录。
    4. User Module 导出时的 `symbolicWidth` 扫描未先剥离 Verilog 进制字面量（如 `32'h10`）和 `$clog2`。
    5. `wireDecl` 对 `inout` 的 2-state packed struct 未加注释提示。
  * **改法**：`if (mod)` 判空保护；纯 `` `define `` `.sv` 纳入 macroFiles 或 `needed`；`symbolicWidth` 复用 `_extractParamSymbols()`；`inout` 2-state struct 同步输出兼容注释。

* **P2-07：`utils.js` `removeFile()` 漏清 `externalPackageFiles`；仅含 `unresolvedModules` 文件徽章显示 `pkg`**
  * **问题**：`removeFile(fn)` 未从 `parser.externalPackageFiles` 中删除值为 `fn` 的键；`refreshModuleList()` 对无 live 模块但有 `unresolvedModules` 的文件显示 `pkg` 且仍有一处 `color:#666`。
  * **改法**：`removeFile(fn)` 遍历删除 `parser.externalPackageFiles[k] === fn`；`refreshModuleList()` 优先判断 `hasUnresolved ? 'missing' : (fm.length > 0 ? fm.length + 'm' : 'pkg')` 并将 `#666` 改为 `#8a92a0`。

* **P2-08：`mica-mcp.mjs` `mica_workspace(load)` 对 `sourceFilePaths` 与 `incDirs` 缺少相对 `.mica.json` 目录的回退**
  * **问题**：`sourceFileRefs` 已加 `path.resolve(path.dirname(abs), refPath)` 回退，但 `sourceFilePaths` 与 `incDirs` 未同步加上，移动目录后的完整工作区可能丢失磁盘路径映射。
  * **改法**：对 `sourceFilePaths` 和 `incDirs` 的相对路径在 `ENOENT` 时同样在沙箱内回退尝试 `path.resolve(path.dirname(abs), ...)`。

---

### B. UI 交互与小幅性能冗余（13 项）

* **P2-09：`auto-connect.js` Fast path 连线数为 `0` 时仍重绘并弹绿色 `success` Toast**
  * **改法**：`if (total === 0) { toast('No new signals connected', 'info'); return; }`。

* **P2-10：`connections.js` `autoConnectGroup()` 与 `canvas.js` 双重 Toast，且 `c === 0` 时弹绿提示**
  * **改法**：`autoConnectGroup()` 仅在 `c > 0` 且调用方未自行 toast 时提示（或统一由 `autoConnectGroup()` 负责提示，移除 `canvas.js` 两处重复 `toast`）。

* **P2-11：`canvas.js` 拖放端口到 User Module 触发两次 `autoGroupProtocols()`**
  * **改法**：`connDrag`（第 374 行）与 `busDrag`（第 461 行）去掉 `if (!hadIfUnwrap) dInst.autoGroupProtocols();`，直接交由紧随其后的 `syncUserModuleInstances(dInst)` 统一执行一次。

* **P2-12：`instances.js` 多选复制循环内未延迟 Wrapper 重建、双次 `invalidateMeta()` 与无向 `inout` 克隆不对称**
  * **改法**：循环内改 `assignToWrapper(inst, { deferRender: true })`，循环外补 `rebuildWrapperHierarchy()`；两处 `new Instance(...)` 传 `{ skipInitMeta: true }`；无向 `inout` 边在 `srcInSel && !dstInSel` 时同样按需克隆。

* **P2-13：`selection.js` `flashPort()` 在折叠虚拟槽组中未按 `slice` 匹配槽头**
  * **改法**：第 58 行改为优先匹配 `(inst.portGroups || []).find(g => slice && g.slotMeta?.portSlices?.[portName] === slice) || (inst.portGroups || []).find(g => (g.portNames || []).includes(portName))`。

* **P2-14：`render.js` `renderTopPorts()` 与 `ui.js` `openQuickFind()` 跳转未传 `slice` 给 `flashPort()`**
  * **改法**：`renderTopPorts()` 传 `flashPort('${r.instId}','${_escJsAttr(r.portName)}','${_escJsAttr(r.slice||'')}')`；`openQuickFind()` 的 `_sliceTopTies` 条目存 `slice: st.slice || ''` 并传给 `flashPort(item.instId, item.portName, item.slice || null)`。

* **P2-15：`layout.js` `btn-auto-layout` 直接传函数引用会把 `MouseEvent` 作为 `opts`**
  * **改法**：改为 `document.getElementById('btn-auto-layout')?.addEventListener('click', () => autoLayoutCanvas());`。

* **P2-16：`api.js` 非 `dryRun` `layout` 触发双重 `renderAllInstances()`**
  * **改法**：`api.js` `layout` 分支传 `autoLayoutCanvas({ skipSnapshot: true, deferRender: true, silent: dryRun })`，统一由 `_apply` 末尾渲染一次（全画布 layout 时在渲染后补调 `_fitView()`）。

* **P2-17：`ui.js` `Ctrl+A` 与 `Delete` 键存在冗余二次渲染**
  * **改法**：`renderAllInstances()` 内部已包含 `renderWrappers()` 与 `renderAllConnectionsRaf()`，移除紧跟其后的重复调用。

* **P2-18：`utils.js` `loadFiles()` 存在冗余 `renderAllConnectionsRaf()`**
  * **改法**：移除 `renderAllInstances()` 后紧跟的 `renderAllConnectionsRaf()`。

* **P2-19：`mica-mcp.mjs` `mica_load_files` 重载带 `+define+` 时对重叠文件解析两遍**
  * **改法**：`api.js` `_loadFiles` 在 `reparseAllSources` 前若 `opts.defines` 变化，可跳过 `files` 中即将被覆写的同名旧文件，减少大文件重复解析耗时。

* **P2-20：`export.js` `exportWrapperSubtree()` 仅打包当前子树，但 `payload.parserDefines` / `packages` / `structs` 仍保留全库元数据**
  * **说明**：属保守设计（防止漏掉间接宏/类型依赖），可保持现状或按需裁剪。

* **P2-21：`mica-mcp.mjs` `mica_export` `outDir` 写入 `.f`（`standalone`）时若 `format === 'sv'` 且无 `loadedDisplayToAbs`，沿用相对路径**
  * **说明**：当前行为合理，仅需确保文档中说明 `standalone` 需从磁盘加载 RTL 才能解析绝对路径。

---

## 三、终审收口验证清单

1. **宏与 Wrapper 子树**：`exportWrapperSubtree()` 导出含独立 `.vh` 宏定义的 Wrapper → `.mica.json` 的 `sourceFiles` 完整保留该 `.vh`。
2. **1D packed 结构体/整型数组拆槽与拆包**：`input int [3:0] data` / `input pkt_t [3:0] req` → `splitGroupIntoSlots()` 生成 `[0]`..`[3]` 而非 `[31:0]`；`unpackWrapToLocal()` 双重切片正确拼接 `[2][0]` 且不污染 `matcher.sessionRules`。
3. **切片 Top 绑定 Round-Trip**：`int x` 的 `[7:0]` 走 `_sliceTopTies` 导出 → `.mica.json` 的 `wrapMeta.ports` 中 `type` 为 `""`，重新加载零 `out of sync` 告警且位宽为 8-bit。
4. **User Module 改方向**：已绑自定义 tie `8'hFF` 的 `input` 改为 `output` / `interface` → 冲突 tie 自动清理，导出 SV 合法。
5. **`dryRun: true` 零副作用**：对 `add_custom_protocol`、`unpack_wrap`、`expand_interface`、`expand_struct` 执行 `dryRun: true` → 画布 DOM、Waypoint、左侧模块树、Toast、Log 均零变化。
6. **回归构建**：执行 `npm run build && npm test` 全绿通过。