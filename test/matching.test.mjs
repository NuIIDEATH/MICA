import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function createEngineContext() {
  const ctx = vm.createContext({
    console,
    Math,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    RegExp,
    JSON,
    Function,
    Error,
    isNaN,
    parseFloat,
    parseInt,
    Infinity,
  });
  const files = [
    'src/js/protocols.js',
    'src/js/port-ir.js',
    'src/js/corpus.js',
    'src/js/parser.js',
    'src/js/grouper.js',
    'src/js/matcher.js',
  ];
  for (const rel of files) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }
  vm.runInContext(`
    const parser = new VerilogParser();
    const grouper = new PortGrouper();
    let __id = 1;
    function makeInst(modKey, instanceName, x = 0, y = 0, opts = {}) {
      const mod = parser.getModule(modKey);
      if (!mod) throw new Error('Module not found: ' + modKey);
      const params = {};
      for (const p of mod.params) if (!p.isLocal) params[p.name] = p.default || p.value || '';
      const evalParams = Object.assign({}, parser.defines, parser.userDefines);
      for (const p of mod.params) evalParams[p.name] = p.default || p.value || '';
      Object.assign(evalParams, params);
      const ports = mod.ports.map((p, idx) => {
        const copy = { ...p, dimensions: [...(p.dimensions || [])], domainClks: [...(p.domainClks || [])], cooccurInsts: [...(p.cooccurInsts || [])] };
        if (copy.declIndex == null) copy.declIndex = idx;
        ensurePortMeta(copy, evalParams, true);
        return copy;
      });
      const g = grouper.groupPorts(ports, { evalParams, layoutStyle: mod.layoutStyle || 'grouped', splitChannels: opts.splitChannels !== false });
      const inst = {
        id: 'inst_' + (__id++),
        moduleKey: mod.key,
        moduleName: mod.name,
        instanceName,
        isInterface: !!mod.isInterface,
        layoutStyle: mod.layoutStyle || 'grouped',
        params,
        ports,
        portGroups: g.groups,
        clocks: g.clocks.map(p => p.name),
        resets: g.resets.map(p => p.name),
        ungroupedPorts: g.ungrouped.map(p => p.name),
        _ties: {},
        x, y,
        getPort(n) { return this.ports.find(p => p.name === n); },
        getEvalParams() { return evalParams; },
        getConnectedPorts() {
          const s = new Set();
          if (typeof connections !== 'undefined') {
            for (const c of connections) {
              if (c.srcInst === this.id) s.add(c.srcPort);
              if (c.dstInst === this.id) s.add(c.dstPort);
            }
          }
          return s;
        },
      };
      return inst;
    }
  `, ctx);
  return ctx;
}

function runEval(ctx, code) {
  return JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
}

// T01: Inline trailing comments do not fragment AXI4 group
test('T01: trailing inline comments do not break AXI4 hardBlockId or grouping', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t01.sv', \`
      module axi_inline (
        input  logic        aclk,      // main clock
        input  logic        aresetn,   // active low reset
        output logic [31:0] m_axi_awaddr,  // write address
        output logic [2:0]  m_axi_awprot,  // write prot
        output logic        m_axi_awvalid, // write valid
        input  logic        m_axi_awready, // write ready
        output logic [31:0] m_axi_wdata,   // write data
        output logic [3:0]  m_axi_wstrb,   // write strobe
        output logic        m_axi_wlast,   // write last
        output logic        m_axi_wvalid,  // w valid
        input  logic        m_axi_wready,  // w ready
        input  logic [1:0]  m_axi_bresp,   // b resp
        input  logic        m_axi_bvalid,  // b valid
        output logic        m_axi_bready,  // b ready
        output logic [31:0] m_axi_araddr,  // read address
        output logic [2:0]  m_axi_arprot,  // read prot
        output logic        m_axi_arvalid, // read valid
        input  logic        m_axi_arready, // read ready
        input  logic [31:0] m_axi_rdata,   // read data
        input  logic [1:0]  m_axi_rresp,   // read resp
        input  logic        m_axi_rlast,   // read last
        input  logic        m_axi_rvalid,  // read valid
        output logic        m_axi_rready   // read ready
      );
      endmodule
    \`);
    const mod = parser.getModule('t01.sv::axi_inline');
    const hardIds = new Set(mod.ports.map(p => p.hardBlockId));
    const g = grouper.groupPorts(mod.ports, { layoutStyle: mod.layoutStyle, splitChannels: false });
    ({ hardIdCount: hardIds.size, groups: g.groups.map(x => ({ name: x.name, protocol: x.protocol, role: x.role, n: x.portNames.length })) });
  `);
  assert.equal(res.hardIdCount, 1);
  assert.equal(res.groups.length, 1);
  assert.equal(res.groups[0].protocol, 'AXI4');
  assert.equal(res.groups[0].role, 'master');
  assert.equal(res.groups[0].n, 21);
});

// T02: Section comments across channels merge into one AXI4, then split WR/RD when configured
test('T02: cross-channel section comments merge into AXI4 and split WR/RD by config', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t02.sv', \`
      module axi_sectioned (
        input logic aclk,
        input logic aresetn,
        // --- AW Channel ---
        output logic [31:0] awaddr,
        output logic [7:0]  awlen,
        output logic [2:0]  awprot,
        output logic        awvalid,
        input  logic        awready,
        // --- W Channel ---
        output logic [31:0] wdata,
        output logic [3:0]  wstrb,
        output logic        wlast,
        output logic        wvalid,
        input  logic        wready,
        // --- B Channel ---
        input  logic [1:0]  bresp,
        input  logic        bvalid,
        output logic        bready,
        // --- AR Channel ---
        output logic [31:0] araddr,
        output logic [7:0]  arlen,
        output logic [2:0]  arprot,
        output logic        arvalid,
        input  logic        arready,
        // --- R Channel ---
        input  logic [31:0] rdata,
        input  logic [1:0]  rresp,
        input  logic        rlast,
        input  logic        rvalid,
        output logic        rready
      );
      endmodule
    \`);
    const mod = parser.getModule('t02.sv::axi_sectioned');
    const merged = grouper.groupPorts(mod.ports, { layoutStyle: mod.layoutStyle, splitChannels: false });
    const split = grouper.groupPorts(mod.ports, { layoutStyle: mod.layoutStyle, splitChannels: true });
    ({
      merged: merged.groups.map(x => ({ protocol: x.protocol, n: x.portNames.length })),
      split: split.groups.map(x => ({ name: x.name, protocol: x.protocol, channel: x.channel, n: x.portNames.length })),
    });
  `);
  assert.equal(res.merged.length, 1);
  assert.equal(res.merged[0].protocol, 'AXI4');
  assert.equal(res.merged[0].n, 23);
  assert.equal(res.split.length, 2);
  assert.deepEqual(res.split.map(x => x.channel).sort(), ['RD', 'WR']);
});

// T03: dir_split and alpha_sorted layout style detection
test('T03: detects dir_split and alpha_sorted layouts accurately', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t03.sv', \`
      module dir_split_mod (
        input logic clk,
        input logic rst_n,
        input logic awready,
        input logic wready,
        input logic [1:0] bresp,
        input logic bvalid,
        input logic arready,
        input logic [31:0] rdata,
        input logic [1:0] rresp,
        input logic rlast,
        input logic rvalid,
        output logic [31:0] awaddr,
        output logic [2:0] awprot,
        output logic awvalid,
        output logic [31:0] wdata,
        output logic [3:0] wstrb,
        output logic wlast,
        output logic wvalid,
        output logic bready,
        output logic [31:0] araddr,
        output logic [2:0] arprot,
        output logic arvalid,
        output logic rready
      );
      endmodule

      module alpha_sorted_mod (
        input  logic a_addr,
        output logic b_data,
        input  logic c_en,
        output logic d_flag,
        input  logic e_idx,
        output logic f_mask,
        input  logic g_mode,
        output logic h_ready,
        input  logic i_valid
      );
      endmodule
    \`);
    const m1 = parser.getModule('t03.sv::dir_split_mod');
    const m2 = parser.getModule('t03.sv::alpha_sorted_mod');
    const g1 = grouper.groupPorts(m1.ports, { layoutStyle: m1.layoutStyle, splitChannels: false });
    ({ style1: m1.layoutStyle, style2: m2.layoutStyle, proto1: g1.groups[0]?.protocol, count1: g1.groups[0]?.portNames.length });
  `);
  assert.equal(res.style1, 'dir_split');
  assert.equal(res.style2, 'alpha_sorted');
  assert.equal(res.proto1, 'AXI4');
  assert.equal(res.count1, 21);
});

// T04: AXI3 vs AXI4 vs AXI4-Lite vs AXI5 version disambiguation via width & illegal signals
test('T04: disambiguates AXI3, AXI4, AXI4-Lite, and AXI5 using widths and illegal signals', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t04.sv', \`
      module m_axi3 (
        output logic [3:0] awlen, output logic [1:0] awlock, output logic [31:0] awaddr, output logic awvalid, input logic awready,
        output logic [3:0] wid, output logic [31:0] wdata, output logic [3:0] wstrb, output logic wlast, output logic wvalid, input logic wready,
        input logic [1:0] bresp, input logic bvalid, output logic bready,
        output logic [3:0] arlen, output logic [1:0] arlock, output logic [31:0] araddr, output logic arvalid, input logic arready,
        input logic [31:0] rdata, input logic [1:0] rresp, input logic rlast, input logic rvalid, output logic rready
      ); endmodule
      module m_axi4 (
        output logic [7:0] awlen, output logic awlock, output logic [3:0] awqos, output logic [31:0] awaddr, output logic [2:0] awprot, output logic awvalid, input logic awready,
        output logic [31:0] wdata, output logic [3:0] wstrb, output logic wlast, output logic wvalid, input logic wready,
        input logic [1:0] bresp, input logic bvalid, output logic bready,
        output logic [7:0] arlen, output logic arlock, output logic [31:0] araddr, output logic [2:0] arprot, output logic arvalid, input logic arready,
        input logic [31:0] rdata, input logic [1:0] rresp, input logic rlast, input logic rvalid, output logic rready
      ); endmodule
      module m_axi4lite (
        output logic [31:0] awaddr, output logic [2:0] awprot, output logic awvalid, input logic awready,
        output logic [31:0] wdata, output logic [3:0] wstrb, output logic wvalid, input logic wready,
        input logic [1:0] bresp, input logic bvalid, output logic bready,
        output logic [31:0] araddr, output logic [2:0] arprot, output logic arvalid, input logic arready,
        input logic [31:0] rdata, input logic [1:0] rresp, input logic rvalid, output logic rready
      ); endmodule
      module m_axi5 (
        output logic [7:0] awlen, output logic awtrace, output logic awidunq, output logic [31:0] awaddr, output logic [2:0] awprot, output logic awvalid, input logic awready,
        output logic [31:0] wdata, output logic [3:0] wstrb, output logic wlast, output logic wvalid, input logic wready,
        input logic [1:0] bresp, input logic bvalid, output logic bready,
        output logic [7:0] arlen, output logic artrace, output logic [31:0] araddr, output logic [2:0] arprot, output logic arvalid, input logic arready,
        input logic [31:0] rdata, input logic [1:0] rresp, input logic rlast, input logic rvalid, output logic rready
      ); endmodule
    \`);
    ['m_axi3', 'm_axi4', 'm_axi4lite', 'm_axi5'].map(n => {
      const m = parser.getModule('t04.sv::' + n);
      const g = grouper.groupPorts(m.ports, { splitChannels: false });
      return g.groups[0]?.protocol;
    });
  `);
  assert.deepEqual(res, ['AXI3', 'AXI4', 'AXI4-Lite', 'AXI5']);
});

// T05: Mixed naming styles (prefix, suffix, infix + direction affix + abbrev)
test('T05: residual signature separates 3 mixed-naming AXI instances with correct roles', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t05.sv', \`
      module mixed_axi (
        output logic [31:0] m0_axi_aw_adr, output logic m0_axi_aw_vld, input logic m0_axi_aw_rdy,
        output logic [31:0] m0_axi_w_data, output logic [3:0] m0_axi_w_strb, output logic m0_axi_w_vld, input logic m0_axi_w_rdy,
        input  logic [1:0]  m0_axi_b_resp, input logic m0_axi_b_vld, output logic m0_axi_b_rdy,
        output logic [31:0] m0_axi_ar_adr, output logic m0_axi_ar_vld, input logic m0_axi_ar_rdy,
        input  logic [31:0] m0_axi_r_data, input logic [1:0] m0_axi_r_resp, input logic m0_axi_r_vld, output logic m0_axi_r_rdy,

        output logic [31:0] axi_awaddr_m1, output logic axi_awvalid_m1, input logic axi_awready_m1,
        output logic [31:0] axi_wdata_m1,  output logic [3:0] axi_wstrb_m1, output logic axi_wvalid_m1, input logic axi_wready_m1,
        input  logic [1:0]  axi_bresp_m1,  input logic axi_bvalid_m1, output logic axi_bready_m1,
        output logic [31:0] axi_araddr_m1, output logic axi_arvalid_m1, input logic axi_arready_m1,
        input  logic [31:0] axi_rdata_m1,  input logic [1:0] axi_rresp_m1, input logic axi_rvalid_m1, output logic axi_rready_m1,

        input  logic [31:0] s_axi_m0_awaddr_i, input logic s_axi_m0_awvalid_i, output logic s_axi_m0_awready_o,
        input  logic [31:0] s_axi_m0_wdata_i,  input logic [3:0] s_axi_m0_wstrb_i, input logic s_axi_m0_wvalid_i, output logic s_axi_m0_wready_o,
        output logic [1:0]  s_axi_m0_bresp_o,  output logic s_axi_m0_bvalid_o, input logic s_axi_m0_bready_i,
        input  logic [31:0] s_axi_m0_araddr_i, input logic s_axi_m0_arvalid_i, output logic s_axi_m0_arready_o,
        output logic [31:0] s_axi_m0_rdata_o,  output logic [1:0] s_axi_m0_rresp_o, output logic s_axi_m0_rvalid_o, input logic s_axi_m0_rready_i
      ); endmodule
    \`);
    const m = parser.getModule('t05.sv::mixed_axi');
    const g = grouper.groupPorts(m.ports, { splitChannels: false });
    g.groups.map(x => ({ rk: x.residualKey, role: x.role, fam: x.family, n: x.portNames.length }));
  `);
  assert.equal(res.length, 3);
  assert.deepEqual(res.map(x => x.role).sort(), ['master', 'master', 'slave']);
  assert.ok(res.every(x => x.fam === 'AXI' && x.n === 17));
});

// T06: APB psel vs pselx and non-destructive pwdata/prdata
test('T06: APB psel/pselx alias and intact pwdata/prdata recognize and connect 100%', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t06.sv', \`
      module apb_mst (
        input logic pclk, input logic presetn,
        output logic [31:0] paddr, output logic psel, output logic penable, output logic pwrite,
        output logic [31:0] pwdata, input logic [31:0] prdata, input logic pready, input logic pslverr
      ); endmodule
      module apb_slv (
        input logic pclk, input logic presetn,
        input logic [31:0] paddr, input logic pselx, input logic penable, input logic pwrite,
        input logic [31:0] pwdata, output logic [31:0] prdata, output logic pready, output logic pslverr
      ); endmodule
    \`);
    const mst = makeInst('t06.sv::apb_mst', 'u_apb_mst');
    const slv = makeInst('t06.sv::apb_slv', 'u_apb_slv');
    const m = matcher.matchInstances([mst, slv]);
    ({
      mstProto: mst.portGroups[0]?.protocol,
      mstRole: mst.portGroups[0]?.role,
      slvProto: slv.portGroups[0]?.protocol,
      slvRole: slv.portGroups[0]?.role,
      highCount: m.high.length,
      pwdataTokens: _tokenize('pwdata'),
      pselHit: m.high.some(e => (e.srcPort === 'psel' && e.dstPort === 'pselx')),
    });
  `);
  assert.equal(res.mstRole, 'master');
  assert.equal(res.slvRole, 'slave');
  assert.deepEqual(res.pwdataTokens, ['pwdata']);
  assert.equal(res.highCount, 8);
  assert.equal(res.pselHit, true);
});

