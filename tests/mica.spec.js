const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const sampleRtl = `module leaf #(
  parameter int DATA_W = 32
) (
  input logic clk,
  input logic [DATA_W-1:0] din,
  output logic [DATA_W-1:0] dout
);
  assign dout = din;
endmodule
`;

test('loads the app, imports RTL, and cancels configuration safely', async ({ page }, testInfo) => {
  const runtimeErrors = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') runtimeErrors.push(message.text());
  });

  await page.goto('');
  await expect(page).toHaveTitle(/MICA/);
  await expect(page.locator('#toolbar')).toBeVisible();
  const isDesktop = page.viewportSize().width >= 768;
  if (isDesktop) {
    await expect(page.locator('#canvas-wrap')).toBeVisible();
  } else {
    // MICA is currently desktop-first; verify the mobile shell still renders.
    await expect(page.locator('#left-panel')).toBeVisible();
  }

  await page.locator('#file-input').setInputFiles({
    name: 'smoke.sv',
    mimeType: 'text/plain',
    buffer: Buffer.from(sampleRtl),
  });
  await expect(page.locator('#module-tree')).toContainText('leaf');
  await expect(page.locator('#file-list')).toContainText('smoke.sv');

  if (isDesktop) {
    await page.locator('#btn-conf').click();
    await expect(page.locator('.modal h3')).toContainText('Configuration');
    const originalTop = await page.locator('#conf-top-name').inputValue();
    await page.locator('#conf-top-name').fill('should_be_cancelled');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('.modal-overlay')).toHaveCount(0);

    await page.locator('#btn-conf').click();
    await expect(page.locator('#conf-top-name')).toHaveValue(originalTop);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  }

  await page.screenshot({
    path: path.join(os.tmpdir(), `mica-${testInfo.project.name}.png`),
    fullPage: false,
  });
  expect(runtimeErrors).toEqual([]);
});

test('v3 parser, expression, grouping, export, and file undo regressions', async ({ page }) => {
  await page.goto('');

  const parserResult = await page.evaluate(() => {
    const verilogParser = new VerilogParser();
    verilogParser.setDefines('SYNTH=1');
    verilogParser.parseFile('audit.sv', `/* multi
line comment */
\`ifdef SYNTH
\`define DATA_W 64
\`elsif SIM
\`define DATA_W 32
\`else
\`define DATA_W 16
\`endif
module audit(input logic [7:0] a, axi_if.master m);
endmodule`);
    const mod = verilogParser.getModules().find(item => item.name === 'audit');
    return {
      ports: mod.ports.map(port => ({ name: port.name, direction: port.direction, ifType: port.ifType, ifModport: port.ifModport })),
      expr: [
        _resolveExpr('7/2', {}),
        _resolveExpr('A*2', { A: '4+4' }),
        _resolveExpr("32'sd16+'h10", {}),
      ],
      pselTokens: [_tokenize('psel'), _tokenize('pselx')],
      ace5LiteHasRmmu: ['rmmusecsid', 'ratop', 'rmpam'].some(signal => signal in PROTOCOL_DEFS['ACE5-Lite'].width),
      axi5MmuDirection: PROTOCOL_DEFS.AXI5.masterOuts.has('armmussidv') && !PROTOCOL_DEFS.AXI5.masterOuts.has('armussidv'),
      ace5AwMmu: PROTOCOL_DEFS.ACE5.masterOuts.has('awmmusid') && !PROTOCOL_DEFS.ACE5.masterOuts.has('awusid'),
      ace5ArMmu: PROTOCOL_DEFS.ACE5.masterOuts.has('armmusecsid') && PROTOCOL_DEFS.ACE5.masterOuts.has('armmusid') && !PROTOCOL_DEFS.ACE5.masterOuts.has('arusid'),
      dfiPhyReq: PROTOCOL_DEFS.DFI.width.dfi_phymstr_req,
      clusterSizes: new PortGrouper()._hierarchicalGroups([
        [1, 0.9, 0.5],
        [0.9, 1, 0.8],
        [0.5, 0.8, 1],
      ], [0, 1, 2], 0.75).map(cluster => cluster.size),
      prefixMatches: [
        grouper._protoSignalMatch('axi_awvalid', ['awid', 'awidunq', 'awvalid']),
        grouper._protoSignalMatch('axi_awidunq', ['awid', 'awidunq', 'awvalid']),
        grouper._protoSignalMatch('axi4_rdata_o', ['rdata', 'arvalid']),
      ],
      configuredDefine: verilogParser.userDefines.SYNTH,
      conditionalDefine: verilogParser.defines.DATA_W,
    };
  });

  expect(parserResult.ports.map(port => port.name)).toEqual(['a', 'm']);
  expect(parserResult.ports[1]).toMatchObject({ direction: 'interface', ifType: 'axi_if', ifModport: 'master' });
  expect(parserResult.expr).toEqual([3, 16, 32]);
  expect(parserResult.pselTokens[0]).toEqual(parserResult.pselTokens[1]);
  expect(parserResult.ace5LiteHasRmmu).toBe(false);
  expect(parserResult.axi5MmuDirection).toBe(true);
  expect(parserResult.ace5AwMmu).toBe(true);
  expect(parserResult.ace5ArMmu).toBe(true);
  expect(parserResult.dfiPhyReq).toBe('1');
  expect(parserResult.clusterSizes).toEqual([2]);
  expect(parserResult.prefixMatches).toEqual(['awvalid', 'awidunq', 'rdata']);
  expect(parserResult.configuredDefine).toBe('1');
  expect(parserResult.conditionalDefine).toBe('64');

  const exportResult = await page.evaluate(() => {
    parser.parseFile('leaf.sv', `module leaf #(parameter int DATA_W=32, parameter int N=4)(
      input [DATA_W-1:0] din,
      output [DATA_W-1:0] dout,
      inout io,
      output [N-1:0] mem [N-1:0]
    ); endmodule`);
    const mod = parser.getModule('leaf.sv::leaf');
    instances = {};
    connections = [];
    const make = (name, x) => {
      const inst = new Instance(mod, x, 100);
      inst.instanceName = name;
      inst.params.DATA_W = '64';
      inst.params.N = '8';
      instances[inst.id] = inst;
      return inst;
    };
    const a = make('u_a', 100);
    const b = make('u_b', 400);
    const c = make('u_c', 700);
    const d = make('u_d', 1000);
    connections.push(
      { id: 'c0', srcInst: a.id, srcPort: 'dout', dstInst: b.id, dstPort: 'din' },
      { id: 'c1', srcInst: a.id, srcPort: 'dout', dstInst: c.id, dstPort: 'din' },
      { id: 'c2', srcInst: a.id, srcPort: 'io', dstInst: b.id, dstPort: 'io' },
      { id: 'c3', srcInst: a.id, srcPort: 'io', dstInst: c.id, dstPort: 'io' },
    );
    a._ties.mem = 'top:mem_out';
    a._tiesKind = { mem: 'T' };
    d._ties.din = "32'b0";
    d._tiesKind = { din: '0' };
    const exported = _genExportVerilog('top');
    return {
      exported,
      doutWires: (exported.match(/wire \[63:0\] w_u_a_dout;/g) || []).length,
      ioWires: (exported.match(/wire w_u_a_io;/g) || []).length,
      ioAssign: /assign\s+w_u_a_io\s*=/.test(exported),
      arrayPort: /output \[7:0\] mem_out\s*\[7:0\]/.test(exported),
      staleTie: exported.includes("32'b0"),
      freshTie: exported.includes("64'b0"),
    };
  });

  expect(exportResult.doutWires).toBe(1);
  expect(exportResult.ioWires).toBe(1);
  expect(exportResult.ioAssign).toBe(false);
  expect(exportResult.arrayPort).toBe(true);
  expect(exportResult.staleTie).toBe(false);
  expect(exportResult.freshTie).toBe(true);

  await page.evaluate(() => {
    const inst = Object.values(instances).find(item => item.instanceName === 'u_a');
    inst.portGroups.push({ name: 'ManualKeep', role: null, protocol: null, portNames: ['din', 'dout'], _userCreated: true });
    renderAllInstances();
    window.__autoGroupCalls = 0;
    window.__originalAutoGroupAll = autoGroupAll;
    autoGroupAll = function(...args){window.__autoGroupCalls++;return window.__originalAutoGroupAll(...args);};
  });

  await page.locator('#btn-conf').click();
  await page.getByRole('button', { name: '☀️ Light', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => instances[Object.keys(instances)[0]].portGroups.some(group => group._userCreated && group.name === 'ManualKeep'))).toBe(true);
  expect(await page.evaluate(() => window.__autoGroupCalls)).toBe(0);

  const undoResult = await page.evaluate(() => {
    window.confirm = () => true;
    const before = Object.keys(instances).length;
    removeFile('leaf.sv');
    const afterRemove = Object.keys(instances).length;
    undo();
    const afterUndo = Object.keys(instances).length;
    const moduleRestored = !!parser.getModule('leaf.sv::leaf');
    redo();
    return {
      before,
      afterRemove,
      afterUndo,
      moduleRestored,
      afterRedo: Object.keys(instances).length,
      moduleRemovedAgain: !parser.getModule('leaf.sv::leaf'),
    };
  });
  expect(undoResult.afterRemove).toBe(0);
  expect(undoResult.afterUndo).toBe(undoResult.before);
  expect(undoResult.moduleRestored).toBe(true);
  expect(undoResult.afterRedo).toBe(0);
  expect(undoResult.moduleRemovedAgain).toBe(true);
});

test('auto-connect handles every selected instance and avoids empty undo entries', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    parser.parseFile('pair.sv', 'module src(output logic sig); endmodule module sink(input logic sig); endmodule');
    const srcMod = parser.getModule('pair.sv::src');
    const sinkMod = parser.getModule('pair.sv::sink');
    instances = {};
    connections = [];
    undoStack = [];
    redoStack = [];
    const nodes = [srcMod, sinkMod, sinkMod].map((mod, index) => {
      const inst = new Instance(mod, index * 260, 100);
      const name = ['u0', 'u1', 'u2'][index];
      inst.instanceName = name;
      instances[inst.id] = inst;
      return inst;
    });
    selectedId = nodes[0].id;
    multiSelected = new Set([nodes[1].id, nodes[2].id]);
    document.getElementById('btn-auto-connect').click();
    const connected = connections.length;

    connections = [];
    undoStack = [];
    const sinksOnly = Object.values(instances).slice(1);
    selectedId = sinksOnly[0].id;
    multiSelected = new Set([sinksOnly[1].id]);
    document.getElementById('btn-auto-connect').click();
    return { connected, emptyUndoDepth: undoStack.length };
  });
  expect(result.connected).toBe(2);
  expect(result.emptyUndoDepth).toBe(0);
});

test('validation resolves localparams and reports top/interface conflicts', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    parser.modules = {};
    parser.sourceFiles = {};
    parser.parseFile('validation.sv', `
module src #(parameter int W=8)(output [L-1:0] q);
  localparam int L=W;
endmodule
module dst #(parameter int W=8)(input [L-1:0] d);
  localparam int L=W;
endmodule
module regular(axi_if.master bus); endmodule
`);
    const src = new Instance(parser.getModule('validation.sv::src'), 0, 0);
    const dst = new Instance(parser.getModule('validation.sv::dst'), 300, 0);
    const regular = new Instance(parser.getModule('validation.sv::regular'), 600, 0);
    src.instanceName = 'src';
    dst.instanceName = 'dst';
    regular.instanceName = 'regular';
    instances = { [src.id]: src, [dst.id]: dst, [regular.id]: regular };
    connections = [{ id: 'c0', srcInst: src.id, srcPort: 'q', dstInst: dst.id, dstPort: 'd', warn: false }];
    wrappers = [{ id: 'wrap_0', name: confTopName, instanceName: 'u_top', parent: null, x: 0, y: 0, w: 300, h: 200, instances: new Set([src.id]) }];
    scanErrors();
    return (window._scanErrorList || []).map(error => ({ type: error.type, msg: error.msg }));
  });
  expect(result.some(error => error.type === 'width')).toBe(false);
  expect(result.some(error => error.type === 'module' && error.msg.includes('top module'))).toBe(true);
  expect(result.some(error => error.type === 'unconn-if' && error.msg.includes('Unconnected interface: regular.bus'))).toBe(true);
});

