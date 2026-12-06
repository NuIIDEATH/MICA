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
  expect(result.some(error => error.type === 'unconn-in' && error.msg.includes('Unconnected interface: regular.bus'))).toBe(true);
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
  expect(result.aceTagWidths).toEqual([4, 4, 4]);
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
  expect(toolbarState.full).toContain('Expand All Group');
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