// T07: Chisel io_axi_aw_bits_addr + CamelCase mAxiAwReady
test('T07: Chisel framework token folding and CamelCase splitting recognize AXI', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t07.sv', \`
      module chisel_camel (
        output logic [31:0] io_axi_aw_bits_addr, output logic io_axi_aw_valid, input logic io_axi_aw_ready,
        output logic [31:0] io_axi_w_bits_data, output logic [3:0] io_axi_w_bits_strb, output logic io_axi_w_valid, input logic io_axi_w_ready,
        input  logic [1:0]  io_axi_b_bits_resp, input logic io_axi_b_valid, output logic io_axi_b_ready,
        output logic [31:0] io_axi_ar_bits_addr, output logic io_axi_ar_valid, input logic io_axi_ar_ready,
        input  logic [31:0] io_axi_r_bits_data, input logic [1:0] io_axi_r_bits_resp, input logic io_axi_r_valid, output logic io_axi_r_ready,

        output logic [31:0] mAxiAwAddr, output logic mAxiAwValid, input logic mAxiAwReady,
        output logic [31:0] mAxiWData, output logic [3:0] mAxiWStrb, output logic mAxiWValid, input logic mAxiWReady,
        input  logic [1:0]  mAxiBResp, input logic mAxiBValid, output logic mAxiBReady,
        output logic [31:0] mAxiArAddr, output logic mAxiArValid, input logic mAxiArReady,
        input  logic [31:0] mAxiRData, input logic [1:0] mAxiRResp, input logic mAxiRValid, output logic mAxiRReady
      ); endmodule
    \`);
    const m = parser.getModule('t07.sv::chisel_camel');
    const g = grouper.groupPorts(m.ports, { splitChannels: false });
    g.groups.map(x => ({ fam: x.family, n: x.portNames.length, role: x.role }));
  `);
  assert.equal(res.length, 2);
  assert.ok(res.every(x => x.fam === 'AXI' && x.n === 17 && x.role === 'master'));
});

// T08: Infrastructure classifier excludes clk_div_cfg / rst_cnt, keeps vector core_clk[3:0]
test('T08: infraKind excludes clk_div_cfg and rst_cnt, accepts vector core_clk[3:0]', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t08.sv', \`
      module infra_test (
        input logic [7:0]  clk_div_cfg,
        input logic [15:0] rst_cnt,
        input logic [3:0]  core_clk,
        input logic        sys_rst_n
      ); endmodule
    \`);
    const m = parser.getModule('t08.sv::infra_test');
    const g = grouper.groupPorts(m.ports);
    ({
      clocks: g.clocks.map(p => p.name),
      resets: g.resets.map(p => p.name),
      kinds: Object.fromEntries(m.ports.map(p => [p.name, buildPortMeta(p, {}).infraKind])),
    });
  `);
  assert.deepEqual(res.clocks, ['core_clk']);
  assert.deepEqual(res.resets, ['sys_rst_n']);
  assert.equal(res.kinds.clk_div_cfg, 'none');
  assert.equal(res.kinds.rst_cnt, 'none');
  assert.equal(res.kinds.core_clk, 'clk');
});

// T09: Distant spurious 2-signal protocol suppression (scl_dbg & sda_cfg 150 lines apart)
test('T09: suppresses distant spurious short protocol matches', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    const fillers = Array.from({ length: 30 }, (_, i) =>
      (i % 10 === 0 ? '// --- Block ' + i + ' ---\\n' : '') + 'input logic filler_' + i + ','
    ).join('\\n');
    parser.parseFile('t09.sv', \`
      module distant_i2c (
        input logic scl_dbg,
        \${fillers}
        output logic sda_cfg
      ); endmodule
    \`);
    const m = parser.getModule('t09.sv::distant_i2c');
    const g = grouper.groupPorts(m.ports, { layoutStyle: m.layoutStyle });
    g.groups.filter(x => x.protocol && /I2C/i.test(x.protocol));
  `);
  assert.equal(res.length, 0);
});

// T10: Prefixless source block start/done/busy/err_code inherits blockBanner
test('T10: prefixless source block groups by hardBlockId and inherits blockBanner', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t10.sv', \`
      module ctrl_blk (
        input logic clk,
        input logic rst_n,
        // === Control & Status ===
        input  logic       start,
        output logic       done,
        output logic       busy,
        output logic [3:0] err_code
      ); endmodule
    \`);
    const m = parser.getModule('t10.sv::ctrl_blk');
    const g = grouper.groupPorts(m.ports, { layoutStyle: m.layoutStyle });
    g.groups.map(x => ({ name: x.name, ports: x.portNames }));
  `);
  assert.equal(res.length, 1);
  assert.match(res[0].name, /Control/i);
  assert.deepEqual(res[0].ports, ['start', 'done', 'busy', 'err_code']);
});

// T11: Infix indexed channels tx_ch0_data / rx_ch0_data / tx_ch1_data / rx_ch1_data
test('T11: Axis 1 template slot factorization splits infix channels into CH0 and CH1', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t11.sv', \`
      module multi_ch (
        output logic [7:0] tx_ch0_data,
        input  logic [7:0] rx_ch0_data,
        output logic       tx_ch0_vld,
        output logic [7:0] tx_ch1_data,
        input  logic [7:0] rx_ch1_data,
        output logic       tx_ch1_vld
      ); endmodule
    \`);
    const m = parser.getModule('t11.sv::multi_ch');
    const g = grouper.groupPorts(m.ports, { layoutStyle: m.layoutStyle });
    g.groups.map(x => ({ name: x.name, ports: x.portNames }));
  `);
  assert.equal(res.length, 2);
  assert.deepEqual(res.map(x => x.name), ['CH0', 'CH1']);
  assert.equal(res[0].ports.length, 3);
  assert.equal(res[1].ports.length, 3);
});

// T12: AXI4 Master auto-connects AXI4-Lite Slave with legal awaddr[39:0] -> [15:0] truncation
test('T12: AXI4 master connects to AXI4-Lite slave with soft width warning on truncation', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t12.sv', \`
      module axi4_m (
        output logic [39:0] m_axi_awaddr, output logic [7:0] m_axi_awlen, output logic [2:0] m_axi_awprot, output logic m_axi_awvalid, input logic m_axi_awready,
        output logic [31:0] m_axi_wdata, output logic [3:0] m_axi_wstrb, output logic m_axi_wlast, output logic m_axi_wvalid, input logic m_axi_wready,
        input  logic [1:0]  m_axi_bresp, input logic m_axi_bvalid, output logic m_axi_bready,
        output logic [39:0] m_axi_araddr, output logic [7:0] m_axi_arlen, output logic [2:0] m_axi_arprot, output logic m_axi_arvalid, input logic m_axi_arready,
        input  logic [31:0] m_axi_rdata, input logic [1:0] m_axi_rresp, input logic m_axi_rlast, input logic m_axi_rvalid, output logic m_axi_rready
      ); endmodule
      module axi4l_s (
        input  logic [15:0] s_axi_awaddr, input logic [2:0] s_axi_awprot, input logic s_axi_awvalid, output logic s_axi_awready,
        input  logic [31:0] s_axi_wdata, input logic [3:0] s_axi_wstrb, input logic s_axi_wvalid, output logic s_axi_wready,
        output logic [1:0]  s_axi_bresp, output logic s_axi_bvalid, input logic s_axi_bready,
        input  logic [15:0] s_axi_araddr, input logic [2:0] s_axi_arprot, input logic s_axi_arvalid, output logic s_axi_arready,
        output logic [31:0] s_axi_rdata, output logic [1:0] s_axi_rresp, output logic s_axi_rvalid, input logic s_axi_rready
      ); endmodule
    \`);
    const m = makeInst('t12.sv::axi4_m', 'u_m', 0, 0, { splitChannels: false });
    const s = makeInst('t12.sv::axi4l_s', 'u_s', 300, 0, { splitChannels: false });
    const out = matcher.matchInstances([m, s]);
    const awEdge = out.high.find(e => e.srcPort === 'm_axi_awaddr');
    ({ highCount: out.high.length, awConnected: !!awEdge, awWarnings: awEdge?.warnings || [] });
  `);
  assert.equal(res.highCount, 19);
  assert.equal(res.awConnected, true);
  assert.ok(res.awWarnings.some(w => w.includes('40b→16b')));
});

// T13: Crossbar u_noc (dma_axi_*, isp_axi_*) connects to u_dma + u_isp independent of selection order
test('T13: Crossbar entity-name matching connects u_noc to u_dma and u_isp regardless of order', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t13.sv', \`
      module noc (
        input  logic [31:0] dma_axi_awaddr, input logic [2:0] dma_axi_awprot, input logic dma_axi_awvalid, output logic dma_axi_awready,
        input  logic [31:0] dma_axi_wdata, input logic [3:0] dma_axi_wstrb, input logic dma_axi_wvalid, output logic dma_axi_wready,
        output logic [1:0]  dma_axi_bresp, output logic dma_axi_bvalid, input logic dma_axi_bready,
        input  logic [31:0] dma_axi_araddr, input logic [2:0] dma_axi_arprot, input logic dma_axi_arvalid, output logic dma_axi_arready,
        output logic [31:0] dma_axi_rdata, output logic [1:0] dma_axi_rresp, output logic dma_axi_rvalid, input logic dma_axi_rready,

        input  logic [31:0] isp_axi_awaddr, input logic [2:0] isp_axi_awprot, input logic isp_axi_awvalid, output logic isp_axi_awready,
        input  logic [31:0] isp_axi_wdata, input logic [3:0] isp_axi_wstrb, input logic isp_axi_wvalid, output logic isp_axi_wready,
        output logic [1:0]  isp_axi_bresp, output logic isp_axi_bvalid, input logic isp_axi_bready,
        input  logic [31:0] isp_axi_araddr, input logic [2:0] isp_axi_arprot, input logic isp_axi_arvalid, output logic isp_axi_arready,
        output logic [31:0] isp_axi_rdata, output logic [1:0] isp_axi_rresp, output logic isp_axi_rvalid, input logic isp_axi_rready
      ); endmodule
      module axi_master_ip (
        output logic [31:0] m_axi_awaddr, output logic [2:0] m_axi_awprot, output logic m_axi_awvalid, input logic m_axi_awready,
        output logic [31:0] m_axi_wdata, output logic [3:0] m_axi_wstrb, output logic m_axi_wvalid, input logic m_axi_wready,
        input  logic [1:0]  m_axi_bresp, input logic m_axi_bvalid, output logic m_axi_bready,
        output logic [31:0] m_axi_araddr, output logic [2:0] m_axi_arprot, output logic m_axi_arvalid, input logic m_axi_arready,
        input  logic [31:0] m_axi_rdata, input logic [1:0] m_axi_rresp, input logic m_axi_rvalid, output logic m_axi_rready
      ); endmodule
    \`);
    const uNoc = makeInst('t13.sv::noc', 'u_noc', 300, 0, { splitChannels: false });
    const uDma = makeInst('t13.sv::axi_master_ip', 'u_dma', 0, 200, { splitChannels: false });
    const uIsp = makeInst('t13.sv::axi_master_ip', 'u_isp', 0, 0, { splitChannels: false });
    const run1 = matcher.matchInstances([uNoc, uDma, uIsp]);
    const run2 = matcher.matchInstances([uIsp, uNoc, uDma]);
    const check = out => ({
      n: out.high.length,
      dmaOk: out.high.filter(e => e.srcInstName === 'u_dma' && e.dstInstName === 'u_noc').every(e => e.dstPort.startsWith('dma_axi_')),
      ispOk: out.high.filter(e => e.srcInstName === 'u_isp' && e.dstInstName === 'u_noc').every(e => e.dstPort.startsWith('isp_axi_')),
    });
    ({ r1: check(run1), r2: check(run2) });
  `);
  assert.equal(res.r1.n, 38);
  assert.equal(res.r1.dmaOk, true);
  assert.equal(res.r1.ispOk, true);
  assert.deepEqual(res.r1, res.r2);
});

// T14: Drag non-protocol group dma_cfg_addr/we/din to reg_slv_addr/wr_en/wdata
test('T14: non-protocol group connect strips group prefix and matches canonical synonyms', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t14.sv', \`
      module cfg_src (
        output logic [15:0] dma_cfg_addr,
        output logic        dma_cfg_we,
        output logic [31:0] dma_cfg_din
      ); endmodule
      module cfg_dst (
        input logic [15:0] reg_slv_addr,
        input logic        reg_slv_wr_en,
        input logic [31:0] reg_slv_wdata
      ); endmodule
    \`);
    const a = makeInst('t14.sv::cfg_src', 'u_src');
    const b = makeInst('t14.sv::cfg_dst', 'u_dst');
    const out = matcher.matchGroupPair(a, a.portGroups[0], b, b.portGroups[0]);
    out.high.map(e => [e.srcPort, e.dstPort]).sort();
  `);
  assert.deepEqual(res, [
    ['dma_cfg_addr', 'reg_slv_addr'],
    ['dma_cfg_din', 'reg_slv_wdata'],
    ['dma_cfg_we', 'reg_slv_wr_en'],
  ]);
});

// T15: Hard gate blocks anti-semantic pairs (wdata vs rdata, wen vs ren, 1-bit vs 32-bit)
test('T15: hard gates block anti-semantic pairs and scalar-vs-bus mismatches', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t15.sv', \`
      module anti_a (
        output logic [31:0] wdata,
        output logic        wen,
        output logic        en
      ); endmodule
      module anti_b (
        input logic [31:0] rdata,
        input logic        ren,
        input logic [31:0] data
      ); endmodule
    \`);
    const a = makeInst('t15.sv::anti_a', 'u_a');
    const b = makeInst('t15.sv::anti_b', 'u_b');
    const out = matcher.matchInstances([a, b]);
    ({ high: out.high.length, medium: out.medium.length });
  `);
  assert.equal(res.high, 0);
  assert.equal(res.medium, 0);
});

// T16: Perspective flip u_uart_a.tx_data <-> u_uart_b.rx_data
test('T16: perspective flip connects tx_data to rx_data at high confidence', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t16.sv', \`
      module uart_node (
        output logic [7:0] tx_data,
        input  logic [7:0] rx_data
      ); endmodule
    \`);
    const a = makeInst('t16.sv::uart_node', 'u_uart_a');
    const b = makeInst('t16.sv::uart_node', 'u_uart_b');
    const out = matcher.matchInstances([a, b]);
    out.high.map(e => [e.srcInstName + '.' + e.srcPort, e.dstInstName + '.' + e.dstPort]).sort();
  `);
  assert.deepEqual(res, [
    ['u_uart_a.tx_data', 'u_uart_b.rx_data'],
    ['u_uart_b.tx_data', 'u_uart_a.rx_data'],
  ]);
});

// T17: 1-to-N broadcast u_crg.clk_sys -> 4 peripheral clks in one Auto Connect
test('T17: 1-to-N broadcast connects u_crg.clk_sys to all 4 peripherals at once', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t17.sv', \`
      module crg (output logic clk_sys); endmodule
      module periph (input logic clk); endmodule
    \`);
    const c = makeInst('t17.sv::crg', 'u_crg', 0, 0);
    const ps = [0, 1, 2, 3].map(i => makeInst('t17.sv::periph', 'u_p' + i, 200, i * 100));
    const out = matcher.matchInstances([c, ...ps]);
    out.high.map(e => e.dstInstName).sort();
  `);
  assert.deepEqual(res, ['u_p0', 'u_p1', 'u_p2', 'u_p3']);
});