test('v4 eval params, user content, protocol ordering, and empty group snapshots', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    parser.modules = {};
    parser.sourceFiles = {};
    parser.parseFile('eval.sv', `
module eval_mod #(parameter int W=16)(input [W-1:0] data, output [W-1:0] result);
  localparam int HALF=W/2;
endmodule
`);
    const mod = parser.getModule('eval.sv::eval_mod');
    const inst = new Instance(mod, 0, 0);
    inst.params.W = '32';
    const evalParams = inst.getEvalParams();

    const userKey = '__user__::shared_user';
    parser.modules[userKey] = { name: 'shared_user', filename: '__user__', params: [], ports: [{ name: 'a', direction: 'input', width: '' }], key: userKey };
    const u1 = new Instance(parser.modules[userKey], 0, 0);
    const u2 = new Instance(parser.modules[userKey], 100, 0);
    u1.instanceName = 'u1'; u2.instanceName = 'u2';
    instances = { [u1.id]: u1, [u2.id]: u2 };
    selectedId = u1.id;
    saveUserModuleContent('assign out = in;');
    const contentSynced = u2._userContent === 'assign out = in;';
    resetUserModuleContent();
    const resetSynced = u1._userContent === undefined && u2._userContent === undefined;

    const orderInst = new Instance(mod, 200, 0);
    orderInst.ports = [
      { name: 'm_axi_awready', direction: 'input' },
      { name: 'm_axi_awvalid', direction: 'output' },
      { name: 'm_axi_awaddr', direction: 'output' },
    ];
    orderInst.portGroups = [{ name: 'AXI', protocol: 'AXI4', portNames: orderInst.ports.map(port => port.name) }];
    const ordered = orderInst.getDisplayPorts().filter(port => port.section === 'group').map(port => port.name);

    const a = new Instance(mod, 0, 0), b = new Instance(mod, 100, 0);
    a.portGroups = [{ name: 'empty', portNames: [] }];
    b.portGroups = [{ name: 'empty', portNames: [] }];
    instances = { [a.id]: a, [b.id]: b };
    undoStack = [];
    autoConnectGroup(a.id, 'empty', b.id, 'empty');
    return {
      evalParams: { W: evalParams.W, HALF: evalParams.HALF },
      contentSynced,
      resetSynced,
      ordered,
      groupUndoDepth: undoStack.length,
    };
  });

  expect(result.evalParams).toEqual({ W: '32', HALF: 'W/2' });
  expect(result.contentSynced).toBe(true);
  expect(result.resetSynced).toBe(true);
  expect(result.ordered).toEqual(['m_axi_awaddr', 'm_axi_awvalid', 'm_axi_awready']);
  expect(result.groupUndoDepth).toBe(0);
});

test('v5 tokenization, preprocessor stacks, expression parsing, and connected net export', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    const protocolPorts = [
      ['pclk', 'input'], ['presetn', 'input'],
      ['paddr', 'output'], ['psel', 'output'], ['penable', 'output'], ['pwrite', 'output'],
      ['pwdata', 'output'], ['pready', 'input'], ['prdata', 'input'], ['pslverr', 'input'],
    ].map(([name, direction]) => ({ name, direction }));
    const apbGroup = new PortGrouper().groupPorts(protocolPorts).groups
      .find(group => group.portNames.includes('pwdata') && group.portNames.includes('prdata'));

    const unsetParser = new VerilogParser();
    unsetParser.parseFile('ifndef-unset.sv', `
\`ifndef FEATURE_X
\`define PICKED 1
module branch_a; endmodule
\`else
\`define PICKED 2
module branch_b; endmodule
\`endif
`);
    const setParser = new VerilogParser();
    setParser.setDefines('FEATURE_X=1');
    setParser.parseFile('ifndef-set.sv', `
\`ifndef FEATURE_X
\`define PICKED 1
module branch_a; endmodule
\`else
\`define PICKED 2
module branch_b; endmodule
\`endif
`);

    parser.modules = {};
    parser.sourceFiles = {};
    parser.parseFile('chain.sv', `
module source(output logic clk_o); endmodule
module middle(input logic clk_i); endmodule
module sink(input logic clk_i); endmodule
module bidir(inout wire sda); endmodule
`);
    const make = (key, name) => {
      const inst = new Instance(parser.getModule(key), 0, 0);
      inst.instanceName = name;
      instances[inst.id] = inst;
      return inst;
    };
    instances = {};
    connections = [];
    const src = make('chain.sv::source', 'u_crg');
    const mid = make('chain.sv::middle', 'u_a');
    const dst = make('chain.sv::sink', 'u_b');
    connections.push(
      { id: 'chain0', srcInst: src.id, srcPort: 'clk_o', dstInst: mid.id, dstPort: 'clk_i' },
      { id: 'chain1', srcInst: mid.id, srcPort: 'clk_i', dstInst: dst.id, dstPort: 'clk_i' },
    );
    const chainExport = _genExportVerilog('top');

    instances = {};
    connections = [];
    const b0 = make('chain.sv::bidir', 'u_b0');
    const b1 = make('chain.sv::bidir', 'u_b1');
    const b2 = make('chain.sv::bidir', 'u_b2');
    connections.push(
      { id: 'io0', srcInst: b0.id, srcPort: 'sda', dstInst: b1.id, dstPort: 'sda' },
      { id: 'io1', srcInst: b0.id, srcPort: 'sda', dstInst: b2.id, dstPort: 'sda' },
    );
    const inoutExport = _genExportVerilog('top');
    const inoutTargets = [...inoutExport.matchAll(/\.sda\(([^)]+)\)/g)].map(match => match[1]);

    return {
      tokens: ['pwdata', 'prdata', 'hwdata', 'txd'].map(name => _tokenize(name)),
      apbGrouped: !!apbGroup,
      pselMatch: grouper._protoSignalMatch('apb_psel', PROTOCOL_DEFS.APB4.signals),
      aceTagWidths: [PROTOCOL_DEFS.ACE5.width.awtagop, PROTOCOL_DEFS.ACE5.width.artagop, PROTOCOL_DEFS.ACE5.width.rtagop],
      expressions: [
        _resolveExpr('$clog2(32)', {}),
        _resolveExpr('$clog2(32/8)', {}),
        _resolveExpr('(DATA_W/8)-1', { DATA_W: 32 }),
        _resolveExpr("32'sd16+'h10", {}),
        _resolveExpr('-7/2', {}),
      ],
      unset: {
        modules: Object.values(unsetParser.modules).map(module => module.name),
        picked: unsetParser.defines.PICKED,
      },
      set: {
        modules: Object.values(setParser.modules).map(module => module.name),
        picked: setParser.defines.PICKED,
      },
      chainExport,
      chainWires: [...chainExport.matchAll(/wire\s+(\w+);/g)].map(match => match[1]),
      chainTargets: [...chainExport.matchAll(/\.clk_i\(([^)]+)\)/g)].map(match => match[1]),
      inoutExport,
      inoutTargets,
    };
  });

  expect(result.tokens).toEqual([['pwdata'], ['prdata'], ['hwdata'], ['txd']]);
  expect(result.apbGrouped).toBe(true);
  expect(result.pselMatch).toBe('pselx');
  expect(result.aceTagWidths).toEqual([2, 2, undefined]);
  expect(result.expressions).toEqual([5, 2, 3, 32, -3]);
  expect(result.unset).toEqual({ modules: ['branch_a'], picked: '1' });
  expect(result.set).toEqual({ modules: ['branch_b'], picked: '2' });
  expect(result.chainWires).toEqual(['w_u_crg_clk_o']);
  expect(result.chainTargets).toEqual(['w_u_crg_clk_o', 'w_u_crg_clk_o']);
  expect(result.inoutTargets).toHaveLength(3);
  expect(new Set(result.inoutTargets).size).toBe(1);
  expect(result.inoutExport).not.toMatch(/assign\s+\w+\s*=\s*\w+;/);
});

test('v5 peer user-module migration, selected connection routing, overwrite ports, and waypoint restore', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    parser.modules = {};
    parser.sourceFiles = {};
    const userKey = '__user__::peer_mod';
    parser.modules[userKey] = {
      name: 'peer_mod', filename: '__user__', params: [], key: userKey,
      ports: [
        { name: 'in', direction: 'input', width: '', dimensions: [] },
        { name: 'out', direction: 'output', width: '', dimensions: [] },
      ],
    };
    const u1 = new Instance(parser.modules[userKey], 0, 0);
    const u2 = new Instance(parser.modules[userKey], 200, 0);
    u1.instanceName = 'u1'; u2.instanceName = 'u2';
    instances = { [u1.id]: u1, [u2.id]: u2 };
    selectedId = u1.id;
    for (const inst of [u1, u2]) {
      inst.portGroups = [{ name: 'USER', portNames: ['in', 'out'], _userCreated: true }];
      inst._ties.out = 'top:peer_out';
      inst._tiesKind.out = 'T';
    }
    connections = [
      { id: 'peer0', srcInst: u1.id, srcPort: 'out', dstInst: u2.id, dstPort: 'in', warn: false },
      { id: 'peer1', srcInst: u1.id, srcPort: 'out', dstInst: u2.id, dstPort: 'out', warn: false },
    ];
    editUserPort('out', 'name', 'out_renamed');
    const renameState = {
      connections: connections.map(conn => [conn.srcPort, conn.dstPort]),
      ports: [u1, u2].map(inst => inst.ports.map(port => port.name)),
      ties: [u1, u2].map(inst => inst._ties.out_renamed),
      tieKinds: [u1, u2].map(inst => inst._tiesKind.out_renamed),
      groups: [u1, u2].map(inst => inst.portGroups[0].portNames),
      modulePorts: parser.modules[userKey].ports.map(port => port.name),
    };
    removeUserPort('out_renamed');
    const removeState = {
      connectionCount: connections.length,
      ports: [u1, u2].map(inst => inst.ports.map(port => port.name)),
      modulePorts: parser.modules[userKey].ports.map(port => port.name),
    };

    parser.parseFile('overwrite.sv', 'module overwrite(input a); endmodule');
    const ow = new Instance(parser.getModule('overwrite.sv::overwrite'), 0, 0);
    instances = { [ow.id]: ow };
    ow.portGroups = [{ name: 'KEEP', portNames: ['a'], _userCreated: true }];
    parser.parseFile('overwrite.sv', 'module overwrite(input a, input b, input clk); endmodule');
    const overwriteState = {
      ungrouped: [...ow.ungroupedPorts],
      clocks: [...ow.clocks],
      ports: ow.ports.map(port => port.name),
    };

    parser.parseFile('route.sv', 'module route(output q, input d); endmodule');
    const r1 = new Instance(parser.getModule('route.sv::route'), 0, 0);
    const r2 = new Instance(parser.getModule('route.sv::route'), 300, 0);
    r1.instanceName = 'r1'; r2.instanceName = 'r2';
    instances = { [r1.id]: r1, [r2.id]: r2 };
    connections = [{ id: 'route0', srcInst: r1.id, srcPort: 'q', dstInst: r2.id, dstPort: 'd', warn: false }];
    selectedId = null; selectedConnId = null; multiSelected.clear();
    renderAllInstances();
    selectConnection('route0');
    const selectedLayer = {
      selected: document.querySelectorAll('#selected-conn-svg path[data-cid="route0"]').length,
      normal: document.querySelectorAll('#conn-svg path[data-cid="route0"]').length,
    };

    const beforeRestore = captureState();
    const dot = document.createElement('div');
    dot.className = 'waypoint-dot';
    const guide = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    dot._guideLine = guide;
    canvasContainer.appendChild(dot);
    connSvg.appendChild(guide);
    _restoreSnapshot(beforeRestore);
    const remainingWaypointDom = document.querySelectorAll('.waypoint-dot').length;

    return { renameState, removeState, overwriteState, selectedLayer, remainingWaypointDom };
  });

  expect(result.renameState.connections).toEqual([['out_renamed', 'in'], ['out_renamed', 'out_renamed']]);
  expect(result.renameState.ports).toEqual([['in', 'out_renamed'], ['in', 'out_renamed']]);
  expect(result.renameState.ties).toEqual(['top:peer_out', 'top:peer_out']);
  expect(result.renameState.tieKinds).toEqual(['T', 'T']);
  expect(result.renameState.groups).toEqual([['in', 'out_renamed'], ['in', 'out_renamed']]);
  expect(result.renameState.modulePorts).toEqual(['in', 'out_renamed']);
  expect(result.removeState).toEqual({ connectionCount: 0, ports: [['in'], ['in']], modulePorts: ['in'] });
  expect(result.overwriteState).toEqual({ ungrouped: ['b'], clocks: ['clk'], ports: ['a', 'b', 'clk'] });
  expect(result.selectedLayer).toEqual({ selected: 1, normal: 0 });
  expect(result.remainingWaypointDom).toBe(0);
});

test('v5 macro reparse, escape cleanup, and narrow toolbar group toggle', async ({ page }) => {
  await page.goto('');
  await page.locator('#file-input').setInputFiles({
    name: 'conditional.sv',
    mimeType: 'text/plain',
    buffer: Buffer.from(`
\`ifndef USE_B
module branch_a; endmodule
\`else
module branch_b; endmodule
\`endif
`),
  });
  await expect(page.locator('#module-tree')).toContainText('branch_a');

  await page.locator('#btn-conf').click();
  await page.locator('#conf-defines').fill('USE_B=1');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#module-tree')).toContainText('branch_b');
  await expect(page.locator('#module-tree')).not.toContainText('branch_a');

  await page.evaluate(() => {
    const dot = document.createElement('div');
    dot.className = 'waypoint-dot';
    const guide = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    dot._guideLine = guide;
    canvasContainer.appendChild(dot);
    connSvg.appendChild(guide);

    parser.parseFile('toggle.sv', 'module toggle_mod(output q); endmodule');
    const a = new Instance(parser.getModule('toggle.sv::toggle_mod'), 0, 0);
    const b = new Instance(parser.getModule('toggle.sv::toggle_mod'), 300, 0);
    a.instanceName = 'toggle_a'; b.instanceName = 'toggle_b';
    a.portGroups = [{ name: 'ACTIVE', portNames: ['q'], _userCreated: true, _collapsed: false }];
    b.portGroups = [{ name: 'OTHER', portNames: ['q'], _userCreated: true, _collapsed: false }];
    instances = { [a.id]: a, [b.id]: b };
    window.__toggleIds = [a.id, b.id];
    renderAllInstances();
    const activeDot = document.querySelector('.waypoint-dot');
    activeDot._busSrc = a.id;
    activeDot._busGrp = 'ACTIVE';
  });
  await page.keyboard.press('Escape');
  expect(await page.locator('.waypoint-dot').count()).toBe(0);

  await page.setViewportSize({ width: 560, height: 800 });
  await page.evaluate(() => {
    const [aId] = window.__toggleIds;
    const dot = document.createElement('div');
    dot.className = 'waypoint-dot';
    dot._busSrc = aId;
    dot._busGrp = 'ACTIVE';
    canvasContainer.appendChild(dot);
  });
  await page.locator('#btn-toggle-all-groups').click();
  const toolbarState = await page.evaluate(() => {
    const [aId, bId] = window.__toggleIds;
    return {
      fileInputs: document.querySelectorAll('#file-input').length,
      full: document.getElementById('btn-toggle-all-groups').dataset.full,
      activeCollapsed: instances[aId].portGroups[0]._collapsed,
      otherCollapsed: instances[bId].portGroups[0]._collapsed,
    };
  });
  expect(toolbarState.fileInputs).toBe(1);
  expect(toolbarState.full).toContain('Expand');
  expect(toolbarState.activeCollapsed).toBeFalsy();
  expect(toolbarState.otherCollapsed).toBe(true);
});

test('v5 interface monitor fanout is promoted to the common wrapper', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    parser.modules = {};
    parser.sourceFiles = {};
    parser.parseFile('iface.sv', `
interface axi_if;
  logic ready;
  modport master(input ready);
endinterface
module endpoint(axi_if.master bus); endmodule
`);
    const iface = new Instance(parser.getModule('iface.sv::axi_if'), 0, 0);
    const endpoints = ['u_master', 'u_slave', 'u_monitor'].map((name, index) => {
      const inst = new Instance(parser.getModule('iface.sv::endpoint'), index * 200, 100);
      inst.instanceName = name;
      return inst;
    });
    iface.instanceName = 'u_axi_if';
    instances = Object.fromEntries([iface, ...endpoints].map(inst => [inst.id, inst]));
    connections = endpoints.map((inst, index) => ({
      id: 'if' + index, srcInst: iface.id, srcPort: 'master', dstInst: inst.id, dstPort: 'bus', warn: false,
    }));
    wrappers = [{
      id: 'wrap_common', name: 'common_wrapper', instanceName: 'u_common',
      parent: null, x: 0, y: 0, w: 900, h: 500,
      instances: new Set(endpoints.map(inst => inst.id)),
    }];
    const exported = _genExportVerilog('top');
    const blocks = exported.split(/\n(?=module\s+)/).filter(Boolean);
    const common = blocks.find(block => /^module\s+common_wrapper\b/.test(block)) || '';
    const top = blocks.find(block => /^module\s+top\b/.test(block)) || '';
    return {
      commonHasInstance: /\baxi_if\s+u_axi_if\s*\(/.test(common),
      topHasInstance: /\baxi_if\s+u_axi_if\s*\(/.test(top),
      connections: [...common.matchAll(/\.bus\((u_axi_if)\)/g)].length,
    };
  });
  expect(result.commonHasInstance).toBe(true);
  expect(result.topHasInstance).toBe(false);
  expect(result.connections).toBe(3);
});

test('v3.3 layout, spotlight focus, clk/rst net stubs, multi-select interconnect, and self-loop', async ({ page }) => {
  await page.goto('');
  // 1. Toolbar has no wire filter dropdown & webcola is removed
  expect(await page.locator('#sel-wire-filter').count()).toBe(0);
  expect(await page.evaluate(() => typeof cola)).toBe('undefined');

  // 2. Setup SoC with CRG + CPU + Xbar + 2 Slaves (one inside collapsed wrapper) + self-loop
  const layoutCheck = await page.evaluate(() => {
    parser.modules = {};
    parser.sourceFiles = {};
    parser.parseFile('soc33.sv', `
module crg (output logic aclk, output logic aresetn); endmodule
module cpu (input logic aclk, input logic aresetn, input logic scan_en, output logic [31:0] tx_data, input logic [31:0] rx_data); endmodule
module xbar (input logic aclk, input logic aresetn, input logic scan_en, input logic [31:0] s_data, output logic [31:0] m0_data, output logic [31:0] m1_data, output logic [31:0] m2_data); endmodule
module slv (input logic aclk, input logic aresetn, input logic [31:0] s_data, output logic [31:0] fb_out, input logic [31:0] fb_in); endmodule
`);
    const crg = new Instance(parser.getModule('soc33.sv::crg'), 500, 400); crg.instanceName = 'u_crg';
    const cpu = new Instance(parser.getModule('soc33.sv::cpu'), 400, 50); cpu.instanceName = 'u_cpu';
    const xbar = new Instance(parser.getModule('soc33.sv::xbar'), 80, 260); xbar.instanceName = 'u_xbar';
    const s0 = new Instance(parser.getModule('soc33.sv::slv'), 60, 60); s0.instanceName = 'u_s0';
    const s1 = new Instance(parser.getModule('soc33.sv::slv'), 80, 90); s1.instanceName = 'u_s1';
    instances = Object.fromEntries([crg, cpu, xbar, s0, s1].map(i => [i.id, i]));
    wrappers = [{
      id: 'w_s1', name: 's1_wrap', instanceName: 'u_s1_wrap', parent: null,
      x: 50, y: 50, w: 260, h: 120, collapsed: true, instances: new Set([s1.id]),
    }];
    connections = [];
    for (const t of [cpu, xbar, s0, s1]) {
      addConnection(crg.id, 'aclk', t.id, 'aclk', { skipSnapshot: true });
      addConnection(crg.id, 'aresetn', t.id, 'aresetn', { skipSnapshot: true });
    }
    addConnection(cpu.id, 'tx_data', xbar.id, 's_data', { skipSnapshot: true });
    addConnection(xbar.id, 'm0_data', s0.id, 's_data', { skipSnapshot: true });
    addConnection(xbar.id, 'm1_data', s1.id, 's_data', { skipSnapshot: true });
    addConnection(s0.id, 'fb_out', s0.id, 'fb_in', { skipSnapshot: true });
    window.__ids33 = { crg: crg.id, cpu: cpu.id, xbar: xbar.id, s0: s0.id, s1: s1.id };
    renderAllInstances();
    renderAllConnections();
    autoLayoutCanvas();
    renderAllConnections();
    // Self-loop C-curve check
    const selfConn = connections.find(c => c.srcInst === s0.id && c.dstInst === s0.id);
    const selfPath = document.querySelector(`path[data-cid="${selfConn.id}"]`);
    const selfD = selfPath ? selfPath.getAttribute('d') : '';
    const stubCount = document.querySelectorAll('.net-stub-group').length;
    return {
      lrOrder: cpu.x < xbar.x && xbar.x < s0.x && xbar.x < wrappers[0].x,
      crgTopLane: crg.y < cpu.y,
      stubCount,
      selfD,
      svValid: _genExportVerilog('soc_top').includes('.fb_in(w_u_s0_fb_out)'),
    };
  });
  expect(layoutCheck.lrOrder).toBe(true);
  expect(layoutCheck.crgTopLane).toBe(true);
  expect(layoutCheck.stubCount).toBeGreaterThanOrEqual(4);
  expect(layoutCheck.selfD).toMatch(/^M[\d.-]+,[\d.-]+ C/);
  expect(layoutCheck.svValid).toBe(true);

  // 3. Hovering a Clk/Rst stub reveals peek overlay; selecting an instance enables spotlight focus-dim
  await page.locator('.net-stub-group').first().dispatchEvent('mouseover');
  expect(await page.locator('#selected-conn-svg .stub-peek-overlay path').count()).toBeGreaterThan(0);
  await page.locator('.net-stub-group').first().dispatchEvent('mouseout');
  expect(await page.locator('#selected-conn-svg .stub-peek-overlay').count()).toBe(0);

  const focusCheck = await page.evaluate(() => {
    selectInstance(window.__ids33.cpu);
    renderAllConnections();
    const dimmed = document.getElementById('conn-svg').classList.contains('focus-dim');
    selectedId = null; selectedConnId = null; selectedWrapper = null; multiSelected.clear();
    renderAllConnections();
    const restored = !document.getElementById('conn-svg').classList.contains('focus-dim');
    return { dimmed, restored };
  });
  expect(focusCheck.dimmed).toBe(true);
  expect(focusCheck.restored).toBe(true);

  // 4. Multi-select interconnect panel, 🏷 Tied toggle, and pooled batch tie
  const batchCheck = await page.evaluate(() => {
    const { cpu, xbar } = window.__ids33;
    instances[cpu]._ties.scan_en = '0';
    instances[cpu]._tiesKind.scan_en = '0';
    selectedId = null;
    multiSelected = new Set([cpu, xbar]);
    updateProps();
    const hiddenBefore = !document.querySelector(`[data-bp-uc-l="${cpu}|scan_en"]`);
    document.querySelector('#props-body .bp-btn-show-tied').click();
    const shownAfter = !!document.querySelector(`[data-bp-uc-l="${cpu}|scan_en"]`)?.textContent.includes('0️⃣');
    // Click left port rx_data and right port m2_data (both unconnected), queue & apply
    document.querySelector(`[data-bp-uc-l="${cpu}|rx_data"]`).click();
    document.querySelector(`[data-bp-uc-r="${xbar}|m2_data"]`).click();
    document.querySelector('#props-body .bp-ac-btn-add').click();
    document.querySelector('#props-body .bp-btn-apply').click();
    const newWired = connections.some(c =>
      (c.srcInst === xbar && c.srcPort === 'm2_data' && c.dstInst === cpu && c.dstPort === 'rx_data')
    );
    // Pooled batch tie: filter scan_en and tie 0 on xbar.scan_en
    const ucInp = document.querySelector('#props-body #batch-tie-regex');
    ucInp.value = 'scan_en';
    ucInp.dispatchEvent(new Event('input', { bubbles: true }));
    batchRegexTie('0');
    const xbarScanTied = instances[xbar]._tiesKind?.scan_en === '0' && !!instances[xbar]._ties?.scan_en;
    return { hiddenBefore, shownAfter, newWired, xbarScanTied };
  });
  expect(batchCheck.hiddenBefore).toBe(true);
  expect(batchCheck.shownAfter).toBe(true);
  expect(batchCheck.newWired).toBe(true);
  expect(batchCheck.xbarScanTied).toBe(true);
});