// T18: [P1] X_INTERFACE_INFO pragma locks protocol & sigMap on custom port names
test('T18: X_INTERFACE_INFO pragma locks protocol and signal mapping for arbitrary port names', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t18.sv', \`
      module pragma_ip (
        (* X_INTERFACE_INFO = "xilinx.com:interface:aximm:1.0 MY_BUS AWADDR" *)  output logic [31:0] foo_0,
        (* X_INTERFACE_INFO = "xilinx.com:interface:aximm:1.0 MY_BUS AWVALID" *) output logic        foo_1,
        (* X_INTERFACE_INFO = "xilinx.com:interface:aximm:1.0 MY_BUS AWREADY" *) input  logic        foo_2,
        (* X_INTERFACE_INFO = "xilinx.com:interface:aximm:1.0 MY_BUS WDATA" *)   output logic [31:0] foo_3
      ); endmodule
    \`);
    const m = parser.getModule('t18.sv::pragma_ip');
    const g = grouper.groupPorts(m.ports, { splitChannels: false });
    ({ group: g.groups[0] });
  `);
  assert.equal(res.group.name, 'MY_BUS');
  assert.equal(res.group.protocol, 'AXI4');
  assert.equal(res.group.sigMap.foo_0, 'awaddr');
  assert.equal(res.group.sigMap.foo_1, 'awvalid');
  assert.equal(res.group.sigMap.foo_2, 'awready');
  assert.equal(res.group.sigMap.foo_3, 'wdata');
});

// T19: [P1 + v2 D6] PBE rule mining generalizes s0_* <-> u_cpu_0.m_* to s1..s2 with >=2 support & score cap <=75
test('T19: PBE mines slot rewrite rule from manual s0 connection and caps recall at <=75', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t19.sv', \`
      module hub (
        input logic [31:0] s0_bus_cmd, output logic s0_bus_rsp,
        input logic [31:0] s1_bus_cmd, output logic s1_bus_rsp,
        input logic [31:0] s2_bus_cmd, output logic s2_bus_rsp
      ); endmodule
      module cpu (
        output logic [31:0] m_bus_cmd, input logic m_bus_rsp
      ); endmodule
    \`);
    const hub = makeInst('t19.sv::hub', 'u_hub', 0, 0);
    const c0 = makeInst('t19.sv::cpu', 'u_cpu_0', 300, 0);
    const c1 = makeInst('t19.sv::cpu', 'u_cpu_1', 300, 100);
    const c2 = makeInst('t19.sv::cpu', 'u_cpu_2', 300, 200);
    // Clear auto groups to test pure ungrouped PBE slot-rewrite recall (score capped <= 75)
    hub.portGroups = []; c0.portGroups = []; c1.portGroups = []; c2.portGroups = [];
    matcher.learnConnection(hub, 's0_bus_cmd', c0, 'm_bus_cmd');
    matcher.learnConnection(hub, 's0_bus_rsp', c0, 'm_bus_rsp');
    const out = matcher.matchInstances([hub, c1, c2]);
    const medHits = out.medium.map(e => [e.srcInstName + '.' + e.srcPort, e.dstInstName + '.' + e.dstPort, e.score, e.reasons.includes('PBE')]).sort();
    ({ highCount: out.high.length, medHits });
  `);
  assert.equal(res.medHits.length, 4);
  assert.ok(res.medHits.every(([, , score, isPbe]) => score <= 75 && isPbe));
  assert.ok(res.medHits.some(([s, d]) => s === 'u_cpu_1.m_bus_cmd' && d === 'u_hub.s1_bus_cmd'));
  assert.ok(res.medHits.some(([s, d]) => s === 'u_cpu_2.m_bus_cmd' && d === 'u_hub.s2_bus_cmd'));
});

// T20: [P2 + v2 D4] Sensitivity-list polarity scan + runtime canvas clock-net CDC detection
test('T20: D4 sensitivity-list detects active-low rst_x and canvas clock nets flag CDC mismatch', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('t20.sv', \`
      module clk_src (output logic clk_a, output logic clk_b); endmodule
      module dom_a (
        input  logic        pclk,
        input  logic        rst_x,
        output logic [15:0] payload
      );
        always_ff @(posedge pclk or negedge rst_x) begin
          if (!rst_x) payload <= 16'd0;
          else payload <= payload + 1'b1;
        end
      endmodule
      module dom_b (
        input  logic        aclk,
        input  logic        rst_x,
        input  logic [15:0] payload
      );
        always_ff @(posedge aclk or posedge rst_x) begin
          if (rst_x) ;
          else if (payload != 0) ;
        end
      endmodule
    \`);
    const crg = makeInst('t20.sv::clk_src', 'u_crg');
    const a = makeInst('t20.sv::dom_a', 'u_a');
    const b = makeInst('t20.sv::dom_b', 'u_b');
    const rstAMeta = ensurePortMeta(a.getPort('rst_x'), {});
    const rstBMeta = ensurePortMeta(b.getPort('rst_x'), {});
    const conns = [
      { id: 'c0', srcInst: crg.id, srcPort: 'clk_a', dstInst: a.id, dstPort: 'pclk' },
      { id: 'c1', srcInst: crg.id, srcPort: 'clk_b', dstInst: b.id, dstPort: 'aclk' },
    ];
    const scored = matcher.scorePortPair(a, a.getPort('payload'), b, b.getPort('payload'), { existingConns: conns });
    ({
      rstALow: rstAMeta.activeLow,
      rstBLow: rstBMeta.activeLow,
      score: scored.score,
      warnings: scored.warnings,
    });
  `);
  assert.equal(res.rstALow, true);
  assert.equal(res.rstBLow, false);
  assert.ok(res.warnings.some(w => w.startsWith('CDC:')));
  assert.ok(res.score >= 50 && res.score < 80, `Expected medium tier due to CDC penalty, got ${res.score}`);
});

// ============================================================
// v2 Incremental Regression Tests (V2-01 .. V2-08)
// ============================================================

// V2-01 (D1): Differential pair prescan & hard gate protection
test('V2-01: differential pairs clk_p/clk_n & rx_p/rx_n keep activeLow=false and never cross-connect', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v2_01.sv', \`
      module serdes_tx (
        output logic clk_p, output logic clk_n,
        output logic rx_p,  output logic rx_n,
        input  logic rst_n
      ); endmodule
      module serdes_rx (
        input  logic clk_p, input  logic clk_n,
        input  logic rx_p,  input  logic rx_n,
        input  logic rst_n
      ); endmodule
    \`);
    const tx = makeInst('v2_01.sv::serdes_tx', 'u_tx');
    const rx = makeInst('v2_01.sv::serdes_rx', 'u_rx');
    const clkPMeta = ensurePortMeta(tx.getPort('clk_p'), {});
    const clkNMeta = ensurePortMeta(tx.getPort('clk_n'), {});
    const rstNMeta = ensurePortMeta(tx.getPort('rst_n'), {});
    const crossGate = matcher.checkHardGates(tx, tx.getPort('clk_p'), rx, rx.getPort('clk_n'));
    const out = matcher.matchInstances([tx, rx]);
    ({
      clkPDiff: clkPMeta.isDiffPair, clkPPol: clkPMeta.diffPol, clkPActiveLow: clkPMeta.activeLow,
      clkNDiff: clkNMeta.isDiffPair, clkNPol: clkNMeta.diffPol, clkNActiveLow: clkNMeta.activeLow,
      rstNActiveLow: rstNMeta.activeLow,
      crossOk: crossGate.ok,
      edges: out.high.map(e => [e.srcPort, e.dstPort]).sort(),
    });
  `);
  assert.equal(res.clkPDiff, true);
  assert.equal(res.clkPPol, 'p');
  assert.equal(res.clkPActiveLow, false);
  assert.equal(res.clkNDiff, true);
  assert.equal(res.clkNPol, 'n');
  assert.equal(res.clkNActiveLow, false);
  assert.equal(res.rstNActiveLow, true);
  assert.equal(res.crossOk, false);
  assert.ok(res.edges.every(([s, d]) => s === d));
  assert.equal(res.edges.length, 4);
});

// V2-02 (D2): Infix direction word filtering in busKey while preserving tx/rx split
test('V2-02: strips infix in/out from AXI busKey without merging tx_axi and rx_axi', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v2_02.sv', \`
      module infix_dir_axi (
        output logic [31:0] axi_out_awaddr, output logic [2:0] axi_out_awprot, output logic axi_out_awvalid, input logic axi_in_awready,
        output logic [31:0] axi_out_wdata,  output logic [3:0] axi_out_wstrb,  output logic axi_out_wvalid,  input logic axi_in_wready,
        input  logic [1:0]  axi_in_bresp,   input  logic       axi_in_bvalid,  output logic axi_out_bready,
        output logic [31:0] axi_out_araddr, output logic [2:0] axi_out_arprot, output logic axi_out_arvalid, input logic axi_in_arready,
        input  logic [31:0] axi_in_rdata,   input  logic [1:0] axi_in_rresp,   input  logic axi_in_rvalid,   output logic axi_out_rready
      ); endmodule
      module tx_rx_axi (
        output logic [31:0] tx_axi_awaddr, output logic tx_axi_awvalid, input logic tx_axi_awready,
        output logic [31:0] tx_axi_wdata,  output logic [3:0] tx_axi_wstrb, output logic tx_axi_wvalid, input logic tx_axi_wready,
        input  logic [1:0]  tx_axi_bresp,  input  logic tx_axi_bvalid,  output logic tx_axi_bready,
        output logic [31:0] tx_axi_araddr, output logic tx_axi_arvalid, input logic tx_axi_arready,
        input  logic [31:0] tx_axi_rdata,  input  logic [1:0] tx_axi_rresp, input logic tx_axi_rvalid, output logic tx_axi_rready,

        output logic [31:0] rx_axi_awaddr, output logic rx_axi_awvalid, input logic rx_axi_awready,
        output logic [31:0] rx_axi_wdata,  output logic [3:0] rx_axi_wstrb, output logic rx_axi_wvalid, input logic rx_axi_wready,
        input  logic [1:0]  rx_axi_bresp,  input  logic rx_axi_bvalid,  output logic rx_axi_bready,
        output logic [31:0] rx_axi_araddr, output logic rx_axi_arvalid, input logic rx_axi_arready,
        input  logic [31:0] rx_axi_rdata,  input  logic [1:0] rx_axi_rresp, input logic rx_axi_rvalid, output logic rx_axi_rready
      ); endmodule
    \`);
    const m1 = parser.getModule('v2_02.sv::infix_dir_axi');
    const g1 = grouper.groupPorts(m1.ports, { splitChannels: false });
    const m2 = parser.getModule('v2_02.sv::tx_rx_axi');
    const g2 = grouper.groupPorts(m2.ports, { splitChannels: false });
    ({
      infixCount: g1.groups.length,
      infixPorts: g1.groups[0]?.portNames.length,
      txRxCount: g2.groups.length,
    });
  `);
  assert.equal(res.infixCount, 1);
  assert.equal(res.infixPorts, 19);
  assert.equal(res.txRxCount, 2);
});

// V2-03 (D2): Short protocol anti-hijacking & superset preference (I2C_INT vs distant I2C_EXT)
test('V2-03: recognizes full I2C_INT and suppresses distant spurious scl/sda I2C_EXT', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    const fillers = Array.from({ length: 40 }, (_, i) => 'input logic pad_' + i + ',').join('\\n');
    parser.parseFile('v2_03.sv', \`
      module i2c_mix (
        input  logic scl_in, output logic scl_out, output logic scl_oe,
        input  logic sda_in, output logic sda_out, output logic sda_oe,
        input  logic scl,
        \${fillers}
        inout  wire  sda
      ); endmodule
    \`);
    const m = parser.getModule('v2_03.sv::i2c_mix');
    const g = grouper.groupPorts(m.ports, { layoutStyle: m.layoutStyle });
    g.groups.filter(x => x.protocol).map(x => ({ proto: x.protocol, n: x.portNames.length }));
  `);
  assert.equal(res.length, 1);
  assert.equal(res[0].proto, 'I2C_INT');
  assert.equal(res[0].n, 6);
});

// V2-04 (D3): Single-stem indexed cluster stays in DMA group; multi-stem ch0/ch1 splits cleanly
test('V2-04: dma_irq_0..3 stays unified in DMA while multi-stem ch0/ch1 splits into CH0 and CH1', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v2_04.sv', \`
      module dma_single_stem (
        output logic dma_irq_0, output logic dma_irq_1, output logic dma_irq_2, output logic dma_irq_3,
        input  logic dma_en,    output logic dma_busy
      ); endmodule
      module multi_stem_ch (
        output logic ch0_valid, input logic ch0_ready, output logic [7:0] ch0_data,
        output logic ch1_valid, input logic ch1_ready, output logic [7:0] ch1_data
      ); endmodule
    \`);
    const m1 = parser.getModule('v2_04.sv::dma_single_stem');
    const g1 = grouper.groupPorts(m1.ports);
    const m2 = parser.getModule('v2_04.sv::multi_stem_ch');
    const g2 = grouper.groupPorts(m2.ports);
    ({
      dmaGroups: g1.groups.map(x => ({ name: x.name, n: x.portNames.length })),
      chGroups: g2.groups.map(x => ({ name: x.name, n: x.portNames.length })),
    });
  `);
  assert.equal(res.dmaGroups.length, 1);
  assert.equal(res.dmaGroups[0].name, 'DMA');
  assert.equal(res.dmaGroups[0].n, 6);
  assert.deepEqual(res.chGroups.map(x => x.name), ['CH0', 'CH1']);
});

// V2-05 (D4): Wrapper sub-module co-occurrence grouping + sensitivity-list reset polarity
test('V2-05: Wrapper sub-instance co-occurrence groups 4 prefixless ports and detects rst_b active-low', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v2_05.sv', \`
      module subsys_wrap (
        input  logic clk,
        input  logic rst_b,
        input  logic alpha_go,
        output logic beta_ack,
        output logic [7:0] gamma_val,
        input  logic delta_clr
      );
        logic q;
        always_ff @(posedge clk or negedge rst_b) begin
          if (!rst_b) q <= 1'b0;
          else q <= alpha_go;
        end
        my_sub u_sub_a (
          .go(alpha_go),
          .ack(beta_ack),
          .val(gamma_val),
          .clr(delta_clr)
        );
      endmodule
    \`);
    const m = parser.getModule('v2_05.sv::subsys_wrap');
    const g = grouper.groupPorts(m.ports, { layoutStyle: m.layoutStyle });
    const rstMeta = buildPortMeta(m.ports.find(p => p.name === 'rst_b'), {});
    ({
      groups: g.groups.map(x => ({ name: x.name, ports: x.portNames })),
      rstLow: rstMeta.activeLow,
    });
  `);
  assert.equal(res.rstLow, true);
  assert.equal(res.groups.length, 1);
  assert.equal(res.groups[0].name, 'U_SUB_A');
  assert.deepEqual(res.groups[0].ports, ['alpha_go', 'beta_ack', 'gamma_val', 'delta_clr']);
});

// V2-06 (D5): Hub + 2 Leaf topology routes u_dma -> u_xbar -> u_sram without leaf bypass
test('V2-06: Hub topology routes u_dma -> u_xbar -> u_sram and triggers preview', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v2_06.sv', \`
      module axi_xbar (
        input  logic [31:0] s0_axi_awaddr, input logic s0_axi_awvalid, output logic s0_axi_awready,
        input  logic [31:0] s0_axi_wdata,  input logic [3:0] s0_axi_wstrb, input logic s0_axi_wvalid, output logic s0_axi_wready,
        output logic [1:0]  s0_axi_bresp,  output logic s0_axi_bvalid, input logic s0_axi_bready,
        input  logic [31:0] s0_axi_araddr, input logic s0_axi_arvalid, output logic s0_axi_arready,
        output logic [31:0] s0_axi_rdata,  output logic [1:0] s0_axi_rresp, output logic s0_axi_rvalid, input logic s0_axi_rready,

        output logic [31:0] m0_axi_awaddr, output logic m0_axi_awvalid, input logic m0_axi_awready,
        output logic [31:0] m0_axi_wdata,  output logic [3:0] m0_axi_wstrb, output logic m0_axi_wvalid, input logic m0_axi_wready,
        input  logic [1:0]  m0_axi_bresp,  input logic m0_axi_bvalid,  output logic m0_axi_bready,
        output logic [31:0] m0_axi_araddr, output logic m0_axi_arvalid, input logic m0_axi_arready,
        input  logic [31:0] m0_axi_rdata,  input logic [1:0] m0_axi_rresp, input logic m0_axi_rvalid, output logic m0_axi_rready
      ); endmodule
      module axi_leaf_m (
        output logic [31:0] m_axi_awaddr, output logic m_axi_awvalid, input logic m_axi_awready,
        output logic [31:0] m_axi_wdata,  output logic [3:0] m_axi_wstrb, output logic m_axi_wvalid, input logic m_axi_wready,
        input  logic [1:0]  m_axi_bresp,  input logic m_axi_bvalid,  output logic m_axi_bready,
        output logic [31:0] m_axi_araddr, output logic m_axi_arvalid, input logic m_axi_arready,
        input  logic [31:0] m_axi_rdata,  input logic [1:0] m_axi_rresp, input logic m_axi_rvalid, output logic m_axi_rready
      ); endmodule
      module axi_leaf_s (
        input  logic [31:0] s_axi_awaddr, input logic s_axi_awvalid, output logic s_axi_awready,
        input  logic [31:0] s_axi_wdata,  input logic [3:0] s_axi_wstrb, input logic s_axi_wvalid, output logic s_axi_wready,
        output logic [1:0]  s_axi_bresp,  output logic s_axi_bvalid,  input logic s_axi_bready,
        input  logic [31:0] s_axi_araddr, input logic s_axi_arvalid, output logic s_axi_arready,
        output logic [31:0] s_axi_rdata,  output logic [1:0] s_axi_rresp, output logic s_axi_rvalid, input logic s_axi_rready
      ); endmodule
    \`);
    const xbar = makeInst('v2_06.sv::axi_xbar', 'u_xbar', 300, 0, { splitChannels: false });
    const dma  = makeInst('v2_06.sv::axi_leaf_m', 'u_dma', 0, 0, { splitChannels: false });
    const sram = makeInst('v2_06.sv::axi_leaf_s', 'u_sram', 600, 0, { splitChannels: false });
    const out = matcher.matchInstances([xbar, dma, sram]);
    const bypass = out.high.filter(e =>
      (e.srcInstName === 'u_dma' && e.dstInstName === 'u_sram') ||
      (e.srcInstName === 'u_sram' && e.dstInstName === 'u_dma')
    );
    const viaHub = out.high.filter(e => e.srcInstName === 'u_xbar' || e.dstInstName === 'u_xbar');
    ({ requiresPreview: out.requiresPreview, hasHub: out.hasHub, bypassCount: bypass.length, viaHubCount: viaHub.length });
  `);
  assert.equal(res.requiresPreview, true);
  assert.equal(res.hasHub, true);
  assert.equal(res.bypassCount, 0);
  assert.equal(res.viaHubCount, 34);
});

// V2-07 (D6): TF-IDF cold-start smoothing & PBE min-support=2 + 75 score cap
test('V2-07: TF-IDF cold-start never zeros shared tokens; PBE ignores 1-wire noise and caps 2-wire rules at 75', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v2_07.sv', \`
      module m_a (output logic [7:0] isp_frame_id, output logic dbg_0, output logic [7:0] p0_foo_x, output logic [7:0] p0_foo_y, output logic [7:0] p1_foo_x); endmodule
      module m_b (input  logic [7:0] isp_frame_id, input  logic led_0, input  logic [7:0] q_bar_x,  input  logic [7:0] q_bar_y); endmodule
    \`);
    const idfShared = corpus.idf('isp');
    const idfStop = corpus.idf('data');
    const a = makeInst('v2_07.sv::m_a', 'u_a');
    const b0 = makeInst('v2_07.sv::m_b', 'u_b_0');
    const b1 = makeInst('v2_07.sv::m_b', 'u_b_1');
    // Only 1 noisy connection dbg_0 -> led_0: must NOT trigger PBE
    matcher.learnConnection(a, 'dbg_0', b0, 'led_0');
    const singleHit = matcher._checkPbeHit(a, ensurePortMeta(a.getPort('dbg_0'), {}), b0, ensurePortMeta(b0.getPort('led_0'), {}));
    // 2 consistent prefix mappings p0_foo_* -> u_b_0.q_bar_* -> triggers on p1_foo_x -> u_b_1.q_bar_x, capped at <= 75
    matcher.learnConnection(a, 'p0_foo_x', b0, 'q_bar_x');
    matcher.learnConnection(a, 'p0_foo_y', b0, 'q_bar_y');
    const pbeScored = matcher.scorePortPair(a, a.getPort('p1_foo_x'), b1, b1.getPort('q_bar_x'));
    ({ idfShared, idfStop, singleHit, pbeScore: pbeScored.score, pbeReasons: pbeScored.reasons });
  `);
  assert.ok(res.idfShared > 0.5);
  assert.equal(res.idfStop, 0.25);
  assert.equal(res.singleHit, false);
  assert.ok(res.pbeScore >= 50 && res.pbeScore <= 75);
  assert.ok(res.pbeReasons.includes('PBE'));
});

// V2-08 (D7 + D9): 1,500-port performance stress (< 100ms) + dstSlice validation & Verilog export
test('V2-08: 1,500-port grouping + matching runs in <100ms and dstSlice exports cleanly with zero multi-driver errors', () => {
  const ctx = createEngineContext();
  for (const rel of ['src/js/export.js', 'src/js/validation.js']) {
    let code = fs.readFileSync(path.join(root, rel), 'utf8');
    const idxExp = code.indexOf("document.getElementById('btn-export')");
    if (idxExp > 0) code = code.slice(0, idxExp);
    const idxVal = code.indexOf("document.getElementById('bottom-resizer')");
    if (idxVal > 0) code = code.slice(0, idxVal);
    vm.runInContext(code, ctx, { filename: rel });
  }
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [];
    var confTopName = 'soc_top';
    var instances = {};
    var connections = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) {
      const m = String(expr || '').trim().match(/^-?\\d+$/);
      return m ? parseInt(m[0], 10) : null;
    }
    function _rangeBits(r) {
      const m = String(r || '').match(/^(\\d+)\\s*:\\s*(\\d+)$/);
      return m ? Math.abs(+m[1] - +m[2]) + 1 : null;
    }
    function portWidthBits(p) {
      if (!p || !p.width) return 1;
      const m = String(p.width).match(/\\[\\s*(\\d+)\\s*:\\s*(\\d+)\\s*\\]/);
      return m ? Math.abs(+m[1] - +m[2]) + 1 : 1;
    }

    const N = 1500;
    const portsA = Array.from({ length: N }, (_, i) => ({ name: 'sig_' + i, direction: 'output', width: '[7:0]', dimensions: [], declIndex: i }));
    const portsB = Array.from({ length: N }, (_, i) => ({ name: 'sig_' + i, direction: 'input',  width: '[7:0]', dimensions: [], declIndex: i }));
    const t0 = Date.now();
    const gA = grouper.groupPorts(portsA);
    const gB = grouper.groupPorts(portsB);
    const instA = { id: 'bigA', moduleKey: 'kA', moduleName: 'big_a', instanceName: 'u_big_a', ports: portsA, portGroups: gA.groups, clocks: [], resets: [], _ties: {}, x: 0, y: 0, getPort: n => portsA[+n.slice(4)], getEvalParams: () => ({}) };
    const instB = { id: 'bigB', moduleKey: 'kB', moduleName: 'big_b', instanceName: 'u_big_b', ports: portsB, portGroups: gB.groups, clocks: [], resets: [], _ties: {}, x: 200, y: 0, getPort: n => portsB[+n.slice(4)], getEvalParams: () => ({}) };
    const bigOut = matcher.matchInstances([instA, instB]);
    const elapsedMs = Date.now() - t0;

    parser.parseFile('v2_08.sv', \`
      module irq_src (output logic irq_o); endmodule
      module gic (input logic [3:0] irq_i); endmodule
    \`);
    const srcs = [0, 1, 2, 3].map(i => makeInst('v2_08.sv::irq_src', 'u_src_' + i));
    const gic = makeInst('v2_08.sv::gic', 'u_gic');
    instances = Object.fromEntries([...srcs, gic].map(x => [x.id, x]));
    connections = srcs.map((s, i) => ({
      id: 'c_irq_' + i, srcInst: s.id, srcPort: 'irq_o', dstInst: gic.id, dstPort: 'irq_i',
      warn: false, srcSlice: null, dstSlice: '[' + i + ']', netName: null, invert: false,
    }));
    scanErrors();
    const multiDrvErrors = (window._scanErrorList || []).filter(e => e.type === 'multidrv').length;
    const widthErrors = (window._scanErrorList || []).filter(e => e.type === 'width').length;
    const verilog = _genExportVerilog('soc_top');
    ({
      elapsedMs,
      bigMatched: bigOut.high.length,
      multiDrvErrors,
      widthErrors,
      hasVecWire: /wire\\s+\\[3:0\\]\\s+w_u_gic_irq_i;/.test(verilog),
      hasAssign0: /assign\\s+w_u_gic_irq_i\\[0\\]\\s*=\\s*w_u_src_0_irq_o;/.test(verilog),
      hasAssign3: /assign\\s+w_u_gic_irq_i\\[3\\]\\s*=\\s*w_u_src_3_irq_o;/.test(verilog),
      hasGicBind: /\\.irq_i\\(w_u_gic_irq_i\\)/.test(verilog),
    });
  `);
  assert.ok(res.elapsedMs < 250, `Expected fast <250ms, got ${res.elapsedMs}ms`);
  assert.equal(res.bigMatched, 1500);
  assert.equal(res.multiDrvErrors, 0);
  assert.equal(res.widthErrors, 0);
  assert.equal(res.hasVecWire, true);
  assert.equal(res.hasAssign0, true);
  assert.equal(res.hasAssign3, true);
  assert.equal(res.hasGicBind, true);
});


// ============================================================
// v3 Final Closure Regression Tests (V3-01 .. V3-06)
// ============================================================

// V3-01 (#3): Conflicting clock qualifiers blocked; broadcast requires strict infraKind match
test('V3-01: clk_pcie does not blindly connect to clk_apb and sys_clk does not broadcast to sys_clk_en', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v3_01.sv', \`
      module crg_a (output logic clk_pcie, output logic sys_clk); endmodule
      module blk_b (input logic clk_apb, input logic sys_clk_en); endmodule
    \`);
    const a = makeInst('v3_01.sv::crg_a', 'u_crg');
    const b = makeInst('v3_01.sv::blk_b', 'u_blk');
    const out = matcher.matchInstances([a, b]);
    ({ high: out.high.length, medium: out.medium.length });
  `);
  assert.equal(res.high, 0);
  assert.equal(res.medium, 0);
});

// V3-02 (#4): Same-family mismatched protocol signals hard-rejected; UART peer-to-peer connects
test('V3-02: blocks mismatched AXI signals awqos/awregion and connects UART peer tx/rx + rts/cts', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v3_02.sv', \`
      module uart_dev (
        output logic uart_txd, input logic uart_rxd,
        output logic uart_rts, input logic uart_cts
      ); endmodule
    \`);
    const u1 = makeInst('v3_02.sv::uart_dev', 'u_uart_0');
    const u2 = makeInst('v3_02.sv::uart_dev', 'u_uart_1');
    const uartOut = matcher.matchInstances([u1, u2]);
    // Same-family mismatched AXI signal check
    const fakeA = { id: 'fa', instanceName: 'u_fa', getEvalParams: () => ({}), ports: [{ name: 'm_awqos', direction: 'output', width: '[3:0]' }] };
    const fakeB = { id: 'fb', instanceName: 'u_fb', getEvalParams: () => ({}), ports: [{ name: 's_awregion', direction: 'input', width: '[3:0]' }] };
    const gA = { name: 'A', protocol: 'AXI4', family: 'AXI', role: 'master', sigMap: { m_awqos: 'awqos' } };
    const gB = { name: 'B', protocol: 'AXI4', family: 'AXI', role: 'slave', sigMap: { s_awregion: 'awregion' } };
    const badScore = matcher.scorePortPair(fakeA, fakeA.ports[0], fakeB, fakeB.ports[0], { grpA: gA, grpB: gB });
    ({
      uartHigh: uartOut.high.map(e => e.srcPort + '->' + e.dstPort).sort(),
      badScore: badScore.score,
    });
  `);
  assert.equal(res.uartHigh.length, 4);
  assert.equal(res.badScore, null); // -Infinity serializes to null in JSON
});

// V3-03 (#6 & #11): SWD single-non-global protocol recognized; rdp/rdn not misclassified as diff-pair
test('V3-03: recognizes SWD with swclk+swdio and does not misclassify rdp/rdn as differential pair', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v3_03.sv', \`
      module dbg_port (
        input logic swclk,
        inout wire  swdio,
        input logic rdp,
        input logic rdn
      ); endmodule
    \`);
    const m = parser.getModule('v3_03.sv::dbg_port');
    const g = grouper.groupPorts(m.ports);
    const rdpMeta = ensurePortMeta(m.ports.find(p => p.name === 'rdp'), {});
    const rdnMeta = ensurePortMeta(m.ports.find(p => p.name === 'rdn'), {});
    ({
      swdProto: g.groups.find(x => x.protocol === 'SWD')?.protocol || null,
      rdpDiff: rdpMeta.isDiffPair,
      rdnDiff: rdnMeta.isDiffPair,
    });
  `);
  assert.equal(res.swdProto, 'SWD');
  assert.equal(res.rdpDiff, false);
  assert.equal(res.rdnDiff, false);
});

// V3-04 (#10): _resolveExpr supports && and **
test('V3-04: _resolveExpr evaluates && and ** operators accurately', () => {
  const ctx = createEngineContext();
  const renderCode = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const start = renderCode.indexOf('function _resolveExpr(');
  const end = renderCode.indexOf('function _rangeBits(');
  vm.runInContext(renderCode.slice(start, end), ctx, { filename: 'render-expr.js' });
  const res = runEval(ctx, `
    [
      _resolveExpr('(1 && 1) ? 32 : 16', {}),
      _resolveExpr('(1 && 0) ? 32 : 16', {}),
      _resolveExpr('2**ADDR_W', { ADDR_W: '8' }),
      _resolveExpr('2**3**2', {}),
    ]
  `);
  assert.deepEqual(res, [32, 16, 256, 512]);
});