test('v3.4 window.MICA declarative API, dryRun, rollback, single Ctrl+Z, read-only guard, and offline dormancy', async ({ page }) => {
  const bridgeRequests = [];
  page.on('request', req => {
    if (/\/(events|reply)\b/.test(req.url())) bridgeRequests.push(req.url());
  });
  await page.goto('');
  expect(bridgeRequests.length).toBe(0);
  expect(await page.locator('#mcp-status-pill').count()).toBe(0);

  const res = await page.evaluate(() => {
    const initInspect = window.MICA.inspect();
    const loadRes = window.MICA.loadFiles([{
      name: 'soc34.sv',
      content: `
module axi_m (
  input logic aclk, input logic aresetn,
  output logic [31:0] awaddr, output logic awvalid, input logic awready,
  output logic [31:0] wdata, output logic wvalid, input logic wready,
  input logic [1:0] bresp, input logic bvalid, output logic bready,
  output logic irq_o
); endmodule
module axi_s (
  input logic aclk, input logic aresetn,
  input logic [31:0] awaddr, input logic awvalid, output logic awready,
  input logic [31:0] wdata, input logic wvalid, output logic wready,
  output logic [1:0] bresp, output logic bvalid, input logic bready,
  input logic scan_en
); endmodule
`,
    }]);
    const undoBeforeDry = undoStack.length;
    // dryRun must not mutate canvas or undoStack
    const dryRes = window.MICA.apply([
      { op: 'instantiate', module: 'axi_m', name: 'u_m' },
      { op: 'instantiate', module: 'axi_s', name: 'u_s' },
    ], { dryRun: true });
    const afterDryInsts = Object.keys(instances).length;
    const undoAfterDry = undoStack.length;

    // Atomic rollback when op #3 fails
    const failRes = window.MICA.apply([
      { op: 'instantiate', module: 'axi_m', name: 'u_m' },
      { op: 'instantiate', module: 'axi_s', name: 'u_s' },
      { op: 'connect', src: 'u_m.awaddr', dst: 'u_s.nonexistent_port' },
    ]);
    const afterFailInsts = Object.keys(instances).length;
    const undoAfterFail = undoStack.length;

    // Full batch commit in 1 undo step
    const okRes = window.MICA.apply([
      { op: 'set_top_config', topName: 'soc34_top' },
      { op: 'instantiate', module: 'axi_m', name: 'u_m' },
      { op: 'instantiate', module: 'axi_s', name: 'u_s' },
      { op: 'connect_bus', src: 'u_m.AXI4_Lite', dst: 'u_s.AXI4_Lite' },
      { op: 'tie', target: 'u_m.aclk', value: 'top:aclk' },
      { op: 'tie', target: 'u_s.aclk', value: 'top:aclk' },
      { op: 'tie', target: 'u_m.aresetn', value: 'top:aresetn' },
      { op: 'tie', target: 'u_s.aresetn', value: 'top:aresetn' },
      { op: 'tie', target: 'u_s.scan_en', value: '0' },
      { op: 'tie', target: 'u_m.irq_o', value: 'top:irq_o' },
      { op: 'wrap', name: 'sub_axi', instanceName: 'u_sub_axi', instances: ['u_m', 'u_s'] },
      { op: 'layout', direction: 'lr', density: 'normal' },
    ]);
    const undoAfterOk = undoStack.length;
    const lintRes = window.MICA.getErrors();
    const expRes = window.MICA.exportArtifacts({ format: 'zip' });
    const instDetail = window.MICA.getInstance(['u_m']);

    // Read-only drill-down blocks write operations
    _viewStack.push({ label: 'mock_ro', state: null });
    const roApply = window.MICA.apply([{ op: 'tie', target: 'u_s.scan_en', value: '1' }]);
    const roLoad = window.MICA.loadFiles([{ name: 'x.sv', content: 'module x; endmodule' }]);
    _viewStack.pop();

    // Single undo reverts entire batch of 12 ops
    undo();
    const afterSingleUndoInsts = Object.keys(instances).length;
    const afterSingleUndoWraps = wrappers.length;

    return {
      initOk: initInspect.ok,
      loadOk: loadRes.ok && loadRes.modules.length === 2,
      dryOk: dryRes.ok && dryRes.dryRun === true && dryRes.applied === 2,
      dryClean: afterDryInsts === 0 && undoAfterDry === undoBeforeDry,
      failRolledBack: failRes.ok === false && afterFailInsts === 0 && undoAfterFail === undoBeforeDry,
      okCommitted: okRes.ok && okRes.applied === 12 && undoAfterOk === undoBeforeDry + 1,
      lintBlocking: lintRes.blocking.length,
      expOk: expRes.ok && expRes.topName === 'soc34_top' && !!expRes.files['soc34_top.sv'] && !!expRes.files['sub_axi.sv'] && !!expRes.micaJson && !!expRes.zipBase64,
      instDetailOk: instDetail.ok && instDetail.instances[0].name === 'u_m',
      roBlocked: roApply.ok === false && /read-only/i.test(roApply.error) && roLoad.ok === false && /read-only/i.test(roLoad.error),
      singleUndoReverted: afterSingleUndoInsts === 0 && afterSingleUndoWraps === 0,
    };
  });

  expect(res.initOk).toBe(true);
  expect(res.loadOk).toBe(true);
  expect(res.dryOk).toBe(true);
  expect(res.dryClean).toBe(true);
  expect(res.failRolledBack).toBe(true);
  expect(res.okCommitted).toBe(true);
  expect(res.lintBlocking).toBe(0);
  expect(res.expOk).toBe(true);
  expect(res.instDetailOk).toBe(true);
  expect(res.roBlocked).toBe(true);
  expect(res.singleUndoReverted).toBe(true);
});

test('v3.5 matchPreview CDC/PBE, staged auto_connect, custom protocol, group ops, and expand_interface', async ({ page }) => {
  await page.goto('');
  const res = await page.evaluate(() => {
    // 1. CDC detection after staged clkrst auto_connect
    window.MICA.loadFiles([{
      name: 'v35.sv',
      content: `
module crg_dual (output logic clk_a, output logic clk_b); endmodule
module dom_a (
  input logic clk_a,
  output logic [15:0] payload_data,
  output logic foo_dat, output logic foo_vld, output logic foo_rdy, output logic foo_err
); endmodule
module dom_b (
  input logic clk_b,
  input logic [15:0] payload_data,
  input logic bar_dat, input logic bar_vld, input logic bar_rdy, input logic bar_err
); endmodule
module cust_m (
  input logic clk, input logic rst_n,
  output logic mb_req, input logic mb_ack, output logic [31:0] mb_dat, output logic mb_tag,
  input logic side_unused
); endmodule
module cust_s (
  input logic clk, input logic rst_n,
  input logic mb_req, output logic mb_ack, input logic [31:0] mb_dat, input logic mb_tag,
  input logic slv_spare_a, input logic slv_spare_b
); endmodule
interface my_bus_if;
  logic req;
  logic gnt;
  logic [7:0] data;
  modport master (output req, output data, input gnt);
  modport slave  (input req, input data, output gnt);
endinterface
module if_src (my_bus_if.master m_if); endmodule
module if_dst (my_bus_if.slave s_if); endmodule
`,
    }]);

    // Instantiate & wire clkrst only first
    window.MICA.apply([
      { op: 'instantiate', module: 'crg_dual', name: 'u_crg' },
      { op: 'instantiate', module: 'dom_a', name: 'u_a' },
      { op: 'instantiate', module: 'dom_b', name: 'u_b' },
      { op: 'auto_connect', instances: ['u_crg', 'u_a', 'u_b'], categories: ['clkrst'] },
    ]);
    const afterClkConns = connections.length;
    const cdcPrev = window.MICA.matchPreview({ instances: ['u_a', 'u_b'], minScore: 50 });
    const cdcEdge = [...cdcPrev.high, ...cdcPrev.medium].find(e => e.src === 'u_a.payload_data' && e.dst === 'u_b.payload_data');
    const cdcWarned = !!cdcEdge && cdcEdge.warnings.some(w => /^CDC:/.test(w)) && !cdcPrev.high.some(e => e.src === 'u_a.payload_data');

    // 2. PBE recall after deleting auto-groups and demonstrating 2 prefix-rewrite wires (foo_dat->bar_dat, foo_vld->bar_vld)
    window.MICA.apply([
      { op: 'group_op', action: 'delete', instance: 'u_a', group: 'FOO' },
      { op: 'group_op', action: 'delete', instance: 'u_b', group: 'BAR' },
      { op: 'connect', src: 'u_a.foo_dat', dst: 'u_b.bar_dat' },
      { op: 'connect', src: 'u_a.foo_vld', dst: 'u_b.bar_vld' },
    ]);
    // Put u_a & u_b on same clock so CDC doesn't penalize PBE below 50
    window.MICA.apply([
      { op: 'disconnect', src: 'u_crg.clk_b', dst: 'u_b.clk_b' },
      { op: 'connect', src: 'u_crg.clk_a', dst: 'u_b.clk_b' },
    ]);
    const pbePrev = window.MICA.matchPreview({ instances: ['u_a', 'u_b'], minScore: 50 });
    const pbeHits = pbePrev.medium.filter(e => e.reasons.includes('PBE') && e.score <= 75);

    // 3. Dynamic custom protocol + inspect portGroups + connect_bus opResults + tie_group + single Ctrl+Z
    const undoBeforeCustom = undoStack.length;
    const custRes = window.MICA.apply([
      { op: 'instantiate', module: 'cust_m', name: 'u_cm' },
      { op: 'instantiate', module: 'cust_s', name: 'u_cs' },
      {
        op: 'add_custom_protocol',
        definition: '[MyFastBus]\nsignals = req ack dat tag\nmaster = req dat tag\nslave = ack\nminMatch = 0.5',
      },
      { op: 'group_op', action: 'create', instance: 'u_cs', group: 'SPARE', ports: ['slv_spare_a', 'slv_spare_b'] },
      { op: 'tie_group', target: 'u_cs.SPARE', value: '0' },
    ]);
    const insCust = window.MICA.inspect();
    const cmInfo = insCust.instances.find(i => i.name === 'u_cm');
    const csInfo = insCust.instances.find(i => i.name === 'u_cs');
    const cmGrp = cmInfo?.portGroups?.find(g => g.protocol === 'MyFastBus');
    const csGrp = csInfo?.portGroups?.find(g => g.protocol === 'MyFastBus');
    const busRes = window.MICA.apply([
      { op: 'connect_bus', src: `u_cm.${cmGrp?.name}`, dst: `u_cs.${csGrp?.name}` },
    ]);
    const busOp = busRes.opResults?.[0];
    const spareTied = instances[Object.keys(instances).find(k => instances[k].instanceName === 'u_cs')]._tiesKind?.slv_spare_a === '0';
    undo();
    undo();
    const rolledBackCustom = !Object.values(instances).some(i => i.instanceName === 'u_cm') && undoStack.length === undoBeforeCustom;

    // 4. expand_interface (single + dual) -> 0 blocking lint & valid SV export
    instances = {}; connections = []; wrappers = [];
    const expIfRes = window.MICA.apply([
      { op: 'set_top_config', topName: 'if_exp_top' },
      { op: 'instantiate', module: 'if_src', name: 'u_s1' },
      { op: 'expand_interface', mode: 'single', target: 'u_s1.m_if', name: 'unwrap_s1' },
      { op: 'instantiate', module: 'if_src', name: 'u_s2' },
      { op: 'instantiate', module: 'if_dst', name: 'u_d2' },
      { op: 'expand_interface', mode: 'dual', src: 'u_s2.m_if', dst: 'u_d2.s_if' },
    ]);
    const ifLint = window.MICA.getErrors();
    const ifExport = window.MICA.exportArtifacts({ format: 'sv' });

    return {
      afterClkConns,
      cdcWarned,
      pbeCount: pbeHits.length,
      custOk: custRes.ok,
      hasCustomProtoGroup: !!cmGrp && cmGrp.portCount === 4 && !!csGrp && Array.isArray(cmInfo.clocks),
      busConnected: busRes.ok && busOp?.connected === 4 && Array.isArray(busOp?.unmatchedSrc),
      spareTied,
      rolledBackCustom,
      expIfOk: expIfRes.ok && expIfRes.opResults?.length === 2,
      ifBlocking: ifLint.blocking.length,
      ifSvValid: ifExport.ok && ifExport.sv.includes('module unwrap_s1') && ifExport.sv.includes('assign '),
    };
  });

  expect(res.afterClkConns).toBe(2);
  expect(res.cdcWarned).toBe(true);
  expect(res.pbeCount).toBeGreaterThanOrEqual(2);
  expect(res.custOk).toBe(true);
  expect(res.hasCustomProtoGroup).toBe(true);
  expect(res.busConnected).toBe(true);
  expect(res.spareTied).toBe(true);
  expect(res.rolledBackCustom).toBe(true);
  expect(res.expIfOk).toBe(true);
  expect(res.ifBlocking).toBe(0);
  expect(res.ifSvValid).toBe(true);
});