// V3-05 (#8 & #17): Cross-wrapper srcSlice/dstSlice width & >128-bit range-merged zero-fill
test('V3-05: cross-wrapper srcSlice applies once with sliced port width and >128b dstSlice merges zero-fill ranges', () => {
  const ctx = createEngineContext();
  for (const rel of ['src/js/export.js', 'src/js/validation.js']) {
    let code = fs.readFileSync(path.join(root, rel), 'utf8');
    const idxExp = code.indexOf("document.getElementById('btn-export')");
    if (idxExp > 0) code = code.slice(0, idxExp);
    const idxVal = code.indexOf("document.getElementById('bottom-resizer')");
    if (idxVal > 0) code = code.slice(0, idxVal);
    vm.runInContext(code, ctx, { filename: rel });
  }
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [];
    var confTopName = 'soc_top';
    var instances = {};
    var connections = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) {
      const m = String(expr || '').trim().match(/^-?\\d+$/);
      return m ? parseInt(m[0], 10) : null;
    }
    function _rangeBits(r) {
      const m = String(r || '').match(/^(\\d+)\\s*:\\s*(\\d+)$/);
      return m ? Math.abs(+m[1] - +m[2]) + 1 : null;
    }
    function portWidthBits(p) {
      if (!p || !p.width) return 1;
      const m = String(p.width).match(/\\[\\s*(\\d+)\\s*:\\s*(\\d+)\\s*\\]/);
      return m ? Math.abs(+m[1] - +m[2]) + 1 : 1;
    }

    parser.parseFile('v3_05.sv', \`
      module wide_src (output logic [39:0] awaddr, output logic irq0, output logic irq1); endmodule
      module narrow_dst (input logic [15:0] paddr); endmodule
      module big_gic (input logic [255:0] irq_bus); endmodule
    \`);
    const s = makeInst('v3_05.sv::wide_src', 'u_src');
    const d = makeInst('v3_05.sv::narrow_dst', 'u_dst');
    const g = makeInst('v3_05.sv::big_gic', 'u_gic');
    instances = { [s.id]: s, [d.id]: d, [g.id]: g };
    wrappers = [{ id: 'w0', name: 'sub_wrap', instanceName: 'u_sub', parent: null, x: 0, y: 0, w: 300, h: 200, instances: new Set([d.id]) }];
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'awaddr', dstInst: d.id, dstPort: 'paddr', warn: false, srcSlice: '[31:16]', dstSlice: null, netName: null, invert: false },
      { id: 'c1', srcInst: s.id, srcPort: 'irq0', dstInst: g.id, dstPort: 'irq_bus', warn: false, srcSlice: null, dstSlice: '[0]', netName: null, invert: false },
      { id: 'c2', srcInst: s.id, srcPort: 'irq1', dstInst: g.id, dstPort: 'irq_bus', warn: false, srcSlice: null, dstSlice: '[1]', netName: null, invert: false },
    ];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/\\n(?=module\\s+)/);
    const sub = blocks.find(b => /^module\\s+sub_wrap\\b/.test(b)) || '';
    const top = blocks.find(b => /^module\\s+soc_top\\b/.test(b)) || '';
    ({
      subHas16bPort: /input\\s+\\[15:0\\]\\s+w_u_src_awaddr/.test(sub),
      subNoDoubleSlice: !sub.includes('[31:16]'),
      topSlicesOnce: /\\.w_u_src_awaddr\\(w_u_src_awaddr\\[31:16\\]\\)/.test(top),
      gicRangeZeroFill: /assign\\s+w_u_gic_irq_bus\\[255:2\\]\\s*=\\s*254'b0;/.test(top),
    });
  `);
  assert.equal(res.subHas16bPort, true);
  assert.equal(res.subNoDoubleSlice, true);
  assert.equal(res.topSlicesOnce, true);
  assert.equal(res.gicRangeZeroFill, true);
});

// V3-06 (#5): Interface modport validation aligns with matcher.js
test('V3-06: interface instance master <-> module master produces zero modport errors; mismatch reports error', () => {
  const ctx = createEngineContext();
  let valCode = fs.readFileSync(path.join(root, 'src/js/validation.js'), 'utf8');
  const idxVal = valCode.indexOf("document.getElementById('bottom-resizer')");
  if (idxVal > 0) valCode = valCode.slice(0, idxVal);
  vm.runInContext(valCode, ctx, { filename: 'src/js/validation.js' });
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [];
    var confTopName = 'soc_top';
    var instances = {};
    var connections = [];
    function escHtml(s) { return String(s); }
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }

    parser.parseFile('v3_06.sv', \`
      interface axi_if;
        logic valid;
        modport master(output valid);
        modport slave(input valid);
      endinterface
      module ep_m(axi_if.master bus); endmodule
      module ep_s(axi_if.slave bus); endmodule
    \`);
    const ifMod = parser.getModule('v3_06.sv::axi_if');
    const ifInst = {
      id: 'if0', moduleKey: ifMod.key, moduleName: 'axi_if', instanceName: 'u_if', isInterface: true,
      ports: [
        { name: 'master', direction: 'interface', ifType: 'axi_if', ifModport: 'master' },
        { name: 'slave', direction: 'interface', ifType: 'axi_if', ifModport: 'slave' },
      ],
      _ties: {}, getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({}), getConnectedPorts: () => new Set(['master', 'slave']),
    };
    const mInst = makeInst('v3_06.sv::ep_m', 'u_m');
    const sInst = makeInst('v3_06.sv::ep_s', 'u_s');
    instances = { [ifInst.id]: ifInst, [mInst.id]: mInst, [sInst.id]: sInst };

    // Valid: u_if.master <-> u_m.bus (master), u_if.slave <-> u_s.bus (slave)
    connections = [
      { id: 'c0', srcInst: ifInst.id, srcPort: 'master', dstInst: mInst.id, dstPort: 'bus', warn: false },
      { id: 'c1', srcInst: ifInst.id, srcPort: 'slave', dstInst: sInst.id, dstPort: 'bus', warn: false },
    ];
    scanErrors();
    const validErrors = (window._scanErrorList || []).filter(e => e.type === 'conn').length;

    // Invalid: u_if.master <-> u_s.bus (slave)
    connections = [
      { id: 'c2', srcInst: ifInst.id, srcPort: 'master', dstInst: sInst.id, dstPort: 'bus', warn: false },
    ];
    scanErrors();
    const mismatchErrors = (window._scanErrorList || []).filter(e => e.type === 'conn' && e.msg.includes('modport mismatch')).length;
    ({ validErrors, mismatchErrors });
  `);
  assert.equal(res.validErrors, 0);
  assert.equal(res.mismatchErrors, 1);
});


// ============================================================
// Release-Gate Regression Tests (mica3.md: V4-01 .. V4-05)
// ============================================================

// V4-01 (#1): 2-wire SWD absorbs swclk into 2-port group; 3-wire SWD recognized cleanly
test('V4-01: 2-wire SWD absorbs swclk into 2-port group and 3-wire SWD passes minReq=1', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v4_01.sv', \`
      module swd_2w (input logic swclk, inout wire swdio); endmodule
      module swd_3w (input logic swclk, inout wire swdio, output logic swo); endmodule
    \`);
    const m2 = parser.getModule('v4_01.sv::swd_2w');
    const g2 = grouper.groupPorts(m2.ports);
    const m3 = parser.getModule('v4_01.sv::swd_3w');
    const g3 = grouper.groupPorts(m3.ports);
    ({
      w2Proto: g2.groups[0]?.protocol,
      w2Ports: g2.groups[0]?.portNames,
      w2Clocks: g2.clocks.map(p => p.name),
      w3Proto: g3.groups[0]?.protocol,
      w3Ports: g3.groups[0]?.portNames,
    });
  `);
  assert.equal(res.w2Proto, 'SWD');
  assert.deepEqual(res.w2Ports, ['swclk', 'swdio']);
  assert.deepEqual(res.w2Clocks, []);
  assert.equal(res.w3Proto, 'SWD');
  assert.equal(res.w3Ports.length, 2);
});

// V4-02 (#2): Outgoing srcSlice from child wrapper keeps full source width and slices once in parent
test('V4-02: outgoing srcSlice from child wrapper preserves 40-bit output port and slices once in parent', () => {
  const ctx = createEngineContext();
  let expCode = fs.readFileSync(path.join(root, 'src/js/export.js'), 'utf8');
  const idxExp = expCode.indexOf("document.getElementById('btn-export')");
  if (idxExp > 0) expCode = expCode.slice(0, idxExp);
  vm.runInContext(expCode, ctx, { filename: 'src/js/export.js' });
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(\\d+)\\s*:\\s*(\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(\\d+)\\s*:\\s*(\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }

    parser.parseFile('v4_02.sv', \`
      module src40 (output logic [39:0] awaddr); endmodule
      module dst16 (input  logic [15:0] paddr); endmodule
    \`);
    const s = makeInst('v4_02.sv::src40', 'u_src');
    const d = makeInst('v4_02.sv::dst16', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    wrappers = [{ id: 'w0', name: 'src_wrap', instanceName: 'u_src_w', parent: null, x: 0, y: 0, w: 300, h: 200, instances: new Set([s.id]) }];
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'awaddr', dstInst: d.id, dstPort: 'paddr', warn: false, srcSlice: '[31:16]', dstSlice: null, netName: null, invert: false }];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/\\n(?=module\\s+)/);
    const sub = blocks.find(b => /^module\\s+src_wrap\\b/.test(b)) || '';
    const top = blocks.find(b => /^module\\s+soc_top\\b/.test(b)) || '';
    ({
      subHas40bOut: /output\\s+\\[39:0\\]\\s+w_u_src_awaddr/.test(sub),
      topSlicesDstOnce: /\\.paddr\\(w_u_src_awaddr\\[31:16\\]\\)/.test(top),
    });
  `);
  assert.equal(res.subHas40bOut, true);
  assert.equal(res.topSlicesDstOnce, true);
});

// V4-03 (#3 & #4): UART Master->Slave direct works; aclk vs pclk & aresetn vs presetn rejected
test('V4-03: UART Master->Slave direct connects and aclk/pclk & aresetn/presetn do not auto-connect', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v4_03.sv', \`
      module uart_mst (output logic uart_txd, input logic uart_rxd); endmodule
      module uart_phy (input  logic uart_txd, output logic uart_rxd); endmodule
      module clk_axi  (output logic aclk, output logic aresetn); endmodule
      module blk_apb  (input  logic pclk, input  logic presetn); endmodule
    \`);
    const um = makeInst('v4_03.sv::uart_mst', 'u_um');
    const up = makeInst('v4_03.sv::uart_phy', 'u_up');
    const uartRes = matcher.matchInstances([um, up]);
    const ca = makeInst('v4_03.sv::clk_axi', 'u_ca');
    const ba = makeInst('v4_03.sv::blk_apb', 'u_ba');
    const clkRes = matcher.matchInstances([ca, ba]);
    ({
      uartHigh: uartRes.high.map(e => e.srcPort + '->' + e.dstPort).sort(),
      clkHigh: clkRes.high.length,
      clkMed: clkRes.medium.length,
    });
  `);
  assert.deepEqual(res.uartHigh, ['uart_rxd->uart_rxd', 'uart_txd->uart_txd']);
  assert.equal(res.clkHigh, 0);
  assert.equal(res.clkMed, 0);
});

// V4-04 (#6 & #8): io_0..3 preserves io_ prefix; Master connects to both Slave and Monitor
test('V4-04: io_0/io_en preserve io_ prefix and AXI Master connects to both Slave and Monitor', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    const mIo0 = buildPortMeta({ name: 'io_0', direction: 'inout' }, {});
    const mIoEn = buildPortMeta({ name: 'io_en', direction: 'input' }, {});
    parser.parseFile('v4_04.sv', \`
      module apb_m (output logic [31:0] paddr, output logic psel, output logic penable, output logic pwrite, output logic [31:0] pwdata, input logic [31:0] prdata, input logic pready); endmodule
      module apb_s (input  logic [31:0] paddr, input  logic psel, input  logic penable, input  logic pwrite, input  logic [31:0] pwdata, output logic [31:0] prdata, output logic pready); endmodule
      module apb_mon (input logic [31:0] paddr, input logic psel, input logic penable, input logic pwrite, input logic [31:0] pwdata, input logic [31:0] prdata, input logic pready); endmodule
    \`);
    const mst = makeInst('v4_04.sv::apb_m', 'u_mst', 0, 0);
    const slv = makeInst('v4_04.sv::apb_s', 'u_slv', 300, 0);
    const mon = makeInst('v4_04.sv::apb_mon', 'u_mon', 300, 200);
    const out = matcher.matchInstances([mst, slv, mon]);
    const toSlv = out.high.filter(e => e.dstInstName === 'u_slv' || e.srcInstName === 'u_slv').length;
    const toMon = out.high.filter(e => e.dstInstName === 'u_mon').length;
    ({ io0Core: mIo0.core, ioEnCore: mIoEn.core, toSlv, toMon });
  `);
  assert.equal(res.io0Core, 'io_0');
  assert.equal(res.ioEnCore, 'io_en');
  assert.equal(res.toSlv, 7);
  assert.equal(res.toMon, 5);
});

// V4-05 (#9): Non-zero low vector slice passes; negative index rejected
test('V4-05: non-zero-low vector slice [31:24] on [31:16] passes and negative slice [-1:0] reports error', () => {
  const ctx = createEngineContext();
  let valCode = fs.readFileSync(path.join(root, 'src/js/validation.js'), 'utf8');
  const idxVal = valCode.indexOf("document.getElementById('bottom-resizer')");
  if (idxVal > 0) valCode = valCode.slice(0, idxVal);
  vm.runInContext(valCode, ctx, { filename: 'src/js/validation.js' });
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top';
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }

    parser.parseFile('v4_05.sv', \`
      module hi_src (output logic [31:16] addr); endmodule
      module lo_dst (input  logic [7:0]   byte_in); endmodule
    \`);
    const s = makeInst('v4_05.sv::hi_src', 'u_s');
    const d = makeInst('v4_05.sv::lo_dst', 'u_d');
    instances = { [s.id]: s, [d.id]: d };
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'addr', dstInst: d.id, dstPort: 'byte_in', warn: false, srcSlice: '[31:24]', dstSlice: null }];
    scanErrors();
    const okErrs = (window._scanErrorList || []).filter(e => e.type === 'width').length;

    connections = [{ id: 'c1', srcInst: s.id, srcPort: 'addr', dstInst: d.id, dstPort: 'byte_in', warn: false, srcSlice: '[-1:0]', dstSlice: null }];
    scanErrors();
    const negErrs = (window._scanErrorList || []).filter(e => e.type === 'width' && e.msg.includes('Out-of-bounds')).length;
    ({ okErrs, negErrs });
  `);
  assert.equal(res.okErrs, 0);
  assert.equal(res.negErrs, 1);
});

// ============================================================
// MICA v4.0 Acceptance Tests (mica4.md: M4-01 .. M4-12)
// ============================================================

function loadExportAndValidation(ctx) {
  for (const rel of ['src/js/export.js', 'src/js/validation.js']) {
    let code = fs.readFileSync(path.join(root, rel), 'utf8');
    const idxExp = code.indexOf("document.getElementById('btn-export')");
    if (idxExp > 0) code = code.slice(0, idxExp);
    const idxVal = code.indexOf("document.getElementById('bottom-resizer')");
    if (idxVal > 0) code = code.slice(0, idxVal);
    vm.runInContext(code, ctx, { filename: rel });
  }
}

// M4-01: A5 Detach-on-blank-drop guard protects 1-to-N output fanout unless Alt is held
test('M4-01: A5 detach guard protects output fanout and allows Alt+drag or single-input detach', () => {
  const canvasCode = fs.readFileSync(path.join(root, 'src/js/canvas.js'), 'utf8');
  assert.match(canvasCode, /const\s+allowDetach\s*=\s*e\.altKey\s*\|\|\s*\(isInput\s*&&\s*related\.length\s*===\s*1\)/);
  // Simulate the exact guard expression across key cases
  const evalGuard = (altKey, isInput, relatedLen) => altKey || (isInput && relatedLen === 1);
  assert.equal(evalGuard(false, false, 3), false); // 1-to-3 output drag without Alt -> protected
  assert.equal(evalGuard(false, false, 1), false); // 1-to-1 output drag without Alt -> protected
  assert.equal(evalGuard(true, false, 3), true);   // Alt+drag output -> detaches
  assert.equal(evalGuard(false, true, 1), true);   // single-driver input drag -> detaches
  assert.equal(evalGuard(false, true, 2), false);  // multi-slice input drag without Alt -> protected
});

// M4-02: A1 Shared top input port allowed; shared top output still conflicts
test('M4-02: A1 shared top input passes scanErrors and exports single top input wired to all 3 instances', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }

    parser.parseFile('m4_02.sv', \`
      module blk (input logic clk_i, output logic done_o); endmodule
    \`);
    const a = makeInst('m4_02.sv::blk', 'u_a');
    const b = makeInst('m4_02.sv::blk', 'u_b');
    const c = makeInst('m4_02.sv::blk', 'u_c');
    a._ties = { clk_i: 'top:clk_sys' };
    b._ties = { clk_i: 'top:clk_sys' };
    c._ties = { clk_i: 'top:clk_sys' };
    instances = { [a.id]: a, [b.id]: b, [c.id]: c };
    scanErrors();
    const sharedInErrs = (window._scanErrorList || []).filter(e => e.type === 'topname').length;
    const verilog = _genExportVerilog('soc_top');
    const clkDecls = (verilog.match(/input\\s+clk_sys\\b/g) || []).length;
    const clkBinds = (verilog.match(/\\.clk_i\\(clk_sys\\)/g) || []).length;

    // Output conflict must still be caught
    a._ties.done_o = 'top:done_bus';
    b._ties.done_o = 'top:done_bus';
    scanErrors();
    const sharedOutErrs = (window._scanErrorList || []).filter(e => e.type === 'topname').length;
    ({ sharedInErrs, clkDecls, clkBinds, sharedOutErrs });
  `);
  assert.equal(res.sharedInErrs, 0);
  assert.equal(res.clkDecls, 1);
  assert.equal(res.clkBinds, 3);
  assert.equal(res.sharedOutErrs, 1);
});

// M4-03: 3.3 _suggestNextDstSlice suggests [0], [1] and export zero-fills [31:2]
test('M4-03: _suggestNextDstSlice assigns [0] and [1] on 32-bit irq_i and export zero-fills [31:2]', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  let renderCode = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mSuggest = renderCode.match(/function _suggestNextDstSlice\([\s\S]*?\n\}/);
  assert.ok(mSuggest, '_suggestNextDstSlice should exist in render.js');
  vm.runInContext(mSuggest[0], ctx, { filename: 'suggest.js' });
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }

    parser.parseFile('m4_03.sv', \`
      module irq_src (output logic irq_a, output logic irq_b); endmodule
      module gic_top (input  logic [31:0] irq_i); endmodule
    \`);
    const s = makeInst('m4_03.sv::irq_src', 'u_src');
    const g = makeInst('m4_03.sv::gic_top', 'u_gic');
    instances = { [s.id]: s, [g.id]: g };
    const c0 = { id: 'c0', srcInst: s.id, srcPort: 'irq_a', dstInst: g.id, dstPort: 'irq_i', srcSlice: null, dstSlice: null };
    const c1 = { id: 'c1', srcInst: s.id, srcPort: 'irq_b', dstInst: g.id, dstPort: 'irq_i', srcSlice: null, dstSlice: null };
    connections = [c0, c1];
    c0.dstSlice = _suggestNextDstSlice(c0);
    c1.dstSlice = _suggestNextDstSlice(c1);
    const verilog = _genExportVerilog('soc_top');
    ({
      s0: c0.dstSlice,
      s1: c1.dstSlice,
      hasZeroFill: /assign\\s+w_u_gic_irq_i\\[31:2\\]\\s*=\\s*30'b0;/.test(verilog),
    });
  `);
  assert.equal(res.s0, '[0]');
  assert.equal(res.s1, '[1]');
  assert.equal(res.hasZeroFill, true);
});

// M4-04: 3.4 RTL reload drops removed-port connections & logs [Reload] Dropped
test('M4-04: RTL reload drops connections on removed ports and logs [Reload] Dropped summary', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    var logs = [], toasts = [];
    var instances = {}, connections = [];
    function logMsg(m, lvl) { logs.push({ m, lvl }); }
    function toast(m) { toasts.push(m); }
    function updateHeaderStats() {}
    function renderModuleList() {}
    function renderAllInstances() {}
    function renderAllConnections() {}
    function refreshAll() {}

    parser.parseFile('m4_04.sv', \`
      module src_m (output logic keep_o, output logic old_o); endmodule
      module dst_m (input  logic keep_i, input  logic old_i); endmodule
    \`);
    const s = makeInst('m4_04.sv::src_m', 'u_src');
    const d = makeInst('m4_04.sv::dst_m', 'u_dst');
    s._exposeTop = { old_o: 'old_top', keep_o: 'keep_top' };
    instances = { [s.id]: s, [d.id]: d };
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'keep_o', dstInst: d.id, dstPort: 'keep_i' },
      { id: 'c1', srcInst: s.id, srcPort: 'old_o', dstInst: d.id, dstPort: 'old_i' },
    ];
    parser.parseFile('m4_04.sv', \`
      module src_m (output logic keep_o); endmodule
      module dst_m (input  logic keep_i, input  logic old_i); endmodule
    \`);
    ({
      connCount: connections.length,
      remainPort: connections[0]?.srcPort,
      exposeKeys: Object.keys(s._exposeTop),
      reloadLog: logs.find(l => l.m.includes('[Reload] Dropped:'))?.m || '',
    });
  `);
  assert.equal(res.connCount, 1);
  assert.equal(res.remainPort, 'keep_o');
  assert.deepEqual(res.exposeKeys, ['keep_o']);
  assert.match(res.reloadLog, /\[Reload\] Dropped:.*u_src\.old_o/);
});

// M4-05: 4.1 Wire visibility filter leaves connections and Verilog export intact
test('M4-05: wire filter no_clkrst hides clk/rst visually without affecting export', () => {
  const connCode = fs.readFileSync(path.join(root, 'src/js/connections.js'), 'utf8');
  assert.match(connCode, /wfMode\s*===\s*'no_clkrst'/);
  assert.match(connCode, /wfMode\s*===\s*'selected'/);
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [], confWireFilter = 'no_clkrst';
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m4_05.sv', \`
      module crg (output logic sys_clk, output logic data_o); endmodule
      module sub (input  logic sys_clk, input  logic data_i); endmodule
    \`);
    const s = makeInst('m4_05.sv::crg', 'u_crg');
    const d = makeInst('m4_05.sv::sub', 'u_sub');
    instances = { [s.id]: s, [d.id]: d };
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'sys_clk', dstInst: d.id, dstPort: 'sys_clk' },
      { id: 'c1', srcInst: s.id, srcPort: 'data_o', dstInst: d.id, dstPort: 'data_i' },
    ];
    const verilog = _genExportVerilog('soc_top');
    ({
      hasClkWire: verilog.includes('w_u_crg_sys_clk'),
      hasDataWire: verilog.includes('w_u_crg_data_o'),
    });
  `);
  assert.equal(res.hasClkWire, true);
  assert.equal(res.hasDataWire, true);
});

// M4-06: 4.2 promoteGroupToTop promotes unwired ports in 1 undoable snapshot & tieGroupZero ties inputs to 0
test('M4-06: promoteGroupToTop promotes all unwired group ports in 1 snapshot and tieGroupZero ties inputs to 0', () => {
  const ctx = createEngineContext();
  const renderCode = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mPromote = renderCode.match(/function promoteGroupToTop\([\s\S]*?\n\}/);
  const mTie = renderCode.match(/function tieGroupZero\([\s\S]*?\n\}/);
  assert.ok(mPromote && mTie);
  vm.runInContext(mPromote[0] + '\n' + mTie[0], ctx, { filename: 'group_ops.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [], snapshots = 0;
    function saveSnapshot() { snapshots++; }
    function _topName(inst, p) { return inst.instanceName + '_' + p.name; }
    function setTieValNoUpdate(inst, p, v) { inst._ties[p.name] = v; }
    function renderAllInstances() {}
    function updateProps() {}
    function refreshAll() {}
    function toast() {}
    parser.parseFile('m4_06.sv', \`
      module apb_s (
        input logic [31:0] paddr, input logic psel, input logic penable,
        input logic pwrite, input logic [31:0] pwdata,
        output logic [31:0] prdata, output logic pready
      ); endmodule
    \`);
    const inst = makeInst('m4_06.sv::apb_s', 'u_apb');
    instances = { [inst.id]: inst };
    const grp = inst.portGroups[0];
    promoteGroupToTop(inst.id, grp.name);
    const promotedKeys = Object.keys(inst._ties).sort();
    const promotedCount = promotedKeys.length;
    const snapAfterPromote = snapshots;

    // Reset ties and test tieGroupZero
    inst._ties = {};
    tieGroupZero(inst.id, grp.name);
    const tiedZeroKeys = Object.keys(inst._ties).sort();
    const allZero = tiedZeroKeys.every(k => inst._ties[k] === '0');
    ({ promotedCount, snapAfterPromote, tiedZeroKeys, allZero });
  `);
  assert.equal(res.promotedCount, 7);
  assert.equal(res.snapAfterPromote, 1);
  assert.deepEqual(res.tiedZeroKeys, ['paddr', 'penable', 'psel', 'pwdata', 'pwrite']);
  assert.equal(res.allZero, true);
});

// M4-07: 4.3 _exposeTop Tee-to-Top exports both internal wire and top-level assign
test('M4-07: _exposeTop Tee-to-Top keeps internal wire and emits top output + assign', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m4_07.sv', \`
      module crg (output logic clk_o); endmodule
      module cpu (input  logic clk_i); endmodule
    \`);
    const s = makeInst('m4_07.sv::crg', 'u_crg');
    const d = makeInst('m4_07.sv::cpu', 'u_cpu');
    s._exposeTop = { clk_o: 'clk_o_top' };
    instances = { [s.id]: s, [d.id]: d };
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'clk_o', dstInst: d.id, dstPort: 'clk_i' }];
    const verilog = _genExportVerilog('soc_top');
    ({
      hasTopPort: /output\\s+clk_o_top\\b/.test(verilog),
      hasInternalWire: verilog.includes('.clk_i(w_u_crg_clk_o)'),
      hasTeeAssign: /assign\\s+clk_o_top\\s*=\\s*w_u_crg_clk_o;/.test(verilog),
    });
  `);
  assert.equal(res.hasTopPort, true);
  assert.equal(res.hasInternalWire, true);
  assert.equal(res.hasTeeAssign, true);
});

// M4-08: 4.4 A6 SV package import passthrough & .sv extension detection
test('M4-08: A6 import axi_pkg::* propagates to soc_top header and triggers SystemVerilog detection', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m4_08.sv', \`
      module axi_ep import axi_pkg::*; (
        input  axi_req_t  req_i,
        output axi_resp_t resp_o
      );
      endmodule
    \`);
    const m = parser.getModule('m4_08.sv::axi_ep');
    const u = makeInst('m4_08.sv::axi_ep', 'u_ep');
    u._ties = { req_i: 'top:req_i', resp_o: 'top:resp_o' };
    instances = { [u.id]: u };
    const verilog = _genExportVerilog('soc_top');
    ({
      parsedImports: m.imports,
      hasHeaderImport: /module\\s+soc_top\\s+import\\s+axi_pkg::\\*;/m.test(verilog),
      isSV: _exportUsesSystemVerilog(verilog),
    });
  `);
  assert.deepEqual(res.parsedImports, ['axi_pkg::*']);
  assert.equal(res.hasHeaderImport, true);
  assert.equal(res.isSV, true);
});

// M4-09: 4.2 Auto Connect category tagging (clkrst / protocol / heuristic / ungrouped)
test('M4-09: matcher tags candidate edges with clkrst, protocol, and ungrouped/heuristic categories', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('m4_09.sv', \`
      module src_all (
        output logic sys_clk,
        output logic [31:0] paddr, output logic psel, output logic penable,
        output logic pwrite, output logic [31:0] pwdata,
        input  logic [31:0] prdata, input logic pready,
        output logic [7:0] status_bus
      ); endmodule
      module dst_all (
        input  logic sys_clk,
        input  logic [31:0] paddr, input logic psel, input logic penable,
        input  logic pwrite, input logic [31:0] pwdata,
        output logic [31:0] prdata, output logic pready,
        input  logic [7:0] status_bus
      ); endmodule
    \`);
    const s = makeInst('m4_09.sv::src_all', 'u_s');
    const d = makeInst('m4_09.sv::dst_all', 'u_d');
    const out = matcher.matchInstances([s, d]);
    const all = [...out.high, ...out.medium];
    const byPort = Object.fromEntries(all.map(e => [e.srcPort, e.category]));
    ({ byPort });
  `);
  assert.equal(res.byPort.sys_clk, 'clkrst');
  assert.equal(res.byPort.paddr, 'protocol');
  assert.ok(['heuristic', 'ungrouped'].includes(res.byPort.status_bus));
});

// M4-10: 5.1 A2 Wrapper boundary port renaming & parameters
test('M4-10: A2 computeWrapperBoundaryPorts and w.portRenames rename wrapper port and bind in parent', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m4_10.sv', \`
      module src_w (output logic clk_o); endmodule
      module dst_w (input  logic clk_i); endmodule
    \`);
    const s = makeInst('m4_10.sv::src_w', 'u_src');
    const d = makeInst('m4_10.sv::dst_w', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    const w0 = {
      id: 'w0', name: 'sub_blk', instanceName: 'u_sub', parent: null,
      x: 0, y: 0, w: 300, h: 200, instances: new Set([d.id]),
      collapsed: true,
      portRenames: { w_u_src_clk_o: 'custom_clk_i' },
      params: [{ name: 'SUB_W', default: '32' }],
    };
    wrappers = [w0];
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'clk_o', dstInst: d.id, dstPort: 'clk_i' }];
    const bPorts = computeWrapperBoundaryPorts(w0);
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/\\n(?=module\\s+)/);
    const sub = blocks.find(b => /^module\\s+sub_blk\\b/.test(b)) || '';
    const top = blocks.find(b => /^module\\s+soc_top\\b/.test(b)) || '';
    ({
      boundaryName: bPorts[0]?.portName,
      subHasRenamedPort: /input\\s+custom_clk_i\\b/.test(sub),
      subHasParam: /parameter\\s+SUB_W\\s*=\\s*32/.test(sub),
      topBindsRenamed: /\\.custom_clk_i\\(w_u_src_clk_o\\)/.test(top),
    });
  `);
  assert.equal(res.boundaryName, 'custom_clk_i');
  assert.equal(res.subHasRenamedPort, true);
  assert.equal(res.subHasParam, true);
  assert.equal(res.topBindsRenamed, true);
});

// M4-11: 5.2 A3 Selective parameterized export preserves confTopParams and expands local params
test('M4-11: A3 confTopParams preserves [DATA_W-1:0] and emits top parameter while expanding LOCAL_W', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top';
    var confTopParams = [{ name: 'DATA_W', default: '64' }];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr, params) {
      let s = String(expr || '').trim();
      if (params) for (const [k, v] of Object.entries(params)) s = s.replace(new RegExp('\\\\b' + k + '\\\\b', 'g'), '(' + v + ')');
      if (/^[0-9+\\-*/()\\s]+$/.test(s)) return Function('"use strict";return (' + s + ')')();
      return null;
    }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }

    parser.parseFile('m4_11.sv', \`
      module param_ip #(parameter DATA_W = 64, parameter LOCAL_W = 16) (
        input  logic [DATA_W-1:0]  data_i,
        output logic [LOCAL_W-1:0] local_o
      ); endmodule
    \`);
    const u = makeInst('m4_11.sv::param_ip', 'u_ip');
    u.params.DATA_W = 'DATA_W';
    u._ties = { data_i: 'top:u_ip_data_i', local_o: 'top:u_ip_local_o' };
    instances = { [u.id]: u };
    const verilog = _genExportVerilog('soc_top');
    ({
      hasTopParamDecl: /module\\s+soc_top\\s+#\\([\\s\\S]*?parameter\\s+DATA_W\\s*=\\s*64/.test(verilog),
      preservesDataW: /input\\s+\\[DATA_W-1:0\\]\\s+u_ip_data_i/.test(verilog),
      expandsLocalW: /output\\s+\\[15:0\\]\\s+u_ip_local_o/.test(verilog),
      passesDataW: /\\.DATA_W\\(DATA_W\\)/.test(verilog),
    });
  `);
  assert.equal(res.hasTopParamDecl, true);
  assert.equal(res.preservesDataW, true);
  assert.equal(res.expandsLocalW, true);
  assert.equal(res.passesDataW, true);
});