test('v3.5 audit regressions: blank click focus reset, wrapper IDs, local layout, removeFile defines, and api.js P1 fixes', async ({ page }) => {
  await page.goto('');
  const res = await page.evaluate(() => {
    window.MICA.loadFiles([
      { name: 'defs.vh', content: '`define MY_W 16\n' },
      { name: 'keep.sv', content: 'module blk_a (input logic [`MY_W-1:0] din, output logic [`MY_W-1:0] dout, input logic a, input logic b, input logic c); endmodule\n' },
      { name: 'drop.sv', content: 'module drop_mod (input logic x); endmodule\n' },
    ]);
    // P1-05: removeFile preserves defines from defs.vh
    removeFile('drop.sv');
    const defineKept = parser.defines['MY_W'] === '16';

    // P1-03 + P1-04 + P1-06 + P1-09 + P1-10
    const app = window.MICA.apply([
      { op: 'instantiate', module: 'blk_a', name: 'u_a1', x: 100, y: 100 },
      { op: 'instantiate', module: 'blk_a', name: 'u_a2', x: 400, y: 100 },
      { op: 'instantiate', module: 'blk_a', name: 'u_a3', x: 100, y: 360 },
      { op: 'connect', src: 'u_a1.dout', dst: 'u_a2.din' },
      { op: 'tie', target: 'u_a1.din', value: "16'hA5A5" },
      { op: 'create_user_module', name: 'um_auto', ports: [{ name: 'i', direction: 'input' }, { name: 'o', direction: 'output' }] },
      { op: 'wrap', name: 'sub_w', instanceName: 'u_sub_w', instances: ['u_a1', 'u_a2'] },
    ]);
    const tieKindU = Object.values(instances).find(i => i.instanceName === 'u_a1')._tiesKind.din === 'U';
    const umUndefContent = Object.values(instances).find(i => i.moduleName === 'um_auto')._userContent === undefined;
    const dupUmBlocked = window.MICA.apply([
      { op: 'create_user_module', name: 'um_auto', ports: [{ name: 'i', direction: 'input' }] },
    ]).ok === false;

    // UI addWrapperBox after MCP wrap produces unique wrapper IDs
    const u3 = Object.values(instances).find(i => i.instanceName === 'u_a3');
    selectedId = u3.id; multiSelected.clear();
    addWrapperBox();
    const wrapIds = wrappers.map(w => w.id);
    const uniqueWrapIds = new Set(wrapIds).size === wrapIds.length;

    // P1-04: local layout of u_a1 + u_a2 keeps both inside u_sub_w
    const u1 = Object.values(instances).find(i => i.instanceName === 'u_a1');
    const u2 = Object.values(instances).find(i => i.instanceName === 'u_a2');
    selectedId = null; selectedWrapper = null;
    multiSelected = new Set([u1.id, u2.id]);
    autoLayoutCanvas();
    const subW = wrappers.find(w => w.instanceName === 'u_sub_w');
    const stayedInWrap = subW.instances.has(u1.id) && subW.instances.has(u2.id);

    // P1-10: exportArtifacts({ topName }) syncs .sv and .mica.json
    const exp = window.MICA.exportArtifacts({ topName: 'override_top' });
    const topSynced = exp.ok && exp.sv.includes('module override_top') && exp.micaJson?.wrapMeta?.moduleName === 'override_top';

    // P1-01: blank canvas click clears selection & focus-dim
    selectInstance(u1.id);
    renderAllConnections();
    const dimmedBefore = document.getElementById('conn-svg').classList.contains('focus-dim');
    const wrapRect = canvasWrap.getBoundingClientRect();
    const bx = wrapRect.left + 5, by = wrapRect.top + 5;
    canvasWrap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: bx, clientY: by }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: bx, clientY: by }));
    renderAllConnections();
    const clearedAfterBlank = !selectedId && multiSelected.size === 0 && !selectedWrapper && !document.getElementById('conn-svg').classList.contains('focus-dim');

    return {
      defineKept,
      appOk: app.ok,
      tieKindU,
      umUndefContent,
      dupUmBlocked,
      uniqueWrapIds,
      stayedInWrap,
      topSynced,
      dimmedBefore,
      clearedAfterBlank,
    };
  });

  expect(res.defineKept).toBe(true);
  expect(res.appOk).toBe(true);
  expect(res.tieKindU).toBe(true);
  expect(res.umUndefContent).toBe(true);
  expect(res.dupUmBlocked).toBe(true);
  expect(res.uniqueWrapIds).toBe(true);
  expect(res.stayedInWrap).toBe(true);
  expect(res.topSynced).toBe(true);
  expect(res.dimmedBefore).toBe(true);
  expect(res.clearedAfterBlank).toBe(true);
});

test('v3.5 Round 2 audit fixes (P1-01..P1-04, P2-14)', async ({ page }) => {
  await page.goto('');

  const res = await page.evaluate(() => {
    // P1-01: instantiate tall cards + layout in same MICA.apply -> no vertical overlap
    window.MICA.loadFiles([{
      name: 'r2.sv',
      content: `
interface bus_if;
  logic req;
  logic ack;
  modport master(output req, input ack);
  modport slave(input req, output ack);
endinterface
module tall_a (
  input logic p0, input logic p1, input logic p2, input logic p3,
  input logic p4, input logic p5, input logic p6, input logic p7,
  output logic [31:0] wide_o
); endmodule
module sink_b (input logic [7:0] byte_i); endmodule
module if_m (bus_if.master m0, bus_if.master m1); endmodule
module if_s (bus_if.slave s0, bus_if.slave s1); endmodule
`,
    }]);
    const app1 = window.MICA.apply([
      { op: 'instantiate', module: 'tall_a', name: 'u_t0' },
      { op: 'instantiate', module: 'tall_a', name: 'u_t1' },
      { op: 'instantiate', module: 'sink_b', name: 'u_sink' },
      { op: 'layout' },
    ]);
    const t0 = Object.values(instances).find(i => i.instanceName === 'u_t0');
    const t1 = Object.values(instances).find(i => i.instanceName === 'u_t1');
    const d0 = document.getElementById('inst-' + t0.id);
    const d1 = document.getElementById('inst-' + t1.id);
    const r0 = d0.getBoundingClientRect(), r1 = d1.getBoundingClientRect();
    const noOverlap = !(r0.left < r1.right && r0.right > r1.left && r0.top < r1.bottom && r0.bottom > r1.top);

    // P1-02: group_op create stealing port from 2-port auto group dissolves leftover 1-port auto group
    t0.portGroups = [{ name: 'AUTO_G', origin: 'auto', locked: false, portNames: ['p0', 'p1'] }];
    t0.ungroupedPorts = ['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'wide_o'];
    window.MICA.apply([
      { op: 'group_op', action: 'create', instance: 'u_t0', group: 'USR_G', ports: ['p0', 'p2'] },
    ]);
    const autoDissolved = !t0.portGroups.some(g => g.name === 'AUTO_G') && t0.ungroupedPorts.includes('p1');

    // P1-03 (restored in micasoc2 P1-1): exportWrapperSubtree with outgoing srcSlice keeps full [31:0] width matching SV export
    window.MICA.apply([
      { op: 'connect', src: 'u_t0.wide_o', dst: 'u_sink.byte_i', srcSlice: '[7:0]' },
      { op: 'wrap', name: 'sub_t0', instanceName: 'u_sub_t0', instances: ['u_t0'] },
    ]);
    const w0 = wrappers.find(w => w.instanceName === 'u_sub_t0');
    let capturedJson = null;
    const origZip = fflate.zipSync;
    fflate.zipSync = (files, opts) => {
      const jf = files['sub_t0.mica.json'];
      if (jf) capturedJson = JSON.parse(new TextDecoder().decode(jf));
      return origZip(files, opts);
    };
    try { exportWrapperSubtree(w0.id); } finally { fflate.zipSync = origZip; }
    const widePort = capturedJson?.wrapMeta?.ports?.find(p => p.name.includes('wide_o'));
    const t0Snap = Object.values(capturedJson?.instances || {}).find(i => i.instanceName === 'u_t0');
    const sliceTopOk = widePort?.width === '[31:0]'
      && String(t0Snap?._ties?.wide_o || '').startsWith('top:');

    // P2-14: batchAlign keeps wrapped instances inside wrapper and expands wrapper
    w0.instances.add(t1.id);
    selectedId = t0.id; multiSelected = new Set([t1.id]);
    batchAlign('top');
    const wrapKept = w0.instances.has(t0.id) && w0.instances.has(t1.id);

    // P1-04: Phase C already-wired scalar interface does not block free interface pair
    window.MICA.apply([
      { op: 'instantiate', module: 'if_m', name: 'u_ifm' },
      { op: 'instantiate', module: 'if_s', name: 'u_ifs' },
      { op: 'connect', src: 'u_ifm.m0', dst: 'u_ifs.s0' },
    ]);
    const preview = window.MICA.matchPreview({ instances: ['u_ifm', 'u_ifs'] });
    const allEdges = [...(preview.high || []), ...(preview.medium || [])];
    const wiredFreeIf = preview.ok && allEdges.some(p =>
      (p.src === 'u_ifm.m1' && p.dst === 'u_ifs.s1') || (p.src === 'u_ifs.s1' && p.dst === 'u_ifm.m1')
    );

    return { app1Ok: app1.ok, noOverlap, autoDissolved, sliceTopOk, wrapKept, wiredFreeIf };
  });

  expect(res.app1Ok).toBe(true);
  expect(res.noOverlap).toBe(true);
  expect(res.autoDissolved).toBe(true);
  expect(res.sliceTopOk).toBe(true);
  expect(res.wrapKept).toBe(true);
  expect(res.wiredFreeIf).toBe(true);
});

test('v3.6 Phases 1-4: flattened slots, packed struct, parameterized macro/include, canvas SVG + ortho, reload rebind & extras', async ({ page }) => {
  await page.goto('');

  const res = await page.evaluate(() => {
    // Phase 1: Flattened 4-slot AXI4-Lite crossbar auto-split + slot wiring + _sliceTopTies + new ops
    window.MICA.loadFiles([
      {
        name: 'defs.svh',
        content: '`define BUS_W(n) [(n)-1:0]\n',
      },
      {
        name: 'types_pkg.sv',
        content: `
package types_pkg;
  typedef struct packed {
    logic [31:0] addr;
    logic [31:0] data;
    logic        valid;
  } req_t;
endpackage
`,
      },
      {
        name: 'v36_soc.sv',
        content: `
\`include "defs.svh"
module flat_xbar #(parameter S_COUNT = 4, parameter AW = 32, parameter DW = 32) (
  input  logic clk,
  input  logic [S_COUNT*AW-1:0] s_axil_awaddr,
  input  logic [S_COUNT-1:0]    s_axil_awvalid,
  output logic [S_COUNT-1:0]    s_axil_awready,
  input  logic [S_COUNT*DW-1:0] s_axil_wdata,
  input  logic [S_COUNT-1:0]    s_axil_wvalid,
  output logic [S_COUNT-1:0]    s_axil_wready,
  output logic [S_COUNT*2-1:0]  s_axil_bresp,
  output logic [S_COUNT-1:0]    s_axil_bvalid,
  input  logic [S_COUNT-1:0]    s_axil_bready
); endmodule
module axil_mst (
  input  logic clk,
  output logic \`BUS_W(32) m_axil_awaddr,
  output logic            m_axil_awvalid,
  input  logic            m_axil_awready,
  output logic \`BUS_W(32) m_axil_wdata,
  output logic            m_axil_wvalid,
  input  logic            m_axil_wready,
  input  logic [1:0]      m_axil_bresp,
  input  logic            m_axil_bvalid,
  output logic            m_axil_bready
); endmodule
module struct_src import types_pkg::*; (
  input  logic clk,
  output types_pkg::req_t req_o,
  output logic [7:0] tx_data
); endmodule
module byte_sink (
  input logic [7:0] rx_data
); endmodule
`,
      },
    ]);

    const app = window.MICA.apply([
      { op: 'set_top_config', topName: 'v36_top' },
      { op: 'instantiate', module: 'flat_xbar', name: 'u_xbar' },
      { op: 'instantiate', module: 'axil_mst', name: 'u_m0' },
      { op: 'instantiate', module: 'axil_mst', name: 'u_m1' },
      { op: 'instantiate', module: 'struct_src', name: 'u_ssrc' },
      { op: 'instantiate', module: 'byte_sink', name: 'u_bsink' },
      { op: 'connect', src: 'u_ssrc.tx_data', dst: 'u_bsink.rx_data' },
      { op: 'auto_connect', instances: ['u_m0', 'u_xbar'], minScore: 80 },
      { op: 'auto_connect', instances: ['u_m1', 'u_xbar'], minScore: 80 },
      { op: 'expand_struct', target: 'u_ssrc.req_o', name: 'unpack_req' },
      { op: 'tie_ports', instances: ['u_xbar', 'u_m0', 'u_m1', 'u_ssrc'], pattern: '^clk$', value: 'top' },
      { op: 'layout' },
    ]);

    const xbar = Object.values(instances).find(i => i.instanceName === 'u_xbar');
    const slotGroups = xbar.portGroups.filter(g => g.slotMeta);
    const slot0Conns = connections.filter(c => c.dstInst === xbar.id && c.dstSlice === '[31:0]').length;
    const slot1Conns = connections.filter(c => c.dstInst === xbar.id && c.dstSlice === '[63:32]').length;

    // Phase 2: macro expansion + struct totalBits + unpack User Module
    const m0 = Object.values(instances).find(i => i.instanceName === 'u_m0');
    const macroExpanded = portWidthBits(m0.getPort('m_axil_awaddr'), m0.getEvalParams()) === 32;
    const ssrc = Object.values(instances).find(i => i.instanceName === 'u_ssrc');
    const structBits = portWidthBits(ssrc.getPort('req_o'), ssrc.getEvalParams());
    const unpackInst = Object.values(instances).find(i => i.moduleName === 'unpack_req');
    const unpackHasAssign = !!unpackInst && (unpackInst._userContent || '').includes('assign addr = s_in.addr;');

    // Phase 3: canvas-space SVG + cached _portOffsets + orthogonal rounded path
    const svgInCanvas = document.getElementById('conn-svg')?.parentElement?.id === 'canvas-container';
    const selSvgInOverlay = document.getElementById('selected-conn-svg')?.parentElement?.id === 'selected-overlay';
    const hasOffsetCache = !!ssrc._portOffsets && !!ssrc._portOffsets.ports?.tx_data;
    confWireStyle = 'orthogonal';
    renderAllConnections();
    const orthoPaths = [...document.querySelectorAll('#conn-svg path[data-cid], #selected-conn-svg path[data-cid]')].map(p => p.getAttribute('d') || '');
    const hasOrthoQ = orthoPaths.some(d => d.includes(' Q'));
    confWireStyle = 'bezier';

    // Phase 4: Reload autoRebind preserves connection on tx_data -> tx_dat
    const reloadRes = window.MICA.loadFiles([{
      name: 'v36_soc.sv',
      content: `
\`include "defs.svh"
module flat_xbar #(parameter S_COUNT = 4, parameter AW = 32, parameter DW = 32) (
  input  logic clk,
  input  logic [S_COUNT*AW-1:0] s_axil_awaddr,
  input  logic [S_COUNT-1:0]    s_axil_awvalid,
  output logic [S_COUNT-1:0]    s_axil_awready,
  input  logic [S_COUNT*DW-1:0] s_axil_wdata,
  input  logic [S_COUNT-1:0]    s_axil_wvalid,
  output logic [S_COUNT-1:0]    s_axil_wready,
  output logic [S_COUNT*2-1:0]  s_axil_bresp,
  output logic [S_COUNT-1:0]    s_axil_bvalid,
  input  logic [S_COUNT-1:0]    s_axil_bready
); endmodule
module axil_mst (
  input  logic clk,
  output logic \`BUS_W(32) m_axil_awaddr,
  output logic            m_axil_awvalid,
  input  logic            m_axil_awready,
  output logic \`BUS_W(32) m_axil_wdata,
  output logic            m_axil_wvalid,
  input  logic            m_axil_wready,
  input  logic [1:0]      m_axil_bresp,
  input  logic            m_axil_bvalid,
  output logic            m_axil_bready
); endmodule
module struct_src import types_pkg::*; (
  input  logic clk,
  output types_pkg::req_t req_o,
  output logic [7:0] tx_dat
); endmodule
module byte_sink (
  input logic [7:0] rx_data
); endmodule
`,
    }], { autoRebind: true });
    const rebindPreserved = connections.some(c => c.srcInst === ssrc.id && c.srcPort === 'tx_dat');

    // Phase 4: Extra export artifacts (.f, connectivity MD/CSV, manifest)
    const exp = window.MICA.exportArtifacts({ format: 'sv', topName: 'v36_top', extras: ['filelist', 'connectivity', 'manifest'] });
    const extrasOk = !!(exp.ok && exp.filelist?.includes('v36_top.sv') && exp.connectivityMd?.includes('Top-Level Ports') && exp.manifest?.schemaVersion === '1.0');

    // Phase 1B: workspace reset
    const wsReset = window.MICA.workspace({ action: 'reset', clearFiles: false });
    const resetOk = wsReset.ok && Object.keys(instances).length === 0;

    return {
      appOk: app.ok,
      slotCount: slotGroups.length,
      slot0Conns,
      slot1Conns,
      macroExpanded,
      structBits,
      unpackHasAssign,
      svgInCanvas,
      selSvgInOverlay,
      hasOffsetCache,
      hasOrthoQ,
      rebindPreserved,
      extrasOk,
      resetOk,
    };
  });

  expect(res.appOk).toBe(true);
  expect(res.slotCount).toBe(4);
  expect(res.slot0Conns).toBeGreaterThanOrEqual(2);
  expect(res.slot1Conns).toBeGreaterThanOrEqual(2);
  expect(res.macroExpanded).toBe(true);
  expect(res.structBits).toBe(65);
  expect(res.unpackHasAssign).toBe(true);
  expect(res.svgInCanvas).toBe(true);
  expect(res.selSvgInOverlay).toBe(true);
  expect(res.hasOffsetCache).toBe(true);
  expect(res.hasOrthoQ).toBe(true);
  expect(res.rebindPreserved).toBe(true);
  expect(res.extrasOk).toBe(true);
  expect(res.resetOk).toBe(true);
});

test('v3.7.1 second-pass P1-2: collapsed clockGroups sub-group wire rendering and _portFilter hides stub', async ({ page }) => {
  if (page.viewportSize().width < 768) test.skip();
  await page.goto('');
  const res = await page.evaluate(() => {
    window.MICA.loadFiles([
      {
        name: 'big_clk.sv',
        content: `
          module crg_m (output logic pcie_ref_clk, output logic ddr_ref_clk); endmodule
          module big_clk_ip (
            input logic pcie_ref_clk, input logic pcie_aux_clk, input logic pcie_pipe_clk, input logic pcie_cfg_clk,
            input logic ddr_ref_clk,  input logic ddr_phy_clk,  input logic ddr_cfg_clk,  input logic ddr_ctl_clk,
            input logic [7:0] dat_i
          ); endmodule
        `,
      },
    ]);
    window.MICA.apply([
      { op: 'instantiate', module: 'crg_m', name: 'u_crg' },
      { op: 'instantiate', module: 'big_clk_ip', name: 'u_ip' },
      { op: 'group_op', targetKind: 'clk', instance: 'u_ip', action: 'create', group: 'PCIE_CLKS', ports: ['pcie_ref_clk', 'pcie_aux_clk'] },
      { op: 'connect', src: 'u_crg.pcie_ref_clk', dst: 'u_ip.pcie_ref_clk' },
    ]);
    const ipInst = Object.values(instances).find(i => i.instanceName === 'u_ip');
    ipInst._clkCollapsed = false;
    // Collapse the clock sub-group containing pcie_ref_clk
    const cg = (ipInst.clockGroups || []).find(g => g.portNames.includes('pcie_ref_clk'));
    if (cg) cg._collapsed = true;
    confClkRstStyle = 'normal';
    renderAllInstances();
    renderAllConnections();
    const hasClkGroupCache = !!(cg && ipInst._portOffsets?.clkGroups?.[cg.name]);
    const wiresWhenSubCollapsed = document.querySelectorAll('#conn-svg path[data-cid]').length;

    // Now switch to stub mode and apply _portFilter that hides pcie_ref_clk
    confClkRstStyle = 'stub';
    ipInst._portFilter = 'dat_i';
    renderAllInstances();
    renderAllConnections();
    const dstStubsOnFilteredIp = [...document.querySelectorAll('#conn-svg .net-stub-group')].filter(g => {
      const ln = g.querySelector('line');
      if (!ln) return false;
      const x1 = parseFloat(ln.getAttribute('x1'));
      return Math.abs(x1 - (ipInst.x + 4)) < 12;
    }).length;

    // P1-1 (micap.md): Collapse top Clock section + enable Wired-Only -> Clock header & wire must remain visible
    ipInst._portFilter = '';
    ipInst._clkCollapsed = true;
    ipInst._wiredOnly = true;
    confClkRstStyle = 'normal';
    renderAllInstances();
    renderAllConnections();
    const clkSecHdrWhenWired = !!document.querySelector(`#inst-${ipInst.id} .group-header[data-section="clk"]`);
    const wiresWhenClkCollapsedWired = document.querySelectorAll('#conn-svg path[data-cid]').length;

    return { hasCg: !!cg, hasClkGroupCache, wiresWhenSubCollapsed, dstStubsOnFilteredIp, clkSecHdrWhenWired, wiresWhenClkCollapsedWired };
  });

  expect(res.hasCg).toBe(true);
  expect(res.hasClkGroupCache).toBe(true);
  expect(res.wiresWhenSubCollapsed).toBe(1);
  expect(res.dstStubsOnFilteredIp).toBe(0);
  expect(res.clkSecHdrWhenWired).toBe(true);
  expect(res.wiresWhenClkCollapsedWired).toBe(1);
});

test('v3.7.2 Phase 3 UI/UX: resizable/collapsible sidebars, zoom %, Errors(N) badge, ctx-menu clamp, minimap drag', async ({ page }) => {
  await page.goto('file://' + path.resolve(__dirname, '../dist/MICA.html'));

  // 1. Sidebar collapse & width persistence
  await page.locator('#btn-collapse-left').click();
  expect(await page.locator('#left-panel').evaluate(el => el.classList.contains('collapsed'))).toBe(true);
  await page.locator('#left-resizer').dblclick();
  expect(await page.locator('#left-panel').evaluate(el => el.classList.contains('collapsed'))).toBe(false);

  // 2. Zoom % label & resetZoom100
  await page.locator('#btn-zoom-in').click();
  const zTxt = await page.locator('#btn-zoom-pct').textContent();
  expect(zTxt).not.toBe('100%');
  await page.locator('#btn-zoom-pct').click();
  expect(await page.locator('#btn-zoom-pct').textContent()).toBe('100%');

  // 3. Errors(N) badge & context menu viewport clamping & minimap drag
  const uiRes = await page.evaluate(() => {
    parser.parseFile('p3.sv', 'module m3(input logic [7:0] a, output logic [3:0] b); endmodule');
    const md = parser.getModule('p3.sv::m3');
    const i1 = new Instance(md, 100, 100); i1.instanceName = 'u_1';
    const i2 = new Instance(md, 400, 100); i2.instanceName = 'u_1'; // duplicate name -> blocking error
    instances[i1.id] = i1; instances[i2.id] = i2;
    renderAllInstances();
    scanErrors();
    const errTabText = document.querySelector('#bottom-tabs .btab[data-tab="errors"]')?.textContent || '';

    const menu = showContextMenu(window.innerWidth - 5, window.innerHeight - 5, [{ label: 'Test', action: () => {} }]);
    const mr = menu.getBoundingClientRect();
    const clamped = mr.right <= window.innerWidth && mr.bottom <= window.innerHeight && mr.left >= 0 && mr.top >= 0;
    menu.remove();
    return { errTabText, clamped };
  });

  expect(uiRes.errTabText).toMatch(/Errors \(\d+\)/);
  expect(uiRes.clamped).toBe(true);
});

test('v3.7.2-rc2 UI/UX: sidebar click-expand, props-header-title, Tie filter >60, Escape guards, auto-connect cat-cb', async ({ page }) => {
  await page.goto('file://' + path.resolve(__dirname, '../dist/MICA.html'));

  // 1. Sidebar collapse + click resizer to expand
  await page.locator('#btn-collapse-left').click();
  expect(await page.locator('#left-panel').evaluate(el => el.classList.contains('collapsed'))).toBe(true);
  await page.locator('#left-resizer').click();
  expect(await page.locator('#left-panel').evaluate(el => el.classList.contains('collapsed'))).toBe(false);

  // 2. #props-header-title preserves #btn-collapse-right + Tie filter hits port #75 (>60)
  await page.evaluate(() => {
    const ports = Array.from({ length: 85 }, (_, i) => `input logic sig_${i}`).join(', ');
    parser.parseFile('many.sv', `module many(${ports}); endmodule`);
    const md = parser.getModule('many.sv::many');
    const inst = new Instance(md, 120, 120);
    instances[inst.id] = inst;
    renderAllInstances();
    selectInstance(inst.id);
    inst._tieInCollapsed = false;
    inst._tieRegex = 'sig_75';
    inst._tieRegexOpen = true;
    updateProps();
  });
  expect(await page.locator('#btn-collapse-right').count()).toBe(1);
  expect(await page.locator('#props-body .tie-row[data-signal="sig_75"]').count()).toBe(1);

  // 3. Escape closes .ctx-menu first & does not clear waypoints while typing
  const escRes = await page.evaluate(() => {
    const inp = document.getElementById('tie-regex');
    inp.focus();
    placeWaypoint(Object.keys(instances)[0], 'sig_0', 300, 300, null);
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const wpAfterInputEsc = waypoints.length;
    showContextMenu(100, 100, [{ label: 'Demo', action: () => {} }]);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const menuAfterEsc = document.querySelectorAll('.ctx-menu').length;
    return { wpAfterInputEsc, menuAfterEsc };
  });
  expect(escRes.wpAfterInputEsc).toBe(1);
  expect(escRes.menuAfterEsc).toBe(0);

  // 4. auto-connect category checkbox uncheck updates Confirm (N)
  await page.evaluate(() => {
    showAutoConnectConfirmModal([
      { srcInstId: 'i1', srcInstName: 'u_a', srcPort: 'clk', dstInstId: 'i2', dstInstName: 'u_b', dstPort: 'clk', score: 95, category: 'clkrst', reasons: ['clk'], warnings: [] },
      { srcInstId: 'i1', srcInstName: 'u_a', srcPort: 'data', dstInstId: 'i2', dstInstName: 'u_b', dstPort: 'data', score: 85, category: 'ungrouped', reasons: ['name'], warnings: [] },
    ]);
  });
  expect(await page.locator('#ac-confirm-btn').textContent()).toBe('Confirm (2)');
  await page.locator('.ac-cat-cb[data-cat="clkrst"]').uncheck();
  expect(await page.locator('#ac-confirm-btn').textContent()).toBe('Confirm (1)');
});

test('v3.7.2 compact toolbar, workspace reload, sidebar expansion and read-only search', async ({page}) => {
  await page.goto('');
  await page.setViewportSize({width:360,height:720});
  await page.evaluate(() => { _isDirty=true; updateUndoButtons(); });
  await expect(page.locator('#dirty-dot')).toBeVisible();
  await page.evaluate(() => loadWorkspaceFromObject(_buildWorkspacePayload()));
  await expect(page.locator('#dirty-dot')).toHaveCSS('display','none');
  await page.locator('#btn-collapse-left').click();
  await expect(page.locator('#left-panel')).toBeHidden();
  await page.locator('#left-resizer').dblclick({position:{x:4,y:80}});
  await expect(page.locator('#left-panel')).toBeVisible();
  await page.evaluate(() => _viewStack.push({}));
  await page.locator('#module-search').dispatchEvent('keydown',{key:'Escape',bubbles:true});
  expect(await page.evaluate(() => isReadOnlyView())).toBe(true);
});

test('Sidebar grips resize independently of their collapse buttons and keep the chosen widths', async ({page}) => {
  await page.setViewportSize({width:1280,height:760});
  await page.goto('');
  for(const side of ['left','right']){
    const bar=page.locator('#'+side+'-resizer');
    const panel=page.locator('#'+side+'-panel');
    const button=bar.getByRole('button');
    const initial=(await panel.boundingBox()).width;
    const grip=await bar.locator('.sidebar-grip').boundingBox();
    const x=grip.x+grip.width/2,y=grip.y+grip.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+(side==='left'?36:-36),y,{steps:4});
    await page.mouse.up();
    await expect(panel).toHaveCSS('width',(initial+36)+'px');
    await button.click();
    await expect(panel).toBeHidden();
    await expect(button).toHaveAccessibleName('Expand '+side+' sidebar');
    await page.reload();
    await expect(button).toHaveAttribute('aria-expanded','false');
    await button.press('Enter');
    await expect(panel).toHaveCSS('width',(initial+36)+'px');
    await expect(button).toHaveAccessibleName('Collapse '+side+' sidebar');
    await bar.locator('.sidebar-grip').dblclick();
    await expect(panel).toBeHidden();
    await button.click();
    await expect(panel).toBeVisible();
  }
});