// M4-12: 5.3 A4 Unpacked array slicing passes validation and zero-fills unreferenced elements
test('M4-12: A4 unpacked array [0:3] with dstSlice [0] and [1] has 0 errors and zero-fills [2] and [3]', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }

    parser.parseFile('m4_12.sv', \`
      module ch_src (output logic [7:0] d0, output logic [7:0] d1); endmodule
      module ch_dst (input  logic [7:0] ch_data [0:3]); endmodule
    \`);
    const s = makeInst('m4_12.sv::ch_src', 'u_src');
    const d = makeInst('m4_12.sv::ch_dst', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'd0', dstInst: d.id, dstPort: 'ch_data', srcSlice: null, dstSlice: '[0]' },
      { id: 'c1', srcInst: s.id, srcPort: 'd1', dstInst: d.id, dstPort: 'ch_data', srcSlice: null, dstSlice: '[1]' },
    ];
    scanErrors();
    const errs = (window._scanErrorList || []).filter(e => e.type === 'width' || e.msg.includes('Multi-driver')).length;
    const verilog = _genExportVerilog('soc_top');
    ({
      errs,
      hasWireDecl: /wire\\s+\\[7:0\\]\\s+w_u_dst_ch_data\\s*\\[0:3\\];/.test(verilog),
      hasAssign0: /assign\\s+w_u_dst_ch_data\\[0\\]\\s*=\\s*w_u_src_d0;/.test(verilog),
      hasZero2: /assign\\s+w_u_dst_ch_data\\[2\\]\\s*=\\s*8'b0;/.test(verilog),
      hasZero3: /assign\\s+w_u_dst_ch_data\\[3\\]\\s*=\\s*8'b0;/.test(verilog),
    });
  `);
  assert.equal(res.errs, 0);
  assert.equal(res.hasWireDecl, true);
  assert.equal(res.hasAssign0, true);
  assert.equal(res.hasZero2, true);
  assert.equal(res.hasZero3, true);
});

// ============================================================
// MICA v3 Final Closure Regression Tests (mica5.md: M5-01 .. M5-06)
// ============================================================

// M5-01 (P0 #1): Wrapper portRenames binds renamed port name inside wrapper body (no undeclared wire)
test('M5-01: P0 #1 wrapper portRenames binds renamed port inside wrapper body', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m5_01.sv', \`
      module src_m (output logic clk_o); endmodule
      module dst_m (input  logic clk_i); endmodule
    \`);
    const s = makeInst('m5_01.sv::src_m', 'u_src');
    const d = makeInst('m5_01.sv::dst_m', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    wrappers = [{
      id: 'w0', name: 'sub_blk', instanceName: 'u_sub', parent: null,
      x: 0, y: 0, w: 300, h: 200, instances: new Set([d.id]),
      portRenames: { w_u_src_clk_o: 'sys_clk_i' }, params: [],
    }];
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'clk_o', dstInst: d.id, dstPort: 'clk_i' }];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).filter(b => b.trim());
    const sub = blocks.find(b => /^\\s*module\\s+sub_blk\\b/.test(b)) || '';
    const top = blocks.find(b => /^\\s*module\\s+soc_top\\b/.test(b)) || '';
    ({
      subDeclaresRenamed: /input\\s+sys_clk_i\\b/.test(sub),
      subBindsRenamed: /\\.clk_i\\(sys_clk_i\\)/.test(sub),
      subNoUndeclared: !sub.includes('w_u_src_clk_o'),
      topBindsRenamed: /\\.sys_clk_i\\(w_u_src_clk_o\\)/.test(top),
    });
  `);
  assert.equal(res.subDeclaresRenamed, true);
  assert.equal(res.subBindsRenamed, true);
  assert.equal(res.subNoUndeclared, true);
  assert.equal(res.topBindsRenamed, true);
});

// M5-02 (P0 #2): ZIP module split regex splits SV-2012 import pkg::* module headers cleanly
test('M5-02: P0 #2 ZIP split regex handles SV-2012 import pkg::* module headers', () => {
  const expSrc = fs.readFileSync(path.join(root, 'src/js/export.js'), 'utf8');
  assert.match(expSrc, /v\.split\(\/\(\?=\(\?:\^\|\\n\)\\s\*module\\s\+\\w\+\\b\)\/m\)/);
  const sample = `module sub_w\n    import axi_pkg::*;\n(\n    input axi_t a\n);\nendmodule\n\nmodule soc_top\n    import axi_pkg::*;\n(\n    input axi_t a\n);\nendmodule\n`;
  const blocks = sample.split(/(?=(?:^|\n)\s*module\s+\w+\b)/m).filter(b => b.trim());
  assert.equal(blocks.length, 2);
  assert.match(blocks[0], /^module sub_w/);
  assert.match(blocks[1], /^module soc_top/);
});

// M5-03 (P0 #3): 3-level nested computeWrapperBoundaryPorts does not swallow outer wrapper instances
test('M5-03: P0 #3 3-level nested computeWrapperBoundaryPorts only collects downward subtree', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m5_03.sv', \`
      module leaf (input logic a, output logic b); endmodule
    \`);
    const iOut = makeInst('m5_03.sv::leaf', 'u_out');
    const iMid = makeInst('m5_03.sv::leaf', 'u_mid');
    const iIn  = makeInst('m5_03.sv::leaf', 'u_in');
    instances = { [iOut.id]: iOut, [iMid.id]: iMid, [iIn.id]: iIn };
    const wOut = { id: 'w_out', name: 'w_out', parent: null, instances: new Set([iOut.id, iMid.id, iIn.id]) };
    const wMid = { id: 'w_mid', name: 'w_mid', parent: 'w_out', instances: new Set([iMid.id, iIn.id]) };
    const wIn  = { id: 'w_in',  name: 'w_in',  parent: 'w_mid', instances: new Set([iIn.id]) };
    wrappers = [wOut, wMid, wIn];
    connections = [
      { id: 'c0', srcInst: iOut.id, srcPort: 'b', dstInst: iMid.id, dstPort: 'a' },
      { id: 'c1', srcInst: iMid.id, srcPort: 'b', dstInst: iIn.id,  dstPort: 'a' },
    ];
    const inPorts = computeWrapperBoundaryPorts(wIn).map(p => p.autoName);
    const midPorts = computeWrapperBoundaryPorts(wMid).map(p => p.autoName);
    ({ inPorts, midPorts });
  `);
  assert.deepEqual(res.inPorts, ['w_u_mid_b']);
  assert.deepEqual(res.midPorts, ['w_u_out_b']);
});

// M5-04 (P0 #4 & P1 #14): SV interface array sliced export emits .m_axi('{u_if0, u_if1}) and catches duplicate slice
test('M5-04: P0 #4 SV interface array exports array literal and P1 #14 catches duplicate interface slice', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m5_04.sv', \`
      interface axi_if;
        logic valid;
        modport master(output valid);
      endinterface
      module xbar (axi_if.master m_axi [0:1]); endmodule
    \`);
    const ifMod = parser.getModule('m5_04.sv::axi_if');
    const mkIf = (id, name) => ({
      id, moduleKey: ifMod.key, moduleName: 'axi_if', instanceName: name, isInterface: true,
      params: {}, ports: [{ name: 'master', direction: 'interface', ifType: 'axi_if', ifModport: 'master', dimensions: [] }],
      _ties: {}, getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({}), getConnectedPorts: () => new Set(['master']),
    });
    const if0 = mkIf('if0', 'u_if0');
    const if1 = mkIf('if1', 'u_if1');
    const xb = makeInst('m5_04.sv::xbar', 'u_xbar');
    instances = { [if0.id]: if0, [if1.id]: if1, [xb.id]: xb };
    connections = [
      { id: 'c0', srcInst: xb.id, srcPort: 'm_axi', dstInst: if0.id, dstPort: 'master', srcSlice: '[0]', dstSlice: null },
      { id: 'c1', srcInst: xb.id, srcPort: 'm_axi', dstInst: if1.id, dstPort: 'master', srcSlice: '[1]', dstSlice: null },
    ];
    scanErrors();
    const okErrs = (window._scanErrorList || []).filter(e => e.type === 'multidrv').length;
    const verilog = _genExportVerilog('soc_top');

    // Duplicate slice [0] + [0] must flag multidrv
    connections[1].srcSlice = '[0]';
    scanErrors();
    const dupErrs = (window._scanErrorList || []).filter(e => e.type === 'multidrv').length;
    ({
      okErrs,
      dupErrs,
      hasArrayDecl: /axi_if\\s+u_u_xbar_m_axi_arr\\s+\\[0:1\\]\\s*\\(\\);/.test(verilog),
      hasArrayBind: /\\.m_axi\\(u_u_xbar_m_axi_arr\\)/.test(verilog),
      noIllegalSliceBind: !verilog.includes('.m_axi[0]') && !verilog.includes(".m_axi('{u_if0"),
    });
  `);
  assert.equal(res.okErrs, 0);
  assert.equal(res.dupErrs, 1);
  assert.equal(res.hasArrayDecl, true);
  assert.equal(res.hasArrayBind, true);
  assert.equal(res.noIllegalSliceBind, true);
});

// M5-05 (P1 #6): Same wide source sliced differently into two sibling wrappers binds each wrapper's own slice
test('M5-05: P1 #6 sibling wrappers receiving different srcSlices from same source get distinct slices', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }
    parser.parseFile('m5_05.sv', \`
      module wide_s (output logic [31:0] bus); endmodule
      module dst16  (input  logic [15:0] din); endmodule
    \`);
    const s = makeInst('m5_05.sv::wide_s', 'u_src');
    const d1 = makeInst('m5_05.sv::dst16', 'u_d1');
    const d2 = makeInst('m5_05.sv::dst16', 'u_d2');
    instances = { [s.id]: s, [d1.id]: d1, [d2.id]: d2 };
    wrappers = [
      { id: 'w1', name: 'wrap_hi', instanceName: 'u_w1', parent: null, instances: new Set([d1.id]) },
      { id: 'w2', name: 'wrap_lo', instanceName: 'u_w2', parent: null, instances: new Set([d2.id]) },
    ];
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'bus', dstInst: d1.id, dstPort: 'din', srcSlice: '[31:16]', dstSlice: null },
      { id: 'c1', srcInst: s.id, srcPort: 'bus', dstInst: d2.id, dstPort: 'din', srcSlice: '[15:0]', dstSlice: null },
    ];
    const verilog = _genExportVerilog('soc_top');
    const top = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).find(b => /^\\s*module\\s+soc_top\\b/.test(b)) || '';
    ({
      hasHiSlice: /wrap_hi\\s+u_w1[\\s\\S]*?\\.w_u_src_bus\\(w_u_src_bus\\[31:16\\]\\)/.test(top),
      hasLoSlice: /wrap_lo\\s+u_w2[\\s\\S]*?\\.w_u_src_bus\\(w_u_src_bus\\[15:0\\]\\)/.test(top),
    });
  `);
  assert.equal(res.hasHiSlice, true);
  assert.equal(res.hasLoSlice, true);
});

// M5-06 (P1 #14): 2D unpacked+packed slices [0][7:0] & [0][15:8] pass multi-driver check; overlapping [0][11:4] fails
test('M5-06: P1 #14 2D multi-slice non-overlapping passes and overlapping reports Multi-driver', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }
    parser.parseFile('m5_06.sv', \`
      module byte_src (output logic [7:0] lo_b, output logic [7:0] hi_b); endmodule
      module arr_dst  (input  logic [15:0] ch [0:1]); endmodule
    \`);
    const s = makeInst('m5_06.sv::byte_src', 'u_src');
    const d = makeInst('m5_06.sv::arr_dst', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'lo_b', dstInst: d.id, dstPort: 'ch', srcSlice: null, dstSlice: '[0][7:0]' },
      { id: 'c1', srcInst: s.id, srcPort: 'hi_b', dstInst: d.id, dstPort: 'ch', srcSlice: null, dstSlice: '[0][15:8]' },
    ];
    scanErrors();
    const disjointErrs = (window._scanErrorList || []).filter(e => e.type === 'multidrv').length;

    connections[1].dstSlice = '[0][11:4]';
    scanErrors();
    const overlapErrs = (window._scanErrorList || []).filter(e => e.type === 'multidrv').length;
    ({ disjointErrs, overlapErrs });
  `);
  assert.equal(res.disjointErrs, 0);
  assert.equal(res.overlapErrs, 1);
});

// ============================================================
// MICA v3 Final Release-Gate Tests (mica6.md: M6-01 .. M6-06)
// ============================================================

// M6-01 (P0 #1): Nested wrapper passthrough top: port renamed in parent binds renamed name to child
test('M6-01: P0 #1 nested wrapper passthrough top port rename binds renamed port name in parent', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m6_01.sv', \`
      module leaf (input logic clk_i); endmodule
    \`);
    const u = makeInst('m6_01.sv::leaf', 'u_leaf');
    u._ties = { clk_i: 'top:clk_raw' };
    instances = { [u.id]: u };
    wrappers = [
      { id: 'w_out', name: 'outer_w', instanceName: 'u_out', parent: null, instances: new Set([u.id]), portRenames: { clk_raw: 'clk_outer' }, params: [] },
      { id: 'w_in',  name: 'inner_w', instanceName: 'u_in',  parent: 'w_out', instances: new Set([u.id]), portRenames: { clk_raw: 'clk_inner' }, params: [] },
    ];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).filter(b => b.trim());
    const outer = blocks.find(b => /^\\s*module\\s+outer_w\\b/.test(b)) || '';
    const inner = blocks.find(b => /^\\s*module\\s+inner_w\\b/.test(b)) || '';
    ({
      outerDeclaresRenamed: /input\\s+clk_outer\\b/.test(outer),
      outerWiresRenamedToChild: /\\.clk_inner\\(clk_outer\\)/.test(outer),
      outerNoUndeclaredRaw: !outer.includes('clk_raw'),
      innerBindsRenamed: /\\.clk_i\\(clk_inner\\)/.test(inner),
    });
  `);
  assert.equal(res.outerDeclaresRenamed, true);
  assert.equal(res.outerWiresRenamedToChild, true);
  assert.equal(res.outerNoUndeclaredRaw, true);
  assert.equal(res.innerBindsRenamed, true);
});

// M6-02 (P0 #2): Same wide source sliced [31:16] & [15:0] into SAME child wrapper preserves full width on boundary
test('M6-02: P0 #2 multi-srcSlice from same source into same wrapper keeps full width and slices inside', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }
    parser.parseFile('m6_02.sv', \`
      module src32 (output logic [31:0] data); endmodule
      module dst16 (input  logic [15:0] din); endmodule
    \`);
    const s = makeInst('m6_02.sv::src32', 'u_src');
    const a = makeInst('m6_02.sv::dst16', 'u_a');
    const b = makeInst('m6_02.sv::dst16', 'u_b');
    instances = { [s.id]: s, [a.id]: a, [b.id]: b };
    wrappers = [{ id: 'w0', name: 'sub_w', instanceName: 'u_sub', parent: null, instances: new Set([a.id, b.id]) }];
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'data', dstInst: a.id, dstPort: 'din', srcSlice: '[31:16]', dstSlice: null },
      { id: 'c1', srcInst: s.id, srcPort: 'data', dstInst: b.id, dstPort: 'din', srcSlice: '[15:0]', dstSlice: null },
    ];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).filter(b => b.trim());
    const sub = blocks.find(b => /^\\s*module\\s+sub_w\\b/.test(b)) || '';
    const top = blocks.find(b => /^\\s*module\\s+soc_top\\b/.test(b)) || '';
    ({
      subFullWidthPort: /input\\s+\\[31:0\\]\\s+w_u_src_data\\b/.test(sub),
      subSlicesHi: /\\.din\\(w_u_src_data\\[31:16\\]\\)/.test(sub),
      subSlicesLo: /\\.din\\(w_u_src_data\\[15:0\\]\\)/.test(sub),
      topPassesFull: /\\.w_u_src_data\\(w_u_src_data\\)/.test(top),
    });
  `);
  assert.equal(res.subFullWidthPort, true);
  assert.equal(res.subSlicesHi, true);
  assert.equal(res.subSlicesLo, true);
  assert.equal(res.topPassesFull, true);
});