test('Compact sidebars leave canvas space and the zoom group survives toolbar resizing',async({page,isMobile})=>{
  await page.setViewportSize({width:360,height:720});
  await page.goto('');
  const left=page.locator('#btn-collapse-left'),right=page.locator('#btn-collapse-right');
  await expect(left).toHaveAttribute('aria-expanded','true');
  await expect(right).toHaveAttribute('aria-expanded','false');
  if(isMobile)await right.tap();
  else await right.click();
  await expect(left).toHaveAttribute('aria-expanded','false');
  await expect(right).toHaveAttribute('aria-expanded','true');
  expect((await page.locator('#canvas-wrap').boundingBox()).width).toBeGreaterThan(80);
  const group=page.locator('#zoom-controls');
  await expect(group).toBeInViewport({ratio:1});
  const before=await group.boundingBox();
  await page.locator('#btn-zoom-out').click();
  await expect(page.locator('#btn-zoom-pct')).toHaveText('83%');
  await expect(group).toHaveCSS('width',before.width+'px');
  await page.setViewportSize({width:1920,height:900});
  await expect(left).toHaveAttribute('aria-expanded','true');
  await expect(right).toHaveAttribute('aria-expanded','true');
  await page.setViewportSize({width:360,height:720});
  await expect(left).toHaveAttribute('aria-expanded','false');
  await expect(right).toHaveAttribute('aria-expanded','true');
  await expect(group.locator('svg')).toHaveCount(3);
  await page.locator('#btn-zoom-pct').click();
  await expect(page.locator('#btn-zoom-pct')).toHaveText('100%');
});

test('v3.7.2 Safe High respects hidden categories', async ({page}) => {
  await page.goto('');
  await page.evaluate(() => showAutoConnectConfirmModal(['protocol','ungrouped'].map(category=>({
    srcInstName:'a',dstInstName:'b',srcPort:'tx',dstPort:'rx',score:99,category
  }))));
  await page.locator('.ac-cat-cb[data-cat="protocol"]').uncheck();
  await page.getByRole('button',{name:'Safe High'}).click();
  await expect(page.locator('.ac-cand-cb[data-cat="protocol"]')).not.toBeChecked();
  await expect(page.locator('#ac-confirm-btn')).toHaveText('Confirm (1)');
});

test('v3.7.2 audit: queued autosaves cannot replace parent drafts or revive a saved draft',async({page})=>{
  await page.clock.install();
  await page.goto('');
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.evaluate(()=>{
    const result=window.MICA.apply([
      {op:'create_user_module',name:'bridge',instanceName:'u_bridge',ports:[{name:'y',direction:'output'}]},
      {op:'set_top_config',topName:'parent_design'}
    ]);
    if(!result.ok)throw new Error(result.error);
    const child=_buildWorkspacePayload(true);
    child.configuration.topName='child_design';
    const inst=Object.values(instances)[0];
    parser.modules[inst.moduleKey].wrapData=child;
    enterWrapDrillDown(inst.id);
  });
  await page.clock.fastForward(2500);
  expect(await page.evaluate(()=>[isReadOnlyView(),confTopName,JSON.parse(localStorage.getItem(_AUTOSAVE_KEY)).configuration.topName]))
    .toEqual([true,'child_design','parent_design']);
  await page.locator('#load-state-input').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{')});
  await expect(page.getByText(/Failed:.*JSON|Failed:.*property name/).first()).toBeVisible();
  expect(await page.evaluate(()=>isReadOnlyView())).toBe(true);
  await page.evaluate(()=>{
    exitWrapDrillDown();
    window.MICA.apply([{op:'rename_instance',name:'u_bridge',newName:'u_renamed'}]);
    document.getElementById('btn-save-state').click();
  });
  await page.clock.fastForward(2500);
  expect(await page.evaluate(()=>[confTopName,_isDirty,localStorage.getItem(_AUTOSAVE_KEY)])).toEqual(['parent_design',false,null]);
  expect(errors).toEqual([]);
});

test('MICA30: preview preserves live cards and view, module rename keeps custom names',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(()=>{
    window.MICA.loadFiles([{name:'rtl.sv',content:'module rtl(input a); endmodule'}]);
    const r=window.MICA.apply([
      {op:'create_user_module',name:'bridge',instanceName:'custom',params:{W:8},ports:[{name:'y',direction:'output'}]},
      {op:'instantiate',module:'bridge',name:'peer'}
    ]);
    if(!r.ok)throw new Error(r.error);
    const a=Object.values(instances)[0];
    selectedId=a.id;
    updateProps();
    const params=document.querySelector('.param-row input')?.value;
    const dom=document.querySelector('.instance');
    const watch=new MutationObserver(()=>{});
    watch.observe(document.body,{subtree:true,attributes:true,childList:true,characterData:true});
    const state=()=>[zoom,panX,panY,undoStack.length,selectedId,confDefines].join('|');
    const before=state();
    const trial=window.MICA.apply([{op:'layout'},{op:'delete_instance',name:'peer'},{op:'set_top_config',defines:'TRY=1'}],{dryRun:true});
    const mutations=watch.takeRecords().map(m=>m.target.id||m.target.nodeName);
    watch.disconnect();
    const unchanged=before===state()&&dom?.isConnected&&instances[a.id]===a;
    document.getElementById('prop-mod-type').value='new_bridge';
    renameUserModule();
    return {params,mutations,unchanged,ok:trial.ok,renamed:!!parser.modules['__user__::new_bridge']&&!parser.modules['__user__::bridge'],
      names:Object.values(instances).map(i=>i.instanceName),top:_parseTopParamsText('A$1=4\nA$1=8')};
  });
  expect(result).toEqual({params:'8',mutations:[],unchanged:true,ok:true,renamed:true,names:['custom','peer'],top:[{name:'A$1',default:'8'}]});
});

test('MICA30: wrapper parameter edits and drill-down return keep the parent editable',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(()=>{
    const init=window.MICA.apply([
      {op:'create_user_module',name:'leaf',instanceName:'u_leaf',ports:[{name:'d',direction:'input'}]},
      {op:'wrap',name:'container_m',instances:['u_leaf']}
    ]);
    if(!init.ok)throw new Error(init.error);
    const w=wrappers[0],i=Object.values(instances)[0];
    _addWrapperParam(w.id);
    _addWrapperParam(w.id);
    _delWrapperParam(w.id,0);
    _addWrapperParam(w.id);
    _editWrapperParam(w.id,1,'name','PARAM_2');
    _editWrapperParam(w.id,1,'name','1invalid');
    const child=_buildWorkspacePayload(true);
    parser.modules[i.moduleKey].wrapData=child;
    enterWrapDrillDown(i.id);
    const entered=isReadOnlyView();
    exitWrapDrillDown();
    return {entered,editable:!isReadOnlyView(),names:wrappers[0].params.map(p=>p.name)};
  });
  expect(result).toEqual({entered:true,editable:true,names:['PARAM_2','PARAM_3']});
});

test('DDD: previewing protocol, interface, struct and wrap operations preserves DOM and waypoints',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(()=>{
    window.MICA.loadFiles([{name:'demo.sv',content:`
      package types; typedef struct packed { logic [7:0] x; } pkt_t; endpackage
      interface link_if; logic req; modport master(output req); modport slave(input req); endinterface
      module leaf(link_if.master bus, output types::pkt_t packet); endmodule
      module box(input x); endmodule`}]);
    const setup=window.MICA.apply([{op:'instantiate',module:'leaf',name:'u_leaf'},{op:'instantiate',module:'box',name:'u_box'}]);
    if(!setup.ok)throw Error(setup.error);
    const box=Object.values(instances).find(i=>i.instanceName==='u_box');
    parser.modules[box.moduleKey].wrapData={instances:{i:{id:'i',moduleKey:'demo.sv::leaf',instanceName:'child',x:0,y:0}}};
    const wp={srcInstId:box.id};
    waypoints.push(wp);
    const watch=new MutationObserver(()=>{});
    watch.observe(document.body,{subtree:true,attributes:true,childList:true,characterData:true});
    const failures=[];
    for(const op of [
      {op:'add_custom_protocol',definition:'[MyProto]\nsignals = mp_req mp_ack\nmaster = mp_req\nslave = mp_ack\nminMatch = 0.5\n'},
      {op:'expand_interface',target:'u_leaf.bus'},
      {op:'expand_struct',target:'u_leaf.packet'},
      {op:'unpack_wrap',name:'u_box'}
    ]){
      const res=window.MICA.apply([op],{dryRun:true});
      if(!res.ok)failures.push(res.error);
      if(watch.takeRecords().length)failures.push(op.op+' changed DOM');
      if(!waypoints.includes(wp))failures.push('lost waypoint');
    }
    watch.disconnect();
    waypoints.splice(waypoints.indexOf(wp),1);
    return failures;
  });
  expect(result).toEqual([]);
});

test('DDD: exported subtree zip retains macro headers and the full mixed-slice boundary',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(()=>{
    window.MICA.loadFiles([
      {name:'word.vh',content:'`define BITS 8'},
      {name:'drv.sv',content:'module drv(output logic [31:0] data); endmodule'},
      {name:'rcv.sv',content:'module rcv(input logic [`BITS-1:0] lo, input logic [`BITS-1:0] hi); endmodule'}
    ]);
    const r=window.MICA.apply([
      {op:'instantiate',module:'drv',name:'u_drv'},
      {op:'instantiate',module:'rcv',name:'u_rcv'},
      {op:'connect',src:'u_drv.data',dst:'u_rcv.lo',srcSlice:'[7:0]'},
      {op:'connect',src:'u_drv.data',dst:'u_rcv.hi',srcSlice:'[15:8]'},
      {op:'wrap',name:'bus_wrap',instances:['u_rcv']}
    ]);
    if(!r.ok)throw Error(r.error);
    let zip;
    const orig=fflate.zipSync;
    fflate.zipSync=(files,opts)=>zip=orig(files,opts);
    try{exportWrapperSubtree(wrappers[0].id);}finally{fflate.zipSync=orig;}
    const files=fflate.unzipSync(zip);
    const meta=JSON.parse(new TextDecoder().decode(files['bus_wrap.mica.json']));
    return {sources:Object.keys(meta.sourceFiles).sort(),width:meta.wrapMeta.ports[0].width,sv:new TextDecoder().decode(files['bus_wrap.sv'])};
  });
  expect(result.sources).toEqual(['rcv.sv','word.vh']);
  expect(result.width).toBe('[31:0]');
  expect(result.sv).toMatch(/input\s+(?:logic\s+)?\[31:0\]/);
});

test('MICA305: failed batches and previews cannot persist configuration',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(()=>{
    const before=localStorage.getItem('mica_conf');
    const config={op:'set_top_config',topName:'updated_top'};
    const fail=window.MICA.apply([config,{op:'delete_instance',name:'missing'}]);
    const unchanged=!fail.ok&&localStorage.getItem('mica_conf')===before;
    const preview=window.MICA.apply([config],{dryRun:true});
    const preserved=preview.ok&&localStorage.getItem('mica_conf')===before;
    const commit=window.MICA.apply([config]);
    return [unchanged,preserved,commit.ok,JSON.parse(localStorage.getItem('mica_conf')).topName];
  });
  expect(result).toEqual([true,true,true,'updated_top']);
});

test('MICA306: sliced reset stubs stack at the destination and use the custom labels', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    window.MICA.loadFiles([{name:'rst.sv',content:
      'module crg(output [1:0] rst_o);endmodule module ip(input [1:0] rst_i);endmodule'}]);
    window.MICA.apply([
      {op:'instantiate',module:'crg',name:'s'},
      {op:'instantiate',module:'ip',name:'d'},
      ...[0,1].map(i=>({op:'connect',src:'s.rst_o',dst:'d.rst_i',srcSlice:'['+i+']',dstSlice:'['+i+']',netName:'reset_'+i})),
    ]);
    confClkRstStyle='stub';
    renderAllInstances();
    renderAllConnections();
    return [...document.querySelectorAll('.net-stub-group')].filter(g=>{
      const line=g.querySelector('line');
      return Number(line.getAttribute('x2'))<Number(line.getAttribute('x1'));
    }).map(g=>({y:g.querySelector('rect').getAttribute('y'),label:g.querySelector('text').textContent}));
  });
  expect(result).toHaveLength(2);
  expect(result[0].y).not.toEqual(result[1].y);
  expect(result.map(row=>row.label.split(' ').pop()).sort()).toEqual(['reset_0','reset_1']);
});

test('MICA40: a dirty parent workspace requests confirmation while drilling down',async({page})=>{
  await page.goto('');
  const flags=await page.evaluate(()=>{
    const check=()=>{
      const ev=new Event('beforeunload',{cancelable:true});
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    _isDirty=false;
    const initial=check();
    _viewStack.push({isDirty:true});
    const nested=check();
    _viewStack.pop();
    _isDirty=true;
    const direct=check();
    _isDirty=false;
    return [initial,nested,direct];
  });
  expect(flags).toEqual([false,true,true]);
});

test('MICAF: net errors select the connection and unsupported structs have no expansion action',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(()=>{
    window.MICA.loadFiles([{name:'fields.sv',content:`
      typedef struct packed {enum { A,B } mode; logic flag;} bad_t;
      typedef struct packed {logic a; logic b;} good_t;
      module src(output y);endmodule
      module dst(input d,input bad_t bad,input good_t good);endmodule`}]);
    window.MICA.apply([{op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'dst',name:'u'},
      {op:'connect',src:'s.y',dst:'u.d'}]);
    const dst=instances[connections[0].dstInst];
    selectedId=dst.id;
    renderAllInstances();updateProps();
    const actions=[...document.querySelectorAll('#props-body button[title^="Expand packed struct"]')].map(b=>b.title);
    const slot=document.querySelector('.port-dot[data-port="bad"]').closest('.port-slot');
    slot.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    const badAction=!!document.querySelector('[data-action="expandstruct"]');
    connections[0].netName='not-valid';
    scanErrors();
    document.querySelector('#errgrp_topname [title="Click to focus"]').click();
    return {actions,badAction,selected:selectedConnId===connections[0].id};
  });
  expect(result.selected).toBe(true);
  expect(result.badAction).toBe(false);
  expect(result.actions).toHaveLength(1);
  expect(result.actions[0]).toContain('good_t');
});

test('MICAF: changing or leaving wrapper parameter scope updates width errors immediately',async({page})=>{
  await page.goto('');
  const states=await page.evaluate(()=>{
    window.MICA.loadFiles([{name:'data.sv',content:
      'module src(output [7:0] y);endmodule module sink #(parameter W=4)(input [W-1:0] d);endmodule'}]);
    window.MICA.apply([{op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'sink',name:'u',params:{W:'W'}},
      {op:'instantiate',module:'sink',name:'v'},{op:'connect',src:'s.y',dst:'u.d'},
      {op:'wrap',name:'inner_w',instances:['u']},{op:'wrap',name:'outer_w',instances:['u','v'],params:{W:8}}]);
    const [inner,outer]=wrappers;
    const wrongWidth=()=>window._scanErrorList.some(e=>e.type==='width');
    scanErrors();
    const result=[wrongWidth()];
    _editWrapperParam(outer.id,0,'default','4');result.push(wrongWidth());
    _editWrapperParam(outer.id,0,'default','8');result.push(wrongWidth());
    _delWrapperParam(outer.id,0);result.push(wrongWidth());
    outer.params=[{name:'W',default:'8'}];
    _refreshWrapperScope(outer.instances);result.push(wrongWidth());
    inner.x=outer.x+outer.w+50;
    dragInfo={type:'wrapper',wrapper:inner};
    document.dispatchEvent(new MouseEvent('mouseup'));
    result.push(wrongWidth());
    return result;
  });
  expect(states).toEqual([false,true,false,true,false,true]);
});

test('configuration saves keep unchanged groups and undo macros with no RTL', async ({ page }) => {
  await page.goto('');
  const saveDefines = async value => {
    await page.locator('#btn-conf').click();
    await page.locator('#conf-defines').fill(value);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
  };
  await page.locator('#btn-conf').click();
  await page.locator('#conf-layout-dir').selectOption('tb');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => confLayoutDir)).toBe('tb');
  await page.evaluate(() => undo());
  expect(await page.evaluate(() => confLayoutDir)).toBe('lr');
  await saveDefines('EMPTY=1');
  await page.evaluate(() => undo());
  expect(await page.evaluate(() => confDefines)).toBe('');
  await page.evaluate(() => {
    window.MICA.loadFiles([{ name: 'dut.sv', content: 'module dut(input a,b);endmodule' }]);
    window.MICA.apply([{ op: 'instantiate', module: 'dut', name: 'u' }]);
    Object.assign(Object.values(instances)[0], {
      portGroups: [{ name: 'KEEP', portNames: ['a', 'b'] }], ungroupedPorts: [],
    });
  });
  await saveDefines('UNRELATED=1');
  expect(await page.evaluate(() => Object.values(instances)[0].portGroups[0]?.name)).toBe('KEEP');
});

test('group controls preserve virtual slots and return both ports after dissolution', async ({ page }) => {
  await page.goto('');
  const result = await page.evaluate(() => {
    window.MICA.loadFiles([{ name: 'm.sv', content: 'module m(input [7:0] a,b,input spare);endmodule' }]);
    window.MICA.apply([{ op: 'instantiate', module: 'm', name: 'u' },
      { op: 'group_op', instance: 'u', action: 'create', group: 'BUS', ports: ['a', 'b'] },
      { op: 'group_op', instance: 'u', action: 'split_slots', group: 'BUS', slotCount: 2 }]);
    selectedId = Object.keys(instances)[0];
    const inst = instances[selectedId];
    const slot = inst.portGroups[0].name;
    const history = undoStack.length;
    rmFromGrp(slot, 'a');
    addToGrp(slot, 'spare');
    renamePortGroupUI(inst.id, slot, 'changed');
    delGrp(slot);
    const intact = history === undoStack.length && inst.portGroups.length === 2 &&
      inst.portGroups.every(g => g.slotMeta && g.portNames.join() === 'a,b');
    inst.portGroups = [{ name: 'AUTO', portNames: ['a', 'b'] }];
    rmFromGrp('AUTO', 'a');
    multiSelected = new Set([selectedId]);
    selectedId = null;
    document.getElementById('btn-duplicate').click();
    return { intact, ungrouped: inst.ungroupedPorts.sort(), count: Object.keys(instances).length };
  });
  expect(result).toEqual({ intact: true, ungrouped: ['a', 'b', 'spare'], count: 2 });
});

test('Review: file picker refreshes dependencies and a failed import keeps redo', async ({page}) => {
  await page.goto('');
  const pick = (...files) => page.locator('#file-input').setInputFiles(files.map(([name,content]) =>
    ({name,mimeType:'text/plain',buffer:Buffer.from(content)})));
  await pick(['defs.vh','`define WIDTH 8'],['io.sv','`include "defs.vh"\nmodule io(input [`WIDTH-1:0] d);endmodule']);
  await expect(page.locator('#module-tree')).toContainText('io');
  await page.evaluate(()=>window.MICA.apply([{op:'instantiate',module:'io',name:'u'}]));
  const bits=()=>page.evaluate(()=>Object.values(instances)[0].getPort('d')._meta.bits);
  expect(await bits()).toBe(8);
  await pick(['defs.vh','`define WIDTH 32']);
  await expect.poll(bits).toBe(32);
  await page.evaluate(()=>undo());
  expect(await bits()).toBe(8);
  await pick(['bad.json','{']);
  await expect(page.getByText('No files imported',{exact:true})).toBeVisible();
  await page.evaluate(()=>redo());
  expect(await bits()).toBe(32);
});

test('Review: CSV and TSV round trip, including the downstream connectivity report',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(()=>{
    MICA.loadFiles([{name:'io.sv',content:'module io(input d,output y);endmodule'}]);
    MICA.apply([{op:'instantiate',module:'io',name:'inst_2'},{op:'instantiate',module:'io',name:'sink'},
      {op:'connect',src:'inst_2.y',dst:'sink.d',invert:true,netName:'feedback'}]);
    const report=MICA.exportArtifacts({extras:['connectivity']}).connectivityCsv;
    const ports=connections[0];
    ports.srcSlice='[F(1,2)]';
    const quoted=exportNetlistCsv();
    ports.srcSlice=null;
    const tsv=exportNetlistCsv('\t');
    const parsed=parseNetlistCsv(quoted).valid[0];
    const error=parseNetlistCsv('# comment\n\ninst_2,y,,sink,d,,maybe,bad').invalid[0];
    connections=[];
    const imported=applyNetlistCsv(report);
    const dupe=applyNetlistCsv(tsv);
    return {slice:parsed?.srcSlice,line:error?.lineNo,imported,dupe,net:connections[0]?.netName,
      source:instances[connections[0]?.srcInst]?.instanceName,inverted:connections[0]?.invert};
  });
  expect(result).toEqual({slice:'[F(1,2)]',line:3,imported:{applied:1,skipped:0},
    dupe:{applied:0,skipped:1},net:'feedback',source:'inst_2',inverted:true});
});

test('Review: preview blocks background shortcuts and refuses stale candidates',async({page})=>{
  await page.goto('');
  await page.evaluate(()=>{
    MICA.loadFiles([{name:'io.sv',content:'module io(input d,output y);endmodule'}]);
    MICA.apply([{op:'instantiate',module:'io',name:'s'},{op:'instantiate',module:'io',name:'d'}]);
    const [s,d]=Object.values(instances);
    selectInstance(d.id);
    showAutoConnectConfirmModal([{srcInstId:s.id,dstInstId:d.id,srcInstName:'s',dstInstName:'d',
      srcPort:'y',dstPort:'d',score:90,category:'ungrouped',reasons:[],warnings:[]}]);
  });
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(()=>MICA.status().instanceCount)).toBe(2);
  await page.evaluate(()=>MICA.apply([{op:'tie',target:'d.d',value:'top:keep'}]));
  await page.locator('#ac-confirm-btn').click();
  expect(await page.evaluate(()=>[connections.length,Object.values(instances)[1]._ties.d])).toEqual([0,'top:keep']);
});

test('Review: pagehide flushes a pending draft and restoration stays unsaved',async({page})=>{
  await page.goto('');
  await page.evaluate(()=>{
    MICA.apply([{op:'create_user_module',name:'partial',instanceName:'draft',ports:[{name:'d',direction:'input'}]}]);
    window.dispatchEvent(new Event('pagehide'));
    _isDirty=false;
  });
  await page.reload();
  await page.locator('#btn-restore-autosave').click();
  expect(await page.evaluate(()=>[_isDirty,Object.values(instances)[0].instanceName])).toEqual([true,'draft']);
  await expect(page.locator('#dirty-dot')).toBeVisible();
});

test('Review: returning from a Wrap restores parent selection and a late import cannot revive a reset project',async({page})=>{
  await page.goto('');
  const result=await page.evaluate(async()=>{
    MICA.loadFiles([{name:'io.sv',content:'module io(input d,output y);endmodule'}]);
    MICA.apply([{op:'instantiate',module:'io',name:'s'},{op:'instantiate',module:'io',name:'d'}]);
    const [s,d]=Object.values(instances);
    selectInstance(s.id);
    selectInstance(d.id,true);
    selModKeys.add(s.moduleKey);
    parser.modules[s.moduleKey].wrapData=_buildWorkspacePayload(true);
    enterWrapDrillDown(s.id);
    const entered=isReadOnlyView()&&!getSelectedIds().size&&!selModKeys.size;
    exitWrapDrillDown();
    const parent=[getSelectedIds().size,selModKeys.has(s.moduleKey),selectedId===s.id];
    const pending=loadFiles([new File(['module late;endmodule'],'late.sv')]);
    MICA.workspace({action:'reset',clearFiles:true});
    await pending;
    return {entered,parent,modules:MICA.status().moduleCount,history:undoStack.length};
  });
  expect(result).toEqual({entered:true,parent:[2,true,true],modules:0,history:0});
});