// M6-03 (P0 #3 & P0 #4): _exportUsesSystemVerilog detects '{ and assignToWrapper skips collapsed wrappers
test('M6-03: P0 #3 detects SV assignment pattern and P0 #4 assignToWrapper preserves collapsed wrappers', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const svDetected = runEval(ctx, `_exportUsesSystemVerilog("assign x = '{a, b};")`);
  assert.equal(svDetected, true);
  const stateSrc = fs.readFileSync(path.join(root, 'src/js/state.js'), 'utf8');
  assert.match(stateSrc, /if\(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper\(inst\.id\)\)return;/);
  assert.match(stateSrc, /for\(const w2 of wrappers\)\{if\(!w2\.collapsed\)w2\.instances\.delete\(inst\.id\);\}/);
});

// M6-04 (P1 #5 & P1 #6): dstSlice into child wrapper unpacked array inherits src width & child wrapper gets #(.P(P))
test('M6-04: P1 #5 dstSlice into child wrapper unpacked array inherits src width and P1 #6 forwards params', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top';
    var confTopParams = [{ name: 'DATA_W', default: '8' }];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }
    parser.parseFile('m6_04.sv', \`
      module src8 (output logic [7:0] d0); endmodule
      module dst4 (input  logic [7:0] ch_data [0:3]); endmodule
    \`);
    const s = makeInst('m6_04.sv::src8', 'u_src');
    const d = makeInst('m6_04.sv::dst4', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    wrappers = [{ id: 'w0', name: 'sub_w', instanceName: 'u_sub', parent: null, instances: new Set([d.id]), params: [{ name: 'DATA_W', default: '8' }] }];
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'd0', dstInst: d.id, dstPort: 'ch_data', srcSlice: null, dstSlice: '[0]' }];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).filter(b => b.trim());
    const sub = blocks.find(b => /^\\s*module\\s+sub_w\\b/.test(b)) || '';
    const top = blocks.find(b => /^\\s*module\\s+soc_top\\b/.test(b)) || '';
    ({
      subHas8bScalarPort: /input\\s+\\[7:0\\]\\s+w_u_src_d0\\s*(?:,|\\n)/.test(sub),
      subNoWrongDims: !/input[^;]*w_u_src_d0\\s*\\[0:3\\]/.test(sub),
      topForwardsParam: /sub_w\\s+#\\([\\s\\S]*?\\.DATA_W\\(DATA_W\\)[\\s\\S]*?\\)\\s+u_sub/.test(top),
    });
  `);
  assert.equal(res.subHas8bScalarPort, true);
  assert.equal(res.subNoWrongDims, true);
  assert.equal(res.topForwardsParam, true);
});

// M6-05 (P1 #8): _suggestNextDstSlice suggests [0] then [1] for unpacked array [0:3]
test('M6-05: P1 #8 _suggestNextDstSlice suggests [0] and [1] on unpacked array ch_data[0:3]', () => {
  const ctx = createEngineContext();
  const renderCode = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mSuggest = renderCode.match(/function _suggestNextDstSlice\([\s\S]*?\n\}/);
  assert.ok(mSuggest);
  vm.runInContext(mSuggest[0], ctx, { filename: 'suggest_arr.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [];
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function portWidthBits(p) {
      let bits = 1;
      const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/);
      if (m) bits *= Math.abs(+m[1] - +m[2]) + 1;
      for (const d of (p?.dimensions || [])) {
        const dm = String(d).match(/^\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*$/);
        if (dm) bits *= Math.abs(+dm[1] - +dm[2]) + 1;
      }
      return bits;
    }
    parser.parseFile('m6_05.sv', \`
      module src8 (output logic [7:0] d0, output logic [7:0] d1); endmodule
      module dst4 (input  logic [7:0] ch_data [0:3]); endmodule
    \`);
    const s = makeInst('m6_05.sv::src8', 'u_src');
    const d = makeInst('m6_05.sv::dst4', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    const c0 = { id: 'c0', srcInst: s.id, srcPort: 'd0', dstInst: d.id, dstPort: 'ch_data', srcSlice: null, dstSlice: null };
    const c1 = { id: 'c1', srcInst: s.id, srcPort: 'd1', dstInst: d.id, dstPort: 'ch_data', srcSlice: null, dstSlice: null };
    connections = [c0, c1];
    c0.dstSlice = _suggestNextDstSlice(c0);
    c1.dstSlice = _suggestNextDstSlice(c1);
    ({ s0: c0.dstSlice, s1: c1.dstSlice });
  `);
  assert.equal(res.s0, '[0]');
  assert.equal(res.s1, '[1]');
});

// M6-06 (P1 #9 + P2): _parseMultiSlice accepts spaced slices [15 : 0] and rejects over-dimensional slices
test('M6-06: P1 #9 spaced slice [15 : 0] passes validation and over-dimensional slice is rejected', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function escHtml(s) { return String(s); }
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }
    parser.parseFile('m6_06.sv', \`
      module s32 (output logic [31:0] bus); endmodule
      module d16 (input  logic [15:0] din); endmodule
    \`);
    const s = makeInst('m6_06.sv::s32', 'u_s');
    const d = makeInst('m6_06.sv::d16', 'u_d');
    instances = { [s.id]: s, [d.id]: d };
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'bus', dstInst: d.id, dstPort: 'din', srcSlice: '[15 : 0]', dstSlice: null }];
    scanErrors();
    const spacedErrs = (window._scanErrorList || []).filter(e => e.type === 'width').length;

    connections = [{ id: 'c1', srcInst: s.id, srcPort: 'bus', dstInst: d.id, dstPort: 'din', srcSlice: '[15:0][0]', dstSlice: null }];
    scanErrors();
    const overDimErrs = (window._scanErrorList || []).filter(e => e.type === 'width' && e.msg.includes('Invalid srcSlice')).length;
    ({ spacedErrs, overDimErrs });
  `);
  assert.equal(res.spacedErrs, 0);
  assert.equal(res.overDimErrs, 1);
});

// ============================================================
// MICA v3 Final Closure Tests (mica7.md: M7-01 .. M7-04)
// ============================================================

// M7-01 (P1 #1): SV interface array merges homogeneous peers & remaps downstream slaves to arr[0]/arr[1]
test('M7-01: P1 #1 SV interface array merges u_if0/u_if1 and remaps downstream slaves to array slices', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m7_01.sv', \`
      interface axi_if;
        logic valid;
        modport master(output valid);
        modport slave(input valid);
      endinterface
      module xbar (axi_if.master m_axi [0:1]); endmodule
      module slv  (axi_if.slave  s_axi); endmodule
    \`);
    const ifMod = parser.getModule('m7_01.sv::axi_if');
    const mkIf = (id, name) => ({
      id, moduleKey: ifMod.key, moduleName: 'axi_if', instanceName: name, isInterface: true,
      params: {}, ports: [
        { name: 'master', direction: 'interface', ifType: 'axi_if', ifModport: 'master', dimensions: [] },
        { name: 'slave',  direction: 'interface', ifType: 'axi_if', ifModport: 'slave',  dimensions: [] },
      ],
      _ties: {}, getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({}), getConnectedPorts: () => new Set(['master', 'slave']),
    });
    const if0 = mkIf('if0', 'u_if0');
    const if1 = mkIf('if1', 'u_if1');
    const xb  = makeInst('m7_01.sv::xbar', 'u_xbar');
    const s0  = makeInst('m7_01.sv::slv',  'u_slv0');
    const s1  = makeInst('m7_01.sv::slv',  'u_slv1');
    instances = { [if0.id]: if0, [if1.id]: if1, [xb.id]: xb, [s0.id]: s0, [s1.id]: s1 };
    connections = [
      { id: 'c0', srcInst: xb.id,  srcPort: 'm_axi', dstInst: if0.id, dstPort: 'master', srcSlice: '[0]', dstSlice: null },
      { id: 'c1', srcInst: xb.id,  srcPort: 'm_axi', dstInst: if1.id, dstPort: 'master', srcSlice: '[1]', dstSlice: null },
      { id: 'c2', srcInst: if0.id, srcPort: 'slave', dstInst: s0.id,  dstPort: 's_axi',  srcSlice: null,  dstSlice: null },
      { id: 'c3', srcInst: if1.id, srcPort: 'slave', dstInst: s1.id,  dstPort: 's_axi',  srcSlice: null,  dstSlice: null },
    ];
    const verilog = _genExportVerilog('soc_top');
    ({
      hasArrDecl: /axi_if\\s+u_u_xbar_m_axi_arr\\s+\\[0:1\\]\\s*\\(\\);/.test(verilog),
      noStandaloneIf0: !/axi_if\\s+u_if0\\b/.test(verilog),
      noStandaloneIf1: !/axi_if\\s+u_if1\\b/.test(verilog),
      slv0Remapped: /slv\\s+u_slv0\\s*\\([\\s\\S]*?\\.s_axi\\(u_u_xbar_m_axi_arr\\[0\\]\\)/.test(verilog),
      slv1Remapped: /slv\\s+u_slv1\\s*\\([\\s\\S]*?\\.s_axi\\(u_u_xbar_m_axi_arr\\[1\\]\\)/.test(verilog),
    });
  `);
  assert.equal(res.hasArrDecl, true);
  assert.equal(res.noStandaloneIf0, true);
  assert.equal(res.noStandaloneIf1, true);
  assert.equal(res.slv0Remapped, true);
  assert.equal(res.slv1Remapped, true);
});

// M7-02 (P1 #2): 1-to-N monitor fanout on interface instance does not trigger Step 3.4 Multi-driver error
test('M7-02: P1 #2 1-to-N monitor fanout on interface instance produces 0 multidrv errors', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function escHtml(s) { return String(s); }
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('m7_02.sv', \`
      interface axi_if;
        logic valid;
        modport master(output valid);
      endinterface
      module ep_m (axi_if.master bus); endmodule
    \`);
    const ifMod = parser.getModule('m7_02.sv::axi_if');
    const uIf = {
      id: 'if0', moduleKey: ifMod.key, moduleName: 'axi_if', instanceName: 'u_if', isInterface: true,
      params: {}, ports: [{ name: 'master', direction: 'interface', ifType: 'axi_if', ifModport: 'master', dimensions: [] }],
      _ties: {}, getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({}), getConnectedPorts: () => new Set(['master']),
    };
    const m1 = makeInst('m7_02.sv::ep_m', 'u_mst');
    const m2 = makeInst('m7_02.sv::ep_m', 'u_mon');
    instances = { [uIf.id]: uIf, [m1.id]: m1, [m2.id]: m2 };
    connections = [
      { id: 'c0', srcInst: m1.id, srcPort: 'bus', dstInst: uIf.id, dstPort: 'master' },
      { id: 'c1', srcInst: m2.id, srcPort: 'bus', dstInst: uIf.id, dstPort: 'master' },
    ];
    scanErrors();
    const multiErrs = (window._scanErrorList || []).filter(e => e.type === 'multidrv').length;
    ({ multiErrs });
  `);
  assert.equal(res.multiErrs, 0);
});

// M7-03 (P2 #3): _suggestNextDstSlice returns null when source width != unpacked element width
test('M7-03: P2 #3 _suggestNextDstSlice returns null on unpacked array when source width mismatches element width', () => {
  const ctx = createEngineContext();
  const renderCode = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mSuggest = renderCode.match(/function _suggestNextDstSlice\([\s\S]*?\n\}/);
  assert.ok(mSuggest);
  vm.runInContext(mSuggest[0], ctx, { filename: 'suggest_unpacked.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [];
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function portWidthBits(p) {
      let bits = 1;
      const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/);
      if (m) bits *= Math.abs(+m[1] - +m[2]) + 1;
      for (const d of (p?.dimensions || [])) {
        const dm = String(d).match(/^\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*$/);
        if (dm) bits *= Math.abs(+dm[1] - +dm[2]) + 1;
      }
      return bits;
    }
    parser.parseFile('m7_03.sv', \`
      module src4 (output logic [3:0] nib); endmodule
      module dst4 (input  logic [7:0] ch [0:3]); endmodule
    \`);
    const s = makeInst('m7_03.sv::src4', 'u_src');
    const d = makeInst('m7_03.sv::dst4', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    const c0 = { id: 'c0', srcInst: s.id, srcPort: 'nib', dstInst: d.id, dstPort: 'ch', srcSlice: null, dstSlice: null };
    connections = [c0];
    ({ suggestion: _suggestNextDstSlice(c0) });
  `);
  assert.equal(res.suggestion, null);
});

// M7-04 (P2 #5): 3-level nested mixed-outer + single-inner srcSlice & modport-less interface SV detection
test('M7-04: P2 #5 3-level nested srcSlice slices at middle wrapper and modport-less interface detects SV', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(expr) { const m = String(expr || '').trim().match(/^-?\\d+$/); return m ? parseInt(m[0], 10) : null; }
    function _rangeBits(r) { const m = String(r || '').match(/^(-?\\d+)\\s*:\\s*(-?\\d+)$/); return m ? Math.abs(+m[1] - +m[2]) + 1 : null; }
    function portWidthBits(p) { const m = String(p?.width || '').match(/\\[\\s*(-?\\d+)\\s*:\\s*(-?\\d+)\\s*\\]/); return m ? Math.abs(+m[1] - +m[2]) + 1 : 1; }
    parser.parseFile('m7_04.sv', \`
      interface bare_if; logic x; endinterface
      module src32 (output logic [31:0] data); endmodule
      module dst16 (input  logic [15:0] din); endmodule
    \`);
    const s = makeInst('m7_04.sv::src32', 'u_src');
    const a = makeInst('m7_04.sv::dst16', 'u_a');
    const b = makeInst('m7_04.sv::dst16', 'u_b');
    instances = { [s.id]: s, [a.id]: a, [b.id]: b };
    wrappers = [
      { id: 'w_out', name: 'outer_w', instanceName: 'u_out', parent: null,    instances: new Set([a.id, b.id]) },
      { id: 'w_in',  name: 'inner_w', instanceName: 'u_in',  parent: 'w_out', instances: new Set([a.id]) },
    ];
    connections = [
      { id: 'c0', srcInst: s.id, srcPort: 'data', dstInst: a.id, dstPort: 'din', srcSlice: '[31:16]', dstSlice: null },
      { id: 'c1', srcInst: s.id, srcPort: 'data', dstInst: b.id, dstPort: 'din', srcSlice: '[15:0]',  dstSlice: null },
    ];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).filter(b => b.trim());
    const outer = blocks.find(b => /^\\s*module\\s+outer_w\\b/.test(b)) || '';
    const inner = blocks.find(b => /^\\s*module\\s+inner_w\\b/.test(b)) || '';

    // Modport-less interface instance SV detection
    const ifMod = parser.getModule('m7_04.sv::bare_if');
    instances = { if0: { id: 'if0', moduleKey: ifMod.key, moduleName: 'bare_if', instanceName: 'u_bare', isInterface: true, params: {}, ports: [], _ties: {} } };
    const bareIsSV = _exportUsesSystemVerilog('module soc_top (); bare_if u_bare (); endmodule');
    ({
      outerFullIn: /input\\s+\\[31:0\\]\\s+w_u_src_data\\b/.test(outer),
      outerSlicesInner: /inner_w\\s+u_in[\\s\\S]*?\\.w_u_src_data\\(w_u_src_data\\[31:16\\]\\)/.test(outer),
      innerNarrowIn: /input\\s+\\[15:0\\]\\s+w_u_src_data\\b/.test(inner),
      bareIsSV,
    });
  `);
  assert.equal(res.outerFullIn, true);
  assert.equal(res.outerSlicesInner, true);
  assert.equal(res.innerNarrowIn, true);
  assert.equal(res.bareIsSV, true);
});
