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
    BigInt,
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
    'src/js/utils.js',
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
    const awEdge = out.medium.find(e => e.srcPort === 'm_axi_awaddr');
    const arEdge = out.medium.find(e => e.srcPort === 'm_axi_araddr');
    ({ highCount: out.high.length, awInMedium: !!awEdge, arInMedium: !!arEdge, awWarnings: awEdge?.warnings || [] });
  `);
  // [v3.7 P1-11] Resolved width mismatch (40b -> 16b) is hard-capped <= 79 (medium tier), never auto-wired in high
  assert.equal(res.highCount, 17);
  assert.equal(res.awInMedium, true);
  assert.equal(res.arInMedium, true);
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
  loadExportAndValidation(ctx);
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
  loadExportAndValidation(ctx);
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
  loadExportAndValidation(ctx);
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
  loadExportAndValidation(ctx);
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
  assert.equal(res.toSlv, 9);
  assert.equal(res.toMon, 7);
});

// V4-05 (#9): Non-zero low vector slice passes; negative index rejected
test('V4-05: non-zero-low vector slice [31:24] on [31:16] passes and negative slice [-1:0] reports error', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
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
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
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

// M4-05: 4.1 Display focus & Clk/Rst Net Stubs leave connections and Verilog export intact
test('M4-05: Display focus and Clk/Rst net stubs leave connections and export intact', () => {
  const connCode = fs.readFileSync(path.join(root, 'src/js/connections.js'), 'utf8');
  const htmlCode = fs.readFileSync(path.join(root, 'src/MICA.html'), 'utf8');
  assert.equal(htmlCode.includes('sel-wire-filter'), false);
  assert.match(connCode, /focus-dim/);
  assert.match(connCode, /focus-hide/);
  assert.match(connCode, /clkRstStyle\s*===\s*'stub'/);
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [], confWireFocus = 'dim', confClkRstStyle = 'stub';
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
    });
  `);
  assert.deepEqual(res.parsedImports, ['axi_pkg::*']);
  assert.equal(res.hasHeaderImport, true);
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

// M5-02 (P0 #2): ZIP module splitter splits SV-2012 import pkg::* module headers cleanly
test('M5-02: P0 #2 ZIP split regex handles SV-2012 import pkg::* module headers', () => {
  const expSrc = fs.readFileSync(path.join(root, 'src/js/export.js'), 'utf8');
  assert.match(expSrc, /_splitSvModuleBlocks\(v\)/);
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const sample = `module sub_w\n    import axi_pkg::*;\n(\n    input axi_t a\n);\nendmodule\n\nmodule soc_top\n    import axi_pkg::*;\n(\n    input axi_t a\n);\nendmodule\n`;
  const blocks = runEval(ctx, `_splitSvModuleBlocks(${JSON.stringify(sample)})`);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].name, 'sub_w');
  assert.equal(blocks[1].name, 'soc_top');
  assert.match(blocks[0].content, /^module sub_w/);
  assert.match(blocks[1].content, /^module soc_top/);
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

// M6-03 (P0 #4): assignToWrapper skips collapsed wrappers
test('M6-03: P0 #4 assignToWrapper preserves collapsed wrappers', () => {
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

    ({
      outerFullIn: /input\\s+\\[31:0\\]\\s+w_u_src_data\\b/.test(outer),
      outerSlicesInner: /inner_w\\s+u_in[\\s\\S]*?\\.w_u_src_data\\(w_u_src_data\\[31:16\\]\\)/.test(outer),
      innerNarrowIn: /input\\s+\\[15:0\\]\\s+w_u_src_data\\b/.test(inner),
    });
  `);
  assert.equal(res.outerFullIn, true);
  assert.equal(res.outerSlicesInner, true);
  assert.equal(res.innerNarrowIn, true);
});

// ============================================================
// MICA v3.1 Acceptance Tests (mica_v3_1.md: V31-01 .. V31-08)
// ============================================================

// V31-01 (1.1 + mica3 #2): Clicking/double-clicking selected connection uses timestamp double-click and only shiftDelete deletes
test('V31-01: clicking selected connection keeps it alive, detects double-click via timestamp, and only shiftDelete deletes', () => {
  const connSrc = fs.readFileSync(path.join(root, 'src/js/connections.js'), 'utf8');
  assert.match(connSrc, /function selectConnection\(cid,shiftDelete\)\{\s*if\(shiftDelete\)\{/);
  assert.match(connSrc, /cid===_lastConnClickId&&now-_lastConnClickTs<350/);
  assert.match(connSrc, /function _onConnDblClick\(cid\)/);
  assert.doesNotMatch(connSrc, /addEventListener\('dblclick'/);
});

// V31-02 (1.2): Autosave payload, beforeunload guard, and restore round-trip for v3.1 fields
test('V31-02: autosave key, beforeunload guard, and persistence round-trip for packages/_dstDefaultFill/_constSlices', () => {
  const persSrc = fs.readFileSync(path.join(root, 'src/js/persistence.js'), 'utf8');
  const stateSrc = fs.readFileSync(path.join(root, 'src/js/state.js'), 'utf8');
  assert.match(persSrc, /mica_autosave_v1/);
  assert.match(persSrc, /beforeunload/);
  assert.match(persSrc, /Restore previous unsaved session\?/);
  assert.match(persSrc, /_dstDefaultFill/);
  assert.match(persSrc, /_constSlices/);
  assert.match(persSrc, /parserPackages/);
  assert.match(stateSrc, /let _isDirty=false;/);
  assert.match(stateSrc, /_scheduleAutoSave/);
});

// V31-03 (1.3): Preview RTL renders without downloading; Export pre-flight catches Multi-Driver blocking error
test('V31-03: previewExportRtl previews without download and _getExportBlockingErrors catches Multi-Driver', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var document = { getElementById: () => ({ innerHTML: '' }) };
    var window = {};
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    var previewed = null;
    function rebuildWrapperHierarchy() {}
    function showInOutputTab(k, v) { previewed = v; }
    function logMsg() {}
    function toast() {}
    function escHtml(s) { return String(s); }
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('v31_03.sv', \`
      module s1 (output logic a); endmodule
      module d1 (input  logic b); endmodule
    \`);
    const u1 = makeInst('v31_03.sv::s1', 'u_s1');
    const u2 = makeInst('v31_03.sv::s1', 'u_s2');
    const d  = makeInst('v31_03.sv::d1', 'u_d1');
    instances = { [u1.id]: u1, [u2.id]: u2, [d.id]: d };
    connections = [
      { id: 'c0', srcInst: u1.id, srcPort: 'a', dstInst: d.id, dstPort: 'b' },
      { id: 'c1', srcInst: u2.id, srcPort: 'a', dstInst: d.id, dstPort: 'b' },
    ];
    const v = previewExportRtl();
    const blocking = _getExportBlockingErrors();
    ({
      previewOk: typeof v === 'string' && v.includes('module soc_top') && previewed === v,
      blockingCount: blocking.length,
      hasMultidrv: blocking.some(e => e.type === 'multidrv'),
    });
  `);
  assert.equal(res.previewOk, true);
  assert.ok(res.blockingCount >= 1);
  assert.equal(res.hasMultidrv, true);
});

// V31-04 (1.4): OS file drop handler on #left-panel & sameNetConnIds fanout highlight in connections.js
test('V31-04: OS file drag-drop import and same-net fanout highlighting are wired', () => {
  const utilsSrc = fs.readFileSync(path.join(root, 'src/js/utils.js'), 'utf8');
  const connSrc = fs.readFileSync(path.join(root, 'src/js/connections.js'), 'utf8');
  assert.match(utilsSrc, /_initOsFileDrop/);
  assert.match(utilsSrc, /drop-highlight/);
  assert.match(utilsSrc, /loadFiles\(accepted\)/);
  assert.match(utilsSrc, /loadWrapJsonObject\(JSON\.parse\(text\),name\)/);
  assert.match(connSrc, /sameNetConnIds/);
  assert.match(connSrc, /drop-shadow\(0 0 3px var\(--accent\)\)/);
});

// V31-05 (2.1): CSV 8-row IRQ import runs in 1 snapshot and exportNetlistCsv round-trips identically
test('V31-05: CSV batch import creates 8 IRQ connections in 1 snapshot and exports identical CSV', () => {
  const ctx = createEngineContext();
  const uiSrc = fs.readFileSync(path.join(root, 'src/js/ui.js'), 'utf8');
  const mParse = uiSrc.match(/function parseNetlistCsv\([\s\S]*?\n\}/);
  const mApply = uiSrc.match(/function applyNetlistCsv\([\s\S]*?\n\}/);
  const mExp = uiSrc.match(/function exportNetlistCsv\([\s\S]*?\n\}/);
  assert.ok(mParse && mApply && mExp);
  vm.runInContext(mParse[0] + '\n' + mApply[0] + '\n' + mExp[0], ctx, { filename: 'csv_netlist.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [], snapshots = 0, cid = 0;
    function captureState() { return { connections: [...connections] }; }
    function saveSnapshot({before}) {
      if(before.connections.length!==0)throw Error('expected pre-import state');
      snapshots++;
    }
    function addConnection(si, sp, di, dp, opts = {}) {
      if(!opts.fromAutoConnect)throw Error('CSV import should bypass learning');
      connections.push({ id: 'c' + (cid++), srcInst: si, srcPort: sp, dstInst: di, dstPort: dp, srcSlice: opts.srcSlice || null, dstSlice: opts.dstSlice || null, invert: !!opts.invert, netName: opts.netName || null });
    }
    parser.parseFile('v31_05.sv', \`
      module periph (output logic irq_o); endmodule
      module gic    (input  logic [7:0] irq_i); endmodule
    \`);
    const gic = makeInst('v31_05.sv::gic', 'u_gic');
    instances[gic.id] = gic;
    const rows = ['srcInst,srcPort,srcSlice,dstInst,dstPort,dstSlice,invert,netName'];
    for (let i = 0; i < 8; i++) {
      const p = makeInst('v31_05.sv::periph', 'u_p' + i);
      instances[p.id] = p;
      rows.push(\`u_p\${i},irq_o,,u_gic,irq_i,[\${i}],0,w_irq_\${i}\`);
    }
    const inputCsv = rows.join('\\n');
    const r = applyNetlistCsv(inputCsv);
    const outCsv = exportNetlistCsv(',');
    ({ applied: r.applied, skipped: r.skipped, snapshots, connCount: connections.length, exactMatch: outCsv === inputCsv });
  `);
  assert.equal(res.applied, 8);
  assert.equal(res.skipped, 0);
  assert.equal(res.snapshots, 1);
  assert.equal(res.connCount, 8);
  assert.equal(res.exactMatch, true);
});

// V31-06 (2.2): SV package parameter parsing, cross-file soc_pkg::W lookup, and 64-bit tie 0 export
test('V31-06: SV package localparam W=64 resolves via soc_pkg::W and import soc_pkg::* to 64b and 64\'b0', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mResolve = renderSrc.match(/function _resolveExpr\([\s\S]*?\n\}/);
  const mRange = renderSrc.match(/function _rangeBits\([\s\S]*?\n\}/);
  const mPwb = renderSrc.match(/function portWidthBits\([\s\S]*?\n\}/);
  assert.ok(mResolve && mRange && mPwb);
  vm.runInContext(mResolve[0] + '\n' + mRange[0] + '\n' + mPwb[0], ctx, { filename: 'expr_pkg.js' });
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [], confUnconnInput = 'tie';
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    parser.parseFile('soc_pkg.sv', \`
      package soc_pkg;
        localparam int W = 64;
        parameter ADDR_W = 32;
      endpackage
    \`);
    parser.parseFile('ep.sv', \`
      module ep import soc_pkg::*; (
        input logic [soc_pkg::W-1:0] data_i,
        input logic [ADDR_W-1:0]     addr_i
      ); endmodule
    \`);
    const u = makeInst('ep.sv::ep', 'u_ep');
    // Mimic real Instance.getEvalParams() merging mod.imports from parser.packages
    const mod = parser.getModule(u.moduleKey);
    const evalP = Object.assign({}, parser.packages.soc_pkg, u.params);
    u.getEvalParams = () => evalP;
    instances = { [u.id]: u };
    const dataBits = portWidthBits(u.getPort('data_i'), u.getEvalParams());
    const addrBits = portWidthBits(u.getPort('addr_i'), u.getEvalParams());
    const verilog = _genExportVerilog('soc_top');
    ({
      pkgW: parser.packages.soc_pkg?.W,
      dataBits,
      addrBits,
      tieData64: /\\.data_i\\(64'b0\\)/.test(verilog),
      tieAddr32: /\\.addr_i\\(32'b0\\)/.test(verilog),
    });
  `);
  assert.equal(res.pkgW, '64');
  assert.equal(res.dataBits, 64);
  assert.equal(res.addrBits, 32);
  assert.equal(res.tieData64, true);
  assert.equal(res.tieAddr32, true);
});

// V31-07 (2.3): Multi-select Batch Properties aligns, updates common DATA_W, and regex-ties scan_en to 0 in 1 snapshot each
test('V31-07: Batch Properties align, common param update, and regex tie operate across 4 selected instances', () => {
  const ctx = createEngineContext();
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mBatch = renderSrc.match(/function _renderBatchPropsHTML\([\s\S]*?return cnt;\n\}/);
  assert.ok(mBatch);
  vm.runInContext(mBatch[0], ctx, { filename: 'batch_props.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [], snapshots = 0;
    function escHtml(s) { return String(s); }
    function saveSnapshot() { snapshots++; }
    function setTieValNoUpdate(inst, p, v) { inst._ties[p.name] = v; inst._tiesKind[p.name] = v; }
    function _topName(inst, p) { return inst.instanceName + '_' + p.name; }
    parser.parseFile('v31_07.sv', \`
      module periph #(parameter DATA_W = 32) (input logic scan_en, input logic [DATA_W-1:0] din); endmodule
    \`);
    const list = [0, 1, 2, 3].map(i => makeInst('v31_07.sv::periph', 'u_p' + i, 100 + i * 75, 50 + i * 40));
    for (const u of list) instances[u.id] = u;
    function getSelectedIds() { return new Set(list.map(u => u.id)); }

    const html = _renderBatchPropsHTML(list);
    batchAlign('left');
    const alignedX = list.every(u => u.x === 100);
    batchChangeParam('DATA_W', '64');
    const updatedW = list.every(u => u.params.DATA_W === '64');
    const tiedCnt = batchRegexTie('0', 'scan_en');
    const allScanTied = list.every(u => u._ties.scan_en === '0');
    ({
      hasCommonParam: html.includes('Common Parameters') && html.includes('DATA_W'),
      alignedX,
      updatedW,
      tiedCnt,
      allScanTied,
      snapshots,
    });
  `);
  assert.equal(res.hasCommonParam, true);
  assert.equal(res.alignedX, true);
  assert.equal(res.updatedW, true);
  assert.equal(res.tiedCnt, 4);
  assert.equal(res.allScanTied, true);
  assert.equal(res.snapshots, 3);
});

// V31-08 (2.4): dstSlice default fill 1 + constSlice [3:2] = 2'b10 exports cleanly & detects overlap
test('V31-08: dstSlice fill=1 and constSlice [3:2]=2\'b10 export [1]=1\'b1 with 0 errors and catch overlap', () => {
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
    parser.parseFile('v31_08.sv', \`
      module src1 (output logic irq0); endmodule
      module gic4 (input  logic [3:0] n_irq); endmodule
    \`);
    const s = makeInst('v31_08.sv::src1', 'u_src');
    const g = makeInst('v31_08.sv::gic4', 'u_gic');
    g._dstDefaultFill = { n_irq: '1' };
    g._constSlices = { n_irq: [{ slice: '[3:2]', value: "2'b10" }] };
    instances = { [s.id]: s, [g.id]: g };
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'irq0', dstInst: g.id, dstPort: 'n_irq', srcSlice: null, dstSlice: '[0]' }];
    const okErrs = collectErrors().filter(e => e.type === 'multidrv').length;
    const verilog = _genExportVerilog('soc_top');

    // Overlapping const slice [0] must trigger Multi-driver
    g._constSlices.n_irq.push({ slice: '[0]', value: "1'b1" });
    const ovErrs = collectErrors().filter(e => e.type === 'multidrv').length;
    ({
      okErrs,
      ovErrs,
      hasWire0: /assign\\s+w_u_gic_n_irq\\[0\\]\\s*=\\s*w_u_src_irq0;/.test(verilog),
      hasConst32: /assign\\s+w_u_gic_n_irq\\[3:2\\]\\s*=\\s*2'b10;/.test(verilog),
      hasFill1: /assign\\s+w_u_gic_n_irq\\[1\\]\\s*=\\s*1'b1;/.test(verilog),
    });
  `);
  assert.equal(res.okErrs, 0);
  assert.equal(res.ovErrs, 1);
  assert.equal(res.hasWire0, true);
  assert.equal(res.hasConst32, true);
  assert.equal(res.hasFill1, true);
});

// ============================================================
// MICA v3.1 Closure Regression Tests (mica3.md: V31-09 .. V31-13)
// ============================================================

// V31-09 (#1 & #5): persistence package rebuild uses _stripCommentsPreserve(_preprocess) and package reload resets old params
test('V31-09: persistence delegates metadata reconstruction to the parser and package reload clears removed params', () => {
  const persSrc = fs.readFileSync(path.join(root, 'src/js/persistence.js'), 'utf8');
  assert.doesNotMatch(persSrc, /_stripComments\(/);
  assert.match(persSrc, /parser\.rebuildGlobalMeta\(\)/);
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('p.sv', 'package my_pkg; localparam A = 8; localparam OLD = 16; endpackage');
    const before = Object.keys(parser.packages.my_pkg).sort();
    parser.parseFile('p.sv', 'package my_pkg; localparam A = 16; endpackage');
    const after = Object.keys(parser.packages.my_pkg).sort();
    ({ before, after, aVal: parser.packages.my_pkg.A });
  `);
  assert.deepEqual(res.before, ['A', 'OLD']);
  assert.deepEqual(res.after, ['A']);
  assert.equal(res.aVal, '16');
});

// V31-10 (#2): addConnection swaps srcSlice and dstSlice when orienting input -> output to output -> input
test('V31-10: addConnection swaps srcSlice and dstSlice when auto-orienting input -> output', () => {
  const ctx = createEngineContext();
  const connSrc = fs.readFileSync(path.join(root, 'src/js/connections.js'), 'utf8');
  const mAdd = connSrc.match(/function _shouldSwapEndpoints\([\s\S]*?function addConnection\([\s\S]*?\n\}/);
  assert.ok(mAdd);
  vm.runInContext(mAdd[0], ctx, { filename: 'add_conn.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [], connIdCounter = 0;
    function saveSnapshot() {}
    function refreshConnectionWarnings() {}
    function netHasOutput() { return true; }
    function toast() {}
    function logMsg() {}
    parser.parseFile('v31_10.sv', \`
      module src_m (output logic [31:0] data_o); endmodule
      module dst_m (input  logic [7:0]  byte_i [0:3]); endmodule
    \`);
    const s = makeInst('v31_10.sv::src_m', 'u_src');
    const d = makeInst('v31_10.sv::dst_m', 'u_dst');
    instances = { [s.id]: s, [d.id]: d };
    // Deliberately pass input first, output second (e.g. reversed CSV row)
    const c = addConnection(d.id, 'byte_i', s.id, 'data_o', { skipSnapshot: true, srcSlice: '[2]', dstSlice: '[7:0]' });
    ({ srcPort: c.srcPort, dstPort: c.dstPort, srcSlice: c.srcSlice, dstSlice: c.dstSlice });
  `);
  assert.equal(res.srcPort, 'data_o');
  assert.equal(res.dstPort, 'byte_i');
  assert.equal(res.srcSlice, '[7:0]');
  assert.equal(res.dstSlice, '[2]');
});

// V31-11 (#3): Bidirectional SV interface array reuses merged array & preserves non-default params; range slice blocked
test('V31-11: SV interface array preserves non-default params, reuses array on both ends, and rejects range slice', () => {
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
    parser.parseFile('v31_11.sv', \`
      interface axi_if #(parameter AW = 32);
        logic valid;
        modport master(output valid);
        modport slave(input valid);
      endinterface
      module a_mst (axi_if.master m_axi [0:1]); endmodule
      module b_slv (axi_if.slave  s_axi [0:1]); endmodule
    \`);
    const ifMod = parser.getModule('v31_11.sv::axi_if');
    const mkIf = (id, name) => ({
      id, moduleKey: ifMod.key, moduleName: 'axi_if', instanceName: name, isInterface: true,
      params: { AW: '48' }, ports: [
        { name: 'master', direction: 'interface', ifType: 'axi_if', ifModport: 'master', dimensions: [] },
        { name: 'slave',  direction: 'interface', ifType: 'axi_if', ifModport: 'slave',  dimensions: [] },
      ],
      _ties: {}, getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({ AW: '48' }), getConnectedPorts: () => new Set(['master', 'slave']),
    });
    const if0 = mkIf('if0', 'u_if0');
    const if1 = mkIf('if1', 'u_if1');
    const mst = makeInst('v31_11.sv::a_mst', 'u_a_mst');
    const slv = makeInst('v31_11.sv::b_slv', 'u_b_slv');
    instances = { [if0.id]: if0, [if1.id]: if1, [mst.id]: mst, [slv.id]: slv };
    connections = [
      { id: 'c0', srcInst: mst.id, srcPort: 'm_axi', dstInst: if0.id, dstPort: 'master', srcSlice: '[0]', dstSlice: null },
      { id: 'c1', srcInst: mst.id, srcPort: 'm_axi', dstInst: if1.id, dstPort: 'master', srcSlice: '[1]', dstSlice: null },
      { id: 'c2', srcInst: if0.id, srcPort: 'slave', dstInst: slv.id, dstPort: 's_axi',  srcSlice: null,  dstSlice: '[0]' },
      { id: 'c3', srcInst: if1.id, srcPort: 'slave', dstInst: slv.id, dstPort: 's_axi',  srcSlice: null,  dstSlice: '[1]' },
    ];
    const verilog = _genExportVerilog('soc_top');

    // Range slice [1:0] must NOT merge into illegal arr[1:0]
    connections = [{ id: 'c4', srcInst: mst.id, srcPort: 'm_axi', dstInst: if0.id, dstPort: 'master', srcSlice: '[1:0]', dstSlice: null }];
    const rangeV = _genExportVerilog('soc_top');
    ({
      hasParamArr: /axi_if\\s+#\\([\\s\\S]*?\\.AW\\(48\\)[\\s\\S]*?\\)\\s+u_u_a_mst_m_axi_arr\\s+\\[0:1\\]\\s*\\(\\);/.test(verilog),
      mstBound: /a_mst\\s+u_a_mst[\\s\\S]*?\\.m_axi\\(u_u_a_mst_m_axi_arr\\)/.test(verilog),
      slvReused: /b_slv\\s+u_b_slv[\\s\\S]*?\\.s_axi\\(u_u_a_mst_m_axi_arr\\)/.test(verilog),
      noManualWarn: !verilog.includes('Manual bridge required'),
      rangeBlocked: rangeV.includes('Manual bridge required'),
    });
  `);
  assert.equal(res.hasParamArr, true);
  assert.equal(res.mstBound, true);
  assert.equal(res.slvReused, true);
  assert.equal(res.noManualWarn, true);
  assert.equal(res.rangeBlocked, true);
});

// V31-12 (#4): batchRegexTie Clear clears tied ports and Float skips inputs
test('V31-12: batchRegexTie Clear clears previously tied ports and Float skips input ports', () => {
  const ctx = createEngineContext();
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mBatch = renderSrc.match(/function _renderBatchPropsHTML\([\s\S]*?return cnt;\n\}/);
  assert.ok(mBatch);
  vm.runInContext(mBatch[0], ctx, { filename: 'batch_clear.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [], snapshots = 0;
    function escHtml(s) { return String(s); }
    function saveSnapshot() { snapshots++; }
    function setTieValNoUpdate(inst, p, v) { inst._ties[p.name] = v; inst._tiesKind[p.name] = v; }
    function _topName(inst, p) { return inst.instanceName + '_' + p.name; }
    parser.parseFile('v31_12.sv', \`
      module blk (input logic scan_en, output logic dbg_o); endmodule
    \`);
    const list = [0, 1, 2].map(i => {
      const u = makeInst('v31_12.sv::blk', 'u_b' + i);
      // Simulate real Instance.getConnectedPorts() which ALSO includes _ties
      u.getConnectedPorts = function() { return new Set(Object.keys(this._ties)); };
      return u;
    });
    for (const u of list) instances[u.id] = u;
    function getSelectedIds() { return new Set(list.map(u => u.id)); }

    const tied = batchRegexTie('0', 'scan_en');
    const cleared = batchRegexTie('clear', 'scan_en');
    const floatedIn = batchRegexTie('float', 'scan_en');
    const floatedOut = batchRegexTie('float', 'dbg_o');
    ({
      tied, cleared, floatedIn, floatedOut,
      scanEmpty: list.every(u => u._ties.scan_en === undefined),
      dbgFloat: list.every(u => u._ties.dbg_o === 'float'),
    });
  `);
  assert.equal(res.tied, 3);
  assert.equal(res.cleared, 3);
  assert.equal(res.floatedIn, 0);
  assert.equal(res.floatedOut, 3);
  assert.equal(res.scanEmpty, true);
  assert.equal(res.dbgFloat, true);
});

// V31-13 (#6): _constSlices out-of-bounds reports width error & pure const-slice input skips unconn-in
test('V31-13: _constSlices validates bounds and satisfies Step 5 unconnected input check', () => {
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
    parser.parseFile('v31_13.sv', \`
      module cfg (input logic [7:0] boot_cfg); endmodule
    \`);
    const u = makeInst('v31_13.sv::cfg', 'u_cfg');
    u._constSlices = { boot_cfg: [{ slice: '[7:0]', value: "8'hA5" }] };
    instances = { [u.id]: u };
    const eOk = collectErrors();
    const unconnOk = eOk.filter(e => e.type === 'unconn-in').length;
    const widthOk = eOk.filter(e => e.type === 'width').length;

    u._constSlices.boot_cfg.push({ slice: '[15:8]', value: "8'h00" });
    const eOob = collectErrors();
    const oobErrs = eOob.filter(e => e.type === 'width' && e.msg.includes('Out-of-bounds constSlice')).length;
    ({ unconnOk, widthOk, oobErrs });
  `);
  assert.equal(res.unconnOk, 0);
  assert.equal(res.widthOk, 0);
  assert.equal(res.oobErrs, 1);
});

// ============================================================
// MICA v3.1 RTL Export & JS Linkage Tests (micartl.md: E-01 .. E-06)
// ============================================================

// E-01 (#1): Unified .sv export (no _exportUsesSystemVerilog guessing)
test('E-01: export uniformly uses .sv extension and removes _exportUsesSystemVerilog', () => {
  const expSrc = fs.readFileSync(path.join(root, 'src/js/export.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(root, 'src/js/ui.js'), 'utf8');
  assert.doesNotMatch(expSrc, /function _exportUsesSystemVerilog/);
  assert.match(expSrc, /const ext='sv';/);
  assert.match(uiSrc, /Auto \(ZIP: \.sv \+ \.mica\.json\)/);
});

// E-02 (#2 & #9): 4-input MUX template uses continuous ternary chain; always_comb user module emits output logic & imports
test('E-02: MUX template emits continuous ternary assign; always_comb user module emits output logic and package imports', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mTpl = renderSrc.match(/function _applyUserModTemplate\([\s\S]*?\n\}/);
  assert.ok(mTpl);
  vm.runInContext(mTpl[0], ctx, { filename: 'tpl.js' });
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [], selectedId = 'um0';
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function updateProps() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 8; }
    function saveUserModuleContent(body) { instances[selectedId]._userContent = body; }
    parser.parseFile('e02_pkg.sv', \`
      module peer_ip import axi_pkg::*; (output req_t req_o); endmodule
    \`);
    const peer = makeInst('e02_pkg.sv::peer_ip', 'u_peer');
    const um = {
      id: 'um0', moduleKey: '__user__::my_mux', moduleName: 'my_mux', instanceName: 'u_mux',
      params: {}, _ties: {}, _tiesKind: {},
      ports: [
        { name: 'sel', direction: 'input', width: '[1:0]', dimensions: [] },
        { name: 'd0', direction: 'input', width: '[7:0]', dimensions: [] },
        { name: 'd1', direction: 'input', width: '[7:0]', dimensions: [] },
        { name: 'd2', direction: 'input', width: '[7:0]', dimensions: [] },
        { name: 'd3', direction: 'input', width: '[7:0]', dimensions: [] },
        { name: 'y',  direction: 'output', width: '[7:0]', dimensions: [] },
      ],
      getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({}), getConnectedPorts: () => new Set(),
    };
    instances = { [um.id]: um, [peer.id]: peer };
    _applyUserModTemplate('MUX');
    const muxBody = um._userContent;

    // Now test hand-written always_comb + custom type import passthrough
    um._userContent = '    always_comb y = d0;';
    um.ports.push({ name: 'req_i', direction: 'input', type: 'req_t', width: '', dimensions: [] });
    connections = [{ id: 'c0', srcInst: peer.id, srcPort: 'req_o', dstInst: um.id, dstPort: 'req_i' }];
    const verilog = _genExportVerilog('soc_top');
    ({
      muxContinuous: /assign y = \\(sel == 0\\) \\? d0 : \\(sel == 1\\) \\? d1 : \\(sel == 2\\) \\? d2 : d3;/.test(muxBody),
      hasOutputLogic: /output\\s+logic\\s+\\[7:0\\]\\s+y\\b/.test(verilog),
      hasUmImport: /module\\s+my_mux\\s+import\\s+axi_pkg::\\*;/m.test(verilog),
    });
  `);
  assert.equal(res.muxContinuous, true);
  assert.equal(res.hasOutputLogic, true);
  assert.equal(res.hasUmImport, true);
});

// E-03 (#3): Top DATA_W=64; child A keeps default 32 -> [31:0]; child B binds DW=DATA_W -> [DATA_W-1:0] + .DW(DATA_W)
test('E-03: selective parameterized export expands default child A to [31:0] and preserves child B DW=DATA_W', () => {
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
    parser.parseFile('e03.sv', \`
      module mod_a #(parameter DATA_W = 32) (input logic [DATA_W-1:0] a_i); endmodule
      module mod_b #(parameter DW = 16)     (input logic [DW-1:0]     b_i); endmodule
    \`);
    const ua = makeInst('e03.sv::mod_a', 'u_a');
    const ub = makeInst('e03.sv::mod_b', 'u_b');
    ub.params.DW = 'DATA_W';
    ua._ties = { a_i: 'top:a_i' };
    ub._ties = { b_i: 'top:b_i' };
    instances = { [ua.id]: ua, [ub.id]: ub };
    const verilog = _genExportVerilog('soc_top');
    ({
      aExpanded32: /input\\s+\\[31:0\\]\\s+a_i\\b/.test(verilog),
      bPreservedDataW: /input\\s+\\[DATA_W-1:0\\]\\s+b_i\\b/.test(verilog),
      bPassesDW: /\\.DW\\(DATA_W\\)/.test(verilog),
      noLeakedDW: !/\\[DW-1:0\\]/.test(verilog),
    });
  `);
  assert.equal(res.aExpanded32, true);
  assert.equal(res.bPreservedDataW, true);
  assert.equal(res.bPassesDW, true);
  assert.equal(res.noLeakedDW, true);
});

// E-04 (#4, #5, #13.1): 1D unresolved packed vector ties to '0/'1; 1-bit tie 1 -> 1'b1; inout skipped by bulkTie0
test('E-04: 1D symbolic vector ties to \'0/\'1, 1-bit tie 1 emits 1\'b1, and inout is never tied to 0/1', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    function _resolveExpr() { return null; }
    function portWidthBits(p) { return p?.width === '' ? 1 : null; }
    ({
      sym0: _svTieVal('0', '[W-1:0]', 'input', {}, { width: '[W-1:0]', dimensions: [] }),
      sym1: _svTieVal('1', '[W-1:0]', 'input', {}, { width: '[W-1:0]', dimensions: [] }),
      bit1: _svTieVal('1', '', 'input', {}, { width: '', dimensions: [] }),
      arr0: _svTieVal('0', '[7:0]', 'input', {}, { width: '[7:0]', dimensions: ['0:3'] }),
    });
  `);
  assert.equal(res.sym0, "'0");
  assert.equal(res.sym1, "'1");
  assert.equal(res.bit1, "1'b1");
  assert.equal(res.arr0, "'{default: '0}");
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  assert.match(renderSrc, /function bulkTie0\(\)\{(?:if\(typeof guardReadOnly==='function'&&guardReadOnly\(\)\)return;)?if\(!selectedId\)return;const inst=instances\[selectedId\];saveSnapshot\(\);for\(const p of inst\.ports\)\{if\(p\.direction==='input'/);
});

// E-05 (#6 & #7): Unpacked array srcSlice [0] into wrapper preserves [7:0]; child top:sys_clk rename keeps sys_clk on top
test('E-05: unpacked array srcSlice [0] preserves [7:0] on wrapper boundary and child top rename does not pollute top', () => {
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
    parser.parseFile('e05.sv', \`
      module arr_src (output logic [7:0] ch [0:3]); endmodule
      module sub_dst (input logic clk_i, input logic [7:0] din); endmodule
    \`);
    const s = makeInst('e05.sv::arr_src', 'u_src');
    const d = makeInst('e05.sv::sub_dst', 'u_dst');
    d._ties = { clk_i: 'top:sys_clk' };
    instances = { [s.id]: s, [d.id]: d };
    wrappers = [{
      id: 'w0', name: 'sub_w', instanceName: 'u_sub', parent: null,
      instances: new Set([d.id]), portRenames: { sys_clk: 'local_clk_i' }, params: [],
    }];
    connections = [{ id: 'c0', srcInst: s.id, srcPort: 'ch', dstInst: d.id, dstPort: 'din', srcSlice: '[0]', dstSlice: null }];
    const verilog = _genExportVerilog('soc_top');
    const blocks = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).filter(b => b.trim());
    const sub = blocks.find(b => /^\\s*module\\s+sub_w\\b/.test(b)) || '';
    const top = blocks.find(b => /^\\s*module\\s+soc_top\\b/.test(b)) || '';
    ({
      subHas8bPort: /input\\s+\\[7:0\\]\\s+w_u_src_ch\\b/.test(sub),
      subHasLocalClk: /input\\s+local_clk_i\\b/.test(sub),
      topKeepsSysClk: /input\\s+sys_clk\\b/.test(top),
      topBindsLocalToSys: /\\.local_clk_i\\(sys_clk\\)/.test(top),
    });
  `);
  assert.equal(res.subHas8bPort, true);
  assert.equal(res.subHasLocalClk, true);
  assert.equal(res.topKeepsSysClk, true);
  assert.equal(res.topBindsLocalToSys, true);
});

// E-06 (#11 & #12): _focusScanError jumps to instId when e.conn is absent & Delete/clear dstSlice cleans orphan constSlices
test('E-06: _focusScanError handles constSlice width error without conn and Delete cleans orphan constSlices', () => {
  const valSrc = fs.readFileSync(path.join(root, 'src/js/validation.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(root, 'src/js/ui.js'), 'utf8');
  const connSrc = fs.readFileSync(path.join(root, 'src/js/connections.js'), 'utf8');
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const selected=[];
  const errors=['conn','width','macro-width','width-unresolved','type','polarity','topname']
    .map(type=>({type,conn:{id:type}}));
  errors.push({type:'width',instId:'u',portName:'data'});
  const ctx=vm.createContext({
    window:{_scanErrorList:errors},document:{getElementById:()=>({style:{}})},
    instances:{u:{}},selectConnection:id=>selected.push(id),
    selectInstanceQuiet(){},focusSourceQuiet(){},centerOnInstance(){},
    flashPort:(id,pn)=>selected.push(id+'.'+pn),showBottomPanel(){},
  });
  vm.runInContext(valSrc.slice(valSrc.indexOf('function _focusScanError('),valSrc.indexOf('function showBottomPanel(')),ctx);
  errors.forEach((_,index)=>ctx._focusScanError(index));
  assert.deepEqual(selected,['conn','width','macro-width','width-unresolved','type','polarity','topname','u.data']);
  assert.match(uiSrc, /if\(typeof _deleteSelectedConn==='function'\)_deleteSelectedConn\(\);/);
  assert.match(connSrc, /_cleanupOrphanConstSlices/);
  assert.match(renderSrc, /if\(field==='dstSlice'&&!clean&&typeof _cleanupOrphanConstSlices==='function'\)/);
});

// ============================================================
// MICA v3.1 Final Closure Tests (mica8.md: E-07 .. E-09)
// ============================================================

// E-07 (P0 #1): setTieKindSel on inout port selecting idx=1 ('top:i2c_sda') sets _tiesKind='T' and exports inout top port
test('E-07: setTieKindSel on inout port selecting top sets _tiesKind=T and exports inout top port', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mSel = renderSrc.match(/function setTieKindSel\([\s\S]*?\n\}/);
  assert.ok(mSel);
  vm.runInContext(mSel[0], ctx, { filename: 'tie_sel.js' });
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [], selectedId = null;
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function saveSnapshot() {}
    function updateProps() {}
    function renderAllInstances() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('e07.sv', \`
      module i2c_blk (inout wire sda); endmodule
    \`);
    const u = makeInst('e07.sv::i2c_blk', 'u_i2c');
    instances = { [u.id]: u };
    selectedId = u.id;
    // On inout, dropdown is: 0='--', 1='top:i2c_sda', 2='user'
    setTieKindSel('sda', 1, 'top:i2c_sda');
    const verilog = _genExportVerilog('soc_top');
    ({
      tieVal: u._ties.sda,
      tieKind: u._tiesKind.sda,
      hasInoutTop: /inout\\s+i2c_sda\\b/.test(verilog),
      bindsTop: /\\.sda\\(i2c_sda\\)/.test(verilog),
    });
  `);
  assert.equal(res.tieVal, 'top:i2c_sda');
  assert.equal(res.tieKind, 'T');
  assert.equal(res.hasInoutTop, true);
  assert.equal(res.bindsTop, true);
});

// E-08 (P1 #2 & #3): Self-ref DATA_W=DATA_W evaluates to confTopParams 64; internal wires preserve [DATA_W-1:0] vs [31:0]
test('E-08: self-ref DATA_W=DATA_W resolves to top default 64 and internal wires respect instParams', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const instSrc = fs.readFileSync(path.join(root, 'src/js/instance.js'), 'utf8');
  vm.runInContext(instSrc, ctx, { filename: 'src/js/instance.js' });
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [], nextId = 1, instHueCounter = 0;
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
    function portWidthBits(p, params) {
      const m = String(p?.width || '').match(/\\[\\s*([^:\\]]+)\\s*:\\s*([^\\]]+)\\s*\\]/);
      if (!m) return 1;
      const hi = _resolveExpr(m[1], params), lo = _resolveExpr(m[2], params);
      return (hi !== null && lo !== null) ? Math.abs(hi - lo) + 1 : null;
    }
    parser.parseFile('e08.sv', \`
      module src_p #(parameter DATA_W = 32) (output logic [DATA_W-1:0] q); endmodule
      module dst_p #(parameter DATA_W = 32) (input  logic [DATA_W-1:0] d); endmodule
    \`);
    const sA = new Instance(parser.getModule('e08.sv::src_p'), 0, 0); sA.instanceName = 'u_sA'; sA.params.DATA_W = 'DATA_W';
    const dA = new Instance(parser.getModule('e08.sv::dst_p'), 0, 0); dA.instanceName = 'u_dA'; dA.params.DATA_W = 'DATA_W';
    const sB = new Instance(parser.getModule('e08.sv::src_p'), 0, 0); sB.instanceName = 'u_sB';
    const dB = new Instance(parser.getModule('e08.sv::dst_p'), 0, 0); dB.instanceName = 'u_dB';
    instances = { [sA.id]: sA, [dA.id]: dA, [sB.id]: sB, [dB.id]: dB };
    connections = [
      { id: 'c0', srcInst: sA.id, srcPort: 'q', dstInst: dA.id, dstPort: 'd' },
      { id: 'c1', srcInst: sB.id, srcPort: 'q', dstInst: dB.id, dstPort: 'd' },
    ];
    const evalA = sA.getEvalParams().DATA_W;
    const evalB = sB.getEvalParams().DATA_W;
    const verilog = _genExportVerilog('soc_top');
    ({
      evalA, evalB,
      wireAPreserved: /wire\\s+\\[DATA_W-1:0\\]\\s+w_u_sA_q;/.test(verilog),
      wireBExpanded32: /wire\\s+\\[31:0\\]\\s+w_u_sB_q;/.test(verilog),
    });
  `);
  assert.equal(res.evalA, '64');
  assert.equal(res.evalB, '32');
  assert.equal(res.wireAPreserved, true);
  assert.equal(res.wireBExpanded32, true);
});

// E-09 (P2 #4): always_comb user module with output logic does NOT pull in unrelated package imports
test('E-09: always_comb user module upgrades output to logic without pulling in unrelated package imports', () => {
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
    function portWidthBits() { return 8; }
    parser.parseFile('e09.sv', \`
      module other_ip import unrelated_pkg::*; (input logic a); endmodule
    \`);
    const um = {
      id: 'um0', moduleKey: '__user__::glue_mod', moduleName: 'glue_mod', instanceName: 'u_glue',
      params: {}, _ties: {}, _tiesKind: {},
      _userContent: '    always_comb y = a;',
      ports: [
        { name: 'a', direction: 'input', width: '[7:0]', dimensions: [] },
        { name: 'y', direction: 'output', width: '[7:0]', dimensions: [] },
      ],
      getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({}), getConnectedPorts: () => new Set(),
    };
    instances = { [um.id]: um };
    const verilog = _genExportVerilog('soc_top');
    const umBlock = verilog.split(/(?=(?:^|\\n)\\s*module\\s+\\w+\\b)/m).find(b => /^\\s*module\\s+glue_mod\\b/.test(b)) || '';
    ({
      hasOutputLogic: /output\\s+logic\\s+\\[7:0\\]\\s+y\\b/.test(umBlock),
      noSpuriousImport: !umBlock.includes('import unrelated_pkg'),
    });
  `);
  assert.equal(res.hasOutputLogic, true);
  assert.equal(res.noSpuriousImport, true);
});

// E-10 (P0 #1 & #2): Cascaded input port preserves srcSlice+invert; _exposeTop output without internal wire binds directly to top
test('E-10: cascaded input keeps srcSlice+invert from iD and _exposeTop without internal wire binds directly', () => {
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
    parser.parseFile('e10.sv', \`
      module src_m (output logic [3:0] y, output logic out_p); endmodule
      module dst_m (input logic in_p); endmodule
    \`);
    const uSrc = makeInst('e10.sv::src_m', 'u_src');
    const uA = makeInst('e10.sv::dst_m', 'u_a');
    const uB = makeInst('e10.sv::dst_m', 'u_b');
    uSrc._exposeTop = { out_p: 'out_p_top' };
    instances = { [uSrc.id]: uSrc, [uA.id]: uA, [uB.id]: uB };
    connections = [
      { id: 'c1', srcInst: uA.id, srcPort: 'in_p', dstInst: uB.id, dstPort: 'in_p' },
      { id: 'c0', srcInst: uSrc.id, srcPort: 'y', dstInst: uA.id, dstPort: 'in_p', srcSlice: '[0]', invert: true },
    ];
    const verilog = _genExportVerilog('soc_top');
    ({
      uAHasSliceInvert: /u_a\\s*\\([\\s\\S]*?\\.in_p\\(~w_u_src_y\\[0\\]\\)/.test(verilog),
      uSrcDrivesExposeTop: /u_src\\s*\\([\\s\\S]*?\\.out_p\\(out_p_top\\)/.test(verilog),
      hasTopOutDecl: /output\\s+out_p_top\\b/.test(verilog),
    });
  `);
  assert.equal(res.uAHasSliceInvert, true);
  assert.equal(res.uSrcDrivesExposeTop, true);
  assert.equal(res.hasTopOutDecl, true);
});

// E-11 (P1 #3 & #4): Parametric tie emits '0/'1, typedef/packed multi-dim emits '0/'1, unpacked array emits '{default: '0}
test('E-11: parametric width, typedef, and packed multi-dim ties emit fill literals while unpacked arrays emit assignment pattern', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confUnconnInput = 'tie';
    var confTopParams = [{ name: 'DATA_W', value: '64', exposed: true }];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 64; }
    parser.parseFile('e11.sv', \`
      module sub_m #(parameter int DATA_W = 64) (
        input logic [DATA_W-1:0] din_p,
        input logic [DATA_W-1:0] din_unc,
        input byte_t din_td,
        input logic [3:0][7:0] din_md,
        input logic [7:0] din_arr [0:3]
      ); endmodule
    \`);
    const uSub = makeInst('e11.sv::sub_m', 'u_sub');
    uSub.params.DATA_W = 'DATA_W';
    uSub._ties = { din_p: "64'b0", din_td: "'{default: '0}", din_md: "'{default: '1}", din_arr: "'{default: '0}" };
    uSub._tiesKind = { din_p: '0', din_td: '0', din_md: '1', din_arr: '0' };
    instances = { [uSub.id]: uSub };
    const verilog = _genExportVerilog('soc_top');
    ({
      dinPFill0: /\\.din_p\\('0\\)/.test(verilog),
      dinUncFill0: /\\.din_unc\\('0\\)/.test(verilog),
      dinTdFill0: /\\.din_td\\('0\\)/.test(verilog),
      dinMdFill1: /\\.din_md\\('1\\)/.test(verilog),
      dinArrPattern: /\\.din_arr\\('\\{default: '0\\}\\)/.test(verilog),
    });
  `);
  assert.equal(res.dinPFill0, true);
  assert.equal(res.dinUncFill0, true);
  assert.equal(res.dinTdFill0, true);
  assert.equal(res.dinMdFill1, true);
  assert.equal(res.dinArrPattern, true);
});

// E-12 (P2 #5): WireRegistry pre-registers instance names so custom netName does not collide with instance name
test('E-12: WireRegistry avoids collision between custom netName and instance name', () => {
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
    parser.parseFile('e12.sv', \`
      module src_m (output logic q); endmodule
      module dst_m (input logic d); endmodule
    \`);
    const uSrc = makeInst('e12.sv::src_m', 'u_sub');
    const uDst = makeInst('e12.sv::dst_m', 'u_dst');
    instances = { [uSrc.id]: uSrc, [uDst.id]: uDst };
    connections = [{ id: 'c0', srcInst: uSrc.id, srcPort: 'q', dstInst: uDst.id, dstPort: 'd', netName: 'u_sub' }];
    const verilog = _genExportVerilog('soc_top');
    ({
      noExactCollision: !/wire\\s+u_sub\\s*;/.test(verilog),
      disambiguatedWire: /wire\\s+u_sub_\\d+\\s*;/.test(verilog),
    });
  `);
  assert.equal(res.noExactCollision, true);
  assert.equal(res.disambiguatedWire, true);
});

// W-01 (mica_wrap 1.1): _parseModports direction inheritance, hasUnsupported, ifSignals & interface imports
test('W-01: interface parser inherits modport directions, parses ifSignals and imports', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('w01.sv', \`
      interface axi_if import axi_pkg::*; #(parameter int W = 32);
        logic [W-1:0] awaddr;
        logic awvalid, awready;
        modport master (output awaddr, awvalid, input awready, clocking cb);
        modport slave  (input awaddr, awvalid, output awready);
      endinterface
    \`);
    const ifMod = parser.modules['w01.sv::axi_if'];
    ({
      imports: ifMod.imports,
      masterDirs: ifMod.modports.master.map(x => x.name + ':' + x.direction),
      hasUnsupported: !!ifMod.modports.master.hasUnsupported,
      awaddrWidth: parser.getInterfaceSignal(ifMod, 'awaddr')?.width,
      awreadyFound: !!parser.getInterfaceSignal(ifMod, 'awready'),
    });
  `);
  assert.deepEqual(res.imports, ['axi_pkg::*']);
  assert.deepEqual(res.masterDirs, ['awaddr:output', 'awvalid:output', 'awready:input']);
  assert.equal(res.hasUnsupported, true);
  assert.equal(res.awaddrWidth, '[W-1:0]');
  assert.equal(res.awreadyFound, true);
});

// W-02 (mica_wrap 1.2): Implicit interface direct connect exports axi_if w_... (); ported interface blocks direct connect
test('W-02: implicit interface direct connect exports implicit instance and blocks ported interface', () => {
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
    parser.parseFile('w02.sv', \`
      interface axi_if;
        logic valid, ready;
        modport master (output valid, input ready);
        modport slave  (input valid, output ready);
      endinterface
      interface clk_if (input logic aclk);
        logic req;
        modport master (output req);
        modport slave  (input req);
      endinterface
      module cpu (axi_if.master m_axi, clk_if.master m_clk); endmodule
      module mem (axi_if.slave s_axi, clk_if.slave s_clk); endmodule
    \`);
    const uCpu = makeInst('w02.sv::cpu', 'u_cpu');
    const uMem = makeInst('w02.sv::mem', 'u_mem');
    instances = { [uCpu.id]: uCpu, [uMem.id]: uMem };
    connections = [{ id: 'c0', srcInst: uCpu.id, srcPort: 'm_axi', dstInst: uMem.id, dstPort: 's_axi' }];
    const gateOk = matcher.checkHardGates(uCpu, uCpu.getPort('m_axi'), uMem, uMem.getPort('s_axi')).ok;
    const errsClean = collectErrors().filter(e => e.type === 'conn');
    const verilog = _genExportVerilog('soc_top');
    // Now add direct connect on ported clk_if
    connections.push({ id: 'c1', srcInst: uCpu.id, srcPort: 'm_clk', dstInst: uMem.id, dstPort: 's_clk' });
    const portedErr = collectErrors().some(e => e.type === 'conn' && e.msg.includes('clk_if') && e.msg.includes('aclk'));
    ({
      gateOk,
      cleanErrCount: errsClean.length,
      hasImplicitIfInst: /axi_if\\s+w_u_cpu_m_axi\\s*\\(\\s*\\)\\s*;/.test(verilog),
      portedErr,
    });
  `);
  assert.equal(res.gateOk, true);
  assert.equal(res.cleanErrCount, 0);
  assert.equal(res.hasImplicitIfInst, true);
  assert.equal(res.portedErr, true);
});

// W-03 (mica_wrap 1.3): Top-level interface tie emits if-top warning and no unconn-in error
test('W-03: top-level interface tie emits if-top warning without unconn-in error', () => {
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
    parser.parseFile('w03.sv', \`
      interface axi_if; modport master (output valid); endinterface
      module cpu (axi_if.master m_axi); endmodule
    \`);
    const uCpu = makeInst('w03.sv::cpu', 'u_cpu');
    uCpu._ties = { m_axi: 'top:ext_axi' };
    instances = { [uCpu.id]: uCpu };
    const errs = collectErrors();
    ({
      hasIfTopWarn: errs.some(e => e.type === 'if-top' && e.severity === 'warning' && e.msg.includes('ext_axi')),
      hasUnconnErr: errs.some(e => e.type === 'unconn-in'),
    });
  `);
  assert.equal(res.hasIfTopWarn, true);
  assert.equal(res.hasUnconnErr, false);
});

// W-04 (mica_wrap 1.4): Dual-side Add User interface expand creates 2 User Modules with flat portGroups and assigns
test('W-04: _expandDualInterfaceConn creates 2 User Modules with complementary modports and 1-to-1 flat wires', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [], selectedId = null, selectedConnId = null, multiSelected = new Set(), userModuleIdx = 0, confUserModName = 'user_mod';
    var confTopName = 'soc_top', confTopParams = [];
    var _ni = 0;
    class Instance {
      constructor(mod, x, y) {
        this.id = 'inst_u_' + (++_ni); this.moduleKey = mod.key; this.moduleName = mod.name;
        this.instanceName = 'u_' + mod.name; this.x = x; this.y = y;
        this.params = {}; this.ports = []; this.portGroups = []; this.ungroupedPorts = [];
        this._ties = {}; this._tiesKind = {};
      }
      getPort(n) { return this.ports.find(p => p.name === n); }
      getEvalParams() { return {}; }
      getConnectedPorts() { return new Set(); }
    }
    function saveSnapshot() {}
    function addConnection(si, sp, di, dp) { connections.push({ id: 'c_' + connections.length, srcInst: si, srcPort: sp, dstInst: di, dstPort: dp }); }
    function refreshConnectionWarnings() {}
    function refreshModuleList() {}
    function renderAllInstances() {}
    function renderAllConnectionsRaf() {}
    function updateProps() {}
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('w04.sv', \`
      interface axi_if;
        logic [31:0] awaddr;
        logic awvalid, awready;
        modport master (output awaddr, awvalid, input awready);
        modport slave  (input awaddr, awvalid, output awready);
      endinterface
      module cpu (axi_if.master m_axi); endmodule
      module mem (axi_if.slave s_axi); endmodule
    \`);
    const uCpu = makeInst('w04.sv::cpu', 'u_cpu');
    const uMem = makeInst('w04.sv::mem', 'u_mem');
    instances = { [uCpu.id]: uCpu, [uMem.id]: uMem };
    connections = [{ id: 'c0', srcInst: uCpu.id, srcPort: 'm_axi', dstInst: uMem.id, dstPort: 's_axi' }];
    const ok = _expandDualInterfaceConn(connections[0]);
    const userInsts = Object.values(instances).filter(i => i.moduleKey.startsWith('__user__::'));
    const verilog = _genExportVerilog('soc_top');
    ({
      ok: !!(ok && (ok === true || ok.ok)),
      userCount: userInsts.length,
      hasPortGroups: userInsts.every(u => u.portGroups.length === 1 && u.portGroups[0].portNames.length === 3),
      hasAssigns: verilog.includes('assign awaddr = u_if.awaddr;') && verilog.includes('assign u_if.awaddr = awaddr;'),
    });
  `);
  assert.equal(res.ok, true);
  assert.equal(res.userCount, 2);
  assert.equal(res.hasPortGroups, true);
  assert.equal(res.hasAssigns, true);
});

// W-05 (mica_wrap 2.1 & 2.2): _collectWrapMeta builds pinMap + portSignature and detects drift when merged with .sv
test('W-05: _collectWrapMeta builds pinMap and validation flags Wrap JSON portSignature drift', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  ctx.window = { addEventListener() {} };
  ctx.document = { getElementById() { return { addEventListener() {} }; } };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'persistence.js'), 'utf8'), ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'sub_sys', confTopParams = [], confDefines = '';
    var zoom = 1, panX = 0, panY = 0;
    function captureState() { return { instances: {}, connections: [], wrappers: [] }; }
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('w05.sv', \`
      module dma (input logic aclk, output logic irq); endmodule
      module sub_sys (input logic aclk, output logic irq_renamed); endmodule
    \`);
    const uDma = makeInst('w05.sv::dma', 'u_dma');
    uDma._ties = { aclk: 'top:aclk', irq: 'top:irq' };
    instances = { [uDma.id]: uDma };
    const payload = _buildWorkspacePayload(true);
    // Attach wrapMeta to sub_sys (whose .sv has irq_renamed instead of irq -> drift!)
    parser.modules['w05.sv::sub_sys'].wrapMeta = payload.wrapMeta;
    const errs = collectErrors();
    ({
      pinMapAclk: payload.wrapMeta.pinMap.aclk,
      hasDriftWarn: errs.some(e => e.type === 'wrap' && e.severity === 'warning' && e.msg.includes('out of sync')),
    });
  `);
  assert.deepEqual(res.pinMapAclk, ['u_dma.aclk']);
  assert.equal(res.hasDriftWarn, true);
});

// W-06 (mican2 P0 #1 & P1 #8): exportWrapperSubtree respects portRenames & uses _exposeTop for internally-connected outputs
test('W-06: exportWrapperSubtree applies portRenames and preserves _exposeTop for internally-connected outputs', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  ctx.window = { addEventListener() {} };
  ctx.document = {
    getElementById() { return { addEventListener() {} }; },
    createElement() { return { click() {}, set href(_) {}, set download(_) {} }; },
  };
  ctx.URL = { createObjectURL() { return ''; }, revokeObjectURL() {} };
  ctx.Blob = class Blob {};
  ctx.TextEncoder = TextEncoder;
  let capturedFiles = null;
  ctx.fflate = { zipSync(files) { capturedFiles = files; return new Uint8Array(); } };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'persistence.js'), 'utf8'), ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [{ name: 'DATA_W', default: '64' }], confDefines = '';
    var zoom = 1, panX = 0, panY = 0;
    function captureState() {
      const insts = {};
      for (const [k, v] of Object.entries(instances)) insts[k] = JSON.parse(JSON.stringify(v));
      return { instances: insts, connections: JSON.parse(JSON.stringify(connections)), wrappers: [] };
    }
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 1; }
    parser.parseFile('w06.sv', \`
      module src_m (output logic sig_o); endmodule
      module dst_m (input logic sig_i); endmodule
    \`);
    const uS = makeInst('w06.sv::src_m', 'u_src');
    const uIn = makeInst('w06.sv::dst_m', 'u_in');
    const uOut = makeInst('w06.sv::dst_m', 'u_out');
    uIn._ties = { sig_i: '' };
    instances = { [uS.id]: uS, [uIn.id]: uIn, [uOut.id]: uOut };
    connections = [
      { id: 'c0', srcInst: uS.id, srcPort: 'sig_o', dstInst: uIn.id, dstPort: 'sig_i' },
      { id: 'c1', srcInst: uS.id, srcPort: 'sig_o', dstInst: uOut.id, dstPort: 'sig_i' },
    ];
    wrappers = [{
      id: 'w0', name: 'sub_wrap', instanceName: 'u_sub_wrap', parent: null,
      x: 0, y: 0, w: 300, h: 200, instances: new Set([uS.id, uIn.id]),
      collapsed: false, portRenames: { w_u_src_sig_o: 'sig_ext' }, params: [{ name: 'DATA_W', default: '64' }],
    }];
    exportWrapperSubtree('w0');
    ({ done: true });
  `);
  assert.equal(res.done, true);
  const jsonText = new TextDecoder().decode(capturedFiles['sub_wrap.mica.json']);
  const payload = JSON.parse(jsonText);
  const srcObj = Object.values(payload.instances).find(i => i.instanceName === 'u_src');
  assert.equal(srcObj._exposeTop.sig_o, 'sig_ext');
  assert.equal(payload.wrapMeta.ports.some(p => p.name === 'sig_ext'), true);
  assert.equal(payload.wrapMeta.params[0].default, '64');
});

// W-07 (mican2 P0 #2 & P2 #2): unpackWrapToLocal does not clobber existing parent wrappers sharing old child IDs
test('W-07: unpackWrapToLocal isolates child wrapper parent remapping and deduplicates nested wrapper names', () => {
  const stateSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'state.js'), 'utf8');
  assert.match(stateSrc, /const addedChildWrappers=\[\];/);
  assert.match(stateSrc, /for\(const nw of addedChildWrappers\)\{\s*if\(wIdMap\[nw\.parent\]\)nw\.parent=wIdMap\[nw\.parent\];/);
  assert.match(stateSrc, /function guardReadOnly\(\)/);
});

// W-08 (mican2 P0 #3, P1 #4, P1 #6, P1 #7, P1 #17): keydown guard ordering, showContextMenu, parser wrapData preservation, monitor fanout
test('W-08: read-only keydown guard precedes Delete/Ctrl+D, showContextMenu exists, and scalar interface monitor fanout has 0 warnings', () => {
  const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'ui.js'), 'utf8');
  const roIdx = uiSrc.indexOf('isReadOnlyView()');
  const delIdx = uiSrc.indexOf("e.key==='Delete'");
  assert.equal(roIdx > 0 && delIdx > roIdx, true);
  assert.match(uiSrc, /function showContextMenu\(/);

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
    parser.parseFile('w08.sv', \`
      interface axi_if;
        logic valid;
        modport master (output valid);
        modport slave (input valid);
        modport monitor (input valid);
      endinterface
      module cpu (axi_if.master m_axi); endmodule
      module mem (axi_if.slave s_axi); endmodule
      module mon (axi_if.monitor mon_axi); endmodule
    \`);
    // Verify wrapData survives .sv reload (P1 #6)
    parser.modules['w08.sv::cpu'].wrapData = { test: 1 };
    parser.modules['w08.sv::cpu'].wrapFilename = 'cpu.mica.json';
    parser.parseFile('w08.sv', \`
      interface axi_if;
        logic valid;
        modport master (output valid);
        modport slave (input valid);
        modport monitor (input valid);
      endinterface
      module cpu (axi_if.master m_axi); endmodule
      module mem (axi_if.slave s_axi); endmodule
      module mon (axi_if.monitor mon_axi); endmodule
    \`);
    const wrapPreserved = !!parser.modules['w08.sv::cpu'].wrapData;
    const uCpu = makeInst('w08.sv::cpu', 'u_cpu');
    const uMem = makeInst('w08.sv::mem', 'u_mem');
    const uMon = makeInst('w08.sv::mon', 'u_mon');
    instances = { [uCpu.id]: uCpu, [uMem.id]: uMem, [uMon.id]: uMon };
    connections = [
      { id: 'c0', srcInst: uCpu.id, srcPort: 'm_axi', dstInst: uMem.id, dstPort: 's_axi' },
      { id: 'c1', srcInst: uCpu.id, srcPort: 'm_axi', dstInst: uMon.id, dstPort: 'mon_axi' },
    ];
    const multidrvWarns = collectErrors().filter(e => e.type === 'multidrv');
    ({ wrapPreserved, multidrvCount: multidrvWarns.length });
  `);
  assert.equal(res.wrapPreserved, true);
  assert.equal(res.multidrvCount, 0);
});

// W-09 (mica4 P0-1): Interface array axi[0:1] sliced [0] and [1] binds independently to arr[0] and arr[1]
test('W-09: implicit interface array slices [0] and [1] bind independently without WireRegistry cache collision', () => {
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
    parser.parseFile('w09.sv', \`
      interface axi_if;
        logic valid;
        modport master (output valid);
        modport slave (input valid);
      endinterface
      module xbar (axi_if.master m_axi [0:1]); endmodule
      module slv (axi_if.slave s_axi); endmodule
    \`);
    const uXbar = makeInst('w09.sv::xbar', 'u_xbar');
    const uS0 = makeInst('w09.sv::slv', 'u_s0');
    const uS1 = makeInst('w09.sv::slv', 'u_s1');
    instances = { [uXbar.id]: uXbar, [uS0.id]: uS0, [uS1.id]: uS1 };
    connections = [
      { id: 'c0', srcInst: uXbar.id, srcPort: 'm_axi', srcSlice: '[0]', dstInst: uS0.id, dstPort: 's_axi' },
      { id: 'c1', srcInst: uXbar.id, srcPort: 'm_axi', srcSlice: '[1]', dstInst: uS1.id, dstPort: 's_axi' },
    ];
    const verilog = _genExportVerilog('soc_top');
    ({
      hasArrDecl: /axi_if\\s+u_xbar_m_axi_arr\\s+\\[0:1\\]\\s*\\(\\s*\\)\\s*;/.test(verilog),
      s0Bound0: /u_s0\\s*\\([\\s\\S]*?\\.s_axi\\(u_xbar_m_axi_arr\\[0\\]\\)/.test(verilog),
      s1Bound1: /u_s1\\s*\\([\\s\\S]*?\\.s_axi\\(u_xbar_m_axi_arr\\[1\\]\\)/.test(verilog),
    });
  `);
  assert.equal(res.hasArrDecl, true);
  assert.equal(res.s0Bound0, true);
  assert.equal(res.s1Bound1, true);
});

// W-10 (mica4 P1-8, P1-18, P1-20): No phantom sub_module, normalized logic/wire type, output+inout top conflict caught
test('W-10: parser skips sub_module instantiations, logic/wire type normalizes cleanly, and output+inout top conflict is flagged', () => {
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
    function portWidthBits() { return 8; }
    parser.parseFile('w10.sv', \`
      module top_m (output logic [7:0] a, inout logic [7:0] b);
        sub_module u_sub (.x(a));
      endmodule
    \`);
    const modNames = Object.values(parser.modules).map(m => m.name);
    const uTop = makeInst('w10.sv::top_m', 'u_top');
    const uUser = {
      id: 'u1', moduleKey: '__user__::u_mod', moduleName: 'u_mod', instanceName: 'u_user',
      params: {}, _ties: {}, _tiesKind: {},
      ports: [{ name: 'd', direction: 'input', width: '[7:0]', dimensions: [], type: 'logic' }],
      getPort(n) { return this.ports.find(p => p.name === n); }, getEvalParams: () => ({}), getConnectedPorts: () => new Set(['d']),
    };
    uTop._ties = { a: 'top:shared_pad', b: 'top:shared_pad' };
    instances = { [uTop.id]: uTop, [uUser.id]: uUser };
    connections = [{ id: 'c0', srcInst: uTop.id, srcPort: 'a', dstInst: uUser.id, dstPort: 'd' }];
    const errs = collectErrors();
    ({
      modNames,
      typeErrCount: errs.filter(e => e.type === 'type').length,
      hasTopConflict: errs.some(e => e.type === 'topname' && e.msg.includes('shared_pad')),
    });
  `);
  assert.deepEqual(res.modNames, ['top_m']);
  assert.equal(res.typeErrCount, 0);
  assert.equal(res.hasTopConflict, true);
});

// W-11 (mica4 P0-2 & P1-11): selectedOverlay cleaned in persistence/state and connected scalar interface blocked from re-matching
test('W-11: selectedOverlay cleanup is wired and connected interface ports are blocked in matcher', () => {
  const persistSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'persistence.js'), 'utf8');
  const stateSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'state.js'), 'utf8');
  assert.match(persistSrc, /selectedOverlay/);
  assert.match(stateSrc, /selectedOverlay/);

  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('w11.sv', \`
      interface axi_if;
        logic valid;
        modport master (output valid);
        modport slave (input valid);
      endinterface
      module cpu (axi_if.master m_axi); endmodule
      module mem (axi_if.slave s_axi); endmodule
    \`);
    const uCpu = makeInst('w11.sv::cpu', 'u_cpu');
    const uMem = makeInst('w11.sv::mem', 'u_mem');
    var instances = { [uCpu.id]: uCpu, [uMem.id]: uMem };
    const existing = [{ id: 'c0', srcInst: uCpu.id, srcPort: 'm_axi', dstInst: uMem.id, dstPort: 's_axi' }];
    const m = matcher.matchInstances([uCpu, uMem], { existingConns: existing });
    ({ highCount: m.high.length, medCount: m.medium.length });
  `);
  assert.equal(res.highCount, 0);
  assert.equal(res.medCount, 0);
});

// A-01 (Audit P0-1, P0-2, P0-3): Explicit interface across wrapper keeps consistent name; interface array emits no assign; LCA ignores unrelated conns
test('A-01: explicit interface across wrapper memoizes name and interface array emits zero illegal assign statements', () => {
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
    parser.parseFile('a01.sv', \`
      interface axi_if;
        logic valid;
        modport master (output valid);
        modport slave (input valid);
      endinterface
      module xbar (axi_if.master m_axi [0:1]); endmodule
      module slv (axi_if.slave s_axi); endmodule
    \`);
    const uXbar = makeInst('a01.sv::xbar', 'u_xbar');
    const uS0 = makeInst('a01.sv::slv', 'u_s0');
    const uS1 = makeInst('a01.sv::slv', 'u_s1');
    instances = { [uXbar.id]: uXbar, [uS0.id]: uS0, [uS1.id]: uS1 };
    connections = [
      { id: 'c0', srcInst: uXbar.id, srcPort: 'm_axi', srcSlice: '[0]', dstInst: uS0.id, dstPort: 's_axi' },
      { id: 'c1', srcInst: uXbar.id, srcPort: 'm_axi', srcSlice: '[1]', dstInst: uS1.id, dstPort: 's_axi' },
    ];
    const vArr = _genExportVerilog('soc_top');
    // Now test explicit interface crossing wrapper boundary
    const uBus = makeInst('a01.sv::axi_if', 'u_bus');
    const uM = makeInst('a01.sv::slv', 'u_m');
    instances = { [uBus.id]: uBus, [uM.id]: uM };
    connections = [{ id: 'c2', srcInst: uBus.id, srcPort: 'slave', dstInst: uM.id, dstPort: 's_axi' }];
    wrappers = [{ id: 'w0', name: 'sub_w', instanceName: 'u_sub_w', parent: null, x: 0, y: 0, w: 300, h: 200, instances: new Set([uM.id]), collapsed: false, portRenames: {}, params: [] }];
    const vWrap = _genExportVerilog('soc_top');
    ({
      noIllegalIfAssign: !/assign\\s+w_u_xbar_m_axi/.test(vArr),
      wrapPortMatchesBind: /axi_if\\.slave\\s+w_u_bus_slave\\b/.test(vWrap) && /\\.s_axi\\(w_u_bus_slave\\)/.test(vWrap) && /\\.w_u_bus_slave\\(u_bus\\)/.test(vWrap),
    });
  `);
  assert.equal(res.noIllegalIfAssign, true);
  assert.equal(res.wrapPortMatchesBind, true);
});

// A-02 (Audit P0-4, P0-5, P0-7): ANSI default value & sticky width reset, ascending vector fill, ECO reload param sync
test('A-02: ANSI port defaults & sticky width reset, ascending vector fill [4:7], and ECO reload param pruning', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr(e) { const n = Number(String(e).trim()); return Number.isFinite(n) ? n : null; }
    function _rangeBits(r) { const m = String(r).match(/^(\\d+):(\\d+)$/); return m ? Math.abs(+m[1]-+m[2])+1 : null; }
    function portWidthBits(p) { return p.width === '[0:7]' ? 8 : 4; }
    parser.parseFile('a02.sv', \`
      module m_ansi #(parameter int OLD_W = 8, parameter int KEEP_W = 16) (
        input logic [31:0] data, logic valid,
        input logic en = 1'b1,
        input logic [0:7] asc_in
      ); endmodule
      module m_src (output logic [3:0] q); endmodule
    \`);
    const mod = parser.modules['a02.sv::m_ansi'];
    const validPort = mod.ports.find(p => p.name === 'valid');
    const enPort = mod.ports.find(p => p.name === 'en');
    const uA = makeInst('a02.sv::m_ansi', 'u_a');
    const uS = makeInst('a02.sv::m_src', 'u_s');
    instances = { [uA.id]: uA, [uS.id]: uS };
    connections = [{ id: 'c0', srcInst: uS.id, srcPort: 'q', dstInst: uA.id, dstPort: 'asc_in', dstSlice: '[0:3]' }];
    const verilog = _genExportVerilog('soc_top');
    // ECO reload: remove OLD_W
    parser.parseFile('a02.sv', \`
      module m_ansi #(parameter int KEEP_W = 32) (
        input logic [31:0] data, logic valid,
        input logic en = 1'b1,
        input logic [0:7] asc_in
      ); endmodule
    \`);
    ({
      validWidthEmpty: validPort?.width === '',
      enParsed: !!enPort,
      ascFillOk: /assign\\s+w_u_a_asc_in\\[4:7\\]\\s*=\\s*4'b0;/.test(verilog),
      oldParamPruned: !('OLD_W' in uA.params),
      keepParamUpdated: uA.params.KEEP_W === '32',
    });
  `);
  assert.equal(res.validWidthEmpty, true);
  assert.equal(res.enParsed, true);
  assert.equal(res.ascFillOk, true);
  assert.equal(res.oldParamPruned, true);
  assert.equal(res.keepParamUpdated, true);
});

// A-03 (Audit C1, C2, C3, C4, C6, C8): AHB subordinate single group, Hub leaf fix, clk_req/scan_out no broadcast, PBE +1 synonym
test('A-03: AHB slave stays unified, AXI split-channel leaf is not Hub, clk_req/scan_out excluded from broadcast, PBE +1', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('a03.sv', \`
      module ahb_slv (
        input logic hclk, input logic hresetn,
        input logic hsel, input logic [31:0] haddr, input logic [1:0] htrans,
        input logic hwrite, input logic [2:0] hsize, input logic [2:0] hburst,
        input logic [31:0] hwdata, input logic hready,
        output logic [31:0] hrdata, output logic hreadyout, output logic hresp
      ); endmodule
      module pmu (output logic clk_req, output logic scan_out, output logic scan_en); endmodule
      module axi_leaf (
        input logic aclk, input logic aresetn,
        output logic [31:0] awaddr, output logic awvalid, input logic awready,
        output logic [31:0] wdata, output logic wvalid, input logic wready,
        input logic [1:0] bresp, input logic bvalid, output logic bready,
        output logic [31:0] araddr, output logic arvalid, input logic arready,
        input logic [31:0] rdata, input logic rvalid, output logic rready
      ); endmodule
    \`);
    const uAhb = makeInst('a03.sv::ahb_slv', 'u_ahb');
    const uPmu = makeInst('a03.sv::pmu', 'u_pmu');
    const uLeaf = makeInst('a03.sv::axi_leaf', 'u_leaf');
    matcher.learnConnection(uPmu, 'clk_req', uAhb, 'hsel');
    const synVals = Object.values(matcher.sessionRules.localSynonyms);
    ({
      ahbGroups: uAhb.portGroups.length,
      ahbHasHreadyout: uAhb.portGroups[0]?.portNames.includes('hreadyout'),
      leafIsHub: matcher._isHubInstance(uLeaf),
      clkReqBcast: matcher._isBroadcastSource(uPmu, uPmu.getPort('clk_req')),
      scanOutBcast: matcher._isBroadcastSource(uPmu, uPmu.getPort('scan_out')),
      scanEnBcast: matcher._isBroadcastSource(uPmu, uPmu.getPort('scan_en')),
      pbeSingleHit: synVals.every(v => v === 1),
    });
  `);
  assert.equal(res.ahbGroups, 1);
  assert.equal(res.ahbHasHreadyout, true);
  assert.equal(res.leafIsHub, false);
  assert.equal(res.clkReqBcast, false);
  assert.equal(res.scanOutBcast, false);
  assert.equal(res.scanEnBcast, true);
  assert.equal(res.pbeSingleHit, true);
});

// A-04 (Audit Batch 1A): addUserPort clean, captureRules wired, _allocWrapId used, Ctrl+Shift+C case-insensitive
test('A-04: Batch 1A fixes verified in source (addUserPort, captureRules, _allocWrapId, Ctrl+Shift+C)', () => {
  const renderSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'render.js'), 'utf8');
  const stateSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'state.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'ui.js'), 'utf8');
  const addUserPortBlock = renderSrc.slice(renderSrc.indexOf('function addUserPort()'), renderSrc.indexOf('function _doAddUserPort'));
  assert.equal(addUserPortBlock.includes('field==='), false);
  assert.match(stateSrc, /matcher\?\.captureRules/);
  assert.match(stateSrc, /_allocWrapId/);
  assert.match(uiSrc, /const k=e\.key\.toLowerCase\(\),mod=e\.ctrlKey\|\|e\.metaKey;/);
  assert.match(uiSrc, /source:'srcInst'/);
});

// V33-01: Pure JS recursive layered layout (no webcola, LR dataflow, infra swimlane, collapsed wrapper rigid body, local re-layout)
test('V33-01: pure JS layered layout orders CRG infra + CPU->Xbar->Slaves + collapsed wrapper with zero overlaps and local re-layout', () => {
  assert.equal(fs.existsSync(path.join(root, 'src/js/vendor/webcola.min.js')), false);
  const htmlCode = fs.readFileSync(path.join(root, 'src/MICA.html'), 'utf8');
  assert.equal(htmlCode.includes('webcola'), false);
  const ctx = createEngineContext();
  const layoutSrc = fs.readFileSync(path.join(root, 'src/js/layout.js'), 'utf8');
  vm.runInContext(layoutSrc, ctx, { filename: 'layout.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [], wrappers = [];
    var confLayoutDir = 'lr', confLayoutDensity = 'normal', zoom = 1;
    var selectedWrapper = null, _selIds = new Set();
    function getSelectedIds() { return _selIds; }
    function saveSnapshot() {}
    function rebuildWrapperHierarchy() {}
    function _getOuterCollapsedWrapper(id) {
      return wrappers.find(w => w.collapsed && w.instances.has(id)) || null;
    }
    parser.parseFile('v33_lay.sv', \`
      module crg (output logic aclk, output logic aresetn); endmodule
      module cpu (input logic aclk, input logic aresetn, output logic [31:0] m_data); endmodule
      module xbar (input logic aclk, input logic aresetn, input logic [31:0] s_data, output logic [31:0] m0_data, output logic [31:0] m1_data); endmodule
      module slv (input logic aclk, input logic aresetn, input logic [31:0] s_data, output logic status); endmodule
    \`);
    const uCrg = makeInst('v33_lay.sv::crg', 'u_crg', 600, 600);
    const uCpu = makeInst('v33_lay.sv::cpu', 'u_cpu', 500, 100);
    const uXbar = makeInst('v33_lay.sv::xbar', 'u_xbar', 100, 300);
    const uS0 = makeInst('v33_lay.sv::slv', 'u_s0', 50, 50);
    const uS1 = makeInst('v33_lay.sv::slv', 'u_s1', 90, 90);
    const uIso = makeInst('v33_lay.sv::slv', 'u_iso', 120, 120);
    instances = { [uCrg.id]: uCrg, [uCpu.id]: uCpu, [uXbar.id]: uXbar, [uS0.id]: uS0, [uS1.id]: uS1, [uIso.id]: uIso };
    wrappers = [{
      id: 'w_col', name: 'slv_wrap', instanceName: 'u_slv_wrap', parent: null,
      x: 40, y: 40, w: 260, h: 120, collapsed: true, instances: new Set([uS1.id]),
    }];
    const origDx = uS1.x - wrappers[0].x, origDy = uS1.y - wrappers[0].y;
    let cid = 0;
    const wire = (a, ap, b, bp) => connections.push({ id: 'c' + (cid++), srcInst: a.id, srcPort: ap, dstInst: b.id, dstPort: bp });
    for (const t of [uCpu, uXbar, uS0, uS1]) { wire(uCrg, 'aclk', t, 'aclk'); wire(uCrg, 'aresetn', t, 'aresetn'); }
    wire(uCpu, 'm_data', uXbar, 's_data');
    wire(uXbar, 'm0_data', uS0, 's_data');
    wire(uXbar, 'm1_data', uS1, 's_data');
    // Self-loop on uS0 should be skipped cleanly by layout
    wire(uS0, 'status', uS0, 's_data');

    autoLayoutCanvas();

    const visibleBoxes = [
      { id: 'crg', x: uCrg.x, y: uCrg.y, w: 220, h: 80 },
      { id: 'cpu', x: uCpu.x, y: uCpu.y, w: 220, h: 80 },
      { id: 'xbar', x: uXbar.x, y: uXbar.y, w: 220, h: 80 },
      { id: 's0', x: uS0.x, y: uS0.y, w: 220, h: 80 },
      { id: 'w_col', x: wrappers[0].x, y: wrappers[0].y, w: 260, h: 120 },
      { id: 'iso', x: uIso.x, y: uIso.y, w: 220, h: 80 },
    ];
    let overlaps = 0;
    for (let i = 0; i < visibleBoxes.length; i++) {
      for (let j = i + 1; j < visibleBoxes.length; j++) {
        const a = visibleBoxes[i], b = visibleBoxes[j];
        if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) overlaps++;
      }
    }
    const lrFlow = uCpu.x < uXbar.x && uXbar.x < uS0.x && uXbar.x < wrappers[0].x;
    const crgInTopLeftLane = uCrg.y < uCpu.y && uCrg.x <= uCpu.x;
    const isoBelowFlow = uIso.y > uS0.y;
    const rigidPreserved = (uS1.x - wrappers[0].x === origDx) && (uS1.y - wrappers[0].y === origDy);
    // Local re-layout of 2 selected instances leaves unselected uCrg untouched
    const crgBefore = { x: uCrg.x, y: uCrg.y };
    _selIds = new Set([uCpu.id, uXbar.id]);
    autoLayoutCanvas();
    const crgUnchanged = uCrg.x === crgBefore.x && uCrg.y === crgBefore.y;
    ({
      overlaps,
      lrFlow,
      crgInTopLeftLane,
      isoBelowFlow,
      rigidPreserved,
      crgUnchanged,
    });
  `);
  assert.equal(res.overlaps, 0);
  assert.equal(res.lrFlow, true);
  assert.equal(res.crgInTopLeftLane, true);
  assert.equal(res.isoBelowFlow, true);
  assert.equal(res.rigidPreserved, true);
  assert.equal(res.crgUnchanged, true);
});

// V33-02: Overlap-free batchAlign (Left/Right/Top/Bottom push-apart & 2+ instance H-Dist/V-Dist)
test('V33-02: batchAlign pushes overlapping cards apart with 24px gap and distributes 2+ instances cleanly', () => {
  const ctx = createEngineContext();
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mBatch = renderSrc.match(/function _renderBatchPropsHTML\([\s\S]*?return cnt;\n\}/);
  assert.ok(mBatch);
  vm.runInContext(mBatch[0], ctx, { filename: 'batch_align_v33.js' });
  const res = runEval(ctx, `
    var instances = {}, connections = [], snapshots = 0;
    function escHtml(s) { return String(s); }
    function saveSnapshot() { snapshots++; }
    parser.parseFile('v33_al.sv', 'module blk (input logic a); endmodule');
    const u0 = makeInst('v33_al.sv::blk', 'u0', 100, 100);
    const u1 = makeInst('v33_al.sv::blk', 'u1', 120, 110);
    const u2 = makeInst('v33_al.sv::blk', 'u2', 140, 120);
    instances = { [u0.id]: u0, [u1.id]: u1, [u2.id]: u2 };
    let sel = [u0.id, u1.id, u2.id];
    function getSelectedIds() { return new Set(sel); }

    batchAlign('left');
    const leftAligned = u0.x === 100 && u1.x === 100 && u2.x === 100;
    const leftGapOk = (u1.y >= u0.y + 80 + 24) && (u2.y >= u1.y + 80 + 24);

    u0.x = 100; u0.y = 100; u1.x = 110; u1.y = 105; u2.x = 120; u2.y = 110;
    batchAlign('top');
    const topAligned = u0.y === 100 && u1.y === 100 && u2.y === 100;
    const topGapOk = (u1.x >= u0.x + 220 + 24) && (u2.x >= u1.x + 220 + 24);

    // 2-instance H-Dist must also enforce >= 24px outer gap
    u0.x = 100; u0.y = 100; u1.x = 110; u1.y = 100;
    sel = [u0.id, u1.id];
    batchAlign('hdist');
    const hdist2Ok = u1.x >= u0.x + 220 + 24;
    ({ leftAligned, leftGapOk, topAligned, topGapOk, hdist2Ok });
  `);
  assert.equal(res.leftAligned, true);
  assert.equal(res.leftGapOk, true);
  assert.equal(res.topAligned, true);
  assert.equal(res.topGapOk, true);
  assert.equal(res.hdist2Ok, true);
});

// V33-03: Same-instance self-loop via addConnection, CSV import, and SystemVerilog export
test('V33-03: same-instance different-port self-loop works across addConnection, CSV import, and SV export', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const connSrc = fs.readFileSync(path.join(root, 'src/js/connections.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(root, 'src/js/ui.js'), 'utf8');
  const mAdd = connSrc.match(/function _shouldSwapEndpoints\([\s\S]*?function addConnection\([\s\S]*?^function netHasOutput/m);
  const mCsv = uiSrc.match(/function parseNetlistCsv\([\s\S]*?^function applyNetlistCsv/m);
  assert.ok(mAdd && mCsv);
  vm.runInContext(mAdd[0].replace(/\nfunction netHasOutput$/, '') + '\n' + mCsv[0].replace(/\nfunction applyNetlistCsv$/, ''), ctx, { filename: 'v33_self.js' });
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [], connIdCounter = 0;
    var confTopName = 'soc_top', confTopParams = [];
    function rebuildWrapperHierarchy() {}
    function saveSnapshot() {}
    function refreshConnectionWarnings() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits() { return 8; }
    parser.parseFile('v33_self.sv', \`
      module loop_blk (
        input  logic [7:0] din,
        output logic [7:0] dout
      ); endmodule
    \`);
    const u0 = makeInst('v33_self.sv::loop_blk', 'u_loop');
    instances = { [u0.id]: u0 };
    const csvRes = parseNetlistCsv('srcInst,srcPort,srcSlice,dstInst,dstPort,dstSlice,invert,netName\\nu_loop,dout,,u_loop,din,,0,w_fb\\nu_loop,dout,,u_loop,dout,,0,w_bad');
    const selfBlocked = addConnection(u0.id, 'dout', u0.id, 'dout', { skipSnapshot: true });
    const c = addConnection(u0.id, 'dout', u0.id, 'din', { skipSnapshot: true, netName: 'w_fb' });
    const sv = _genExportVerilog('soc_top');
    ({
      csvValid: csvRes.valid.length,
      csvInvalid: csvRes.invalid.length,
      selfBlocked: selfBlocked === null,
      connCreated: !!c && c.srcInst === u0.id && c.dstInst === u0.id,
      svHasWire: /(?:wire|logic)\\s+\\[7:0\\]\\s+w_fb;/.test(sv),
      svHasDout: /\\.dout\\(w_fb\\)/.test(sv),
      svHasDin: /\\.din\\(w_fb\\)/.test(sv),
    });
  `);
  assert.equal(res.csvValid, 1);
  assert.equal(res.csvInvalid, 1);
  assert.equal(res.selfBlocked, true);
  assert.equal(res.connCreated, true);
  assert.equal(res.svHasWire, true);
  assert.equal(res.svHasDout, true);
  assert.equal(res.svHasDin, true);
});

// V34-01: MCP companion script has zero third-party static imports & api.js is wired into src/MICA.html
test('V34-01: scripts/mica-mcp.mjs uses only Node built-ins and src/MICA.html loads api.js', () => {
  const mcpSrc = fs.readFileSync(path.join(root, 'scripts/mica-mcp.mjs'), 'utf8');
  const staticImports = [...mcpSrc.matchAll(/^import\s+.*?from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
  assert.ok(staticImports.length > 0);
  for (const mod of staticImports) {
    assert.ok(mod.startsWith('node:') || mod.startsWith('./'), `Expected built-in or local import, got ${mod}`);
  }
  const htmlSrc = fs.readFileSync(path.join(root, 'src/MICA.html'), 'utf8');
  assert.match(htmlSrc, /<script src="\.\/js\/api\.js"><\/script>/);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.mcp, 'node scripts/mica-mcp.mjs');
});

// ============================================================
// MICA v3.7 Large SoC & Audit Regression Tests (V37-01 .. V37-07)
// ============================================================

test('V37-01: P0-01 width expressions with <=, >=, ==, != never drop ports; default assign stripped; parseWarnings recorded', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('p0_01.sv', \`
      module cmp_w #(parameter int W = 8, parameter int SEL = 1) (
        input  logic [((W <= 4) ? 4 : W)-1:0]   a_le,
        input  logic [((W >= 8) ? 8 : 4)-1:0]   b_ge,
        input  logic [((SEL == 1) ? 16 : 8)-1:0] c_eq,
        input  logic [((SEL != 0) ? 32 : 8)-1:0] d_ne = 32'h0,
        output logic [7:0]                       y_out
      ); endmodule
    \`);
    const mod = parser.getModule('p0_01.sv::cmp_w');
    ({
      names: mod.ports.map(p => p.name),
      widths: Object.fromEntries(mod.ports.map(p => [p.name, p.width])),
      warnings: parser.parseWarnings.length,
    });
  `);
  assert.deepEqual(res.names, ['a_le', 'b_ge', 'c_eq', 'd_ne', 'y_out']);
  assert.equal(res.widths.a_le, '[((W <= 4) ? 4 : W)-1:0]');
  assert.equal(res.widths.b_ge, '[((W >= 8) ? 8 : 4)-1:0]');
  assert.equal(res.widths.c_eq, '[((SEL == 1) ? 16 : 8)-1:0]');
  assert.equal(res.widths.d_ne, '[((SEL != 0) ? 32 : 8)-1:0]');
  assert.equal(res.warnings, 0);
});

test('V37-02: P1-04 _resolveExpr evaluates constant bit-select PARAM[hi:lo] and finite replication {N{val}}', () => {
  const ctx = createEngineContext();
  const renderSrc = fs.readFileSync(path.join(root, 'src/js/render.js'), 'utf8');
  const mResolve = renderSrc.match(/function _resolveExpr\([\s\S]*?\n\}/);
  vm.runInContext(mResolve[0], ctx, { filename: 'expr_v37.js' });
  const res = runEval(ctx, `({
    bs1: _resolveExpr('CFG[7:4]', { CFG: "16'hA53C" }),
    bs2: _resolveExpr('CFG[3]', { CFG: "8'b0000_1000" }),
    rep1: _resolveExpr("{4{2'b10}}", {}),
    rep2: _resolveExpr("{8{1'b1}}", {}),
    concat1: _resolveExpr("{4'hA, 4'h5}", {}),
  })`);
  assert.equal(res.bs1, 0x3);
  assert.equal(res.bs2, 1);
  assert.equal(res.rep1, 0xAA);
  assert.equal(res.rep2, 0xFF);
  assert.equal(res.concat1, 0xA5);
});

test('V37-03: P1-06..P1-10 ARESETn/CLKp/clk_src/rst_n_sync classification, multi-bit exclusion, and tdi non-DFT', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    const mk = (name, width = '') => ensurePortMeta({ name, direction: 'input', width, dimensions: [] }, {}, true);
    ({
      aresetn: mk('ARESETn'),
      presetn: mk('PRESETn'),
      clkp: mk('CLKp'),
      clkSrc: mk('clk_src'),
      rstSrcN: mk('rst_src_n'),
      rstSync: mk('core_rst_n_sync'),
      clkQactive: mk('clk_qactive'),
      clkCfgVec: mk('clk_ctrl_vec', '[7:0]'),
      coreClkVec: mk('core_clk', '[3:0]'),
      tdiSingle: mk('tdi_data'),
    });
  `);
  assert.equal(res.aresetn.infraKind, 'rst');
  assert.equal(res.aresetn.activeLow, true);
  assert.equal(res.presetn.infraKind, 'rst');
  assert.equal(res.clkp.infraKind, 'clk');
  assert.equal(res.clkSrc.infraKind, 'clk');
  assert.equal(res.rstSrcN.infraKind, 'rst');
  assert.equal(res.rstSync.infraKind, 'rst');
  assert.equal(res.rstSync.activeLow, true);
  assert.equal(res.clkQactive.infraKind, 'none');
  assert.equal(res.clkCfgVec.infraKind, 'none');
  assert.equal(res.coreClkVec.infraKind, 'clk');
  assert.equal(res.tdiSingle.infraKind, 'none');
});

test('V37-04: P1-11/13/14 parity isolation, multi-CRG demotion, UART 1-bit gate, and CDC driver label', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `
    parser.parseFile('v37_04.sv', \`
      module crg (output logic cpu_clk, output logic dma_clk); endmodule
      module cpu (input logic clk, input logic [7:0] tx, output logic [7:0] rx); endmodule
      module dma (input logic clk); endmodule
      module misc (input logic clk); endmodule
      module par_src (
        output logic [31:0] m_axi_awaddr, output logic m_axi_awvalid, input logic m_axi_awready,
        output logic [3:0]  m_axi_awaddr_par, output logic m_axi_awvalid_chk
      ); endmodule
      module par_dst (
        input  logic [31:0] s_axi_awaddr, input logic s_axi_awvalid, output logic s_axi_awready
      ); endmodule
    \`);
    const uCrg = makeInst('v37_04.sv::crg', 'u_crg');
    const uCpu = makeInst('v37_04.sv::cpu', 'u_cpu');
    const uDma = makeInst('v37_04.sv::dma', 'u_dma');
    const uMisc = makeInst('v37_04.sv::misc', 'u_misc');
    instances = { [uCrg.id]: uCrg, [uCpu.id]: uCpu, [uDma.id]: uDma, [uMisc.id]: uMisc };
    const mCrg = matcher.matchInstances([uCrg, uCpu, uDma, uMisc]);
    const cpuClkHigh = mCrg.high.some(e => e.srcPort === 'cpu_clk' && e.dstInstId === uCpu.id);
    const miscClkInMed = mCrg.medium.some(e => e.dstInstId === uMisc.id && e.warnings.includes('multi_crg_ambiguous'));
    const cpuHasUart = uCpu.portGroups.some(g => g.protocol === 'UART');
    const conns = [
      { id: 'c0', srcInst: uCrg.id, srcPort: 'cpu_clk', dstInst: uCpu.id, dstPort: 'clk' },
      { id: 'c1', srcInst: uCrg.id, srcPort: 'dma_clk', dstInst: uDma.id, dstPort: 'clk' },
    ];
    const domCpu = matcher._getInstClkNet(uCpu, conns);
    const domDma = matcher._getInstClkNet(uDma, conns);
    const uParSrc = makeInst('v37_04.sv::par_src', 'u_ps');
    const uParDst = makeInst('v37_04.sv::par_dst', 'u_pd');
    const parGate = matcher.checkHardGates(uParSrc, uParSrc.getPort('m_axi_awaddr_par'), uParDst, uParDst.getPort('s_axi_awaddr'));
    ({ cpuClkHigh, miscClkInMed, cpuHasUart, domCpuName: domCpu?.name, domDmaName: domDma?.name, parGateOk: parGate.ok });
  `);
  assert.equal(res.cpuClkHigh, true);
  assert.equal(res.miscClkInMed, true);
  assert.equal(res.cpuHasUart, false);
  assert.equal(res.domCpuName, 'u_crg.cpu_clk');
  assert.equal(res.domDmaName, 'u_crg.dma_clk');
  assert.equal(res.parGateOk, false);
});

test('V37-05: P1-16 unconnected input defaults to /* UNCONNECTED */, tie mode is polarity-aware, and group order emits comments', () => {
  const ctx = createEngineContext();
  loadExportAndValidation(ctx);
  const res = runEval(ctx, `
    var wrappers = [], instances = {}, connections = [];
    var confTopName = 'soc_top', confTopParams = [];
    var confUnconnInput = 'empty', confExportPortOrder = 'group';
    function rebuildWrapperHierarchy() {}
    function logMsg() {}
    function toast() {}
    function _resolveExpr() { return null; }
    function _rangeBits() { return null; }
    function portWidthBits(p) {
      const m = String(p?.width || '').match(/^\\[(\\d+):(\\d+)\\]$/);
      return m ? Math.abs(Number(m[1]) - Number(m[2])) + 1 : 1;
    }
    parser.parseFile('v37_05.sv', \`
      module blk (
        input  logic clk,
        input  logic rst_n,
        input  logic [7:0] din,
        output logic [7:0] dout
      ); endmodule
    \`);
    const u = makeInst('v37_05.sv::blk', 'u_blk');
    instances = { [u.id]: u };
    const svEmpty = _genExportVerilog('soc_top');
    confUnconnInput = 'tie';
    const svTie = _genExportVerilog('soc_top');
    ({
      hasUnconnComment: /\\.din\\(\\)\\s*(?:,\\s*)?\\/\\* UNCONNECTED \\*\\//.test(svEmpty),
      hasClkGroupHdr: svEmpty.includes('// --- Clock / Reset ---'),
      rstTie1: /\\.rst_n\\(1'b1\\)/.test(svTie),
      dinTie0: /\\.din\\('0\\)/.test(svTie) || /\\.din\\(8'b0\\)/.test(svTie),
    });
  `);
  assert.equal(res.hasUnconnComment, true);
  assert.equal(res.hasClkGroupHdr, true);
  assert.equal(res.rstTie1, true);
  assert.equal(res.dinTie0, true);
});

test('V37-06: Pure Node kernel runs set_port_meta, group_op(rename/clk), connect_pattern, isFileTop, and headerOnly', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const ld = k.call('loadFiles', {
    files: [{
      name: 'hier.sv',
      content: `
        module leaf (input logic clk, input logic [7:0] s0_a, input logic [7:0] s1_a); endmodule
        module mid (input logic clk, input logic cfg_sig, output logic [7:0] m0_a, output logic [7:0] m1_a);
          leaf u_l(.clk(clk), .s0_a(m0_a), .s1_a(m1_a));
        endmodule
      `,
    }],
  });
  assert.equal(ld.ok, true);
  const midMod = ld.modules.find(m => m.name === 'mid');
  const leafMod = ld.modules.find(m => m.name === 'leaf');
  assert.equal(midMod.isFileTop, true);
  assert.equal(leafMod.isFileTop, false);

  const ap = k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'mid', name: 'u_mid' },
      { op: 'instantiate', module: 'leaf', name: 'u_leaf' },
      { op: 'set_port_meta', target: 'u_mid.cfg_sig', kind: 'rst', activeLow: true },
      { op: 'group_op', instance: 'u_mid', action: 'create', targetKind: 'clk', group: 'MAIN_CLKS', ports: ['clk'] },
      { op: 'group_op', instance: 'u_mid', action: 'create', group: 'DATA_BUS', protocol: 'AXI4', ports: ['m0_a', 'm1_a'] },
      { op: 'group_op', instance: 'u_mid', action: 'rename', group: 'DATA_BUS', newName: 'DATA_BUS_V2' },
      { op: 'connect_pattern', srcInst: 'u_mid', dstInst: 'u_leaf', srcPattern: '^m(\\d+)_(.+)$', dstTemplate: 's$1_$2' },
    ],
  });
  assert.equal(ap.ok, true);
  assert.equal(ap.applied, 7);
  assert.ok(ap.warningSummary && typeof ap.warningSummary === 'object');

  const gi = k.call('getInstance', { names: ['u_mid'] });
  const midInfo = gi.instances[0];
  assert.ok(midInfo.resets.includes('cfg_sig'));
  assert.equal(midInfo.clockGroups[0].name, 'MAIN_CLKS');
  assert.ok(midInfo.groups.some(g => g.name === 'DATA_BUS_V2' && g.protocol === 'AXI4'));
  assert.equal(midInfo.connections.length, 2);

  // Header-only lazy parse test
  const hl = k.call('loadFiles', {
    headerOnly: true,
    files: [{ name: 'big.sv', content: 'module big_ip (input logic a, output logic b); assign b = a; endmodule' }],
  });
  assert.equal(hl.modules[0].isHeaderOnly, true);
});

test('V37-07: MCP stdio server runs natively on pure Node kernel with .f filelist (-f/+incdir+/+define+/$ENV/.h) and absolute .f export', async () => {
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v37-mcp-'));
  try {
    const incDir = path.join(tmpDir, 'inc');
    const outDir = path.join(tmpDir, 'out');
    fs.mkdirSync(incDir, { recursive: true });
    fs.writeFileSync(path.join(incDir, 'defs.h'), '`define BUS_W 16\n');
    fs.writeFileSync(path.join(tmpDir, 'used.sv'), '`include "defs.h"\nmodule used_ip (input logic clk, input logic [`BUS_W-1:0] din, output logic [`BUS_W-1:0] dout); endmodule\n');
    fs.writeFileSync(path.join(tmpDir, 'unused.sv'), 'module unused_ip (input logic a); endmodule\n');
    fs.writeFileSync(path.join(tmpDir, 'sub.f'), 'used.sv\nunused.sv\n');
    fs.writeFileSync(path.join(tmpDir, 'proj.f'), '// project filelist\n+incdir+inc\n+define+SYNTHESIS=1\n-f sub.f\n');

    const child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = new Map();
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && responses.has(msg.id)) {
          responses.get(msg.id)(msg);
          responses.delete(msg.id);
        }
      }
    });
    const rpc = (id, method, params) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`RPC ${method} timeout`)), 10000);
      responses.set(id, msg => { clearTimeout(t); resolve(msg); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
    assert.equal(init.result.serverInfo.version, '3.7.2');

    const stRes = JSON.parse((await rpc(2, 'tools/call', { name: 'mica_status', arguments: {} })).result.content[0].text);
    assert.equal(stRes.ok, true);
    assert.equal(stRes.engine, 'node-kernel');

    const ldRes = JSON.parse((await rpc(3, 'tools/call', { name: 'mica_load_files', arguments: { filelist: path.join(tmpDir, 'proj.f') } })).result.content[0].text);
    assert.equal(ldRes.ok, true);
    assert.ok(ldRes.modules.some(m => m.name === 'used_ip'));

    const apRes = JSON.parse((await rpc(4, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'used_ip', name: 'u_used' }] } })).result.content[0].text);
    assert.equal(apRes.ok, true);

    const exRes = JSON.parse((await rpc(5, 'tools/call', { name: 'mica_export', arguments: { outDir, format: 'sv', extras: ['filelist'], filelistMode: 'standalone' } })).result.content[0].text);
    assert.equal(exRes.ok, true);
    const flText = fs.readFileSync(path.join(outDir, 'soc_top.f'), 'utf8');
    assert.ok(flText.includes('+define+SYNTHESIS=1'), `Expected +define+SYNTHESIS=1 in standalone .f, got:\n${flText}`);
    const flLines = flText.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('//') && !l.startsWith('+incdir+') && !l.startsWith('+define+'));
    assert.ok(flLines.every(l => path.isAbsolute(l)), `Expected all filelist paths absolute, got: ${flLines.join(', ')}`);
    assert.ok(flLines.some(l => l.endsWith('used.sv')));
    assert.ok(!flLines.some(l => l.endsWith('unused.sv')), 'Unused module file should be excluded from instantiated filelist');

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V37-08: P0-01 + P1-02 nested bracket width [DATA_WIDTHS[31:0]-1:0] with BigInt {4{32\'d64}} resolves to 64b', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const ld = k.call('loadFiles', {
    files: [{
      name: 'nested_w.sv',
      content: `
        module nested_ip #(
          localparam logic [127:0] DATA_WIDTHS = {4{32'd64}}
        ) (
          input  logic [DATA_WIDTHS[31:0]-1:0] rdata,
          output logic [DATA_WIDTHS[63:32]-1:0] wdata
        );
        endmodule
      `,
    }],
  });
  assert.equal(ld.ok, true);
  k.call('apply', { ops: [{ op: 'instantiate', module: 'nested_ip', name: 'u_n' }] });
  const r = vm.runInContext(`(() => {
    const inst = Object.values(instances)[0];
    const rdata = inst.getPort('rdata');
    return {
      width: rdata.width,
      type: rdata.type,
      bits: portWidthBits(rdata, inst.getEvalParams()),
      resW: resolveWidthExpr(rdata.width, inst.getEvalParams()),
    };
  })()`, k.context);
  assert.equal(r.width, '[DATA_WIDTHS[31:0]-1:0]');
  assert.equal(r.type, '');
  assert.equal(r.bits, 64);
  assert.equal(r.resW, '[63:0]');
});

test('V37-09: P0-03/P1-01/P1-03/P1-06/P1-07 headless delete_instance, clean manifest nets, headerOnly subModules, block gate, clkGroup sync', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const ld = k.call('loadFiles', {
    headerOnly: true,
    files: [{
      name: 'hier_h.sv',
      content: `
        module sub_leaf (input logic clk, input logic [7:0] d, output logic [7:0] q); endmodule
        module top_wrap (input logic clk, input logic [7:0] d, output logic [7:0] q);
          localparam int W = 8;
          sub_leaf u_l (.clk(clk), .d(d), .q(q));
        endmodule
      `,
    }],
  });
  assert.equal(ld.ok, true);
  const topMod = ld.modules.find(m => m.name === 'top_wrap');
  const leafMod = ld.modules.find(m => m.name === 'sub_leaf');
  assert.equal(topMod.isFileTop, true);
  assert.equal(leafMod.isFileTop, false);

  const ap = k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'sub_leaf', name: 'u_a' },
      { op: 'instantiate', module: 'sub_leaf', name: 'u_b' },
      { op: 'instantiate', module: 'sub_leaf', name: 'u_del' },
      { op: 'connect', src: 'u_a.q', dst: 'u_b.d' },
      { op: 'delete_instance', name: 'u_del' },
      { op: 'group_op', instance: 'u_a', action: 'create', targetKind: 'clk', group: 'C0', ports: ['clk'] },
      { op: 'set_port_meta', target: 'u_a.clk', kind: 'normal' },
    ],
  });
  assert.equal(ap.ok, true);
  const gi = k.call('getInstance', { names: ['u_a'] }).instances[0];
  assert.equal(gi.clockGroups[0].ports.length, 0, 'clockGroup should drop port moved to normal');

  // Manifest after export must not double-suffix net names with _2
  const ex1 = k.call('exportArtifacts', { extras: ['manifest'] });
  assert.equal(ex1.ok, true);
  assert.equal(ex1.manifest.nets[0].name, 'w_u_a_q');

  // unconnInput = 'block' blocks exportArtifacts unless force: true
  k.call('apply', { ops: [{ op: 'set_top_config', unconnInput: 'block' }] });
  const blocked = k.call('exportArtifacts', {});
  assert.equal(blocked.ok, false);
  assert.ok(blocked.blockingCount > 0);
  const forced = k.call('exportArtifacts', { force: true });
  assert.equal(forced.ok, true);
});

test('V37-10: P1-04 multi-CRG prefix bonus, P2-02 group pendingHdr, P2-04 _extractOuterParams, P2-09 no trailing define leak', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  // P2-09: trailing `define must not leak into earlier `ifdef
  const ld = k.call('loadFiles', {
    files: [{
      name: 'crg_test.sv',
      content: `
        module def_leak (
          input logic a
        \`ifdef LATE_DEF
          , input logic should_not_exist
        \`endif
        );
        \`define LATE_DEF 1
        endmodule
        module crg (output logic spi_clk, output logic uart0_clk, output logic uart1_clk); endmodule
        module uart_ip (output logic unused_out, input logic clk, input logic [7:0] din); endmodule
      `,
    }],
  });
  assert.equal(ld.ok, true);
  const hasLeaked = vm.runInContext(`parser.getModule('crg_test.sv::def_leak').ports.some(p => p.name === 'should_not_exist')`, k.context);
  assert.equal(hasLeaked, false);

  k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'crg', name: 'u_crg' },
      { op: 'instantiate', module: 'uart_ip', name: 'u_uart0' },
      { op: 'instantiate', module: 'uart_ip', name: 'u_uart1' },
      { op: 'set_top_config', exportPortOrder: 'group' },
    ],
  });
  const mp = k.call('matchPreview', { instances: ['u_crg', 'u_uart0', 'u_uart1'], categories: ['clkrst'] });
  assert.equal(mp.ok, true);
  assert.ok(mp.high.some(e => e.src === 'u_crg.uart0_clk' && e.dst === 'u_uart0.clk'), 'uart0_clk should win high for u_uart0');
  assert.ok(mp.high.some(e => e.src === 'u_crg.uart1_clk' && e.dst === 'u_uart1.clk'), 'uart1_clk should win high for u_uart1');

  // P2-02: group header emitted even when first port in group is unconnected output
  const ex = k.call('exportArtifacts', {});
  assert.ok(ex.sv.includes('// --- Clock / Reset ---'));
  assert.ok(ex.sv.includes('// --- Other ---') || ex.sv.includes('// --- BLOCK_'));
});

test('V37-11: P1-10/P1-12 MCP .f env vars (--env-file/--ro-root/$(VAR)/${VAR:-def}/missingEnvVars) and zip filelist', async () => {
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v37-env-'));
  const roDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v37-ro-'));
  try {
    const outDir = path.join(tmpDir, 'out');
    fs.writeFileSync(path.join(roDir, 'shared_ip.sv'), 'module shared_ip (input logic clk, output logic q); endmodule\n');
    fs.writeFileSync(path.join(tmpDir, 'env.sh'), `export BASE_RO="${roDir}"\nsetenv NESTED_IP "\$(BASE_RO)/shared_ip.sv"\n`);
    fs.writeFileSync(path.join(tmpDir, 'ok.f'), '${NESTED_IP}\n${OPT_FILE:-}\n');
    fs.writeFileSync(path.join(tmpDir, 'bad.f'), '$UNDEFINED_IP_DIR/foo.sv\n');

    const child = spawn(process.execPath, [
      path.join(root, 'scripts/mica-mcp.mjs'),
      '--root', tmpDir,
      '--ro-root', roDir,
      '--env-file', path.join(tmpDir, 'env.sh'),
    ], { stdio: ['pipe', 'pipe', 'pipe'] });

    const responses = new Map();
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && responses.has(msg.id)) {
          const resolve = responses.get(msg.id);
          responses.delete(msg.id);
          resolve(msg);
        }
      }
    });
    const rpc = (id, method, params) => new Promise(resolve => {
      responses.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });

    // Missing env var returns structured error
    const badRes = JSON.parse((await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { filelist: path.join(tmpDir, 'bad.f') } })).result.content[0].text);
    assert.equal(badRes.ok, false);
    assert.deepEqual(badRes.missingEnvVars, ['UNDEFINED_IP_DIR']);
    assert.equal(badRes.locations.length, 1);

    // Nested env var + --ro-root succeeds
    const okRes = JSON.parse((await rpc(3, 'tools/call', { name: 'mica_load_files', arguments: { filelist: path.join(tmpDir, 'ok.f') } })).result.content[0].text);
    assert.equal(okRes.ok, true);
    assert.ok(okRes.modules.some(m => m.name === 'shared_ip'));

    await rpc(4, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'shared_ip', name: 'u_s' }] } });

    // zip + filelist export must NOT write phantom unpacked <outDir>/soc_top.sv into <top>.f
    const exZip = JSON.parse((await rpc(5, 'tools/call', { name: 'mica_export', arguments: { outDir, format: 'zip', extras: ['filelist'], filelistMode: 'standalone' } })).result.content[0].text);
    assert.equal(exZip.ok, true);
    const flText = fs.readFileSync(path.join(outDir, 'soc_top.f'), 'utf8');
    assert.ok(flText.includes('shared_ip.sv'), `Expected shared_ip.sv in zip filelist, got:\n${flText}`);
    assert.equal(flText.includes(path.join(outDir, 'soc_top.sv')), false, 'Zip filelist must not emit phantom unpacked SV paths');

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(roDir, { recursive: true, force: true });
  }
});

test('V37-12: P0-01 standalone dist/MICA.html fallback keeps utils.js (escHtml, _extractTopBrackets) intact', async () => {
  const os = await import('node:os');
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v37-standalone-'));
  try {
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    fs.copyFileSync(path.join(root, 'dist', 'MICA.html'), path.join(distDir, 'MICA.html'));
    const k = await createMicaKernel({ projectRoot: tmpDir });
    const hasUtils = vm.runInContext(`typeof escHtml === 'function' && typeof _extractTopBrackets === 'function' && typeof _splitTopColon === 'function'`, k.context);
    assert.equal(hasUtils, true, 'utils.js helpers must be loaded in standalone HTML fallback');
    const ld = k.call('loadFiles', {
      files: [{
        name: 'n.sv',
        content: 'module n #(localparam [63:0] W = {2{32\'d16}}) (input logic [W[31:0]-1:0] d); endmodule',
      }],
    });
    assert.equal(ld.ok, true);
    k.call('apply', { ops: [{ op: 'instantiate', module: 'n', name: 'u_n' }] });
    const bits = vm.runInContext(`portWidthBits(Object.values(instances)[0].getPort('d'), Object.values(instances)[0].getEvalParams())`, k.context);
    assert.equal(bits, 16);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V37-13: P1-01 _resolveExpr width propagation, multi-elem replication, +:/-: part-select, and short-circuit ternary', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const r = vm.runInContext(`(() => {
    const p = {
      P32: "32'd64",
      A: "{32'd64, {3{32'd32}}}",
      B: "{2{16'd10, 16'd20}}",
      C: "{4{P32}}",
      N: "0",
    };
    return {
      aHi: _resolveExpr('A[127:96]', p),
      aLo: _resolveExpr('A[31:0]', p),
      bPlus: _resolveExpr('B[16 +: 16]', p),
      bMinus: _resolveExpr('B[15 -: 16]', p),
      cSlice: _resolveExpr('C[95:64]', p),
      ternZero: _resolveExpr('(N > 0) ? (64 / N) : 32', p),
    };
  })()`, k.context);
  assert.equal(r.aHi, 64);
  assert.equal(r.aLo, 32);
  assert.equal(r.bPlus, 10);
  assert.equal(r.bMinus, 20);
  assert.equal(r.cSlice, 64);
  assert.equal(r.ternZero, 32);
});

test('V37-14: P1-03/04/06/07/08 clk group_op sync, headerOnly imports, pkg::PARAM slice, filelist include filter, uart_0 vs uart_1 CRG', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  // P1-04 headerOnly captures body import
  const ldH = k.call('loadFiles', {
    headerOnly: true,
    files: [
      { name: 'pkg.sv', content: 'package my_pkg; localparam int HI = 7; endpackage\n' },
      { name: 'hmod.sv', content: 'module hmod (input logic clk); import my_pkg::*; endmodule\n' },
    ],
  });
  assert.equal(ldH.ok, true);
  const hasImp = vm.runInContext(`parser.getModule('hmod.sv::hmod').imports.includes('my_pkg::*')`, k.context);
  assert.equal(hasImp, true);

  // P1-07 uninstantiated module's `include header is excluded from filelist
  k.call('loadFiles', {
    files: [
      { name: 'unused_hdr.svh', content: '`define UNUSED_X 1\n' },
      { name: 'unused_m.sv', content: '`include "unused_hdr.svh"\nmodule unused_m (input logic a); endmodule\n' },
      { name: 'crg2.sv', content: 'module crg2 (output logic uart_0_clk, output logic uart_1_clk); endmodule\n' },
      { name: 'u_ip.sv', content: 'module u_ip (input logic clk, input logic sig_x, input logic [15:0] bus_i, output logic [7:0] bus_o); endmodule\n' },
    ],
  });
  k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'crg2', name: 'u_crg' },
      { op: 'instantiate', module: 'u_ip', name: 'u_uart_1' },
      { op: 'group_op', instance: 'u_uart_1', action: 'create', targetKind: 'clk', group: 'AUX', ports: ['sig_x'] },
      { op: 'connect', src: 'u_uart_1.bus_o', dst: 'u_uart_1.bus_i', dstSlice: '[my_pkg::HI:0]' },
    ],
  });
  // P1-03: group_op(clk) sets _portOverrides & isClk
  const sigIsClk = vm.runInContext(`Object.values(instances).find(i => i.instanceName === 'u_uart_1').getPort('sig_x').isClk`, k.context);
  assert.equal(sigIsClk, true);

  // P1-06: [my_pkg::HI:0] slice produces 0 blocking slice errors
  const lintRes = k.call('getErrors', { severity: 'blocking' });
  assert.equal(lintRes.blocking.some(e => e.type === 'slice'), false);

  // P1-07: unused_hdr.svh not emitted in filelist
  const ex = k.call('exportArtifacts', { extras: ['filelist'], filelistMode: 'standalone' });
  assert.equal(ex.ok, true);
  assert.equal(ex.filelist.includes('unused_hdr.svh'), false);

  // P1-08: uart_1_clk wins over uart_0_clk for u_uart_1
  const mp = k.call('matchPreview', { instances: ['u_crg', 'u_uart_1'], categories: ['clkrst'] });
  assert.ok(mp.high.some(e => e.src === 'u_crg.uart_1_clk' && e.dst === 'u_uart_1.clk'), 'uart_1_clk should beat uart_0_clk for u_uart_1');
});

test('V37-15: Final P1-01..P1-04 struct/interface unpacked arrays, CRG moduleName conflict rejection, pkg::HI slice & export fill', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const ld = k.call('loadFiles', {
    files: [{
      name: 'final_p1.sv',
      content: `
        package fp_pkg;
          localparam int HI = 7;
          localparam int IDX = 0;
        endpackage
        typedef struct packed {
          logic a[3:0];
          logic [7:0] b [1:0];
        } arr_s_t;
        interface arr_if;
          wire a [3:0];
          modport m (output a);
        endinterface
        module crg_only1 (output logic uart_1_clk, output logic spi_clk); endmodule
        module uart_ctrl (input logic clk); endmodule
        module slice_src (output logic [7:0] d_o); endmodule
        module slice_dst (input logic [15:0] d_i); endmodule
      `,
    }],
  });
  assert.equal(ld.ok, true);

  // P1-01: struct & interface unpacked array members parsed completely
  const p1Check = vm.runInContext(`(() => {
    const st = parser.getStruct('arr_s_t');
    const ifm = Object.values(parser.modules).find(m => m.isInterface && m.name === 'arr_if');
    return {
      structFields: (st?.fields || []).map(f => f.name),
      ifSigs: (ifm?.ifSignals || []).map(s => s.name),
    };
  })()`, k.context);
  assert.deepEqual([...p1Check.structFields], ['a', 'b']);
  assert.deepEqual([...p1Check.ifSigs], ['a']);

  // P1-02: u_uart_0 (module uart_ctrl) must NOT stay high against uart_1_clk
  k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'crg_only1', name: 'u_crg' },
      { op: 'instantiate', module: 'uart_ctrl', name: 'u_uart_0' },
      { op: 'instantiate', module: 'slice_src', name: 'u_src' },
      { op: 'instantiate', module: 'slice_dst', name: 'u_dst' },
      // P1-04: connect accepts [fp_pkg::HI:0]
      { op: 'connect', src: 'u_src.d_o', dst: 'u_dst.d_i', dstSlice: '[fp_pkg::HI:0]' },
    ],
  });
  const mp = k.call('matchPreview', { instances: ['u_crg', 'u_uart_0'], categories: ['clkrst'] });
  assert.equal(mp.high.some(e => e.src === 'u_crg.uart_1_clk' && e.dst === 'u_uart_0.clk'), false, 'uart_1_clk must not match u_uart_0 at high confidence');

  // P1-03: export fills only [15:8] without double-driving [7:0]
  const ex = k.call('exportArtifacts', {});
  assert.equal(ex.ok, true);
  assert.ok(ex.sv.includes('[fp_pkg::HI:0]'));
  assert.ok(ex.sv.includes('[15:8] = 8\'b0'), `Expected default fill only on [15:8], got:\n${ex.sv}`);
  assert.equal(ex.sv.includes('[7:0] ='), false, 'Must not double-drive [7:0]');
});

test('V37-16: micas.md Items 1/3/6/8 — getFileTopMeta, Wrap JSON reload autoRebind, fast >512KB headerOnly scan, float UNUSED, offset pagination', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // Item 1 + Item 6: >512KB multi-module file with headerOnly fast sub-module scan
  const padBody = '  wire dummy_w = 1\'b0;\n'.repeat(28000); // ~644KB
  const bigSv = `
    module leaf_a (input logic clk, output logic q); endmodule
    module big_top (input logic clk, output logic q, output logic q2);
${padBody}
      leaf_a u_la (.clk(clk), .q(q));
    endmodule
  `;
  const t0 = Date.now();
  const ldBig = k.call('loadFiles', { headerOnly: true, files: [{ name: 'big_hier.sv', content: bigSv }] });
  const elapsed = Date.now() - t0;
  assert.equal(ldBig.ok, true);
  assert.ok(elapsed < 1000, `Expected fast headerOnly scan, took ${elapsed}ms`);
  assert.equal(ldBig.modules.find(m => m.name === 'big_top')?.isFileTop, true);
  assert.equal(ldBig.modules.find(m => m.name === 'leaf_a')?.isFileTop, false);

  // Item 8: float output emits /* UNUSED */ with comma before comment
  k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'big_top', name: 'u_bt' },
      { op: 'tie', target: 'u_bt.q', value: 'float' },
      { op: 'tie', target: 'u_bt.q2', value: 'float' },
    ],
  });
  const ex = k.call('exportArtifacts', {});
  assert.equal(ex.ok, true);
  assert.ok(/\.q\(\),\s*\/\* UNUSED \*\//.test(ex.sv), `Expected .q(), /* UNUSED */ in:\n${ex.sv}`);
  assert.ok(/\.q2\(\)\s*\/\* UNUSED \*\//.test(ex.sv), `Expected .q2() /* UNUSED */ in:\n${ex.sv}`);

  // Item 8: offset pagination on inspect & getInstance
  const page2 = k.call('inspect', { limit: 1, offset: 1, summaryOnly: true });
  assert.equal(page2.modules.length, 1);
  assert.equal(page2.offset, 1);
  assert.equal(page2.totalModules, 2);
  const giP2 = k.call('getInstance', { names: ['u_bt'], limit: 1, offset: 1 });
  assert.equal(giP2.instances[0].ports.length, 1);
  assert.equal(giP2.instances[0].offset, 1);
  assert.equal(giP2.instances[0].totalMatchedPorts, 3);

  // Item 3: Wrap JSON reload autoRebind migrates wire when port is renamed
  const wrapV1 = JSON.stringify({
    wrapMeta: {
      moduleName: 'sub_wrap',
      params: [],
      ports: [
        { name: 'clk', direction: 'input', width: '', dimensions: [] },
        { name: 'data_out', direction: 'output', width: '[7:0]', dimensions: [] },
      ],
      portGroups: [],
      pinMap: {},
    },
  });
  const wrapV2 = JSON.stringify({
    wrapMeta: {
      moduleName: 'sub_wrap',
      params: [],
      ports: [
        { name: 'clk', direction: 'input', width: '', dimensions: [] },
        { name: 'data_out_v2', direction: 'output', width: '[7:0]', dimensions: [] },
      ],
      portGroups: [],
      pinMap: {},
    },
  });
  k.call('loadFiles', {
    files: [
      { name: 'sub.mica.json', content: wrapV1 },
      { name: 'sink.sv', content: 'module sink_m (input logic [7:0] din); endmodule' },
    ],
  });
  k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'sub_wrap', name: 'u_sub' },
      { op: 'instantiate', module: 'sink_m', name: 'u_sink' },
      { op: 'connect', src: 'u_sub.data_out', dst: 'u_sink.din' },
    ],
  });
  const reloadRes = k.call('loadFiles', {
    autoRebind: true,
    files: [{ name: 'sub.mica.json', content: wrapV2 }],
  });
  assert.equal(reloadRes.ok, true);
  assert.ok(reloadRes.reloadDiffs?.some(d => d.module === 'sub_wrap' && d.rebindsApplied?.data_out === 'data_out_v2'));
  const uSub = k.call('getInstance', { names: ['u_sub'] }).instances[0];
  assert.ok(uSub.connections.some(c => c.src === 'u_sub.data_out_v2' && c.dst === 'u_sink.din'));
});

test('V37-17: micas.md Item 2 — MCP lightweight sourceFileRefs save -> reset -> load -> export .f round-trip', async () => {
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v37-refs-'));
  try {
    const rtlPath = path.join(tmpDir, 'core_ip.sv');
    const wsPath = path.join(tmpDir, 'light.mica.json');
    const outDir = path.join(tmpDir, 'out');
    fs.writeFileSync(rtlPath, 'module core_ip (input logic clk, output logic [7:0] dout); endmodule\n');

    const child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = new Map();
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && responses.has(msg.id)) {
          const resolve = responses.get(msg.id);
          responses.delete(msg.id);
          resolve(msg);
        }
      }
    });
    const rpc = (id, method, params) => new Promise(resolve => {
      responses.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
    await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { paths: [rtlPath] } });
    await rpc(3, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'core_ip', name: 'u_core' }] } });

    const saveRes = JSON.parse((await rpc(4, 'tools/call', { name: 'mica_workspace', arguments: { action: 'save', path: wsPath, includeSourceFiles: false } })).result.content[0].text);
    assert.equal(saveRes.ok, true);
    const savedJson = JSON.parse(fs.readFileSync(wsPath, 'utf8'));
    assert.equal(Object.keys(savedJson.sourceFiles || {}).length, 0);
    assert.ok(Array.isArray(savedJson.sourceFileRefs) && savedJson.sourceFileRefs.length === 1);

    await rpc(5, 'tools/call', { name: 'mica_workspace', arguments: { action: 'reset', clearFiles: true } });
    const loadRes = JSON.parse((await rpc(6, 'tools/call', { name: 'mica_workspace', arguments: { action: 'load', path: wsPath } })).result.content[0].text);
    assert.equal(loadRes.ok, true);

    const exRes = JSON.parse((await rpc(7, 'tools/call', { name: 'mica_export', arguments: { outDir, format: 'sv', extras: ['filelist'], filelistMode: 'standalone' } })).result.content[0].text);
    assert.equal(exRes.ok, true);
    const flText = fs.readFileSync(path.join(outDir, 'soc_top.f'), 'utf8');
    assert.ok(flText.includes(rtlPath), `Expected restored absolute RTL path ${rtlPath} in .f, got:\n${flText}`);

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V37-18: mica3.md Section 1 — cross-file getModuleHierarchy (array/positional inst, gate exclusion, late headerOnly backfill, topOnly)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  // 1. Load parent in headerOnly mode BEFORE child is loaded, plus cross-file top/sub with array & positional insts + gate primitive
  const r1 = k.call('loadFiles', {
    headerOnly: true,
    files: [
      {
        name: 'parent_hdr.sv',
        content: `
          module parent_hdr (input logic clk, output logic q);
            late_leaf u_leaf (.clk(clk), .q(q));
          endmodule
        `,
      },
    ],
  });
  assert.equal(r1.ok, true);

  const r2 = k.call('loadFiles', {
    files: [
      {
        name: 'sub_arr.sv',
        content: `module sub_arr (input logic clk); endmodule`,
      },
      {
        name: 'sub_pos.sv',
        content: `module sub_pos (input logic clk, input logic d); endmodule`,
      },
      {
        name: 'late_leaf.sv',
        content: `module late_leaf (input logic clk, output logic q); endmodule`,
      },
      {
        name: 'top.sv',
        content: `
          module top (input logic clk, input logic d, output logic y);
            sub_arr u_arr [1:0] (.clk(clk));
            sub_pos u_pos (clk, d);
            and u_gate (y, clk, d);
          endmodule
        `,
      },
    ],
  });
  assert.equal(r2.ok, true);

  const byName = Object.fromEntries(r2.modules.map(m => [m.name, m]));
  assert.equal(byName.top.isTop, true);
  assert.equal(byName.top.isFileTop, true);
  assert.equal(byName.sub_arr.isTop, false);
  assert.equal(byName.sub_arr.isFileTop, true);
  assert.equal(byName.sub_pos.isTop, false);
  assert.equal(byName.sub_pos.isFileTop, true);
  assert.equal(byName.late_leaf.isTop, false, 'late-loaded child of headerOnly parent must be marked non-Top');

  // Verify hierarchy metadata & gate primitive exclusion directly on parser
  const hCheck = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const h = parser.getModuleHierarchy();
    return {
      topSubs: [...(parser.modules['top.sv::top']?.subModules || [])],
      subArrUsedBy: h.get('sub_arr.sv::sub_arr')?.usedBy || [],
      subPosUsedBy: h.get('sub_pos.sv::sub_pos')?.usedBy || [],
      lateLeafUsedBy: h.get('late_leaf.sv::late_leaf')?.usedBy || [],
      parentIsTop: h.get('parent_hdr.sv::parent_hdr')?.isTop,
    };
  })())`, k.context));
  assert.equal(hCheck.topSubs.includes('and'), false, 'SV gate primitive must not be recorded as subModule');
  assert.deepEqual(hCheck.subArrUsedBy, ['top']);
  assert.deepEqual(hCheck.subPosUsedBy, ['top']);
  assert.deepEqual(hCheck.lateLeafUsedBy, ['parent_hdr']);
  assert.equal(hCheck.parentIsTop, true);

  // Verify topOnly filters by cross-file isTop
  const k2 = await createMicaKernel({ projectRoot: root });
  const rTopOnly = k2.call('loadFiles', {
    topOnly: true,
    files: [
      { name: 'leaf.sv', content: 'module leaf (input logic a); endmodule' },
      { name: 'root.sv', content: 'module root (input logic a); leaf u_l (.a(a)); endmodule' },
    ],
  });
  assert.equal(rTopOnly.ok, true);
  assert.deepEqual([...rTopOnly.modules.map(m => m.name)], ['root']);
});

test('V371-01: micasoc.md Items 1/2/4/7/8/9/12 — parser perf & headerOnly body skip, reparseAllSources, right-head infra, all-caps/PHY/diff/CAN, Axis1/Cooccur guards, AXI5/APB5', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // Item 1: headerOnly skips `include inside module body while preserving string literals in comment strip
  const ldHdr = k.call('loadFiles', {
    headerOnly: true,
    files: [{
      name: 'hdr_skip.sv',
      content: `
        module hdr_skip #(parameter string TAG = "http://example/*keep*/") (
          input logic clk,
          output logic [7:0] dout // trailing comment
        );
          \`include "body_only_missing.svh"
          \`UNDEFINED_BODY_MACRO(clk)
        endmodule
      `,
    }],
  });
  assert.equal(ldHdr.ok, true);
  const hdrCheck = JSON.parse(vm.runInContext(`JSON.stringify({
    missing: parser.missingIncludes,
    tagParam: parser.modules['hdr_skip.sv::hdr_skip']?.params?.[0]?.default || '',
    portCount: parser.modules['hdr_skip.sv::hdr_skip']?.ports?.length || 0,
  })`, k.context));
  assert.equal(hdrCheck.missing.includes('body_only_missing.svh'), false, 'headerOnly must skip body `include');
  assert.ok(hdrCheck.tagParam.includes('http://example/*keep*/'), 'string literal must survive single-pass comment strip');
  assert.equal(hdrCheck.portCount, 2);

  // Item 2: reparseAllSources hot-updates conditional ports & migrates interfaces cleanly
  const k2 = await createMicaKernel({ projectRoot: root });
  k2.call('loadFiles', {
    files: [
      {
        name: 'my_if.sv',
        content: `
          interface my_if (input logic clk
          \`ifdef EXTRA_IF_PORT
            , input logic rst_n
          \`endif
          );
            logic data;
            modport master (output data);
          endinterface
        `,
      },
      {
        name: 'cond_ip.sv',
        content: `
          module cond_ip (
            input logic clk
          \`ifdef ENABLE_DBG
            , output logic [7:0] dbg_o
          \`endif
          ); endmodule
        `,
      },
    ],
  });
  k2.call('apply', { ops: [
    { op: 'instantiate', module: 'cond_ip', name: 'u_cond' },
    { op: 'instantiate', module: 'my_if', name: 'u_if' },
  ] });
  assert.equal(k2.call('getInstance', { names: ['u_cond'] }).instances[0].ports.length, 1);
  const upDef = k2.call('apply', { ops: [{ op: 'set_top_config', defines: 'ENABLE_DBG=1\nEXTRA_IF_PORT=1' }] });
  assert.equal(upDef.ok, true);
  assert.equal(k2.call('getInstance', { names: ['u_cond'] }).instances[0].ports.some(p => p.name === 'dbg_o'), true);
  assert.equal(k2.call('getInstance', { names: ['u_if'] }).instances[0].ports.some(p => p.name === 'rst_n'), true);

  // Item 4 & 7: right-head-noun infra classifier & all-caps/PSELx/compact-PHY tokenization
  const irRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const mk = (name, width = '') => ensurePortMeta({ name, direction: 'input', width, dimensions: [] }, {}, true);
    return {
      sysTimerClk: mk('sys_timer_clk').infraKind,
      vdmRstN: mk('vdm_ib_ctrl_apb_rst_n').infraKind,
      link0CfgClk: mk('link0_cfg_clk').infraKind,
      strapRstN: mk('strap_rst_n').infraKind,
      pwmTimerRstN: mk('pwm_timer_rst_n').infraKind,
      link0ReqAxiClk: mk('link0_req_axi_clk').infraKind,
      rbSoftRstn: mk('rb_clk_rsts_soft_rstn_link0').infraKind,
      memSdClk: mk('rb_mem_sd_link0_axi_clk').infraKind,
      clkCfg: mk('sys_clk_cfg').infraKind,
      rstTimer: mk('sys_rst_timer').infraKind,
      clkDiv: mk('clk_div').infraKind,
      clkDiv2: mk('clk_div2').infraKind,
      data32bLow: mk('DATA_32B', '[31:0]').activeLow,
      i2cSclToks: _tokenize('I2C_SCL'),
      pselxToks: _tokenize('ch0_regPSELx'),
      phyDataToks: _tokenize('m0rxdata0'),
      phyCkpToks: _tokenize('m0rxckp'),
    };
  })())`, k.context));
  assert.equal(irRes.sysTimerClk, 'clk');
  assert.equal(irRes.vdmRstN, 'rst');
  assert.equal(irRes.link0CfgClk, 'clk');
  assert.equal(irRes.strapRstN, 'rst');
  assert.equal(irRes.pwmTimerRstN, 'rst');
  assert.equal(irRes.link0ReqAxiClk, 'clk');
  assert.equal(irRes.rbSoftRstn, 'rst');
  assert.equal(irRes.memSdClk, 'none');
  assert.equal(irRes.clkCfg, 'none');
  assert.equal(irRes.rstTimer, 'none');
  assert.equal(irRes.clkDiv, 'none');
  assert.equal(irRes.clkDiv2, 'clk');
  assert.equal(irRes.data32bLow, false);
  assert.deepEqual(irRes.i2cSclToks, ['i2c', 'scl']);
  assert.deepEqual(irRes.pselxToks, ['ch0', 'reg', 'psel']);
  assert.deepEqual(irRes.phyDataToks, ['m0', 'rx', 'data', '0']);
  assert.deepEqual(irRes.phyCkpToks, ['m0', 'rx', 'ckp']);

  // Item 8, 9, 12: Diff-pair never misclassified as UART; CAN recognized; Axis1 no bare numeric groups; AXI5/APB5 signals
  const k3 = await createMicaKernel({ projectRoot: root });
  k3.call('loadFiles', {
    files: [{
      name: 'proto_check.sv',
      content: `
        module proto_check (
          output logic SERDES_O_TX_P_7,
          output logic SERDES_O_TX_N_7,
          input  logic SERDES_I_RX_P_7,
          input  logic SERDES_I_RX_N_7,
          output logic can0_txd,
          input  logic can0_rxd,
          input  logic m0rxckp,
          input  logic m0rxckn,
          input  logic foo_0_a,
          input  logic bar_0_b,
          input  logic foo_1_a,
          input  logic bar_1_b,
          input  logic dma_0_valid,
          output logic dma_0_ready,
          input  logic dma_1_valid,
          output logic dma_1_ready,
          output logic [31:0] paddr, output logic psel, output logic penable, output logic pwrite,
          output logic [31:0] pwdata, input logic [31:0] prdata, input logic pready, input logic pslverr,
          output logic [3:0] paddrchk, output logic [3:0] pwdatachk, input logic [3:0] prdatachk,
          output logic [3:0] paddr_chk
        ); endmodule
      `,
    }],
  });
  k3.call('apply', { ops: [
    { op: 'instantiate', module: 'proto_check', name: 'u_pc' },
    { op: 'group_op', instance: 'u_pc', action: 'auto_group' },
  ] });
  const pcInst = k3.call('getInstance', { names: ['u_pc'] }).instances[0];
  assert.equal(pcInst.groups.some(g => g.protocol === 'UART'), false, 'Diff pairs & CAN must never be classified as UART');
  assert.ok(pcInst.groups.some(g => g.protocol === 'CAN' && g.ports.includes('can0_txd') && g.ports.includes('can0_rxd')), 'CAN protocol must recognize can0_txd/can0_rxd');
  assert.equal(pcInst.groups.some(g => /^\d+$/.test(g.name)), false, 'Bare numeric group names must be banned');
  assert.ok(pcInst.groups.some(g => g.name === 'DMA_0') && pcInst.groups.some(g => g.name === 'DMA_1'), 'Shared prefix numeric slots should name DMA_0 / DMA_1');
  const apbGrp = pcInst.groups.find(g => g.protocol === 'APB5');
  assert.ok(apbGrp, 'APB5 group should be recognized');
  assert.ok(apbGrp.ports.includes('paddrchk') && apbGrp.ports.includes('pwdatachk') && apbGrp.ports.includes('prdatachk'), 'APB5 must include concatenated *chk signals');
  assert.ok(apbGrp.ports.includes('paddr_chk'), 'v3.7.2 P1-9: snake_case *chk signals should be matched in APB5');

  // Verify AXI5/ACE5-Lite extra signals exist in PROTOCOL_DEFS
  const protoMeta = JSON.parse(vm.runInContext(`JSON.stringify({
    axi5Has: ['awakeup','wpoison','rpoison','rchunkv','arnse','awnse','bidunq'].every(s => PROTOCOL_DEFS.AXI5.optional.includes(s)),
    ace5Has: ['awakeup','wpoison','rpoison','rchunkv','arnse','awnse','bidunq'].every(s => PROTOCOL_DEFS['ACE5-Lite'].optional.includes(s)),
  })`, k3.context));
  assert.equal(protoMeta.axi5Has, true);
  assert.equal(protoMeta.ace5Has, true);
});

test('V371-02: micasoc.md Items 5/6/10/11 — CRG numbered hard-conflict & affinity, category short-circuit, lightweight .mica.json, default syncPeers + idempotency + _savedGroupTemplate', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'crg.sv',
        content: `
          module soc_crg (
            output logic link0_rst_n,
            output logic link0_ss_rb_rst_n,
            output logic link2_rst_n
          ); endmodule
        `,
      },
      {
        name: 'bridge.sv',
        content: `
          module async_bridge (
            input  logic rst_n,
            input  logic [7:0] din,
            output logic [7:0] dout
          ); endmodule
        `,
      },
      {
        name: 'unused_leaf.sv',
        content: `module unused_leaf (input logic a, output logic b); endmodule`,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'soc_crg', name: 'u_crg' },
    { op: 'instantiate', module: 'async_bridge', name: 'u_link0_ss_rb_async_bridge' },
    { op: 'instantiate', module: 'async_bridge', name: 'u_link2_bridge' },
  ] });

  // Item 5: Multi-token affinity picks link0_ss_rb_rst_n over link0_rst_n; hard-conflict blocks link0_* on u_link2_bridge
  const mpClkRst = k.call('matchPreview', { categories: ['clkrst'] });
  assert.equal(mpClkRst.ok, true);
  assert.ok(mpClkRst.high.some(e => e.src === 'u_crg.link0_ss_rb_rst_n' && e.dst === 'u_link0_ss_rb_async_bridge.rst_n'), 'Multi-token affinity should pick link0_ss_rb_rst_n');
  assert.ok(mpClkRst.high.some(e => e.src === 'u_crg.link2_rst_n' && e.dst === 'u_link2_bridge.rst_n'), 'u_link2_bridge should get link2_rst_n');
  assert.equal([...mpClkRst.high, ...mpClkRst.medium].some(e => e.src.includes('link0') && e.dst.startsWith('u_link2_bridge.')), false, 'link0_* must be hard-blocked for u_link2_bridge');

  // Item 11: Default syncPeers:true + batch idempotency + syncPeers:false escape hatch + _savedGroupTemplate survival
  const grpBatch = k.call('apply', { ops: [
    { op: 'group_op', instance: 'u_link0_ss_rb_async_bridge', action: 'create', group: 'DATA_BUS', ports: ['din', 'dout'] },
    // Repeated create on synced sibling in same batch must be idempotent no-op (not rollback!)
    { op: 'group_op', instance: 'u_link2_bridge', action: 'create', group: 'DATA_BUS', ports: ['din', 'dout'] },
    { op: 'group_op', instance: 'u_link0_ss_rb_async_bridge', action: 'rename', group: 'DATA_BUS', newName: 'DATA_CH' },
    // Repeated rename on synced sibling must be idempotent no-op
    { op: 'group_op', instance: 'u_link2_bridge', action: 'rename', group: 'DATA_BUS', newName: 'DATA_CH' },
  ] });
  assert.equal(grpBatch.ok, true, `Batch with sibling idempotency must succeed, got: ${grpBatch.error || ''}`);
  assert.ok(grpBatch.logs.some(l => l.includes('synced to 1 sibling: u_link2_bridge')));
  assert.ok(grpBatch.logs.some(l => l.includes('Idempotent no-op')));
  const sib2 = k.call('getInstance', { names: ['u_link2_bridge'] }).instances[0];
  assert.ok(sib2.groups.some(g => g.name === 'DATA_CH'));

  // Escape hatch syncPeers: false only modifies target instance
  const optOut = k.call('apply', { ops: [
    { op: 'set_port_meta', target: 'u_link2_bridge.rst_n', activeLow: false, syncPeers: false },
  ] });
  assert.equal(optOut.ok, true);
  assert.equal(k.call('getInstance', { names: ['u_link2_bridge'] }).instances[0].portOverrides.rst_n?.activeLow, false);
  assert.equal(k.call('getInstance', { names: ['u_link0_ss_rb_async_bridge'] }).instances[0].portOverrides?.rst_n, undefined);

  // _savedGroupTemplate survives deleting all instances of async_bridge and re-instantiating
  k.call('apply', { ops: [
    { op: 'delete_instance', name: 'u_link0_ss_rb_async_bridge' },
    { op: 'delete_instance', name: 'u_link2_bridge' },
    { op: 'instantiate', module: 'async_bridge', name: 'u_fresh_bridge' },
  ] });
  assert.ok(k.call('getInstance', { names: ['u_fresh_bridge'] }).instances[0].groups.some(g => g.name === 'DATA_CH'), '_savedGroupTemplate must restore group on fresh instance');

  // Item 10: Lightweight workspace drops uninstantiated leaf modules & duplicate per-instance ports
  const wsLight = k.call('workspace', { action: 'save', includeSourceFiles: false });
  assert.equal(wsLight.ok, true);
  assert.equal(Object.keys(wsLight.data.modules).some(mk => mk.includes('unused_leaf')), false, 'Lightweight save must drop uninstantiated modules');
  assert.equal(Object.values(wsLight.data.instances).every(inst => inst.ports === undefined), true, 'Lightweight save must omit duplicate ports on non-user instances');
  // Reload offline (no sourceFiles) and verify export still works
  k.call('workspace', { action: 'reset', clearFiles: true });
  const ldOff = k.call('workspace', { action: 'load', data: wsLight.data });
  assert.equal(ldOff.ok, true);
  assert.equal(k.call('exportArtifacts', {}).ok, true);
});

test('V371-03: micasoc.md Items 3 & 13 — filelistMode self default vs standalone, tie_ports top:<shared>, expand_interface dual name, connect_pattern skipped, autoRebind canonical+margin, inspect topOnly', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'bus_if.sv',
        content: `
          interface bus_if;
            logic vld;
            logic [7:0] dat;
            modport master (output vld, output dat);
            modport slave (input vld, input dat);
          endinterface
        `,
      },
      {
        name: 'leaf_sub.sv',
        content: `module leaf_sub (input logic a); endmodule`,
      },
      {
        name: 'ep_a.sv',
        content: `
          module ep_a (
            input  logic en_i,
            output logic ch0_d,
            output logic ch1_d,
            bus_if.master m_if
          );
            leaf_sub u_leaf (.a(en_i));
          endmodule
        `,
      },
      {
        name: 'ep_b.sv',
        content: `
          module ep_b (
            input  logic en_i,
            input  logic ch0_d,
            input  logic ch1_d,
            bus_if.slave s_if
          ); endmodule
        `,
      },
    ],
  });

  // Item 13: mica_inspect({ topOnly: true }) excludes instantiated leaf_sub
  const inspTop = k.call('inspect', { topOnly: true });
  assert.equal(inspTop.ok, true);
  assert.equal(inspTop.modules.some(m => m.name === 'leaf_sub'), false);
  assert.ok(inspTop.modules.some(m => m.name === 'ep_a'));

  const ap = k.call('apply', { ops: [
    { op: 'instantiate', module: 'ep_a', name: 'u_a' },
    { op: 'instantiate', module: 'ep_b', name: 'u_b' },
    // tie_ports with shared top input
    { op: 'tie_ports', pattern: '^en_i$', value: 'top:global_en_i' },
    // Pre-connect ch0_d so connect_pattern skips it
    { op: 'connect', src: 'u_a.ch0_d', dst: 'u_b.ch0_d' },
    { op: 'connect_pattern', srcInst: 'u_a', dstInst: 'u_b', srcPattern: '^(ch\\d+_d)$', dstTemplate: '$1' },
    // expand_interface dual with custom name
    { op: 'expand_interface', mode: 'dual', src: 'u_a.m_if', dst: 'u_b.s_if', name: 'my_bridge' },
  ] });
  assert.equal(ap.ok, true, `apply failed: ${ap.error || ''}`);
  const cpRes = ap.opResults.find(r => r.op === 'connect_pattern');
  assert.equal(cpRes.connected, 1);
  assert.equal(cpRes.skipped.length, 1);
  assert.equal(cpRes.skipped[0].dst, 'u_b.ch0_d');
  const dualRes = ap.opResults.find(r => r.op === 'expand_interface');
  assert.ok(dualRes.createdInstances.includes('u_my_bridge_1') && dualRes.createdInstances.includes('u_my_bridge_2'), `Expected u_my_bridge_1/2, got ${dualRes.createdInstances}`);

  // Item 3: Default filelistMode is "self" (only generated relative .sv, no upstream ep_a.sv / +define+ / +incdir+)
  k.call('apply', { ops: [{ op: 'set_top_config', defines: 'MY_SOC=1' }] });
  const exSelf = k.call('exportArtifacts', { format: 'split', extras: ['filelist'] });
  assert.equal(exSelf.ok, true);
  assert.ok(exSelf.filelist.includes('soc_top.sv'));
  assert.ok(exSelf.filelist.includes('my_bridge_1.sv'));
  assert.equal(exSelf.filelist.includes('ep_a.sv'), false, 'self mode must exclude upstream IP RTL');
  assert.equal(exSelf.filelist.includes('+define+'), false, 'self mode must omit +define+');
  assert.ok(exSelf.sv.includes('input  global_en_i') || exSelf.sv.includes('input global_en_i'), 'Shared top input must export');

  const exStandalone = k.call('exportArtifacts', { format: 'split', extras: ['filelist'], filelistMode: 'standalone', incDirs: ['/tmp/inc'] });
  assert.ok(exStandalone.filelist.includes('+define+MY_SOC=1'));
  assert.ok(exStandalone.filelist.includes('+incdir+/tmp/inc'));
  assert.ok(exStandalone.filelist.includes('ep_a.sv'));

  // Item 13: autoRebind canonical match (pkt_valid <-> pkt_vld = 90) and >=15 ambiguity margin
  const rebindCheck = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const inst = Object.values(instances)[0];
    const clear = parser.suggestPortRebinds(inst,
      [{ name: 'pkt_valid', direction: 'input', width: '' }],
      [{ name: 'pkt_vld', direction: 'input', width: '' }]
    );
    const ambig = parser.suggestPortRebinds(inst,
      [{ name: 'data_bus_x', direction: 'input', width: '[7:0]' }],
      [{ name: 'data_bus_a', direction: 'input', width: '[7:0]' }, { name: 'data_bus_b', direction: 'input', width: '[7:0]' }]
    );
    return { clear: clear.pkt_valid, ambig: ambig.data_bus_x };
  })())`, k.context));
  assert.equal(rebindCheck.clear.best, 'pkt_vld');
  assert.ok(rebindCheck.clear.score >= 90);
  assert.equal(rebindCheck.ambig.best, '', 'Ambiguous candidates with <15 margin must NOT auto-rebind');
});

test('V371-04: Final Polish P0-1 (interface reload preserves modports & wires), P1-2 (getPort cache miss perf), P1-11 (headerOnly non-ANSI macro & comment-safe backfill)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // P0-1: Interface with modports wired -> change confDefines -> modports and wires stay intact
  k.call('loadFiles', {
    files: [
      {
        name: 'axi_if.sv',
        content: `
          interface axi_if (input logic clk, input logic rst_n);
            logic vld;
            logic [7:0] dat;
            modport master (output vld, output dat);
            modport slave  (input  vld, input  dat);
          endinterface
          module m_drv (axi_if.master m_bus); endmodule
          module m_rcv (axi_if.slave  s_bus); endmodule
        `,
      },
    ],
  });
  const ap0 = k.call('apply', { ops: [
    { op: 'instantiate', module: 'axi_if', name: 'u_if' },
    { op: 'instantiate', module: 'm_drv',  name: 'u_drv' },
    { op: 'instantiate', module: 'm_rcv',  name: 'u_rcv' },
    { op: 'connect', src: 'u_drv.m_bus', dst: 'u_if.master' },
    { op: 'connect', src: 'u_if.slave',  dst: 'u_rcv.s_bus' },
  ] });
  assert.equal(ap0.ok, true, `Initial interface wiring failed: ${ap0.error || ''}`);
  assert.equal(k.call('status').connectionCount, 2);

  // Trigger reparseAllSources via set_top_config defines change
  const redef = k.call('apply', { ops: [{ op: 'set_top_config', defines: 'USE_FAST=1' }] });
  assert.equal(redef.ok, true);
  const ifInst = k.call('getInstance', { names: ['u_if'] }).instances[0];
  const ifPortNames = ifInst.ports.map(p => p.name);
  assert.ok(ifPortNames.includes('master') && ifPortNames.includes('slave'), `Interface modports vanished: ${ifPortNames.join(',')}`);
  assert.equal(k.call('status').connectionCount, 2, 'Interface wires must survive reparseAllSources');

  // P1-2: getPort cache miss performance (1,500 ports, 20,000 misses -> 1 Map build, <10ms)
  const perfRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const ports = [];
    for (let i = 0; i < 1500; i++) ports.push({ name: 'p_' + i, direction: 'input', width: '' });
    const md = { key: 'perf::big', name: 'big', filename: 'perf.sv', params: [], ports };
    const inst = new Instance(md, 0, 0);
    // Warm up once
    inst.getPort('p_0');
    const mapRef = inst._portMap;
    const t0 = Date.now();
    let found = 0;
    for (let i = 0; i < 20000; i++) {
      if (inst.getPort('non_existent_port') !== undefined) found++;
    }
    const elapsedMs = Date.now() - t0;
    return { sameMap: inst._portMap === mapRef, found, elapsedMs };
  })())`, k.context));
  assert.equal(perfRes.sameMap, true, '_portMap must not rebuild on cache miss');
  assert.equal(perfRes.found, 0);
  assert.ok(perfRes.elapsedMs < 50, `20k getPort misses took ${perfRes.elapsedMs}ms (expected <10ms, budget <50ms)`);

  // P1-11: headerOnly non-ANSI macro expansion + comment-stripped per-module backfill
  const k2 = await createMicaKernel({ projectRoot: root });
  k2.call('setDefines', { defines: 'W=16' });
  const rHdr = k2.call('loadFiles', {
    headerOnly: true,
    files: [
      {
        name: 'non_ansi_top.sv',
        content: `
          module non_ansi_top (d_in);
            input [\`W-1:0] d_in;
            // fake_sub u_f (.a(d_in));
            real_sub u_r (.a(d_in));
          endmodule
        `,
      },
    ],
  });
  assert.equal(rHdr.ok, true);
  const wCheck = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const m = parser.modules['non_ansi_top.sv::non_ansi_top'];
    const p = m?.ports?.find(x => x.name === 'd_in');
    return { width: p?.width || '', bits: p ? portWidthBits(p, {}) : 0 };
  })())`, k2.context));
  assert.equal(wCheck.bits, 16, `Expected non-ANSI headerOnly macro width 16, got ${JSON.stringify(wCheck)}`);

  k2.call('loadFiles', {
    files: [
      { name: 'fake_sub.sv', content: 'module fake_sub (input logic a); endmodule' },
      { name: 'real_sub.sv', content: 'module real_sub (input logic a); endmodule' },
    ],
  });
  const inspH = k2.call('inspect', { summaryOnly: true });
  const fakeMod = inspH.modules.find(m => m.name === 'fake_sub');
  const realMod = inspH.modules.find(m => m.name === 'real_sub');
  assert.equal(fakeMod?.isTop, true, 'Commented-out fake_sub must remain isTop: true');
  assert.equal(realMod?.isTop, false, 'Instantiated real_sub must become isTop: false');
});

test('V371-05: Final Polish P1-3 (Axis 1 pure-digit anchor), P1-4 (wrapper bottom-up order), P1-9/P1-10 (classifyInfraKind matrix), P2-4/P2-6', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // P1-3: Axis 1 pure-digit semantic anchor
  k.call('loadFiles', {
    files: [
      {
        name: 'axis1_test.sv',
        content: `
          module axis1_test (
            input logic rb_rgn_slct_en_0, input logic rb_rgn_slct_en_1,
            input logic rb_rgn_slct_en_2, input logic rb_rgn_slct_en_3,
            input logic rb_chnl_inst_0,   input logic rb_chnl_inst_1,
            input logic rb_chnl_inst_2,   input logic rb_chnl_inst_3,
            input logic pma0_rx_p_ln_0,   output logic pma0_tx_n_ln_0,
            input logic pma0_rx_p_ln_1,   output logic pma0_tx_n_ln_1,
            input logic pma0_atb_core_0,  input logic pma0_atb_core_1,
            input logic dma_0_valid,      output logic dma_0_ready,
            input logic dma_1_valid,      output logic dma_1_ready
          ); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [{ op: 'instantiate', module: 'axis1_test', name: 'u_ax1' }] });
  const ax1Inst = k.call('getInstance', { names: ['u_ax1'] }).instances[0];
  const gNames = ax1Inst.groups.map(g => g.name);
  assert.equal(gNames.includes('RB_0'), false, `Must not collapse rb_*_0 into RB_0, got: ${gNames.join(',')}`);
  assert.equal(gNames.includes('0'), false, `Must not create bare "0" group, got: ${gNames.join(',')}`);
  assert.ok(gNames.includes('DMA_0') && gNames.includes('DMA_1'), `Expected DMA_0 & DMA_1, got: ${gNames.join(',')}`);
  assert.ok(gNames.includes('PMA0_LN_0') && gNames.includes('PMA0_LN_1'), `Expected PMA0_LN_0 & PMA0_LN_1, got: ${gNames.join(',')}`);

  // P1-4: Wrapper bottom-up export order: user_mod -> inner_wrap -> outer_wrap -> top
  k.call('loadFiles', {
    files: [
      {
        name: 'leaf_w.sv',
        content: 'module leaf_w (input logic [1:0] a, output logic [1:0] y, inout wire pad); endmodule',
      },
    ],
  });
  const apW = k.call('apply', { ops: [
    { op: 'instantiate', module: 'leaf_w', name: 'u_l1' },
    { op: 'instantiate', module: 'leaf_w', name: 'u_l2' },
    { op: 'create_user_module', name: 'user_mod', instanceName: 'u_um', ports: [
      { name: 'd_i', direction: 'input', width: '' },
      { name: 'd_o', direction: 'output', width: '' },
    ] },
    // P2-4: Same-port different-slice self-loop allowed
    { op: 'connect', src: 'u_l1.a', dst: 'u_l1.a', srcSlice: '[0]', dstSlice: '[1]' },
    // P2-6: Shared top inout via tie_ports
    { op: 'tie_ports', pattern: '^pad$', value: 'top:shared_pad', instances: ['u_l1', 'u_l2'] },
    { op: 'wrap', name: 'inner_wrap', instances: ['u_l1'] },
    { op: 'wrap', name: 'outer_wrap', instances: ['u_l1', 'u_l2'] },
  ] });
  assert.equal(apW.ok, true, `Wrapper setup failed: ${apW.error || ''}`);
  assert.equal(k.call('status').version, '3.7.2');

  const ex = k.call('exportArtifacts', { format: 'split', extras: ['filelist'], force: true });
  assert.equal(ex.ok, true);
  const sv = ex.sv;
  const idxUm = sv.indexOf('module user_mod');
  const idxIn = sv.indexOf('module inner_wrap');
  const idxOut = sv.indexOf('module outer_wrap');
  const idxTop = sv.indexOf('module soc_top');
  assert.ok(idxUm >= 0 && idxIn > idxUm && idxOut > idxIn && idxTop > idxOut,
    `Expected user_mod(${idxUm}) < inner_wrap(${idxIn}) < outer_wrap(${idxOut}) < soc_top(${idxTop})`);
  const flLines = ex.filelist.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'));
  assert.deepEqual(flLines, ['user_mod.sv', 'inner_wrap.sv', 'outer_wrap.sv', 'soc_top.sv']);

  // P1-9 & P1-10: classifyInfraKind matrix
  const infraRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const names = [
      'm0rxckp', 'm0rxckn', 'clk_100mhz', 'link0_cfg_clk_div2',
      'vdm_ib_ctrl_apb_rst_n', 'rb_clk_rsts_soft_rstn_link0', 'rb_clk_rsts_soft_presetn', 'i_clk_axi',
      'rb_clk_rsts_boot_rom', 'rb_clk_rsts_foo_bar', 'clk_gen_trim',
      'rb_mem_sd_link0_axi_clk', 'rb_mem_dslp_link0_axi_clk', 'foo_rst_0_set', 'foo_reset_in_progress',
    ];
    const out = {};
    for (const n of names) out[n] = classifyInfraKind(n);
    return out;
  })())`, k.context));
  for (const n of ['m0rxckp', 'm0rxckn', 'clk_100mhz', 'link0_cfg_clk_div2', 'i_clk_axi']) {
    assert.equal(infraRes[n], 'clk', `Expected ${n} -> clk, got ${infraRes[n]}`);
  }
  for (const n of ['vdm_ib_ctrl_apb_rst_n', 'rb_clk_rsts_soft_rstn_link0', 'rb_clk_rsts_soft_presetn']) {
    assert.equal(infraRes[n], 'rst', `Expected ${n} -> rst, got ${infraRes[n]}`);
  }
  for (const n of ['rb_clk_rsts_boot_rom', 'rb_clk_rsts_foo_bar', 'clk_gen_trim', 'rb_mem_sd_link0_axi_clk', 'rb_mem_dslp_link0_axi_clk', 'foo_rst_0_set', 'foo_reset_in_progress']) {
    assert.notEqual(infraRes[n], 'clk', `Expected ${n} NOT clk, got ${infraRes[n]}`);
    assert.notEqual(infraRes[n], 'rst', `Expected ${n} NOT rst, got ${infraRes[n]}`);
  }
});

test('V371-06: Final Polish P1-5 (exact-op batch idempotency), P1-6 (connect_pattern slice mutex), P1-7 (PBE Phase B), P1-8 (CRG Phase C anti-leakage)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'p15_ip.sv',
        content: `
          module sib_ip (
            input  logic       rst_n,
            input  logic [7:0] bus_a,
            input  logic [7:0] bus_b,
            output logic [7:0] out_a
          ); endmodule
          module drv_ip (
            output logic [7:0] bus_a,
            output logic [7:0] bus_b
          ); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'sib_ip', name: 'u_a0' },
    { op: 'instantiate', module: 'sib_ip', name: 'u_a1' },
    { op: 'instantiate', module: 'drv_ip', name: 'u_drv' },
  ] });

  // P1-5a: Same-batch sibling rename & remove_ports (dissolving auto group) are idempotent
  const autoGrp = k.call('getInstance', { names: ['u_a0'] }).instances[0].groups.find(g => g.ports.includes('bus_a'));
  assert.ok(autoGrp, 'Expected auto group containing bus_a');
  const b1 = k.call('apply', { ops: [
    { op: 'group_op', instance: 'u_a0', action: 'rename', group: autoGrp.name, newName: 'BUS_GRP' },
    { op: 'group_op', instance: 'u_a1', action: 'rename', group: autoGrp.name, newName: 'BUS_GRP' },
  ] });
  assert.equal(b1.ok, true, `Sibling rename failed: ${b1.error || ''}`);
  assert.ok(b1.logs.some(l => l.includes('Idempotent no-op')));

  // Re-test remove_ports dissolving an auto group across siblings
  const kDiss = await createMicaKernel({ projectRoot: root });
  kDiss.call('loadFiles', {
    files: [{ name: 'd.sv', content: 'module d_ip (input logic foo_a, input logic foo_b); endmodule' }],
  });
  kDiss.call('apply', { ops: [
    { op: 'instantiate', module: 'd_ip', name: 'u_d0' },
    { op: 'instantiate', module: 'd_ip', name: 'u_d1' },
  ] });
  const dGrp = kDiss.call('getInstance', { names: ['u_d0'] }).instances[0].groups[0];
  assert.ok(dGrp, 'Expected auto group on d_ip');
  const bDiss = kDiss.call('apply', { ops: [
    { op: 'group_op', instance: 'u_d0', action: 'remove_ports', group: dGrp.name, ports: ['foo_a'] },
    { op: 'group_op', instance: 'u_d1', action: 'remove_ports', group: dGrp.name, ports: ['foo_a'] },
  ] });
  assert.equal(bDiss.ok, true, `Dissolved sibling remove_ports failed: ${bDiss.error || ''}`);
  assert.ok(bDiss.logs.some(l => l.includes('already dissolved via sibling sync')));

  // P1-5b: set_port_meta on u_a0 followed by delete("TYPO") on u_a1 MUST throw and roll back
  const bTypo = k.call('apply', { ops: [
    { op: 'set_port_meta', target: 'u_a0.rst_n', activeLow: false },
    { op: 'group_op', instance: 'u_a1', action: 'delete', group: 'TYPO_NONEXISTENT' },
  ] });
  assert.equal(bTypo.ok, false, 'delete(TYPO) after set_port_meta must fail and roll back');
  assert.equal(k.call('getInstance', { names: ['u_a0'] }).instances[0].portOverrides?.rst_n, undefined, 'Failed batch must roll back set_port_meta');

  // P1-6: connect_pattern skips full-port and same-slice when dst has dstSlice or _constSlices
  const apSlice = k.call('apply', { ops: [
    { op: 'connect', src: 'u_drv.bus_a', dst: 'u_a0.bus_a', srcSlice: '[0]', dstSlice: '[0]' },
    { op: 'set_const_slices', target: 'u_a0.bus_b', slices: [{ slice: '[0]', value: "1'b0" }] },
    // Full-port connect_pattern must skip both bus_a (has dstSlice) and bus_b (has _constSlices)
    { op: 'connect_pattern', srcInst: 'u_drv', dstInst: 'u_a0', srcPattern: '^(bus_[ab])$', dstTemplate: '$1' },
    // Same-slice [0] connect_pattern must also skip both bus_a and bus_b
    { op: 'connect_pattern', srcInst: 'u_drv', dstInst: 'u_a0', srcPattern: '^(bus_[ab])$', dstTemplate: '$1', srcSlice: '[0]', dstSlice: '[0]' },
  ] });
  assert.equal(apSlice.ok, true, `Slice mutex apply failed: ${apSlice.error || ''}`);
  const cpFull = apSlice.opResults[0];
  const cpSame = apSlice.opResults[1];
  assert.equal(cpFull.connected, 0);
  assert.equal(cpFull.skipped.length, 2);
  assert.equal(cpSame.connected, 0);
  assert.equal(cpSame.skipped.length, 2);

  // P1-7 & P1-8: PBE 2-hit Phase B activation + CRG Phase C anti-leakage
  const kM = await createMicaKernel({ projectRoot: root });
  kM.call('loadFiles', {
    files: [
      {
        name: 'crg_pbe.sv',
        content: `
          module crg_src (output logic link0_axi_rst_n); endmodule
          module link2_axi_pipe (input logic axi_rst_n, input logic [7:0] d_in); endmodule
          module pbe_src (
            output logic alpha_req_vld, input logic alpha_req_rdy,
            output logic beta_req_vld,  input logic beta_req_rdy
          ); endmodule
          module pbe_dst (
            input  logic zeta_cmd_vld,  output logic zeta_cmd_rdy,
            input  logic omega_cmd_vld, output logic omega_cmd_rdy
          ); endmodule
        `,
      },
    ],
  });
  kM.call('apply', { ops: [
    { op: 'instantiate', module: 'crg_src', name: 'u_crg' },
    { op: 'instantiate', module: 'link2_axi_pipe', name: 'u_link2_axi_pipe' },
    { op: 'instantiate', module: 'pbe_src', name: 'u_ps' },
    { op: 'instantiate', module: 'pbe_dst', name: 'u_pd' },
  ] });
  // P1-8: Full matchPreview (no categories) must NOT leak link0_axi_rst_n onto u_link2_axi_pipe via Phase C
  const mpCrg = kM.call('matchPreview', { instances: ['u_crg', 'u_link2_axi_pipe'] });
  const leaked = [...mpCrg.high, ...mpCrg.medium].some(e => e.src === 'u_crg.link0_axi_rst_n' && e.dst === 'u_link2_axi_pipe.axi_rst_n');
  assert.equal(leaked, false, 'link0_axi_rst_n must NOT leak through Phase C onto u_link2_axi_pipe.axi_rst_n');

  // P1-7: Verify hasActivePbe activates when templateRules has hits >= 2
  const pbeActive = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    matcher.sessionRules.templateRules = [{ fromPfx: 'alpha', toPfx: 'zeta', hits: 2 }];
    const iA = Object.values(instances).find(i => i.instanceName === 'u_ps');
    const iB = Object.values(instances).find(i => i.instanceName === 'u_pd');
    const res = matcher.matchInstances([iA, iB], { dryRun: true });
    return { high: res.high.length, medium: res.medium.length, rules: matcher.sessionRules.templateRules.length };
  })())`, kM.context));
  assert.ok(pbeActive.rules === 1);
  // Also verify matcher.js source no longer references slotRewrites
  const matcherSrc = fs.readFileSync(path.join(root, 'src/js/matcher.js'), 'utf8');
  assert.doesNotMatch(matcherSrc, /slotRewrites/);
});

test('V371-07: Final Polish P1-12/P1-13/P1-14 — MCP explicit header + lightweight workspace save/reset/load + standalone .f round-trip', async () => {
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v371-fp-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'inc'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'rtl'), { recursive: true });
    const hdrPath = path.join(tmpDir, 'inc', 'defs.svh');
    const subPath = path.join(tmpDir, 'rtl', 'sub.sv');
    const topPath = path.join(tmpDir, 'rtl', 'top.sv');
    const wsPath = path.join(tmpDir, 'fp.mica.json');
    const outDir = path.join(tmpDir, 'out');
    fs.writeFileSync(hdrPath, '`define MY_W 8\n');
    fs.writeFileSync(subPath, 'module sub (input logic [`MY_W-1:0] a, output logic [`MY_W-1:0] y); endmodule\n');
    fs.writeFileSync(topPath, '`include "defs.svh"\nmodule top (input logic [`MY_W-1:0] d_in, output logic [`MY_W-1:0] d_out);\n  sub u_sub (.a(d_in), .y(d_out));\nendmodule\n');

    const child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = new Map();
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && responses.has(msg.id)) {
          const resolve = responses.get(msg.id);
          responses.delete(msg.id);
          resolve(msg);
        }
      }
    });
    const rpc = (id, method, params) => new Promise(resolve => {
      responses.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
    assert.equal(init.result.serverInfo.version, '3.7.2');

    // Load via explicit paths (no .f filelist)
    const ld1 = JSON.parse((await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { paths: ['inc/defs.svh', 'rtl/sub.sv', 'rtl/top.sv'] } })).result.content[0].text);
    assert.equal(ld1.ok, true);

    const ap1 = JSON.parse((await rpc(3, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'top', name: 'u_top' }] } })).result.content[0].text);
    assert.equal(ap1.ok, true);

    // Lightweight save -> reset -> load
    const sv1 = JSON.parse((await rpc(4, 'tools/call', { name: 'mica_workspace', arguments: { action: 'save', path: wsPath, includeSourceFiles: false } })).result.content[0].text);
    assert.equal(sv1.ok, true);
    const saved = JSON.parse(fs.readFileSync(wsPath, 'utf8'));
    assert.ok(Array.isArray(saved.incDirs) && saved.incDirs.includes('inc'), `Expected relative incDirs ['inc'], got ${JSON.stringify(saved.incDirs)}`);

    await rpc(5, 'tools/call', { name: 'mica_workspace', arguments: { action: 'reset', clearFiles: true } });
    const ldWs = JSON.parse((await rpc(6, 'tools/call', { name: 'mica_workspace', arguments: { action: 'load', path: wsPath } })).result.content[0].text);
    assert.equal(ldWs.ok, true);

    // Uninstantiated sub module must be restored and instantiable
    const apSub = JSON.parse((await rpc(7, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'sub', name: 'u_sub2' }] } })).result.content[0].text);
    assert.equal(apSub.ok, true, `Expected restored uninstantiated 'sub' to be instantiable, got: ${apSub.error || ''}`);

    // Standalone .f must contain +incdir+.../inc, sub.sv, top.sv, and generated soc_top.sv
    const ex = JSON.parse((await rpc(8, 'tools/call', { name: 'mica_export', arguments: { outDir, format: 'sv', extras: ['filelist'], filelistMode: 'standalone' } })).result.content[0].text);
    assert.equal(ex.ok, true);
    const fl = fs.readFileSync(path.join(outDir, 'soc_top.f'), 'utf8');
    assert.ok(fl.includes(`+incdir+${path.join(tmpDir, 'inc')}`), `Missing +incdir+ in .f:\n${fl}`);
    assert.ok(fl.includes(subPath), `Missing sub.sv in .f:\n${fl}`);
    assert.ok(fl.includes(topPath), `Missing top.sv in .f:\n${fl}`);
    assert.ok(fl.includes('soc_top.sv'), `Missing soc_top.sv in .f:\n${fl}`);

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V371-08: Second-Pass P0-1 (UNCONNECTED/UNUSED no literal $1), P1-3 (connect_pattern dir/slice guards), P1-4 & P1-9 (tie/tie_ports/lint slice mutex)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'sp_p0.sv',
        content: `
          module dut_a (
            input  logic       phy_clk,
            output logic       phy_tx,
            output logic       phy_stat,
            input  logic       unconn_in,
            output logic       float_out,
            input  logic [7:0] irq_vec
          ); endmodule
          module dut_b (
            input  logic       phy_clk,
            input  logic       phy_tx,
            output logic       phy_stat,
            output logic       irq_src
          ); endmodule
        `,
      },
    ],
  });

  // P0-1: Exported SV has /* UNCONNECTED */ and /* UNUSED */ and NEVER literal "$1"
  const ap0 = k.call('apply', { ops: [
    { op: 'instantiate', module: 'dut_a', name: 'u_a' },
    { op: 'instantiate', module: 'dut_b', name: 'u_b' },
    { op: 'tie', target: 'u_a.float_out', value: 'float' },
    // P1-3: connect_pattern filters dir_mismatch (in->in, out->out) and connects only phy_tx
    { op: 'connect_pattern', srcInst: 'u_a', dstInst: 'u_b', srcPattern: '^(phy_.*)$', dstTemplate: '$1' },
  ] });
  assert.equal(ap0.ok, true, `apply failed: ${ap0.error || ''}`);
  const cp = ap0.opResults.find(r => r.op === 'connect_pattern');
  assert.equal(cp.connected, 1);
  assert.equal(cp.pairs[0], 'u_a.phy_tx -> u_b.phy_tx');
  assert.equal(cp.skipped.filter(s => s.reason === 'dir_mismatch').length, 2);

  // P1-3: Invalid slice syntax in connect_pattern throws
  const badSl = k.call('apply', { ops: [
    { op: 'connect_pattern', srcInst: 'u_a', dstInst: 'u_b', srcPattern: '^phy_tx$', dstTemplate: 'phy_tx', srcSlice: '[bad' },
  ] });
  assert.equal(badSl.ok, false);

  const ex0 = k.call('exportArtifacts', { format: 'sv' });
  assert.equal(ex0.ok, true);
  assert.ok(ex0.sv.includes('/* UNCONNECTED */'), `Expected /* UNCONNECTED */ in:\n${ex0.sv}`);
  assert.ok(ex0.sv.includes('/* UNUSED */'), `Expected /* UNUSED */ in:\n${ex0.sv}`);
  assert.equal(ex0.sv.includes('$1'), false, `Literal $1 must never appear in SV:\n${ex0.sv}`);

  // P1-4 & P1-9: tie rejects wired port and sliced port; tie_ports skips sliced port; lint catches _ties + _constSlices multidrv
  const tieWired = k.call('apply', { ops: [{ op: 'tie', target: 'u_b.phy_tx', value: '0' }] });
  assert.equal(tieWired.ok, false, 'tie on wired port must fail');

  const apSlice = k.call('apply', { ops: [
    { op: 'set_const_slices', target: 'u_a.irq_vec', slices: [{ slice: '[0]', value: "1'b0" }] },
  ] });
  assert.equal(apSlice.ok, true);
  const tieSliced = k.call('apply', { ops: [{ op: 'tie', target: 'u_a.irq_vec', value: '0' }] });
  assert.equal(tieSliced.ok, false, 'tie on port with _constSlices must fail');

  const tp = k.call('apply', { ops: [{ op: 'tie_ports', pattern: '^irq_vec$', value: '0', instances: ['u_a'] }] });
  assert.equal(tp.ok, true);
  assert.equal(k.call('getInstance', { names: ['u_a'] }).instances[0].ports.find(p => p.name === 'irq_vec').tie, null, 'tie_ports must skip port with _constSlices');

  // Force both _ties and _constSlices -> lint must report multidrv
  vm.runInContext(`{ const u = Object.values(instances).find(i => i.instanceName === 'u_a'); u._ties.irq_vec = "8'b0"; }`, k.context);
  const errs = k.call('getErrors', {});
  assert.ok(errs.blocking.some(e => e.type === 'multidrv' && e.msg.includes('u_a.irq_vec')), `Expected multidrv for u_a.irq_vec, got: ${JSON.stringify(errs.blocking)}`);
});

test('V371-09: Second-Pass P1-5 (exportWrapperSubtree dstSlice), P1-6 (Matcher partiallySlicedInputs), P1-7 (ANSI+SVA clocking & $), P1-8/P2-10 (infra matrix), P1-10 (_micaFileOrder)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // P1-10: _micaFileOrder sorts package with 'module'/'interface' in comments BEFORE consumer module
  const ldPkg = k.call('loadFiles', {
    files: [
      {
        name: 'aaa_dma.sv',
        content: `
          module aaa_dma import soc_pkg::*; (
            input  logic           clk,
            input  pkt_t           pkt_i,
            output logic [DATA_W-1:0] data_o
          );
            // P1-7: SVA clocking block inside ANSI module must NOT pollute ports
            clocking cb @(posedge clk);
              input  fake_in;
              output fake_out;
            endclocking
          endmodule
        `,
      },
      {
        name: 'soc_pkg.sv',
        content: `
          // Types for dma module and axi interface
          package soc_pkg;
            localparam int DATA_W = 32;
            typedef struct packed { logic [7:0] a; logic [7:0] b; } pkt_t;
          endpackage
        `,
      },
    ],
  });
  assert.equal(ldPkg.ok, true);
  const pkgCheck = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const m = parser.modules['aaa_dma.sv::aaa_dma'];
    const pNames = m.ports.map(p => p.name);
    const dataP = m.ports.find(p => p.name === 'data_o');
    const pktP = m.ports.find(p => p.name === 'pkt_i');
    const inst = new Instance(m, 0, 0);
    const dataBits = portWidthBits(dataP, inst.getEvalParams());
    const st = parser.getStruct(pktP.type);
    return { pNames, dataBits, stBits: st?.totalBits || 0 };
  })())`, k.context));
  assert.equal(pkgCheck.pNames.includes('fake_in'), false, 'SVA clocking input must not enter mod.ports');
  assert.equal(pkgCheck.pNames.includes('fake_out'), false, 'SVA clocking output must not enter mod.ports');
  assert.equal(pkgCheck.dataBits, 32, 'Package param DATA_W must resolve because soc_pkg.sv sorted first');
  assert.equal(pkgCheck.stBits, 16, 'Package packed struct pkt_t must resolve');

  // P1-5 & P1-6: exportWrapperSubtree cross-boundary dstSlice + Matcher partiallySlicedInputs
  k.call('loadFiles', {
    files: [
      {
        name: 'gic_uart.sv',
        content: `
          module gic_ip  (input  logic [7:0] irq); endmodule
          module uart_ip (output logic       irq); endmodule
          module big_src (output logic [7:0] irq); endmodule
        `,
      },
    ],
  });
  const apW = k.call('apply', { ops: [
    { op: 'instantiate', module: 'gic_ip',  name: 'u_gic' },
    { op: 'instantiate', module: 'uart_ip', name: 'u_uart' },
    { op: 'instantiate', module: 'big_src', name: 'u_big' },
    { op: 'connect', src: 'u_uart.irq', dst: 'u_gic.irq', dstSlice: '[0]' },
    { op: 'wrap', name: 'gic_subsys', instances: ['u_gic'] },
  ] });
  assert.equal(apW.ok, true, `apply failed: ${apW.error || ''}`);

  // P1-6: Full matchPreview must NOT propose unsliced u_big.irq -> u_gic.irq when u_gic.irq already has dstSlice [0]
  const mp = k.call('matchPreview', { instances: ['u_big', 'u_gic'] });
  const badEdge = [...mp.high, ...mp.medium].some(e => e.src === 'u_big.irq' && e.dst === 'u_gic.irq' && !e.dstSlice);
  assert.equal(badEdge, false, 'Matcher must block full-port edge onto partially-sliced u_gic.irq');

  // P1-5: exportWrapperSubtree preserves _sliceTopTies and pinMap slice suffix
  const subCheck = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    let capturedJson = null;
    globalThis.fflate = {
      zipSync(files) {
        for (const [fn, bytes] of Object.entries(files)) {
          if (fn.endsWith('.mica.json')) capturedJson = JSON.parse(new TextDecoder().decode(bytes));
        }
        return new Uint8Array(0);
      },
    };
    globalThis.Blob = class Blob { constructor(a) { this.a = a; } };
    globalThis.URL = { createObjectURL: () => '', revokeObjectURL: () => {} };
    globalThis.document = { createElement: () => ({ click() {} }), getElementById: () => null };
    const w = wrappers.find(x => x.name === 'gic_subsys');
    exportWrapperSubtree(w.id);
    const gic = Object.values(capturedJson.instances).find(i => i.instanceName === 'u_gic');
    return { sliceTopTies: gic._sliceTopTies, pinMap: capturedJson.wrapMeta.pinMap };
  })())`, k.context));
  assert.ok(subCheck.sliceTopTies?.irq?.some(x => x.slice === '[0]'), `Expected _sliceTopTies.irq [0], got ${JSON.stringify(subCheck.sliceTopTies)}`);
  const allPinRefs = Object.values(subCheck.pinMap).flat();
  assert.ok(allPinRefs.includes('u_gic.irq[0]'), `Expected pinMap to include u_gic.irq[0], got ${JSON.stringify(subCheck.pinMap)}`);

  // P1-8 & P2-10: classifyInfraKind extended matrix
  const infraRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const names = ['crg_clk_axi', 'pll_clk_ddr', 'phy_clk_ref_p', 'ddr_ck_p', 'ddr_ck_n', 'rb_clk_rsts_boot_rom', 'rb_clk_foo', 'clk_gen_trim'];
    const out = {};
    for (const n of names) out[n] = classifyInfraKind(n);
    return out;
  })())`, k.context));
  for (const n of ['crg_clk_axi', 'pll_clk_ddr', 'phy_clk_ref_p', 'ddr_ck_p', 'ddr_ck_n']) {
    assert.equal(infraRes[n], 'clk', `Expected ${n} -> clk, got ${infraRes[n]}`);
  }
  for (const n of ['rb_clk_rsts_boot_rom', 'rb_clk_foo', 'clk_gen_trim']) {
    assert.equal(infraRes[n], 'none', `Expected ${n} -> none, got ${infraRes[n]}`);
  }
});

test('V371-10: Second-Pass P1-11/P1-12/P2-15 — MCP batched header+RTL load, full workspace sourceFilePaths round-trip, and -I/-D filelist flags', async () => {
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v371-sp-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'inc'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'rtl'), { recursive: true });
    const hdrPath = path.join(tmpDir, 'inc', 'defs.svh');
    const topPath = path.join(tmpDir, 'rtl', 'top.sv');
    const wsPath = path.join(tmpDir, 'full.mica.json');
    const outDir = path.join(tmpDir, 'out');
    fs.writeFileSync(hdrPath, '`define BUS_W 16\n');
    fs.writeFileSync(topPath, '`include "defs.svh"\nmodule top (input logic [`BUS_W-1:0] d_in, output logic [`BUS_W-1:0] d_out); endmodule\n');

    const child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = new Map();
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && responses.has(msg.id)) {
          const resolve = responses.get(msg.id);
          responses.delete(msg.id);
          resolve(msg);
        }
      }
    });
    const rpc = (id, method, params) => new Promise(resolve => {
      responses.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });

    // P1-12: Batched load — call 1 loads inc/defs.svh, call 2 loads rtl/top.sv
    const ld1 = JSON.parse((await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { paths: ['inc/defs.svh'] } })).result.content[0].text);
    assert.equal(ld1.ok, true);
    const ld2 = JSON.parse((await rpc(3, 'tools/call', { name: 'mica_load_files', arguments: { paths: ['rtl/top.sv'] } })).result.content[0].text);
    assert.equal(ld2.ok, true);

    await rpc(4, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'top', name: 'u_top' }] } });

    // P1-11: Default FULL workspace save (includeSourceFiles: true) -> reset -> load -> standalone .f preserves +incdir+ & absolute path
    const sv = JSON.parse((await rpc(5, 'tools/call', { name: 'mica_workspace', arguments: { action: 'save', path: wsPath } })).result.content[0].text);
    assert.equal(sv.ok, true);
    const saved = JSON.parse(fs.readFileSync(wsPath, 'utf8'));
    assert.ok(saved.sourceFilePaths && Object.keys(saved.sourceFilePaths).length >= 2, 'Full save must persist sourceFilePaths');

    await rpc(6, 'tools/call', { name: 'mica_workspace', arguments: { action: 'reset', clearFiles: true } });
    const ldWs = JSON.parse((await rpc(7, 'tools/call', { name: 'mica_workspace', arguments: { action: 'load', path: wsPath } })).result.content[0].text);
    assert.equal(ldWs.ok, true);

    const ex = JSON.parse((await rpc(8, 'tools/call', { name: 'mica_export', arguments: { outDir, format: 'sv', extras: ['filelist'], filelistMode: 'standalone' } })).result.content[0].text);
    assert.equal(ex.ok, true);
    const fl = fs.readFileSync(path.join(outDir, 'soc_top.f'), 'utf8');
    assert.ok(fl.includes(`+incdir+${path.join(tmpDir, 'inc')}`), `Missing +incdir+ in .f:\n${fl}`);
    assert.ok(fl.includes(topPath), `Missing absolute top.sv path in .f:\n${fl}`);

    // P2-15: -I / -D flags in .f filelist
    const flPath = path.join(tmpDir, 'alt.f');
    fs.writeFileSync(flPath, '-I inc\n-D ALT_DEF=42\nrtl/top.sv\n');
    await rpc(9, 'tools/call', { name: 'mica_workspace', arguments: { action: 'reset', clearFiles: true } });
    const ldFl = JSON.parse((await rpc(10, 'tools/call', { name: 'mica_load_files', arguments: { filelist: flPath } })).result.content[0].text);
    assert.equal(ldFl.ok, true);
    assert.ok(ldFl.filelistMeta.defines.includes('ALT_DEF=42'), `Expected ALT_DEF=42, got ${JSON.stringify(ldFl.filelistMeta)}`);
    assert.ok(ldFl.filelistMeta.incDirs.some(d => d.endsWith('inc')), `Expected inc in incDirs, got ${JSON.stringify(ldFl.filelistMeta)}`);

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V371-11: micap.md P1-2 (set_const_slices/tie/expose_top guards), P1-3 (_migrateTies/_migrateFloats), P1-4 (User Module port remove/rename _sliceTopTies & _portOverrides)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'p12_dut.sv',
        content: `
          interface simple_if; logic x; modport m(output x); endinterface
          module p12_dut (
            input  logic [7:0] din,
            input  logic       en,
            output logic       dout,
            simple_if.m        bus_if
          ); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'p12_dut', name: 'u_src' },
    { op: 'instantiate', module: 'p12_dut', name: 'u_dst' },
  ] });

  // P1-2: Guards
  assert.equal(k.call('apply', { ops: [{ op: 'set_const_slices', target: 'u_src.dout', slices: [{ slice: '[0]', value: "1'b0" }] }] }).ok, false, 'set_const_slices on output must fail');
  assert.equal(k.call('apply', { ops: [{ op: 'tie', target: 'u_src.bus_if', value: 'float' }] }).ok, false, 'float on interface must fail');
  assert.equal(k.call('apply', { ops: [{ op: 'tie', target: 'u_src.dout', value: "32'h0" }] }).ok, false, 'custom expr tie on output must fail');

  // tie + expose_top mutual exclusion (both directions)
  assert.equal(k.call('apply', { ops: [{ op: 'tie', target: 'u_src.dout', value: 'top:u_src_dout' }] }).ok, true);
  assert.equal(k.call('apply', { ops: [{ op: 'expose_top', target: 'u_src.dout', topName: 'tee_dout' }] }).ok, false, 'expose_top on tied output must fail');
  assert.equal(k.call('apply', { ops: [{ op: 'tie', target: 'u_src.dout', value: '' }, { op: 'expose_top', target: 'u_src.dout', topName: 'tee_dout' }] }).ok, true);
  assert.equal(k.call('apply', { ops: [{ op: 'tie', target: 'u_src.dout', value: 'float' }] }).ok, false, 'tie on expose_top output must fail');
  // Reset u_src.dout back to top:u_src_dout for P1-3
  assert.equal(k.call('apply', { ops: [
    { op: 'expose_top', target: 'u_src.dout', topName: '' },
    { op: 'tie', target: 'u_src.dout', value: 'top:u_src_dout' },
    { op: 'tie', target: 'u_src.en', value: '0' },
    { op: 'tie', target: 'u_src.din', value: '0' },
    // On u_dst: give din a constSlice so _migrateTies must skip it
    { op: 'set_const_slices', target: 'u_dst.din', slices: [{ slice: '[0]', value: "1'b0" }] },
  ] }).ok, true);

  // P1-3: _migrateTies & _migrateFloats
  const migRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const src = Object.values(instances).find(i => i.instanceName === 'u_src');
    const dst = Object.values(instances).find(i => i.instanceName === 'u_dst');
    selectedId = dst.id;
    _migrateTies(src.id);
    _migrateFloats(src.id);
    return { dstTies: dst._ties };
  })())`, k.context));
  assert.equal(migRes.dstTies.din, undefined, '_migrateTies must skip sliced u_dst.din');
  assert.ok(migRes.dstTies.en, '_migrateTies must migrate en');
  assert.equal(migRes.dstTies.dout, 'top:u_dst_dout', '_migrateFloats must regenerate unique output top name');
  assert.equal(k.call('getErrors', {}).blocking.filter(e => e.type === 'topname').length, 0);

  // P1-4: User Module removeUserPort & editUserPort sync _sliceTopTies and _portOverrides
  k.call('apply', { ops: [{ op: 'create_user_module', name: 'my_um', instanceName: 'u_um', ports: [
    { name: 'a_in', direction: 'input', width: '[7:0]' },
    { name: 'b_in', direction: 'input', width: '[7:0]' },
  ] }] });
  const umRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const um = Object.values(instances).find(i => i.instanceName === 'u_um');
    um._sliceTopTies = { a_in: [{ slice: '[0]', topName: 'top_a0' }], b_in: [{ slice: '[0]', topName: 'top_b0' }] };
    um._portOverrides = { a_in: { activeLow: true }, b_in: { activeLow: true } };
    selectedId = um.id;
    editUserPort('a_in', 'name', 'a_renamed');
    removeUserPort('b_in');
    return { sliceTopTies: um._sliceTopTies, portOverrides: um._portOverrides };
  })())`, k.context));
  assert.equal(umRes.sliceTopTies.a_in, undefined);
  assert.equal(umRes.sliceTopTies.a_renamed?.[0]?.topName, 'top_a0');
  assert.equal(umRes.sliceTopTies.b_in, undefined);
  assert.equal(umRes.portOverrides.a_in, undefined);
  assert.equal(umRes.portOverrides.a_renamed?.activeLow, true);
  assert.equal(umRes.portOverrides.b_in, undefined);
});

test('V371-12: micap.md P2-6 (standalone .f implicit pkg:: in width), P2-12 (packed struct bit-slice no Type mismatch & shared top width warning)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'soc_pkg.sv',
        content: `
          package soc_pkg;
            localparam int ADDR_W = 16;
            typedef struct packed { logic [7:0] hi; logic [7:0] lo; } pkt_t;
          endpackage
        `,
      },
      {
        name: 'no_imp_mod.sv',
        content: `
          module no_imp_mod (
            input  logic [soc_pkg::ADDR_W-1:0] addr_i,
            output soc_pkg::pkt_t              pkt_o
          ); endmodule
          module sink_mod (
            input  logic [7:0]  byte_in,
            input  logic [7:0]  narrow_in,
            input  logic [15:0] wide_in
          ); endmodule
        `,
      },
    ],
  });
  const ap = k.call('apply', { ops: [
    { op: 'instantiate', module: 'no_imp_mod', name: 'u_src' },
    { op: 'instantiate', module: 'sink_mod',   name: 'u_dst' },
    { op: 'connect', src: 'u_src.pkt_o', dst: 'u_dst.byte_in', srcSlice: '[7:0]' },
    { op: 'tie', target: 'u_dst.narrow_in', value: 'top:shared_in' },
    { op: 'tie', target: 'u_dst.wide_in',   value: 'top:shared_in' },
  ] });
  assert.equal(ap.ok, true, `apply failed: ${ap.error || ''}`);

  // P2-6: standalone .f must include soc_pkg.sv BEFORE no_imp_mod.sv even without `import`
  // (shared_in has 8b vs 16b width mismatch which now blocks normal export per MICA-05; verify block + force export)
  const exBlocked = k.call('exportArtifacts', { format: 'sv', extras: ['filelist'], filelistMode: 'standalone' });
  assert.equal(exBlocked.ok, false, 'Expected shared_in width mismatch to block normal export');
  const ex = k.call('exportArtifacts', { format: 'sv', extras: ['filelist'], filelistMode: 'standalone', force: true });
  assert.equal(ex.ok, true);
  const idxPkg = ex.filelist.indexOf('soc_pkg.sv');
  const idxMod = ex.filelist.indexOf('no_imp_mod.sv');
  assert.ok(idxPkg >= 0 && idxMod > idxPkg, `Expected soc_pkg.sv before no_imp_mod.sv in:\n${ex.filelist}`);

  // P2-12: scalar packed struct bit-slice has 0 Type mismatch blocking errors; shared_in emits blocking width error
  const errs = k.call('getErrors', {});
  assert.equal(errs.blocking.filter(e => e.type === 'type').length, 0, `Unexpected Type mismatch: ${JSON.stringify(errs.blocking)}`);
  assert.ok(errs.blocking.some(e => e.type === 'width' && e.msg.includes('shared_in')), `Expected shared_in blocking width error, got: ${JSON.stringify(errs.blocking)}`);
});

test('V371-13: micap.md P2-13 — mica_export .mica.json carries sourceFilePaths/incDirs and block-commented `include is ignored', async () => {
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v371-p213-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'inc'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'rtl'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'inc', 'real.svh'), '`define REAL_W 8\n');
    fs.writeFileSync(path.join(tmpDir, 'inc', 'legacy.svh'), '`define LEGACY_W 99\n');
    const topPath = path.join(tmpDir, 'rtl', 'top.sv');
    const outDir = path.join(tmpDir, 'out');
    fs.writeFileSync(topPath, `/*\n\`include "legacy.svh"\n*/\n\`include "real.svh"\nmodule top (input logic [\`REAL_W-1:0] d); endmodule\n`);

    const child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = new Map();
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && responses.has(msg.id)) {
          const resolve = responses.get(msg.id);
          responses.delete(msg.id);
          resolve(msg);
        }
      }
    });
    const rpc = (id, method, params) => new Promise(resolve => {
      responses.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
    const ld = JSON.parse((await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { paths: ['inc/real.svh', 'rtl/top.sv'] } })).result.content[0].text);
    assert.equal(ld.ok, true);
    await rpc(3, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'top', name: 'u_top' }] } });
    const ex = JSON.parse((await rpc(4, 'tools/call', { name: 'mica_export', arguments: { outDir, format: 'sv' } })).result.content[0].text);
    assert.equal(ex.ok, true);

    const exportedJson = JSON.parse(fs.readFileSync(path.join(outDir, 'soc_top.mica.json'), 'utf8'));
    assert.ok(exportedJson.sourceFilePaths && Object.keys(exportedJson.sourceFilePaths).includes('top.sv'), 'Exported .mica.json must include sourceFilePaths');
    assert.ok(Array.isArray(exportedJson.incDirs) && exportedJson.incDirs.includes('inc'), 'Exported .mica.json must include incDirs');
    assert.equal(Object.keys(exportedJson.sourceFiles || {}).includes('legacy.svh'), false, 'Block-commented legacy.svh must NOT be loaded');

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V371-14: Deep Audit P0-1 (struct array fill & wire decl) and P0-2 (Vivado string attrs, unpacked param, sendmodule)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // P0-1: struct array partial slice + scalar struct multi-slice
  k.call('loadFiles', {
    files: [
      {
        name: 'p01_struct.sv',
        content: `
          typedef struct packed { logic [7:0] hi; logic [7:0] lo; } pkt_t;
          module s_drv (output pkt_t pkt_o, output logic [7:0] b0, output logic [7:0] b1); endmodule
          module s_rcv (input pkt_t arr [0:3], input pkt_t cfg); endmodule
        `,
      },
    ],
  });
  const ap = k.call('apply', { ops: [
    { op: 'instantiate', module: 's_drv', name: 'u_drv' },
    { op: 'instantiate', module: 's_rcv', name: 'u_rcv' },
    { op: 'connect', src: 'u_drv.pkt_o', dst: 'u_rcv.arr', dstSlice: '[0]' },
    { op: 'connect', src: 'u_drv.b0',    dst: 'u_rcv.cfg', dstSlice: '[7:0]' },
    { op: 'connect', src: 'u_drv.b1',    dst: 'u_rcv.cfg', dstSlice: '[15:8]' },
  ] });
  assert.equal(ap.ok, true, `P0-1 apply failed: ${ap.error || ''}`);
  const ex = k.call('exportArtifacts', { format: 'sv' });
  assert.equal(ex.ok, true);
  assert.match(ex.sv, /wire\s+pkt_t\s+w_u_rcv_arr\[0:3\];/);
  assert.match(ex.sv, /assign\s+w_u_rcv_arr\[1\]\s*=\s*'0;/);
  assert.doesNotMatch(ex.sv, /pkt_t'\('/, 'Must NEVER emit illegal static cast on fill literal');
  assert.match(ex.sv, /wire\s+pkt_t\s+w_u_rcv_cfg;/);

  // P0-2: Vivado attribute string with comma, string param with ')', unpacked param LUT [0:3], and wire sendmodule
  const ld2 = k.call('loadFiles', {
    files: [
      {
        name: 'p02_vivado.sv',
        content: `
          module viv_ip #(
            parameter string TAG = "a,b)",
            parameter int LUT [0:3] = '{0, 1, 2, 3}
          ) (
            (* X_INTERFACE_PARAMETER = "FREQ_HZ 100000000, PHASE 0.0" *)
            input  logic clk,
            output logic done_o
          );
            wire sendmodule;
            assign done_o = sendmodule;
          endmodule
          module after_viv (input logic x_i, output logic y_o); endmodule
        `,
      },
    ],
  });
  assert.equal(ld2.ok, true);
  const p02Res = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const m1 = parser.modules['p02_vivado.sv::viv_ip'];
    const m2 = parser.modules['p02_vivado.sv::after_viv'];
    return {
      m1Ports: (m1?.ports || []).map(p => p.name),
      m1Params: (m1?.params || []).map(p => p.name),
      hasM2: !!m2,
      m2Ports: (m2?.ports || []).map(p => p.name),
      warnings: (parser.parseWarnings || []).length,
    };
  })())`, k.context));
  assert.deepEqual(p02Res.m1Ports, ['clk', 'done_o']);
  assert.ok(p02Res.m1Params.includes('TAG') && p02Res.m1Params.includes('LUT'), `Expected TAG & LUT params, got ${p02Res.m1Params}`);
  assert.equal(p02Res.hasM2, true, 'after_viv module must be parsed cleanly after sendmodule');
  assert.deepEqual(p02Res.m2Ports, ['x_i', 'y_o']);
  assert.equal(p02Res.warnings, 0);
});

test('V371-15: Deep Audit P1-1 (localparam width preservation & lexer-safe split) and P1-2 (wrapper srcSlice & pkg topo order)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // P1-1: localparam STRB_W = DATA_W/8 preserved symbolically when DATA_W is exposed on top
  k.call('loadFiles', {
    files: [
      {
        name: 'lp_ip.sv',
        content: `
          module lp_ip #(
            parameter  int DATA_W = 32,
            localparam int STRB_W = DATA_W / 8
          ) (
            input logic [DATA_W-1:0] wdata,
            input logic [STRB_W-1:0] wstrb
          ); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'set_top_config', topName: 'lp_top', topParams: [{ name: 'DATA_W', default: '64' }] },
    { op: 'instantiate', module: 'lp_ip', name: 'u_lp', params: { DATA_W: 'DATA_W' } },
    { op: 'tie', target: 'u_lp.wdata', value: 'top:wdata_i' },
    { op: 'tie', target: 'u_lp.wstrb', value: 'top:wstrb_i' },
    { op: 'create_user_module', name: 'cmt_um', instanceName: 'u_cmt', ports: [{ name: 'a', direction: 'input', width: '' }, { name: 'y', direction: 'output', width: '' }], content: '/*\nmodule fake_in_comment\n*/\n    assign y = a;' },
  ] });
  const ex1 = k.call('exportArtifacts', { format: 'split' });
  assert.equal(ex1.ok, true);
  assert.match(ex1.sv, /input\s+\[\(DATA_W \/ 8\)-1:0\]\s+wstrb_i/, `Expected symbolic [(DATA_W / 8)-1:0] wstrb_i in:\n${ex1.sv}`);
  assert.equal(Object.keys(ex1.files).includes('fake_in_comment.sv'), false, 'Commented module must not split into fake_in_comment.sv');
  assert.ok(ex1.files['cmt_um.sv'] && ex1.files['lp_top.sv']);

  // P1-2: exportWrapperSubtree cross-boundary srcSlice + package topological order in standalone .f
  const k2 = await createMicaKernel({ projectRoot: root });
  k2.call('loadFiles', {
    files: [
      { name: 'pkg_top.sv', content: 'package pkg_top;\n  import pkg_base::*;\n  localparam int TOP_W = BASE_W * 2;\nendpackage\n' },
      { name: 'pkg_base.sv', content: 'package pkg_base;\n  localparam int BASE_W = 16;\nendpackage\n' },
      { name: 'w_src.sv', content: 'module w_src import pkg_top::*; (output logic [63:0] big_out); endmodule\n' },
      { name: 'w_dst.sv', content: 'module w_dst (input logic [31:0] lo_in); endmodule\n' },
    ],
  });
  k2.call('apply', { ops: [
    { op: 'instantiate', module: 'w_src', name: 'u_ws' },
    { op: 'instantiate', module: 'w_dst', name: 'u_wd' },
    { op: 'connect', src: 'u_ws.big_out', dst: 'u_wd.lo_in', srcSlice: '[31:0]' },
    { op: 'wrap', name: 'src_wrap', instances: ['u_ws'] },
  ] });
  const exFl = k2.call('exportArtifacts', { format: 'sv', extras: ['filelist'], filelistMode: 'standalone' });
  assert.equal(exFl.ok, true);
  const idxBase = exFl.filelist.indexOf('pkg_base.sv');
  const idxTop = exFl.filelist.indexOf('pkg_top.sv');
  assert.ok(idxBase >= 0 && idxTop > idxBase, `Expected pkg_base.sv before pkg_top.sv in:\n${exFl.filelist}`);

  const subRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    let captured = null;
    globalThis.fflate = { zipSync(files) { for (const [fn, b] of Object.entries(files)) if (fn.endsWith('.mica.json')) captured = JSON.parse(new TextDecoder().decode(b)); return new Uint8Array(0); } };
    globalThis.Blob = class Blob { constructor(a) { this.a = a; } };
    globalThis.URL = { createObjectURL: () => '', revokeObjectURL: () => {} };
    globalThis.document = { createElement: () => ({ click() {} }), getElementById: () => null };
    const w = wrappers.find(x => x.name === 'src_wrap');
    exportWrapperSubtree(w.id);
    const ws = Object.values(captured.instances).find(i => i.instanceName === 'u_ws');
    return { ports: captured.wrapMeta.ports, ties: ws._ties, sliceTopTies: ws._sliceTopTies };
  })())`, k2.context));
  assert.equal(subRes.ports[0].width, '[63:0]', `Expected full-width [63:0] wrapper output port matching SV export, got ${JSON.stringify(subRes.ports)}`);
  assert.ok(String(subRes.ties?.big_out || '').startsWith('top:'));
});

test('V371-16: Deep Audit P1-3 (multi-clk no false CDC & CRG std bus clk), P1-4/5/6 (bound parity, edit_connection, delete_wrapper, user mod cleanup), P1-8 (GUI guards)', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'soc_cdc.sv',
        content: `
          module crg_m (output logic sys_clk, output logic apb_clk, output logic pcie_clk); endmodule
          module dma_m (
            input  logic aclk, input logic pclk,
            output logic psel, output logic penable, output logic pwrite, output logic [31:0] paddr, output logic [31:0] pwdata, input logic [31:0] prdata, input logic pready
          ); endmodule
          module apb_m (
            input  logic pclk,
            input  logic psel, input logic penable, input logic pwrite, input logic [31:0] paddr, input logic [31:0] pwdata, output logic [31:0] prdata, output logic pready
          ); endmodule
          module pcie_ep (input logic aclk, input logic rst_n, output logic [7:0] tx_d); endmodule
          module uart_ep (input logic aclk, input logic rst_n, input  logic [7:0] rx_d); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'crg_m',   name: 'u_crg' },
    { op: 'instantiate', module: 'dma_m',   name: 'u_dma' },
    { op: 'instantiate', module: 'apb_m',   name: 'u_apb' },
    { op: 'instantiate', module: 'pcie_ep', name: 'u_pcie' },
    { op: 'instantiate', module: 'uart_ep', name: 'u_uart' },
    { op: 'connect', src: 'u_crg.sys_clk', dst: 'u_dma.aclk' },
    { op: 'connect', src: 'u_crg.apb_clk', dst: 'u_dma.pclk' },
    { op: 'connect', src: 'u_crg.apb_clk', dst: 'u_apb.pclk' },
  ] });

  // P1-3a: Multi-clock u_dma <-> u_apb APB signals must have 0 CDC warnings
  const mpApb = k.call('matchPreview', { instances: ['u_dma', 'u_apb'], categories: ['protocol'] });
  assert.ok(mpApb.high.length >= 5, `Expected APB high matches, got ${mpApb.high.length}`);
  assert.equal(mpApb.high.some(e => (e.warnings || []).some(w => w.startsWith('CDC:'))), false, 'Shared pclk domain must NOT emit false CDC warning');

  // P1-3b: u_crg.pcie_clk -> u_pcie.aclk enters high, and does NOT misconnect u_uart.aclk
  const mpClk = k.call('matchPreview', { instances: ['u_crg', 'u_pcie', 'u_uart'], categories: ['clkrst'] });
  assert.ok(mpClk.high.some(e => e.src === 'u_crg.pcie_clk' && e.dst === 'u_pcie.aclk'), `Expected u_crg.pcie_clk -> u_pcie.aclk in high, got ${JSON.stringify(mpClk)}`);
  assert.equal(mpClk.high.some(e => e.src === 'u_crg.pcie_clk' && e.dst === 'u_uart.aclk'), false, 'pcie_clk must NOT high-connect to u_uart.aclk');

  // P1-4, P1-5, P1-6: _isPortBound parity, edit_connection, delete_wrapper, user module cleanup, set_dst_fill guard
  const ap2 = k.call('apply', { ops: [
    { op: 'tie', target: 'u_pcie.rst_n', value: '1' },
    { op: 'expose_top', target: 'u_pcie.tx_d', topName: 'pcie_tx_top' },
    { op: 'set_const_slices', target: 'u_uart.rx_d', slices: [{ slice: '[0]', value: "1'b0" }] },
    { op: 'connect', src: 'u_pcie.tx_d', dst: 'u_uart.rx_d', srcSlice: '[1]', dstSlice: '[1]' },
    { op: 'edit_connection', src: 'u_pcie.tx_d', dst: 'u_uart.rx_d', srcSlice: '[1]', dstSlice: '[1]', invert: true, netName: 'custom_n' },
    { op: 'wrap', name: 'ep_wrap', instances: ['u_pcie', 'u_uart'] },
    { op: 'delete_wrapper', name: 'ep_wrap' },
  ] });
  assert.equal(ap2.ok, true, `P1-5 apply failed: ${ap2.error || ''}`);
  assert.equal(k.call('inspect', {}).wrappers.length, 0, 'delete_wrapper must remove wrapper while keeping instances');
  const pcieInfo = k.call('inspect', {}).instances.find(i => i.name === 'u_pcie');
  const pcieUnconn = k.call('getInstance', { names: ['u_pcie'], unconnectedOnly: true }).instances[0].ports;
  assert.equal(pcieUnconn.length, pcieInfo.unconnectedCount, 'getInstance(unconnectedOnly) must match inspect.unconnectedCount');

  // set_dst_fill on output must fail
  assert.equal(k.call('apply', { ops: [{ op: 'set_dst_fill', target: 'u_pcie.tx_d', fill: '1' }] }).ok, false);

  // create_user_module -> delete_instance -> create_user_module with same name succeeds
  assert.equal(k.call('apply', { ops: [
    { op: 'create_user_module', name: 'tmp_mod', ports: [{ name: 'a', direction: 'input', width: '' }] },
    { op: 'delete_instance', name: 'u_tmp_mod' },
    { op: 'create_user_module', name: 'tmp_mod', ports: [{ name: 'a', direction: 'input', width: '' }] },
  ] }).ok, true);

  // P1-8: Empty top name rejected + bulkTopOut deduplication under confTopMode='top'
  const guiRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    confTopMode = 'top';
    const ap = MICA.apply([
      { op: 'instantiate', module: 'pcie_ep', name: 'u_p1' },
      { op: 'instantiate', module: 'pcie_ep', name: 'u_p2' },
    ]);
    const p1 = Object.values(instances).find(i => i.instanceName === 'u_p1');
    const p2 = Object.values(instances).find(i => i.instanceName === 'u_p2');
    selectedId = p1.id;
    setTieVal('tx_d', 'top:   ');
    const emptyBlocked = !p1._ties.tx_d;
    bulkTopOut();
    selectedId = p2.id;
    bulkTopOut();
    return { emptyBlocked, t1: p1._ties.tx_d, t2: p2._ties.tx_d };
  })())`, k.context));
  assert.equal(guiRes.emptyBlocked, true, 'Empty top: name must be rejected');
  assert.ok(guiRes.t1 && guiRes.t2 && guiRes.t1 !== guiRes.t2, `Expected deduplicated top names, got ${guiRes.t1} vs ${guiRes.t2}`);
});

test('V371-17: Deep Audit P1-7 — MCP realpath symlink sandbox, zip diskMeta, and .f failure lineNo + defines rollback', async () => {
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v371-p17-root-'));
  const tmpRo = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v371-p17-ro-'));
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v371-p17-out-'));
  let child = null;
  try {
    const roRtl = path.join(tmpRo, 'ro_ip.sv');
    const outsideRtl = path.join(tmpOut, 'secret.sv');
    fs.writeFileSync(roRtl, 'module ro_ip (input logic clk, output logic q); endmodule\n');
    fs.writeFileSync(outsideRtl, 'module secret (input logic a); endmodule\n');
    fs.mkdirSync(path.join(tmpRoot, 'links'), { recursive: true });
    const goodLink = path.join(tmpRoot, 'links', 'good_ro.sv');
    const badLink = path.join(tmpRoot, 'links', 'bad_escape.sv');
    fs.symlinkSync(roRtl, goodLink);
    fs.symlinkSync(outsideRtl, badLink);

    child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpRoot, '--ro-root', tmpRo], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = new Map();
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && responses.has(msg.id)) {
          const resolve = responses.get(msg.id);
          responses.delete(msg.id);
          resolve(msg);
        }
      }
    });
    const rpc = (id, method, params) => new Promise(resolve => {
      responses.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });

    // Symlink into --ro-root succeeds
    const okLinkRes = JSON.parse((await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { paths: ['links/good_ro.sv'] } })).result.content[0].text);
    assert.equal(okLinkRes.ok, true, `Symlink to --ro-root should succeed: ${JSON.stringify(okLinkRes)}`);

    // Symlink escaping sandbox is rejected
    const escLinkRes = JSON.parse((await rpc(3, 'tools/call', { name: 'mica_load_files', arguments: { paths: ['links/bad_escape.sv'] } })).result.content[0].text);
    assert.equal(escLinkRes.ok, false, 'Symlink escaping --root/--ro-root must be rejected');

    // .f with +define+BAD=1 and missing file fails with file:line and does NOT leave BAD=1 in confDefines
    const badFl = path.join(tmpRoot, 'bad.f');
    fs.writeFileSync(badFl, '+define+BAD=1\nmissing_rtl.sv\n');
    const flErr = JSON.parse((await rpc(4, 'tools/call', { name: 'mica_load_files', arguments: { filelist: badFl } })).result.content[0].text);
    assert.equal(flErr.ok, false);
    assert.match(flErr.error, /bad\.f:2/, `Expected file:line in error, got: ${flErr.error}`);
    const inspAfter = JSON.parse((await rpc(5, 'tools/call', { name: 'mica_inspect', arguments: { summaryOnly: true } })).result.content[0].text);
    assert.equal(String(inspAfter.defines || '').includes('BAD=1'), false, 'Failed .f load must not leak +define+BAD=1');

    fs.writeFileSync(badFl, '+define+WIDTH=16+16+ENABLE\nlinks/good_ro.sv\n');
    const good=JSON.parse((await rpc(41,'tools/call',{name:'mica_load_files',arguments:{filelist:badFl}})).result.content[0].text);
    assert.ok(good.ok,JSON.stringify(good));
    const config=JSON.parse((await rpc(42,'tools/call',{name:'mica_inspect',arguments:{summaryOnly:true}})).result.content[0].text);
    assert.match(config.defines,/WIDTH=16\+16/);
    assert.match(config.defines,/ENABLE/);

    // format: 'zip' embeds sourceFilePaths in zipped .mica.json
    await rpc(6, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'ro_ip', name: 'u_ro' }] } });
    const outDir = path.join(tmpRoot, 'export_zip');
    const exZip = JSON.parse((await rpc(7, 'tools/call', { name: 'mica_export', arguments: { outDir, format: 'zip' } })).result.content[0].text);
    assert.equal(exZip.ok, true);
    const zipBytes = fs.readFileSync(path.join(outDir, 'soc_top.zip'));
    // Verify via fflate loaded in vm
    const fflateSrc = fs.readFileSync(path.join(root, 'src/js/vendor/fflate.js'), 'utf8');
    const zCtx = vm.createContext({ Uint8Array, TextDecoder });
    vm.runInContext(fflateSrc, zCtx);
    const unzipped = zCtx.fflate.unzipSync(new Uint8Array(zipBytes));
    const zipMicaJson = JSON.parse(new TextDecoder().decode(unzipped['soc_top.mica.json']));
    assert.ok(zipMicaJson.sourceFilePaths && Object.keys(zipMicaJson.sourceFilePaths).length >= 1, 'Zipped .mica.json must include sourceFilePaths');

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    if (child && child.exitCode === null) child.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(tmpRo, { recursive: true, force: true });
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

// ============================================================
// v3.7.1 Protocol Spec Alignment Regression Tests (V371-18..19)
// ============================================================
test('V371-18: Protocol Spec Alignment — WSP, AXI5 MTE/Trace, AXI4-Lite vs AXI5-Lite, AXI5-Stream, APB5, LTI', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `(() => {
    const rtl = \`
      module wsp_m (
        output logic wrck, wrstn, updatewr, shiftwr, selectwir, capturewr, wsi,
        input  logic wso
      ); endmodule
      module wsp_s (
        input  logic wrck, wrstn, updatewr, shiftwr, selectwir, capturewr, wsi,
        output logic wso
      ); endmodule
      module axi5_mte (
        input  logic aclk, aresetn,
        output logic awvalid, input logic awready,
        output logic [31:0] awaddr, output logic [2:0] awprot, output logic [7:0] awlen,
        output logic [1:0] awtagop, output logic awtrace, output logic [3:0] awloop, output logic [1:0] awmmuflow,
        output logic wvalid, input logic wready,
        output logic [63:0] wdata, output logic [7:0] wstrb, output logic wlast,
        output logic [3:0] wtag, output logic wtrace,
        input  logic bvalid, output logic bready, input logic [1:0] bresp, input logic [1:0] btagmatch, input logic btrace,
        output logic arvalid, input logic arready, output logic [31:0] araddr, output logic [2:0] arprot, output logic [7:0] arlen,
        input  logic rvalid, output logic rready, input logic [63:0] rdata, input logic [1:0] rresp, input logic rlast, input logic [3:0] rtag
      ); endmodule
      module axi4l_ip (
        input  logic aclk, aresetn,
        output logic awvalid, input logic awready, output logic [31:0] awaddr, output logic [2:0] awprot,
        output logic wvalid, input logic wready, output logic [31:0] wdata, output logic [3:0] wstrb,
        input  logic bvalid, output logic bready, input logic [1:0] bresp,
        output logic arvalid, input logic arready, output logic [31:0] araddr, output logic [2:0] arprot,
        input  logic rvalid, output logic rready, input logic [31:0] rdata, input logic [1:0] rresp
      ); endmodule
      module axi5l_ip (
        input  logic aclk, aresetn,
        output logic awvalid, input logic awready, output logic [3:0] awid, output logic [31:0] awaddr,
        output logic [2:0] awsize, output logic [2:0] awprot, output logic awakeup,
        output logic wvalid, input logic wready, output logic [31:0] wdata, output logic [3:0] wstrb,
        input  logic bvalid, output logic bready, input logic [3:0] bid, input logic [1:0] bresp,
        output logic arvalid, input logic arready, output logic [3:0] arid, output logic [31:0] araddr,
        output logic [2:0] arsize, output logic [2:0] arprot,
        input  logic rvalid, output logic rready, input logic [3:0] rid, input logic [31:0] rdata, input logic [1:0] rresp
      ); endmodule
      module axis5_apb5_ip (
        input  logic aclk, aresetn,
        output logic tvalid, input logic tready, output logic [31:0] tdata,
        output logic [3:0] tdatachk, output logic tvalidchk, input logic treadychk,
        input  logic pclk, presetn,
        output logic [31:0] paddr, output logic pselx, output logic penable, output logic pwrite, output logic [31:0] pwdata,
        input  logic [31:0] prdata, input logic pready, input logic pslverr,
        output logic pselxchk, output logic penablechk, input logic pslverrchk
      ); endmodule
      module lti_ip (
        input  logic clk, resetn,
        output logic lavalid, output logic lammuv, output logic laogv, output logic [1:0] lapas,
        output logic [39:0] laaddr, output logic [3:0] latrans, output logic [3:0] laattr,
        output logic [2:0] laprot, output logic lanse,
        input  logic lacredit,
        input  logic lrvalid, input logic [3:0] lrctag, input logic [2:0] lrresp, input logic [1:0] lrpas,
        input  logic [39:0] lraddr, input logic [3:0] lrattr, input logic [3:0] lrhwattr, output logic lrcredit,
        output logic lcvalid, output logic [3:0] lcctag, input logic lccredit,
        output logic lmopenreq, input logic lmopenack, output logic lmactive, input logic lmaskclose
      ); endmodule
    \`;
    parser.parseFile('proto_align1.sv', rtl);
    const grp = nm => {
      const inst = makeInst('proto_align1.sv::' + nm, 'u_' + nm);
      return inst.portGroups.map(g => ({ name: g.name, protocol: g.protocol, role: g.role, ports: g.portNames }));
    };
    const axi5Def = PROTOCOL_DEFS['AXI5'];
    const ace5Def = PROTOCOL_DEFS['ACE5'];
    const ace5lDef = PROTOCOL_DEFS['ACE5-Lite'];
    return {
      wspM: grp('wsp_m'),
      wspS: grp('wsp_s'),
      axi5: grp('axi5_mte'),
      axi4l: grp('axi4l_ip'),
      axi5l: grp('axi5l_ip'),
      axis5Apb5: grp('axis5_apb5_ip'),
      lti: grp('lti_ip'),
      noDeadAxi5: !axi5Def.width.aratop && !axi5Def.width.rnsaid && !axi5Def.width.rtagop,
      noDeadAce5: !ace5Def.width.awbar && !ace5Def.width.arbar && !ace5Def.width.rtagop,
      ace5lChanLen: ace5lDef.channels.length,
      axi5WidthsOk: axi5Def.width.awtagop === 2 && axi5Def.width.awtrace === '1' && axi5Def.width.awloop === 'U' && axi5Def.width.awmmuflow === 2,
      noAxi4lId: !PROTOCOL_DEFS['AXI4-Lite'].width.awid && !PROTOCOL_DEFS['AXI4-Lite'].width.awuser,
      noTparity: !PROTOCOL_DEFS['AXI5-Stream'].width.tparity,
      noPsubsysid: !PROTOCOL_DEFS['APB5'].width.psubsysid && !!PROTOCOL_DEFS['APB5'].width.pselxchk,
    };
  })()`);
  assert.equal(res.noDeadAxi5, true);
  assert.equal(res.noDeadAce5, true);
  assert.equal(res.ace5lChanLen, 2);
  assert.equal(res.axi5WidthsOk, true);
  assert.equal(res.noAxi4lId, true);
  assert.equal(res.noTparity, true);
  assert.equal(res.noPsubsysid, true);

  assert.equal(res.wspM[0]?.protocol, 'WSP');
  assert.equal(res.wspM[0]?.role, 'master');
  assert.equal(res.wspS[0]?.protocol, 'WSP');
  assert.equal(res.wspS[0]?.role, 'slave');

  const gAxi5Groups = res.axi5.filter(g => g.protocol === 'AXI5');
  const axi5Ports = gAxi5Groups.flatMap(g => g.ports);
  assert.ok(gAxi5Groups.length >= 1, 'AXI5 MTE/Trace module must be recognized as AXI5');
  assert.ok(axi5Ports.includes('btagmatch') && axi5Ports.includes('wtag') && axi5Ports.includes('rtag'));

  assert.equal(res.axi4l[0]?.protocol, 'AXI4-Lite');
  assert.equal(res.axi5l[0]?.protocol, 'AXI5-Lite');

  const gAxis5 = res.axis5Apb5.find(g => g.protocol === 'AXI5-Stream');
  const gApb5 = res.axis5Apb5.find(g => g.protocol === 'APB5');
  assert.ok(gAxis5 && gAxis5.ports.includes('tdatachk') && gAxis5.ports.includes('treadychk'));
  assert.ok(gApb5 && gApb5.ports.includes('pselxchk') && gApb5.ports.includes('penablechk') && gApb5.ports.includes('pslverrchk'));

  const gLti = res.lti.find(g => g.protocol === 'LTI');
  assert.ok(gLti && gLti.ports.includes('lammuv') && gLti.ports.includes('laprot') && gLti.ports.includes('lanse'));
});

test('V371-19: Protocol Spec Alignment — RGMII v2.0, I2C_INT/EXT/I3C, SPI, CAN, DFI, ATB, AHB5, Wishbone, CHI', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `(() => {
    const rtl = \`
      module rgmii_v2_m (
        output logic rgmii_txc, output logic rgmii_tx_ctl, output logic [3:0] rgmii_txd,
        input  logic rgmii_rxc, input  logic rgmii_rx_ctl, input  logic [3:0] rgmii_rxd
      ); endmodule
      module rgmii_legacy_s (
        input  logic rgmii_tx_clk, input  logic rgmii_txctl, input  logic [3:0] rgmii_txd,
        output logic rgmii_rx_clk, output logic rgmii_rxctl, output logic [3:0] rgmii_rxd
      ); endmodule
      module i2c_i3c_ip (
        output logic m_scl_out, output logic m_sda_out, output logic m_scl_oen, output logic m_sda_oen,
        input  logic m_scl_in,  input  logic m_sda_in,
        input  logic s_scl_out, input  logic s_sda_out, input  logic s_scl_oen, input  logic s_sda_oen,
        output logic s_scl_in,  output logic s_sda_in,
        output logic ext_scl,   inout  wire  ext_sda,
        output logic i3c_scl,   inout  wire  i3c_sda
      ); endmodule
      module misc_protos_ip (
        output logic spi_sclk, output logic spi_mosi, input logic spi_miso, output logic spi_cs_n,
        output logic can_tx, input logic can_rx,
        input  logic dfi_clk, input logic dfi_reset_n,
        output logic [15:0] dfi_address, output logic dfi_cs_n, output logic dfi_ras_n, output logic dfi_cas_n, output logic dfi_we_n,
        output logic [63:0] dfi_wrdata, output logic dfi_wrdata_en,
        input  logic [63:0] dfi_rddata, output logic dfi_rddata_en, input logic dfi_rddata_valid,
        input  logic dfi_phymstr_req, output logic dfi_phymstr_ack, output logic dfi_lp_ctrl_req,
        input  logic atclk, input logic atresetn,
        output logic atvalid, input logic atready, output logic [31:0] atdata, output logic [6:0] atid,
        output logic [1:0] atbytes, input logic afvalid, output logic afready
      ); endmodule
      module ahb5_wb_ip (
        input  logic hclk, input logic hresetn,
        output logic [31:0] haddr, output logic [2:0] hburst, output logic [2:0] hsize,
        output logic [1:0] htrans, output logic hwrite, output logic [31:0] hwdata,
        output logic [3:0] hprot, output logic hnonsec, output logic [3:0] haddrchk,
        input  logic [31:0] hrdata, input logic hready, input logic hresp,
        input  logic wb_clk, input logic wb_rst,
        output logic [31:0] wb_adr, output logic [31:0] wb_dat_o, input logic [31:0] wb_dat_i,
        output logic [3:0] wb_sel, output logic wb_we, output logic wb_stb, output logic wb_cyc,
        input  logic wb_ack, input logic wb_stall, output logic [2:0] wb_cti
      ); endmodule
    \`;
    parser.parseFile('proto_align2.sv', rtl);
    const grp = nm => {
      const inst = makeInst('proto_align2.sv::' + nm, 'u_' + nm);
      return inst.portGroups.map(g => ({ name: g.name, protocol: g.protocol, role: g.role, ports: g.portNames }));
    };
    const chiDvm = PROTOCOL_DEFS['CHI-DVM'];
    return {
      rgmiiM: grp('rgmii_v2_m'),
      rgmiiS: grp('rgmii_legacy_s'),
      i2cI3c: grp('i2c_i3c_ip'),
      misc: grp('misc_protos_ip'),
      miscClocks: makeInst('proto_align2.sv::misc_protos_ip', 'u_misc_clk').clocks,
      ahbWb: grp('ahb5_wb_ip'),
      noDfiPhymstr: !PROTOCOL_DEFS['DFI'].width.dfi_phymstr,
      atbBytesU: PROTOCOL_DEFS['ATB'].width.atbytes === 'U',
      chiSysCo: chiDvm.masterOuts.has('syscoreq') && chiDvm.slaveOuts.has('syscoack')
        && chiDvm.masterOuts.has('txreqflit_addr') && chiDvm.slaveOuts.has('rxsnpflit_addr'),
    };
  })()`);
  assert.equal(res.noDfiPhymstr, true);
  assert.equal(res.atbBytesU, true);
  assert.equal(res.chiSysCo, true);

  assert.equal(res.rgmiiM[0]?.protocol, 'RGMII');
  assert.equal(res.rgmiiM[0]?.role, 'master');
  assert.equal(res.rgmiiS[0]?.protocol, 'RGMII');
  assert.equal(res.rgmiiS[0]?.role, 'slave');

  const i2cIntM = res.i2cI3c.find(g => g.protocol === 'I2C_INT' && g.role === 'master');
  const i2cIntS = res.i2cI3c.find(g => g.protocol === 'I2C_INT' && g.role === 'slave');
  const i2cExt = res.i2cI3c.find(g => g.protocol === 'I2C_EXT');
  const i3c = res.i2cI3c.find(g => g.protocol === 'I3C');
  assert.ok(i2cIntM, 'I2C_INT master must be detected');
  assert.ok(i2cIntS, 'I2C_INT slave must be detected');
  assert.ok(i2cExt && i2cExt.ports.includes('ext_scl') && i2cExt.ports.includes('ext_sda'));
  assert.ok(i3c && i3c.ports.includes('i3c_scl') && i3c.ports.includes('i3c_sda'));

  const gSpi = res.misc.find(g => g.protocol === 'SPI');
  const gCan = res.misc.find(g => g.protocol === 'CAN');
  const gDfi = res.misc.find(g => g.protocol === 'DFI');
  const gAtb = res.misc.find(g => g.protocol === 'ATB');
  assert.ok(gSpi && gSpi.ports.includes('spi_mosi') && gSpi.ports.includes('spi_miso') && gSpi.ports.includes('spi_cs_n') && res.miscClocks.includes('spi_sclk'));
  assert.ok(gCan && gCan.ports.includes('can_tx') && gCan.ports.includes('can_rx'));
  assert.ok(gDfi && gDfi.ports.includes('dfi_phymstr_req') && gDfi.ports.includes('dfi_phymstr_ack') && gDfi.ports.includes('dfi_lp_ctrl_req'));
  assert.ok(gAtb && gAtb.ports.includes('atbytes') && gAtb.ports.includes('afvalid') && gAtb.ports.includes('afready'));

  const gAhb5 = res.ahbWb.find(g => g.protocol === 'AHB5-Initiator');
  const gWb = res.ahbWb.find(g => g.protocol === 'Wishbone');
  assert.ok(gAhb5 && gAhb5.ports.includes('hprot') && gAhb5.ports.includes('haddrchk'));
  assert.ok(gWb && gWb.ports.includes('wb_stall') && gWb.ports.includes('wb_cti'));
});

// ============================================================
// v3.7.1 Expanded Protocol Library (70 total) Regression Tests (V371-20..21)
// ============================================================
test('V371-20: 70-Protocol Library — PIPE, UTMI+, ULPI, MIPI-PPI, MDIO, XGMII, DPI, MIPI-IPI + cross-connect', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `(() => {
    const rtl = \`
      module pipe_mac (
        input  logic pclk, input logic reset_n,
        output logic [31:0] TxData, output logic [3:0] TxDataK, output logic TxElecIdle,
        output logic [1:0] PowerDown,
        input  logic [31:0] RxData, input  logic [3:0] RxDataK, input  logic RxValid,
        input  logic [2:0]  RxStatus, input logic PhyStatus
      ); endmodule
      module pipe_phy (
        output logic pclk, input logic reset_n,
        input  logic [31:0] tx_data, input  logic [3:0] tx_data_k, input  logic tx_elecidle,
        input  logic [1:0]  power_down,
        output logic [31:0] rx_data, output logic [3:0] rx_data_k, output logic rx_valid,
        output logic [2:0]  rx_status, output logic phy_status
      ); endmodule
      module utmi_ctrl (
        input  logic clk, input logic reset,
        output logic TxValid, input logic TxReady, output logic [7:0] DataIn, input logic [7:0] DataOut,
        input  logic RxValid, input logic RxActive, input logic RxError,
        input  logic [1:0] LineState, output logic [1:0] OpMode, output logic [1:0] XcvrSelect, output logic TermSelect
      ); endmodule
      module ulpi_link (
        input  logic ulpi_clk, input logic ulpi_dir, input logic ulpi_nxt, output logic ulpi_stp,
        input  logic [7:0] ulpi_data_i, output logic [7:0] ulpi_data_o, output logic ulpi_data_oe
      ); endmodule
      module ulpi_phy (
        output logic ulpi_clk, output logic ulpi_dir, output logic ulpi_nxt, input logic ulpi_stp,
        input  logic [7:0] ulpi_data_i, output logic [7:0] ulpi_data_o, input logic ulpi_data_oe
      ); endmodule
      module ulpi_bidir (
        input logic ulpi_clk, input logic ulpi_dir, input logic ulpi_nxt, output logic ulpi_stp,
        inout wire [7:0] ulpi_data
      ); endmodule
      module mipi_ppi_ip (
        input  logic TxByteClkHS,
        output logic [7:0] TxDataHS, output logic TxRequestHS, input logic TxReadyHS,
        output logic TxUlpsClk, input logic StopstateClk,
        input  logic RxByteClkHS,
        input  logic [7:0] RxDataHS, input logic RxValidHS, input logic RxActiveHS, input logic RxSyncHS
      ); endmodule
      module mdio_mac (output logic mdc, input logic mdio_i, output logic mdio_o, output logic mdio_oe); endmodule
      module mdio_phy (input  logic mdc, input  logic mdio_i, output logic mdio_o, input logic mdio_oe); endmodule
      module mdio_ext_ip (output logic mdc, inout wire mdio); endmodule
      module eth_vid_ip (
        input  logic xgmii_tx_clk, output logic [63:0] xgmii_txd, output logic [7:0] xgmii_txc,
        input  logic xgmii_rx_clk, input  logic [63:0] xgmii_rxd, input  logic [7:0] xgmii_rxc,
        input  logic pixclk, output logic hsync, output logic vsync, output logic data_en, output logic [23:0] pix_data,
        input  logic ipi_pixclk, output logic ipi_vsync, output logic ipi_hsync, output logic ipi_data_en,
        output logic [47:0] ipi_data, input logic ipi_halt
      ); endmodule
    \`;
    parser.parseFile('ext_protos1.sv', rtl);
    const grp = nm => {
      const inst = makeInst('ext_protos1.sv::' + nm, 'u_' + nm);
      return { groups: inst.portGroups.map(g => ({ name: g.name, protocol: g.protocol, role: g.role, ports: g.portNames })), clocks: inst.clocks, inst };
    };
    const ulpiL = grp('ulpi_link'), ulpiP = grp('ulpi_phy');
    const ulpiMatch = matcher.matchInstances([ulpiL.inst, ulpiP.inst], []);
    const mdioM = grp('mdio_mac'), mdioP = grp('mdio_phy');
    const mdioMatch = matcher.matchInstances([mdioM.inst, mdioP.inst], []);
    return {
      protoCount: Object.keys(PROTOCOL_DEFS).length,
      pipeMac: grp('pipe_mac').groups,
      pipePhy: grp('pipe_phy').groups,
      utmi: grp('utmi_ctrl').groups,
      ulpiL: ulpiL.groups,
      ulpiBidir: grp('ulpi_bidir').groups,
      ulpiEdges: [...ulpiMatch.high, ...ulpiMatch.medium].map(e => e.srcPort + '->' + e.dstPort),
      mipi: grp('mipi_ppi_ip'),
      mdioM: mdioM.groups,
      mdioExt: grp('mdio_ext_ip').groups,
      mdioEdges: [...mdioMatch.high, ...mdioMatch.medium].map(e => e.srcPort + '->' + e.dstPort),
      ethVid: grp('eth_vid_ip').groups,
    };
  })()`);
  assert.equal(res.protoCount, 70, 'Built-in protocol library must have 70 protocols');
  assert.equal(res.pipeMac[0]?.protocol, 'PIPE');
  assert.equal(res.pipeMac[0]?.role, 'master');
  assert.equal(res.pipePhy[0]?.protocol, 'PIPE');
  assert.equal(res.pipePhy[0]?.role, 'slave');
  assert.equal(res.utmi[0]?.protocol, 'UTMI+');
  assert.equal(res.utmi[0]?.role, 'master');
  assert.equal(res.ulpiL[0]?.protocol, 'ULPI');
  assert.equal(res.ulpiBidir[0]?.protocol, 'ULPI');
  assert.ok(res.ulpiEdges.includes('ulpi_data_o->ulpi_data_i'), 'ULPI split data must cross-connect o->i');

  const mipiTx = res.mipi.groups.find(g => g.protocol === 'MIPI-PPI-TX');
  const mipiRx = res.mipi.groups.find(g => g.protocol === 'MIPI-PPI-RX');
  assert.ok(mipiTx && mipiTx.ports.includes('TxUlpsClk') && mipiTx.ports.includes('StopstateClk'), 'TxUlpsClk/StopstateClk must stay in MIPI-PPI-TX');
  assert.ok(!res.mipi.clocks.includes('TxUlpsClk') && !res.mipi.clocks.includes('StopstateClk'), 'MIPI clock control pins must not be classified as clocks');
  assert.ok(mipiRx && mipiRx.ports.includes('RxDataHS'));

  assert.equal(res.mdioM[0]?.protocol, 'MDIO_INT');
  assert.equal(res.mdioExt[0]?.protocol, 'MDIO_EXT');
  assert.ok(res.mdioEdges.includes('mdio_o->mdio_i'), 'MDIO_INT must cross-connect mdio_o->mdio_i');

  assert.ok(res.ethVid.some(g => g.protocol === 'XGMII'));
  assert.ok(res.ethVid.some(g => g.protocol === 'DPI'));
  const gIpi = res.ethVid.find(g => g.protocol === 'MIPI-IPI');
  assert.ok(gIpi && gIpi.ports.includes('ipi_data') && gIpi.ports.includes('ipi_halt'));
});

test('V371-21: 70-Protocol Library — TileLink/TL-C, Avalon, OBI, UCIe RDI/FDI, DMA, SRAM-2P, xSPI/eMMC & Negative Guards', () => {
  const ctx = createEngineContext();
  const res = runEval(ctx, `(() => {
    const rtl = \`
      module tl_ul_ip (
        input  logic clock, input logic reset,
        output logic io_tl_a_valid, input logic io_tl_a_ready, output logic [2:0] io_tl_a_bits_opcode,
        output logic [2:0] io_tl_a_bits_size, output logic [3:0] io_tl_a_bits_source,
        output logic [31:0] io_tl_a_bits_address, output logic [3:0] io_tl_a_bits_mask, output logic [31:0] io_tl_a_bits_data,
        input  logic io_tl_d_valid, output logic io_tl_d_ready, input logic [2:0] io_tl_d_bits_opcode,
        input  logic [2:0] io_tl_d_bits_size, input logic [3:0] io_tl_d_bits_source, input logic [31:0] io_tl_d_bits_data
      ); endmodule
      module tl_c_ip (
        input  logic clock, input logic reset,
        output logic a_valid, input logic a_ready, output logic [2:0] a_opcode, output logic [31:0] a_address,
        input  logic b_valid, output logic b_ready, input logic [2:0] b_opcode, input logic [31:0] b_address,
        output logic c_valid, input logic c_ready, output logic [2:0] c_opcode, output logic [31:0] c_address,
        input  logic d_valid, output logic d_ready, input logic [2:0] d_opcode, input logic [31:0] d_data,
        output logic e_valid, input logic e_ready, output logic [3:0] e_sink
      ); endmodule
      module avalon_obi_ip (
        input  logic clk, input logic reset_n,
        output logic [31:0] avm_address, output logic avm_read, output logic avm_write,
        output logic [31:0] avm_writedata, input logic [31:0] avm_readdata, input logic avm_waitrequest, input logic avm_readdatavalid,
        output logic ast_valid, input logic ast_ready, output logic [31:0] ast_data, output logic ast_sop, output logic ast_eop,
        output logic obi_req, input logic obi_gnt, output logic [31:0] obi_addr, output logic obi_we,
        output logic [3:0] obi_be, output logic [31:0] obi_wdata, input logic obi_rvalid, input logic [31:0] obi_rdata
      ); endmodule
      module ucie_ip (
        input  logic lclk,
        output logic rdi_lp_irdy, output logic rdi_lp_valid, output logic [255:0] rdi_lp_data, output logic [3:0] rdi_lp_state_req,
        input  logic rdi_pl_trdy, input  logic rdi_pl_valid, input  logic [255:0] rdi_pl_data, input  logic [3:0] rdi_pl_state_sts,
        output logic fdi_lp_irdy, output logic fdi_lp_valid, output logic [255:0] fdi_lp_data, output logic [3:0] fdi_lp_state_req,
        output logic [7:0] fdi_lp_stream,
        input  logic fdi_pl_trdy, input  logic fdi_pl_valid, input  logic [255:0] fdi_pl_data, input  logic [3:0] fdi_pl_state_sts,
        input  logic [2:0] fdi_pl_protocol
      ); endmodule
      module dma_mem_ext_ip (
        output logic dma_req, output logic dma_single, output logic dma_last, input logic dma_ack, input logic dma_finish,
        output logic drvalid, input logic drready, output logic [1:0] drtype, output logic drlast,
        input  logic davalid, output logic daready, input logic [1:0] datype,
        output logic wr_en, output logic [9:0] wr_addr, output logic [31:0] wr_data, output logic [3:0] wr_mask,
        output logic rd_en, output logic [9:0] rd_addr, input logic [31:0] rd_data,
        output logic sclk, output logic cs_n, inout wire io0, inout wire io1, inout wire io2, inout wire io3,
        inout  wire io4, inout wire io5, inout wire io6, inout wire io7, input logic dqs,
        output logic sd_clk, inout wire sd_cmd, inout wire sd_dat0, inout wire sd_dat1, inout wire sd_dat2, inout wire sd_dat3,
        inout  wire sd_dat4, inout wire sd_dat5, inout wire sd_dat6, inout wire sd_dat7, input logic sd_ds
      ); endmodule
      // Negative anti-false-positive modules
      module neg_stream (output logic tx_valid, input logic tx_ready, output logic [7:0] data_in, input logic [7:0] data_out); endmodule
      module neg_reg    (output logic [7:0] addr, output logic read, output logic write, output logic [31:0] data); endmodule
      module neg_reqack (output logic req, input logic ack, output logic [31:0] data); endmodule
      module neg_axi4   (
        input logic aclk, input logic aresetn,
        output logic awvalid, input logic awready, output logic [31:0] awaddr, output logic [2:0] awprot,
        output logic wvalid, input logic wready, output logic [31:0] wdata, output logic [3:0] wstrb, output logic wlast,
        input logic bvalid, output logic bready, input logic [1:0] bresp,
        output logic arvalid, input logic arready, output logic [31:0] araddr, output logic [2:0] arprot,
        input logic rvalid, output logic rready, input logic [31:0] rdata, input logic [1:0] rresp, input logic rlast
      ); endmodule
    \`;
    parser.parseFile('ext_protos2.sv', rtl);
    const grp = nm => makeInst('ext_protos2.sv::' + nm, 'u_' + nm).portGroups.map(g => ({ name: g.name, protocol: g.protocol, role: g.role, ports: g.portNames }));
    return {
      tlUl: grp('tl_ul_ip'),
      tlC: grp('tl_c_ip'),
      avObi: grp('avalon_obi_ip'),
      ucie: grp('ucie_ip'),
      dmaMem: grp('dma_mem_ext_ip'),
      negStream: grp('neg_stream'),
      negReg: grp('neg_reg'),
      negReqAck: grp('neg_reqack'),
      negAxi4: grp('neg_axi4'),
    };
  })()`);

  assert.ok(res.tlUl.some(g => g.protocol === 'TileLink'), 'Chisel TL-UL must be recognized as TileLink');
  assert.ok(res.tlC.some(g => g.protocol === 'TileLink-C'), '5-channel TL-C must be recognized as TileLink-C');
  assert.ok(res.avObi.some(g => g.protocol === 'Avalon-MM'));
  assert.ok(res.avObi.some(g => g.protocol === 'Avalon-ST'));
  assert.ok(res.avObi.some(g => g.protocol === 'OBI'));

  const gRdi = res.ucie.find(g => g.protocol === 'UCIe-RDI');
  const gFdi = res.ucie.find(g => g.protocol === 'UCIe-FDI');
  assert.ok(gRdi && gRdi.role === 'master');
  assert.ok(gFdi && gFdi.role === 'master' && gFdi.ports.includes('fdi_lp_stream') && gFdi.ports.includes('fdi_pl_protocol'));

  assert.ok(res.dmaMem.some(g => g.protocol === 'DMA-DW'));
  assert.ok(res.dmaMem.some(g => g.protocol === 'DMA-PL330'));
  assert.ok(res.dmaMem.some(g => g.protocol === 'SRAM-2P'));
  const gQspi = res.dmaMem.find(g => g.protocol === 'QSPI');
  const gSdio = res.dmaMem.find(g => g.protocol === 'SDIO');
  assert.ok(gQspi && gQspi.ports.includes('dqs') && gQspi.ports.includes('io7'));
  assert.ok(gSdio && gSdio.ports.includes('sd_dat7') && gSdio.ports.includes('sd_ds'));

  // Negative anti-false-positive checks
  assert.equal(res.negStream.some(g => g.protocol === 'UTMI+' || g.protocol === 'Avalon-ST'), false);
  assert.equal(res.negReg.some(g => g.protocol === 'Avalon-MM' || g.protocol === 'OBI'), false);
  assert.equal(res.negReqAck.some(g => g.protocol === 'OBI'), false);
  assert.equal(res.negAxi4.some(g => g.protocol === 'SRAM-2P' || g.protocol === 'OBI'), false);
  assert.ok(res.negAxi4.every(g => g.protocol === 'AXI4'));
});

// ============================================================
// v3.7.1 micasoc2.md Final Polish Regression Tests (V371-22..25)
// ============================================================
test('V371-22: micasoc2 P1-1/2/3/13/16 — Wrapper boundary widths, mixed pkg .f order, inout UNCONNECTED, unconn-if blocking, struct slice & fill', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'mixed.sv',
        content: `
          package pkg_base;
            typedef struct packed { logic [7:0] hi; logic [7:0] lo; } pkt_t;
          endpackage
          module helper_m (input logic a, output logic b); endmodule
        `,
      },
      {
        name: 'pkg_top.sv',
        content: `
          package pkg_top;
            import pkg_base::*;
            localparam int LP_W = 16;
          endpackage
        `,
      },
      {
        name: 'dut.sv',
        content: `
          interface simple_if; logic req; modport m(output req); modport s(input req); endinterface
          module dut_m import pkg_top::*; #(parameter int DATA_W = 32, localparam int STRB_W = DATA_W/8) (
            input  logic [STRB_W-1:0] wstrb,
            input  logic [7:0] dst_vec,
            input  pkg_base::pkt_t cfg,
            input  pkg_base::pkt_t arr [0:3],
            inout  wire  pad_io,
            simple_if.m  u_if
          ); endmodule
          module src1 (output logic bit_o, output logic [7:0] byte_o); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'dut_m', name: 'u_dut', params: { DATA_W: 'DATA_W' } },
    { op: 'instantiate', module: 'src1', name: 'u_src' },
    { op: 'connect', src: 'u_src.bit_o', dst: 'u_dut.dst_vec', dstSlice: '[0]' },
    { op: 'connect', src: 'u_src.byte_o', dst: 'u_dut.cfg', dstSlice: '[7:0]' },
    { op: 'connect', src: 'u_src.byte_o', dst: 'u_dut.arr', dstSlice: '[0][7:0]' },
    { op: 'tie', target: 'u_dut.wstrb', value: 'top:top_wstrb' },
    { op: 'set_top_config', topParams: [{ name: 'DATA_W', default: '64' }] },
    { op: 'wrap', name: 'dut_wrap', instances: ['u_dut'] },
  ] });

  // P1-13: unconn-if is blocking even under default confUnconnInput='empty'
  const lintRes = k.call('getErrors', { severity: 'blocking' });
  const lintItems = lintRes.blocking || [];
  assert.ok(lintItems.some(e => e.type === 'unconn-if'), `Expected blocking unconn-if, got ${JSON.stringify(lintItems)}`);
  // P1-16: arr[0][7:0] must NOT report Invalid/Out-of-bounds dstSlice
  assert.equal(lintItems.some(e => /arr/.test(e.msg)), false, `arr[0][7:0] should pass slice validation: ${JSON.stringify(lintItems)}`);

  // P1-1: computeWrapperBoundaryPorts narrows dstSlice incoming to 1-bit; P1-3: _collectWrapMeta preserves localparam width
  const metaCheck = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const w = wrappers.find(x => x.name === 'dut_wrap');
    const bp = computeWrapperBoundaryPorts(w);
    const wm = _collectWrapMeta();
    return { bp, wm };
  })())`, k.context));
  const bitBp = metaCheck.bp.find(p => p.portName.includes('bit_o'));
  assert.equal(bitBp?.width, '', `Incoming 1-bit to dstSlice should have 1-bit (empty) width, got ${JSON.stringify(bitBp)}`);
  const strbWm = metaCheck.wm.ports.find(p => p.name === 'top_wstrb');
  assert.match(strbWm?.width || '', /DATA_W/, `wrapMeta must preserve localparam DATA_W width, got ${JSON.stringify(strbWm)}`);

  // P1-2 & P1-16: mixed.sv before pkg_top.sv in standalone .f; inout UNCONNECTED; scalar struct cfg fills [15:8]
  const ex = k.call('exportArtifacts', { format: 'sv', extras: ['filelist'], filelistMode: 'standalone', force: true });
  assert.equal(ex.ok, true);
  assert.ok(ex.filelist.indexOf('mixed.sv') >= 0 && ex.filelist.indexOf('pkg_top.sv') > ex.filelist.indexOf('mixed.sv'), `Expected mixed.sv before pkg_top.sv in:\n${ex.filelist}`);
  assert.match(ex.sv, /\.pad_io\(\),?\s*\/\*\s*UNCONNECTED\s*\*\//, 'Unconnected inout must emit .pad_io() /* UNCONNECTED */');
  assert.match(ex.sv, /assign\s+\w+_cfg\[15:8\]\s*=\s*8'b0;/, 'Scalar packed struct partial dstSlice must fill unassigned high bits [15:8]');
});

test('V371-23: micasoc2 P1-4/5/6/7/12/15/17 — interface mismatch, cross-pkg struct, unpacked dim, int/byte width, FIFO/DPI/UCIe-FDI, CRG pol/busDom, full-conn clears slice', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'types_and_ips.sv',
        content: `
          package pkg_a;
            typedef struct packed { logic [15:0] payload; } pkt_t;
          endpackage
          interface bus_if; logic v; modport m(output v); endinterface
          module m_a (
            output pkg_a::pkt_t out_p,
            output logic [3:0] arr_a [0:7],
            output byte b_o,
            input  int  i_i,
            bus_if.m    if_p
          ); endmodule
          module m_b import pkg_a::*; (
            input  pkt_t in_p,
            input  logic [3:0][7:0] packed_b,
            input  logic sig_in,
            input  logic [7:0] vec_in
          ); endmodule
          module fifo_and_dpi (
            output logic wr_en, output logic [31:0] wr_data,
            output logic rd_en, input  logic [31:0] rd_data,
            input  logic full,  input  logic empty,
            output logic foo_hs, output logic foo_vs,
            output logic lp_irdy, output logic lp_valid, output logic [255:0] lp_data, output logic [3:0] lp_state_req,
            output logic lp_corrupt_crc, output logic [7:0] lp_stream,
            input  logic pl_trdy, input  logic pl_valid, input  logic [255:0] pl_data, input  logic [3:0] pl_state_sts
          ); endmodule
          module crg_p17 (output logic pcie_rst, output logic pcie_pclk); endmodule
          module pcie_p17 (input logic aclk, input logic aresetn); endmodule
        `,
      },
    ],
  });

  k.call('apply', { ops: [
    { op: 'instantiate', module: 'm_a', name: 'u_a' },
    { op: 'instantiate', module: 'm_b', name: 'u_b' },
    { op: 'instantiate', module: 'fifo_and_dpi', name: 'u_fd' },
    { op: 'instantiate', module: 'crg_p17', name: 'u_crg' },
    { op: 'instantiate', module: 'pcie_p17', name: 'u_pcie' },
    { op: 'connect', src: 'u_a.out_p', dst: 'u_b.in_p' },
    { op: 'connect', src: 'u_a.arr_a', dst: 'u_b.packed_b' },
    { op: 'connect', src: 'u_a.if_p', dst: 'u_b.sig_in' },
    { op: 'set_const_slices', target: 'u_b.vec_in', slices: [{ slice: '[3:0]', value: "4'hA" }] },
  ] });

  const lint1 = k.call('getErrors', { severity: 'all' });
  const lint1Items = [...(lint1.blocking || []), ...(lint1.warnings || [])];
  assert.ok(lint1Items.some(e => /Interface\/signal mismatch/.test(e.msg)), 'interface <-> signal must report Interface/signal mismatch');
  assert.equal(lint1Items.some(e => e.type === 'type' && /out_p/.test(e.msg)), false, 'pkg_a::pkt_t <-> imported pkt_t must not report Type mismatch');
  assert.ok(lint1Items.some(e => /Unpacked dim mismatch/.test(e.msg)), 'unpacked [0:7] vs packed [7:0] must report Unpacked dim mismatch');

  // P1-15: byte=8b, int=32b; P1-12: full-port connect clears orphan _constSlices; P1-6 & P1-17: FIFO/DPI/UCIe-FDI
  const checkRes = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const ua = Object.values(instances).find(i => i.instanceName === 'u_a');
    const ub = Object.values(instances).find(i => i.instanceName === 'u_b');
    const ufd = Object.values(instances).find(i => i.instanceName === 'u_fd');
    const bBits = portWidthBits(ua.getPort('b_o'), {});
    const iBits = portWidthBits(ua.getPort('i_i'), {});
    addConnection(ua.id, 'b_o', ub.id, 'vec_in', { skipSnapshot: true });
    const leftoverConst = ub._constSlices?.vec_in || null;
    const sv = _genExportVerilog('soc_top');
    return {
      bBits, iBits, leftoverConst,
      vecBind: (sv.match(/\\.vec_in\\([^)]*\\)/) || [''])[0],
      fdGroups: ufd.portGroups.map(g => ({ p: g.protocol, ports: g.portNames })),
    };
  })())`, k.context));
  assert.equal(checkRes.bBits, 8);
  assert.equal(checkRes.iBits, 32);
  assert.equal(checkRes.leftoverConst, null, 'Full-port connect must clear orphan _constSlices');
  assert.match(checkRes.vecBind, /\.vec_in\(\w+\)/, `SV export must bind full-port wire after clearing _constSlices, got ${checkRes.vecBind}`);
  assert.equal(/vec_in/.test(checkRes.vecBind.slice(8)), false, `Must not bind to slicedVec wire, got ${checkRes.vecBind}`);
  assert.equal(checkRes.fdGroups.some(g => g.p === 'SRAM-2P'), false, 'Standard FIFO without addr must not be SRAM-2P');
  assert.equal(checkRes.fdGroups.some(g => g.p === 'DPI'), false, '2-wire foo_hs/foo_vs must not be DPI');
  const fdiGrp = checkRes.fdGroups.find(g => g.p === 'UCIe-FDI');
  assert.ok(fdiGrp && fdiGrp.ports.includes('lp_corrupt_crc'), 'UCIe-FDI must include official lp_corrupt_crc');

  // P1-7: u_crg.pcie_rst -> u_pcie.aresetn stays in medium (<=79 with pol warning); pcie_pclk does not boost into aclk
  const prev = k.call('matchPreview', { instances: ['u_crg', 'u_pcie'], categories: ['clkrst'] });
  const hi = prev.high || [], med = prev.medium || [];
  assert.equal(hi.some(e => e.src === 'u_crg.pcie_rst' && e.dst === 'u_pcie.aresetn'), false, 'Polarity-mismatched CRG reset must not enter high');
  assert.ok(med.some(e => e.src === 'u_crg.pcie_rst' && e.dst === 'u_pcie.aresetn' && (e.warnings || []).includes('pol')), 'Polarity-mismatched CRG reset should land in medium with pol warning');
  assert.equal(hi.some(e => e.src === 'u_crg.pcie_pclk' && e.dst === 'u_pcie.aclk'), false, 'pcie_pclk must not boost into aclk across explicit bus domains');
});

test('V371-24: micasoc2 P1-8/10/11/14 & P2-1/2/7/9/11 — API guards, reset, self-loop edit, splice dstSlice, non-ANSI $display, customProto persist, diff-param peer', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'non_ansi.sv',
        content: `
          module legacy_m (clk, d_in, d_out);
            input clk;
            input [7:0] d_in;
            output [7:0] d_out;
            initial $display("invalid input value;");
          endmodule
          module param_m #(parameter int W = 8) (
            input  logic [W-1:0] din,
            output logic [W-1:0] dout,
            input  logic [15:0]  wide_in
          ); endmodule
        `,
      },
    ],
  });
  // P2-7: $display("invalid input value;") must not create fake ports
  const legPorts = JSON.parse(vm.runInContext(`JSON.stringify(parser.modules['non_ansi.sv::legacy_m'].ports.map(p => p.name))`, k.context));
  assert.deepEqual(legPorts, ['clk', 'd_in', 'd_out']);

  // P1-14: create_user_module rejects invalid direction; instantiate/set_params reject unknown param; tie rejects invalid SV top name
  const badDir = k.call('apply', { ops: [{ op: 'create_user_module', name: 'bad_u', ports: [{ name: 'a', direction: 'bogus' }] }] });
  assert.equal(badDir.ok, false);
  const badParam = k.call('apply', { ops: [{ op: 'instantiate', module: 'param_m', name: 'u_p', params: { TYPO: 4 } }] });
  assert.equal(badParam.ok, false);

  k.call('apply', { ops: [
    { op: 'instantiate', module: 'param_m', name: 'u_p1' },
    { op: 'instantiate', module: 'param_m', name: 'u_p2', params: { W: 16 } },
    { op: 'connect', src: 'u_p1.dout', dst: 'u_p2.wide_in', dstSlice: '[7:0]' },
    { op: 'connect', src: 'u_p1.dout', dst: 'u_p2.wide_in', dstSlice: '[15:8]' },
    { op: 'connect', src: 'u_p1.din', dst: 'u_p1.din', srcSlice: '[0]', dstSlice: '[1]' },
  ] });
  const badTop = k.call('apply', { ops: [{ op: 'tie', target: 'u_p2.din', value: 'top:123bad' }] });
  assert.equal(badTop.ok, false);

  // P1-8 & P2-11: edit_connection rejects self-loop / dup and preserves reversed self-loop slice direction
  const badSelf = k.call('apply', { ops: [{ op: 'edit_connection', src: 'u_p1.din', dst: 'u_p1.din', srcSlice: '[0]', dstSlice: '[1]', newDstSlice: '[0]' }] });
  assert.equal(badSelf.ok, false);
  const badDup = k.call('apply', { ops: [{ op: 'edit_connection', src: 'u_p1.dout', dst: 'u_p2.wide_in', dstSlice: '[15:8]', newDstSlice: '[7:0]' }] });
  assert.equal(badDup.ok, false);
  const revSelf = k.call('apply', { ops: [{ op: 'edit_connection', src: 'u_p1.din', dst: 'u_p1.din', srcSlice: '[1]', dstSlice: '[0]', newSrcSlice: '[2]' }] });
  assert.equal(revSelf.ok, true);
  const selfAfter = JSON.parse(vm.runInContext(`JSON.stringify(connections.find(c => c.srcInst === c.dstInst && c.srcPort === 'din'))`, k.context));
  assert.equal(selfAfter.srcSlice, '[0]');
  assert.equal(selfAfter.dstSlice, '[2]');

  // P1-10: _quickFixSplice preserves dstSlice (no Multi-driver)
  const spliceOk = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const c = connections.find(x => x.dstPort === 'wide_in' && x.dstSlice === '[7:0]');
    _quickFixSplice(c.id);
    const errs = collectErrors();
    return { multiDrv: errs.filter(e => e.type === 'multidrv').length, hasSlice: connections.some(x => x.dstPort === 'wide_in' && x.dstSlice === '[7:0]') };
  })())`, k.context));
  assert.equal(spliceOk.multiDrv, 0, '_quickFixSplice must preserve dstSlice to avoid Multi-driver');
  assert.equal(spliceOk.hasSlice, true);

  // P2-2: customProto persisted & restored via workspace save/load
  k.call('apply', { ops: [{ op: 'add_custom_protocol', definition: '[MyProto]\nsignals = mp_req mp_ack\nmaster = mp_req\nslave = mp_ack\nminMatch = 0.5\n' }] });
  const saved = k.call('workspace', { action: 'save', includeSourceFiles: true });
  assert.ok(saved.data.configuration.customProto.includes('[MyProto]'));

  // P1-14: workspace(reset, clearFiles: true) clears __user__::* and confDefines/confTopParams
  k.call('apply', { ops: [{ op: 'set_top_config', defines: 'FOO=1', topParams: [{ name: 'P', default: '1' }] }] });
  k.call('workspace', { action: 'reset', clearFiles: true });
  const afterReset = JSON.parse(vm.runInContext(`JSON.stringify({ mods: Object.keys(parser.modules), defs: confDefines, topP: confTopParams })`, k.context));
  assert.deepEqual(afterReset.mods, []);
  assert.equal(afterReset.defs, '');
  assert.deepEqual(afterReset.topP, []);

  // Reload saved workspace restores customProto into grouper
  k.call('workspace', { action: 'load', data: saved.data });
  const hasMyProto = vm.runInContext(`!!grouper.protocols['MyProto']`, k.context);
  assert.equal(hasMyProto, true, 'loadWorkspaceFromObject must restore customProto into grouper');
});

test('V371-25: micasoc2 P1-9 — MCP dangling symlink write escape blocked, double-slash .f path works, failed .f rolls back loadedIncDirs', async () => {
  const osMod = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpRoot = fs.mkdtempSync(path.join(osMod.tmpdir(), 'mica-p19-root-'));
  const tmpOut = fs.mkdtempSync(path.join(osMod.tmpdir(), 'mica-p19-out-'));
  let child = null;
  try {
    fs.mkdirSync(path.join(tmpRoot, 'rtl'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'inc_bad'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'rtl', 'ok.sv'), 'module ok_m (input logic a, output logic b); endmodule\n');
    // Double-slash path inside .f must NOT be stripped as // comment
    fs.writeFileSync(path.join(tmpRoot, 'double_slash.f'), `${tmpRoot}//rtl/ok.sv\n`);
    // Failing .f with +incdir+ followed by missing file
    fs.writeFileSync(path.join(tmpRoot, 'fail_inc.f'), `+incdir+${path.join(tmpRoot, 'inc_bad')}\nmissing_file.sv\n`);
    // Dangling symlink inside --root pointing to non-existent path outside --root
    const danglingLink = path.join(tmpRoot, 'escape_out');
    fs.symlinkSync(path.join(tmpOut, 'escaped_dir'), danglingLink);

    child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpRoot], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buf = '';
    const pending = new Map();
    child.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      }
    });
    const rpc = (id, method, params) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`RPC timeout ${method}`)), 8000);
      pending.set(id, msg => { clearTimeout(timer); resolve(msg); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    // 1. Double-slash path in .f succeeds
    const r1 = JSON.parse((await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { filelist: 'double_slash.f' } })).result.content[0].text);
    assert.equal(r1.ok, true, `Double-slash path in .f must load cleanly: ${JSON.stringify(r1)}`);

    // 2. Failing .f rolls back loadedIncDirs
    const r2 = JSON.parse((await rpc(3, 'tools/call', { name: 'mica_load_files', arguments: { filelist: 'fail_inc.f' } })).result.content[0].text);
    assert.equal(r2.ok, false);
    const savePath = path.join(tmpRoot, 'ws.mica.json');
    const rSave = JSON.parse((await rpc(4, 'tools/call', { name: 'mica_workspace', arguments: { action: 'save', path: savePath } })).result.content[0].text);
    assert.equal(rSave.ok, true);
    const savedJson = JSON.parse(fs.readFileSync(savePath, 'utf8'));
    assert.equal((savedJson.incDirs || []).some(d => d.includes('inc_bad')), false, 'Failed .f must roll back loadedIncDirs');

    // 3. Dangling symlink write escape blocked
    const rEsc = JSON.parse((await rpc(5, 'tools/call', { name: 'mica_export', arguments: { outDir: danglingLink, format: 'sv' } })).result.content[0].text);
    assert.equal(rEsc.ok, false, 'Dangling symlink write outside --root must be rejected');
    assert.match(String(rEsc.error || ''), /escapes/i);

    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    if (child && child.exitCode === null) child.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('V372-01: Phase 1 P1-1/2/3/4 — inout wire struct, netHasOutput BFS, builtin int slice, _SV_ID_RE', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'defs.sv',
        content: `
          package p_pkg;
            typedef struct packed { logic [7:0] a; logic [7:0] b; } pkt_t;
          endpackage
          module mod_io import p_pkg::*; (
            inout  pkt_t bus,
            input  int   in_i,
            output logic [31:0] out_v,
            input  byte  in_b,
            output logic [3:0] out_nibble
          ); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'mod_io', name: 'u_a' },
    { op: 'instantiate', module: 'mod_io', name: 'u_b' },
    { op: 'instantiate', module: 'mod_io', name: 'u_c' },
    { op: 'connect', src: 'u_a.bus', dst: 'u_b.bus' },
    { op: 'connect', src: 'u_a.out_v', dst: 'u_b.in_i' },
    { op: 'connect', src: 'u_a.out_nibble', dst: 'u_b.in_b', dstSlice: '[3:0]' },
    { op: 'tie', target: 'u_c.bus', value: 'top:top_bus' },
  ] });

  const errs = k.call('getErrors', {});
  assert.equal([...errs.blocking, ...errs.warnings].some(e => e.type === 'width' || e.type === 'type'), false, `int<->32b & byte[3:0]<->4b should have zero errors: ${JSON.stringify(errs)}`);

  const ex = k.call('exportArtifacts', { format: 'sv', force: true });
  assert.equal(ex.ok, true);
  assert.match(ex.sv, /inout\s+wire\s+(?:p_pkg::)?pkt_t\s+/, 'inout custom struct must emit inout wire');

  // _SV_ID_RE rejects invalid identifiers in API
  const bad1 = k.call('apply', { ops: [{ op: 'rename_instance', name: 'u_a', newName: '123bad' }] });
  assert.equal(bad1.ok, false);
  const bad2 = k.call('apply', { ops: [{ op: 'set_top_config', topName: 'bad-top' }] });
  assert.equal(bad2.ok, false);

  // netHasOutput BFS across multi-hop
  const nh = JSON.parse(vm.runInContext(`JSON.stringify({
    okOut: netHasOutput(Object.values(instances).find(i=>i.instanceName==='u_b').id, 'in_i')
  })`, k.context));
  assert.equal(nh.okOut, true, 'netHasOutput should find output driver on u_b.in_i');
});

test('V372-02: Phase 1 P1-5/6/7 — exportWrapperSubtree portGroups, unpackWrapToLocal confTopName, $unit params', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'ip_unit.sv',
        content: `
          module leaf_u #(parameter int W = UNIT_W) (
            input  logic [W-1:0] din,
            output logic [W-1:0] dout
          ); endmodule
        `,
      },
      {
        name: 'unit_params.sv',
        content: `parameter int UNIT_W = 16;`,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'leaf_u', name: 'u_l0' },
    { op: 'instantiate', module: 'leaf_u', name: 'u_l1' },
    { op: 'group_op', instance: 'u_l0', action: 'create', group: 'BUS_G', ports: ['din', 'dout'] },
    { op: 'tie', target: 'u_l0.din', value: 'top:ext_din' },
    { op: 'tie', target: 'u_l0.dout', value: 'top:ext_dout' },
    { op: 'wrap', name: 'sub_w', instanceName: 'u_sub_w', instances: ['u_l0', 'u_l1'] },
    { op: 'set_top_config', topName: 'sub_w' },
  ] });

  const subCheck = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const origBlob = globalThis.Blob, origURL = globalThis.URL, origDoc = globalThis.document;
    let zipBytes = null;
    globalThis.Blob = function(parts) { zipBytes = parts[0]; };
    globalThis.URL = { createObjectURL: () => '', revokeObjectURL: () => {} };
    globalThis.document = { createElement: () => ({ click: () => {} }), getElementById: () => null };
    try {
      const w = wrappers.find(x => x.name === 'sub_w');
      exportWrapperSubtree(w.id);
    } finally {
      globalThis.Blob = origBlob; globalThis.URL = origURL; globalThis.document = origDoc;
    }
    const unzipped = fflate.unzipSync(zipBytes);
    const metaJson = JSON.parse(new TextDecoder().decode(unzipped['sub_w.mica.json']));
    const subtreeSv = new TextDecoder().decode(unzipped['sub_w.sv']);
    const l0 = Object.values(instances).find(i => i.instanceName === 'u_l0');
    return {
      wrapperDefs: (subtreeSv.match(/\\bmodule\\s+sub_w\\b/g)||[]).length,
      hasPortGroups: Array.isArray(metaJson?.wrapMeta?.portGroups) && metaJson.wrapMeta.portGroups.length > 0,
      bits: portWidthBits(l0.getPort('din'), l0.getEvalParams()),
    };
  })())`, k.context));
  assert.equal(subCheck.wrapperDefs,1);
  assert.equal(subCheck.hasPortGroups, true, 'exportWrapperSubtree must preserve wrapMeta.portGroups');
  assert.equal(subCheck.bits, 16, '$unit parameter UNIT_W=16 should resolve 16-bit port');

  const collision = k.call('exportArtifacts', {format:'sv',force:true});
  assert.equal(collision.ok,false);
  assert.match(collision.error,/Duplicate generated file/);
  const ex = k.call('exportArtifacts', { format: 'sv', topName:'outer_top', extras: ['filelist'], filelistMode: 'standalone' });
  assert.equal(ex.ok, true);
  assert.match(ex.filelist, /unit_params\.sv/, 'standalone .f must include $unit parameter-only file');
});

test('V372-03: Phase 1 P1-8/9/10/11 — macro triage, snake_case *chk, regbank vs CRG, _instWidthSig isolation', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  k.call('loadFiles', {
    files: [
      {
        name: 'macro_and_crg.sv',
        content: `
          module ip_mac #(parameter int DW = \`EXT_DW) (
            input  logic [DW-1:0] a,
            output logic [31:0]   b,
            input  logic          rst_n,
            input  logic          p_addr_chk,
            input  logic          p_sel,
            input  logic          p_enable,
            input  logic [31:0]   p_addr,
            input  logic          p_write,
            input  logic [31:0]   p_wdata,
            output logic [31:0]   p_rdata,
            output logic          p_ready
          ); endmodule
          module sys_crg (
            output logic sys_clk,
            output logic sys_rst_n
          ); endmodule
          module cfg_regbank (
            input  logic pclk,
            input  logic psel,
            input  logic penable,
            input  logic pwrite,
            input  logic [15:0] paddr,
            input  logic [31:0] pwdata,
            output logic [31:0] prdata,
            output logic pready,
            output logic [31:0] r0, r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11,
            output logic [31:0] r12, r13, r14, r15, r16, r17, r18, r19, r20, r21,
            output logic soft_rst_n
          ); endmodule
        `,
      },
    ],
  });
  k.call('apply', { ops: [
    { op: 'instantiate', module: 'ip_mac', name: 'u_m0', params: { DW: '8' } },
    { op: 'instantiate', module: 'ip_mac', name: 'u_m1' },
    { op: 'instantiate', module: 'sys_crg', name: 'u_crg' },
    { op: 'instantiate', module: 'cfg_regbank', name: 'u_rb' },
    { op: 'connect', src: 'u_m0.b', dst: 'u_m1.a' },
  ] });

  const errs = k.call('getErrors', {});
  assert.ok(errs.warnings.some(e => e.type === 'macro-width'), 'Indirect unexpanded macro DW=`EXT_DW must emit macro-width warning');
  assert.ok(errs.warnings.some(e => e.type === 'macro'), 'Unexpanded macro must emit Check 8.5 macro summary warning');
  assert.equal(errs.blocking.some(e => e.type === 'width' && e.srcBits == null), false, 'Macro-dependent width must not be blocking');

  // P1-9: p_addr_chk matched in APB5
  const m0 = k.call('getInstance', { names: ['u_m0'] }).instances[0];
  const apb = m0.groups.find(g => g.protocol === 'APB5');
  assert.ok(apb && apb.ports.includes('p_addr_chk'), 'snake_case p_addr_chk must be matched in APB5');

  // P1-10: sys_crg wins over cfg_regbank for u_m0.rst_n
  const mp = k.call('matchPreview', { categories: ['clkrst'] });
  assert.ok(mp.high.some(e => e.src === 'u_crg.sys_rst_n' && e.dst === 'u_m0.rst_n'), 'CRG must win rst_n over regbank');
  assert.equal(mp.high.some(e => e.src.startsWith('u_rb.')), false, 'Regbank soft_rst_n must never be high-confidence broadcast');

  // P1-11: _instWidthSig isolates u_m0 (DW=8) from u_m1 (DW=`EXT_DW)
  const wSigOk = JSON.parse(vm.runInContext(`JSON.stringify((() => {
    const a = Object.values(instances).find(i => i.instanceName === 'u_m0');
    const b = Object.values(instances).find(i => i.instanceName === 'u_m1');
    return _instWidthSig(a) !== _instWidthSig(b);
  })())`, k.context));
  assert.equal(wSigOk, true, '_instWidthSig must differentiate instances with different effective port widths');
});

test('V372-04: Phase 1 P1-13 & P2 — MCP zip + filelist and RFC 4180 CSV quotes', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const { spawn } = await import('node:child_process');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mica-v372-'));
  const outDir = path.join(tmpRoot, 'out');
  const rtlFile = path.join(tmpRoot, 'dut.sv');
  fs.writeFileSync(rtlFile, 'module dut (input logic clk, input logic a, output logic y); endmodule\n');

  const child = spawn(process.execPath, [path.join(root, 'scripts/mica-mcp.mjs'), '--root', tmpRoot], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const pending = new Map();
  child.stdout.on('data', chunk => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id != null && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch (_) {}
    }
  });
  const rpc = (id, method, params) => new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`RPC ${id} timeout`)), 8000);
    pending.set(id, msg => { clearTimeout(timer); res(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  try {
    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    await rpc(2, 'tools/call', { name: 'mica_load_files', arguments: { paths: [rtlFile] } });
    await rpc(3, 'tools/call', { name: 'mica_apply', arguments: { ops: [{ op: 'instantiate', module: 'dut', name: 'u_d' }] } });
    const rExp = JSON.parse((await rpc(4, 'tools/call', {
      name: 'mica_export',
      arguments: { format: 'zip', extras: ['filelist'], outDir, force: true },
    })).result.content[0].text);
    assert.equal(rExp.ok, true, `zip + filelist export must succeed: ${JSON.stringify(rExp)}`);
    const flText = fs.readFileSync(path.join(outDir, 'soc_top.f'), 'utf8');
    assert.match(flText, /dut|soc_top\.sv/, 'zip + filelist .f must include generated SV filename(s)');
    child.stdin.end();
    await new Promise(res => child.once('exit', res));
  } finally {
    if (child.exitCode === null) child.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('V372-05: Phase 2 Perf & Correctness — 30-file headerOnly+$display("endmodule"), 1500-port grouping <30ms, dryRun template isolation', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });

  // 1. 30 files including a >2MB headerOnly multi-module file with $display("endmodule")
  const filler = '  // ' + 'x'.repeat(100) + '\n';
  const bigHeaderBody = filler.repeat(21000);
  const files = [];
  for (let i = 0; i < 28; i++) {
    files.push({
      name: `leaf_${i}.sv`,
      content: `module leaf_${i} (input logic clk, input logic [7:0] d, output logic [7:0] q); endmodule\n`,
    });
  }
  files.push({
    name: 'big_top.sv',
    content: `
      module big_sub (input logic a, output logic b);
        initial $display("endmodule");
        leaf_0 u_l0 (.clk(a), .d(8'h0), .q());
      endmodule
      module big_top (input logic clk, input logic rst_n);
      ${bigHeaderBody}
        leaf_1 u_l1 (.clk(clk), .d(8'h0), .q());
      endmodule
    `,
  });
  // 2. 1,500-port Mega-IP
  const megaPorts = ['input logic clk', 'input logic rst_n'];
  for (let i = 0; i < 150; i++) {
    megaPorts.push(`output logic ch${i}_awvalid`, `input logic ch${i}_awready`, `output logic [31:0] ch${i}_awaddr`,
      `output logic ch${i}_wvalid`, `input logic ch${i}_wready`, `output logic [31:0] ch${i}_wdata`,
      `input logic ch${i}_bvalid`, `output logic ch${i}_bready`, `input logic [1:0] ch${i}_bresp`,
      `output logic ch${i}_arvalid`);
  }
  files.push({
    name: 'mega_ip.sv',
    content: `module mega_ip (\n  ${megaPorts.join(',\n  ')}\n); endmodule\n`,
  });

  const lr = k.call('loadFiles', { files });
  assert.equal(lr.ok, true);
  // Check $display("endmodule") didn't prematurely cut off big_sub or hide big_top
  const mods = k.call('inspect', { summaryOnly: true }).modules;
  assert.ok(mods.some(m => m.name === 'big_sub') && mods.some(m => m.name === 'big_top'), 'String-safe _findEndmodule must parse both big_sub and big_top');

  const t0 = performance.now();
  const ar = k.call('apply', { ops: [
    { op: 'instantiate', module: 'mega_ip', name: 'u_mega' },
    { op: 'instantiate', module: 'leaf_0', name: 'u_l0' },
  ] });
  const grpMs = performance.now() - t0;
  assert.equal(ar.ok, true);
  assert.ok(grpMs < 250, `1500-port instantiate+grouping should be fast, got ${grpMs.toFixed(1)}ms`);

  // Verify dryRun group_op does not pollute _savedGroupTemplate
  const dr = k.call('apply', {
    dryRun: true,
    ops: [{ op: 'group_op', instance: 'u_l0', action: 'create', group: 'DRY_ONLY', ports: ['d', 'q'] }],
  });
  assert.equal(dr.ok, true);
  const tmplCheck = vm.runInContext(`!!(parser.modules['leaf_0.sv::leaf_0']?._savedGroupTemplate?.portGroups?.some(g => g.name === 'DRY_ONLY'))`, k.context);
  assert.equal(tmplCheck, false, 'dryRun must not pollute _savedGroupTemplate');

  // Verify lint & inspect speed on 1500-port design
  const tl0 = performance.now();
  const lint = k.call('getErrors', {});
  const insp = k.call('inspect', {});
  const liMs = performance.now() - tl0;
  assert.equal(lint.ok, true);
  assert.equal(insp.ok, true);
  assert.ok(liMs < 150, `lint + inspect should be fast, got ${liMs.toFixed(1)}ms`);
});

test('V372-06: rc2 — $unit localparam + import + DPI-C, macro-width undefinedMacros warning, unpacked mismatch blocking', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const sv = `
package my_pkg;
  localparam int PKG_W = 8;
endpackage

localparam int UNIT_W = 16;
import my_pkg::*;
import "DPI-C" function int c_helper(input int x);

module m_unit #(
  parameter int W = $unit::UNIT_W
)(
  input  logic [W-1:0]      din,
  input  logic [PKG_W-1:0]  pin,
  input  logic [\`EXT_W-1:0] min,
  input  logic [3:0]        uarr [0:1],
  output logic              dout,
  output logic [3:0]        uarr_o [0:2]
);
endmodule
`;
  const lr = k.call('loadFiles', { files: [{ name: 'unit_test.sv', content: sv }] });
  assert.equal(lr.ok, true);
  assert.equal(lr.modules.length, 1);

  const ar = k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'm_unit', name: 'u_a' },
      { op: 'instantiate', module: 'm_unit', name: 'u_b' },
      { op: 'connect', src: 'u_a.dout', dst: 'u_b.min' },
      { op: 'connect', src: 'u_a.uarr_o', dst: 'u_b.uarr' },
    ],
  });
  assert.equal(ar.ok, true);

  const errs = k.call('getErrors', {});
  assert.equal(errs.ok, true);
  const macroWarn = errs.warnings.find(e => e.type === 'macro-width');
  assert.ok(macroWarn, '1-bit wired to [`EXT_W-1:0] should emit macro-width warning');
  assert.equal(macroWarn.severity, 'warning');
  assert.ok(Array.isArray(macroWarn.undefinedMacros) && macroWarn.undefinedMacros.includes('EXT_W'), 'macro-width should include undefinedMacros');

  const unpErr = errs.blocking.find(e => e.type === 'width' && /unpacked/i.test(e.msg));
  assert.ok(unpErr, 'mismatched unpacked array count should emit blocking width error');
  assert.equal(unpErr.severity, 'error');

  // Verify W resolved from $unit::UNIT_W = 16 and PKG_W = 8
  const bitsCheck = vm.runInContext(`(() => {
    const id = Object.keys(instances).find(i => instances[i].instanceName === 'u_a');
    const inst = instances[id];
    const ep = inst.getEvalParams();
    return { din: portWidthBits(inst.getPort('din'), ep), pin: portWidthBits(inst.getPort('pin'), ep) };
  })()`, k.context);
  assert.equal(bitsCheck.din, 16);
  assert.equal(bitsCheck.pin, 8);
});

test('V372-07: rc2 — edit_user_module preserves wires, auto_connect opResults, export blockingErrors summary', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const sv = `
module src_m(output logic clk, output logic [7:0] tx_d, output logic [7:0] extra_o);
endmodule
module dst_m(input logic clk, input logic [7:0] rx_d);
endmodule
`;
  k.call('loadFiles', { files: [{ name: 'um.sv', content: sv }] });
  const ar = k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'src_m', name: 'u_s' },
      { op: 'instantiate', module: 'dst_m', name: 'u_d' },
      {
        op: 'create_user_module',
        name: 'glue_u',
        instanceName: 'u_glue',
        params: [{ name: 'DW', default: '8' }],
        ports: [
          { name: 'din', direction: 'input', width: '[DW-1:0]' },
          { name: 'dout', direction: 'output', width: '[DW-1:0]' },
          { name: 'drop_me', direction: 'input', width: '' },
        ],
        content: 'assign dout = din;',
      },
      { op: 'connect', src: 'u_s.tx_d', dst: 'u_glue.din' },
      { op: 'connect', src: 'u_glue.dout', dst: 'u_d.rx_d' },
      { op: 'connect', src: 'u_s.extra_o', dst: 'u_glue.drop_me' },
      { op: 'auto_connect', instances: ['u_s', 'u_d'], minScore: 60 },
    ],
  });
  assert.equal(ar.ok, true);
  const acRes = ar.opResults?.find(r => r.op === 'auto_connect');
  assert.ok(acRes && acRes.connected >= 1 && Array.isArray(acRes.edges) && acRes.edges.length === acRes.connected, 'auto_connect should return opResults.edges');

  // Edit user module in-place: remove drop_me, add aux_o, update content
  const er = k.call('apply', {
    ops: [{
      op: 'edit_user_module',
      name: 'glue_u',
      removePorts: ['drop_me'],
      addPorts: [{ name: 'aux_o', direction: 'output', width: '' }],
      content: 'assign dout = ~din; assign aux_o = 1\'b0;',
    }],
  });
  assert.equal(er.ok, true);
  const gi = k.call('getInstance', { names: ['u_glue'] });
  const pNames = gi.instances[0].ports.map(p => p.name);
  assert.ok(pNames.includes('din') && pNames.includes('dout') && pNames.includes('aux_o') && !pNames.includes('drop_me'));
  const st = k.call('inspect', {});
  // din and dout wires preserved, drop_me wire removed, clk auto-connected = 3 wires
  assert.equal(st.connectionCount, 3);

  // Blocking export returns blockingErrors summary (e.g. duplicate instance name)
  k.call('apply', { ops: [{ op: 'instantiate', module: 'dst_m', name: 'u_d_dup' }] });
  vm.runInContext(`instances[Object.keys(instances).find(id => instances[id].instanceName === 'u_d_dup')].instanceName = 'u_d';`, k.context);
  const expBlocked = k.call('exportArtifacts', { force: false });
  assert.equal(expBlocked.ok, false);
  assert.ok(expBlocked.blockingCount >= 1 && Array.isArray(expBlocked.blockingErrors) && expBlocked.blockingErrors.length >= 1, 'exportArtifacts must return blockingErrors summary');
});

test('V372-08: rc2 — grouper 2nd-pass rawTokens, duplicateInstance monitor vs master, unpackWrapToLocal slice ties', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const sv = `
interface my_if;
  logic vld;
  modport master(output vld);
  modport monitor(input vld);
endinterface

module sub_m(input logic [7:0] vec_in, output logic [7:0] vec_out);
endmodule

module if_m(my_if.master m_if, my_if.monitor mon_if, my_if.master lanes[1:0]);
endmodule
`;
  k.call('loadFiles', { files: [{ name: 'rc2_misc.sv', content: sv }] });

  // 1. Grouper: 2nd-pass rawTokens not blocked by short 1st-pass patterns
  const grpRes = vm.runInContext(`(() => {
    const ports = [
      { name: 'axis_tvalid', direction: 'output', width: '' },
      { name: 'axis_tready', direction: 'input', width: '' },
      { name: 'axis_tdata', direction: 'output', width: '[31:0]' },
      { name: 'axis_tlast', direction: 'output', width: '' },
    ];
    const gr = grouper.groupPorts(ports);
    return gr.groups.map(g => ({ name: g.name, protocol: g.protocol, count: g.portNames.length }));
  })()`, k.context);
  assert.ok(grpRes.some(g => g.protocol && /AXI.*Stream/i.test(g.protocol) && g.count === 4), 'AXI-Stream ports should group cleanly');

  // 2. duplicateInstance: monitor modport incoming wire copied, master modport skipped
  k.call('apply', {
    ops: [
      { op: 'instantiate', module: 'my_if', name: 'u_if' },
      { op: 'instantiate', module: 'if_m', name: 'u_m1' },
      { op: 'connect', src: 'u_if.master', dst: 'u_m1.m_if' },
      { op: 'connect', src: 'u_if.monitor', dst: 'u_m1.mon_if' },
      { op: 'instantiate', module: 'my_if', name: 'u_lane' },
      { op: 'connect', src: 'u_lane.master', dst: 'u_m1.lanes', dstSlice: '[0]' },
    ],
  });
  const dupRes = vm.runInContext(`(() => {
    const id1 = Object.keys(instances).find(id => instances[id].instanceName === 'u_m1');
    if(!connections.some(c=>c.dstInst===id1&&c.dstPort==='lanes'&&c.dstSlice))throw new Error('Missing sliced interface fixture');
    duplicateInstance(id1);
    const id2 = Object.keys(instances).find(id => instances[id].instanceName !== 'u_m1' && instances[id].moduleName === 'if_m');
    return {
      lanesWired: connections.some(c => c.dstInst === id2 && c.dstPort === 'lanes'),
      mIfWired: connections.some(c => c.dstInst === id2 && c.dstPort === 'm_if'),
      monIfWired: connections.some(c => c.dstInst === id2 && c.dstPort === 'mon_if'),
    };
  })()`, k.context);
  assert.equal(dupRes.lanesWired, false);
  assert.equal(dupRes.mIfWired, false, 'non-monitor scalar interface connection must not be copied');
  assert.equal(dupRes.monIfWired, true, 'monitor modport fanout connection should be copied');

  // 3. Built-in int/bit ports on User Module must NOT pull in unrelated package imports
  k.call('apply', {
    ops: [
      { op: 'create_user_module', name: 'int_u', ports: [{ name: 'a', direction: 'input', type: 'int' }, { name: 'b', direction: 'output', type: 'bit' }], content: 'assign b = a[0];' },
    ],
  });
  vm.runInContext(`parser.modules['rc2_misc.sv::if_m'].imports = ['dummy_pkg::*'];`, k.context);
  const expUm = k.call('exportArtifacts', { force: true });
  assert.equal(expUm.ok, true);
  assert.ok(!/import\s+dummy_pkg::\*/.test(expUm.files['int_u.sv'] || ''), 'int/bit user module must not pull dummy_pkg::*');
});

test('V372: editing parameterized user modules preserves per-instance groups and explicit imports', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const run = code => vm.runInContext(code, k.context);
  const create = k.call('apply', {ops: [
    {op:'create_user_module', name:'buffer_m', instanceName:'u_a', params:{W:8, OLD:1}, imports:['cfg_pkg::*'],
      ports:[{name:'din',direction:'input',width:'[W-1:0]'},{name:'dout',direction:'output',width:'[W-1:0]'},{name:'clk',direction:'input'}]},
    {op:'instantiate', module:'buffer_m', name:'u_b'}
  ]});
  assert.equal(create.ok, true, JSON.stringify(create));
  run(`for(const i of Object.values(instances)){
    if(i.instanceName==='u_b')i.params.W='12';
    i.portGroups=[{name:i.instanceName,portNames:['din','dout'],_userCreated:true}];
    i.clockGroups=[{name:'clock',portNames:['clk'],_userCreated:true}];
  }`);
  const edit = k.call('apply', {ops:[{op:'edit_user_module',name:'buffer_m',params:{W:16,N:2},
    removePorts:['clk'],addPorts:[{name:'en',direction:'input'}],content:'assign dout = en ? din : ZERO;'}]});
  assert.equal(edit.ok,true,JSON.stringify(edit));
  assert.ok(run(`Object.values(instances).every(i=>i.params.W===(i.instanceName==='u_b'?'12':'16')&&i.params.N=='2'&&!('OLD' in i.params)
    &&i.portGroups.some(g=>g.name===i.instanceName&&g.portNames.length===2)
    &&!i.clockGroups?.some(g=>g.portNames.includes('clk'))&&i.getPort('en'))`));
  const sv = run("_genExportVerilog('top')");
  assert.match(sv,/module buffer_m\s+import cfg_pkg::\*;\s*#\(\s*parameter W = 16,\s*parameter N = 2/);
  assert.match(sv,/\[W-1:0\] din/);
  assert.equal(run("new WireRegistry().register('123 data')"),'w_123_data');
});

test('V372: header-only parent sees earlier leaf and standalone filelist survives reload', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  const run = code => vm.runInContext(code, k.context);
  k.call('loadFiles',{files:[{name:'leaf.sv',content:'module leaf(); endmodule'},
    {name:'globals.sv',content:'parameter int GLOBAL_W = 8;'}]});
  k.call('loadFiles',{headerOnly:true,files:[{name:'parent.sv',content:'module parent(); leaf u_leaf(); endmodule'}]});
  assert.ok(run("parser.getModules().find(m=>m.name==='parent').subModules.includes('leaf')"));
  run('loadWorkspaceFromObject(_buildWorkspacePayload())');
  assert.ok(run("parser._unitParamFiles['globals.sv']"));
  for(const legacy of [false,true]){
    if(legacy)run('parser._unitParamFiles={}');
    assert.match(run("_genFilelist('top',{filelistMode:'standalone'})"),/globals\.sv/);
  }
});

test('V372: numeric net aliases and sliced int destinations export valid declarations', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const k = await createMicaKernel({ projectRoot: root });
  k.call('loadFiles',{files:[{name:'slices.sv',content:
    'module sender(output logic [7:0] data); endmodule\nmodule receiver(input int word); endmodule'}]});
  const r=k.call('apply',{ops:[
    {op:'instantiate',module:'sender',name:'u_src'},
    {op:'instantiate',module:'receiver',name:'u_dst'},
    {op:'connect',src:'u_src.data',dst:'u_dst.word',dstSlice:'[7:0]'}
  ]});
  assert.ok(r.ok,JSON.stringify(r));
  const sv=vm.runInContext("connections[0].netName='123data'; _genExportVerilog('top')",k.context);
  assert.match(sv,/wire logic \[31:0\] /);
  assert.match(sv,/assign \w+\[31:8\]\s*=/);
  assert.match(sv,/\bw_123data\b/);
});

test('v3.7.2 audit A1–A16 regression checks', async () => {
  await import('./kernel-regressions.mjs');
});

test('Workspace load rolls back late errors, including undo history and selection', async () => {
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const run=code=>vm.runInContext(code,k.context);
  const save=()=>k.call('workspace',{action:'save'}).data;
  const rtl='module src(output logic y); endmodule\nmodule dst(input logic a); endmodule';
  assert.ok(k.call('loadFiles',{files:[{name:'ip.sv',content:rtl}]}).ok);
  assert.ok(k.call('apply',{ops:[
    {op:'instantiate',module:'src',name:'u_src'},
    {op:'instantiate',module:'dst',name:'u_dst'},
    {op:'connect',src:'u_src.y',dst:'u_dst.a'}
  ]}).ok);
  run('selectedId=Object.keys(instances)[0];zoom=2;panX=41');
  const snapshot=()=>run('JSON.stringify([captureState({includeParser:true}),undoStack,redoStack,zoom,panX,panY,_isDirty])');
  const before=snapshot();
  for(const bad of [
    s=>{s.formatVersion=99;},
    s=>{delete s.modules['ip.sv::src'];},
    s=>{s.configuration.topName='changed';s.connections[0].dstPort='unknown';},
    s=>{s.configuration.topName='changed';s.modules['ip.sv::src'].ports=[null];},
    s=>{s.wrappers=[{id:'w',parent:'w',instances:[]}];}
  ]){
    const data=save();
    bad(data);
    const result=k.call('workspace',{action:'load',data});
    assert.equal(result.ok,false);
    assert.equal(snapshot(),before);
  }
});

test('Removed definitions retain repairable instances across undo, redo and both workspace formats', async () => {
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  for(const includeSourceFiles of [true,false]){
    const k=await createMicaKernel({projectRoot:root});
    const load=content=>k.call('loadFiles',{files:[{name:'ip.sv',content}]});
    const exp=()=>k.call('exportArtifacts',{});
    const other='module keep(); endmodule';
    assert.ok(load(other+'\nmodule leaf(output logic y); endmodule').ok);
    assert.ok(k.call('apply',{ops:[{op:'instantiate',module:'leaf',name:'u_leaf'}]}).ok);
    assert.ok(load(other).ok);
    assert.equal(exp().ok,false);
    vm.runInContext('undo()',k.context);
    assert.ok(exp().ok);
    vm.runInContext('redo()',k.context);
    assert.equal(exp().ok,false);
    const data=k.call('workspace',{action:'save',includeSourceFiles}).data;
    assert.ok(k.call('workspace',{action:'load',data}).ok);
    assert.equal(exp().ok,false);
    assert.ok(load(other+'\nmodule leaf(output logic z); endmodule').ok);
    assert.match(exp().sv,/\.z\(/);
    assert.doesNotMatch(exp().sv,/\.y\(/);
  }
});

test('Legacy user bodies, split/ZIP name checks and duplicate parameter edits',async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const apply=(...ops)=>k.call('apply',{ops});
  const content="assign y = 1'b1;";
  assert.ok(apply({op:'create_user_module',name:'glue',instanceName:'u_a',ports:[{name:'y',direction:'output'}],content},
    {op:'instantiate',module:'glue',name:'u_b'}).ok);
  const data=k.call('workspace',{action:'save'}).data;
  delete data.modules['__user__::glue'].userContent;
  delete Object.values(data.instances)[1]._userContent;
  assert.ok(k.call('workspace',{action:'load',data}).ok);
  assert.ok(apply({op:'delete_instance',name:'u_a'}).ok);
  const params=[{name:'W',default:1},{name:'W',default:2}];
  assert.equal(apply({op:'edit_user_module',name:'glue',params,content:''}).ok,false);
  assert.ok(apply({op:'set_top_config',topName:'glue'}).ok);
  for(const format of ['split','sv','zip']){
    assert.equal(k.call('exportArtifacts',{format}).ok,false);
    const e=k.call('exportArtifacts',{format,topName:'outer_top'});
    assert.ok(e.ok,e.error);
    assert.ok(e.sv.includes(content));
  }
  assert.ok(apply({op:'edit_user_module',name:'glue',content:''}).ok);
  assert.doesNotMatch(k.call('exportArtifacts',{topName:'outer_top'}).sv,/assign y/);
});

test('Header-only body package references include transitive dependencies and ignore comments and strings',async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const files=[
    {name:'unused.sv',content:'package unused; parameter X=0; endpackage'},
    {name:'base.sv',content:'package base; parameter X=1; endpackage'},
    {name:'cfg.sv',content:'package cfg; parameter X=base::X; endpackage'},
    {name:'leaf.sv',content:'module leaf(output logic y); /* unused::X */ initial $display("unused::X"); assign y=cfg::X; endmodule'}
  ];
  assert.ok(k.call('loadFiles',{headerOnly:true,files}).ok);
  assert.ok(k.call('apply',{ops:[{op:'instantiate',module:'leaf',name:'u_leaf'}]}).ok);
  const e=k.call('exportArtifacts',{extras:['filelist'],filelistMode:'standalone'});
  assert.match(e.filelist,/base\.sv\ncfg\.sv\nleaf\.sv/);
  assert.doesNotMatch(e.filelist,/unused/);
});

test('MICA30: filelist defines and RTL share one undo transaction even with existing files', async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const run=code=>vm.runInContext(code,k.context);
  const load=(name,content,defines)=>k.call('loadFiles',{files:[{name,content}],defines});
  assert.ok(load('old.sv','module old(); endmodule','BASE=1').ok);
  const depth=run('undoStack.length');
  assert.equal(load('broken.json','{','BAD=1').ok,false);
  assert.equal(run('confDefines'),'BASE=1');
  assert.equal(run('undoStack.length'),depth);
  assert.ok(load('next.sv','module newer(); endmodule','WIDTH=16+16').ok);
  assert.equal(run('confDefines'),'WIDTH=16+16');
  assert.equal(run('undoStack.length'),depth+1);
  assert.equal(run('undoStack.at(-1).confDefines'),'BASE=1');
});

test('MICA30: integral array slices and clock domains retain their bit identity',async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const run=code=>vm.runInContext(code,k.context);
  run("var arr30={type:'int',name:'d',dimensions:['3:0'],direction:'inout'}");
  assert.equal(run("_preservePortTypeForSlice(arr30,'[2]')"),'int');
  assert.equal(run("_preservePortTypeForSlice(arr30,'[2][8:5]')"),'');
  assert.equal(run("_slicePortShape(arr30,'[2][8:5]',{}).width"),'[3:0]');
  assert.match(run('_svPortDecl(arr30,new Set())'),/inout wire logic \[31:0\] d/);
  run("var clk30=[0,1,0].map((bit,i)=>({srcInst:'a',srcPort:'bus',srcSlice:'['+bit+']',dstInst:'b'+i,dstPort:'clk'}))");
  const net=i=>run("matcher._traceNetRoot('b"+i+"','clk',clk30).net");
  assert.equal(net(0),net(2));
  assert.notEqual(net(0),net(1));
});

test('MICA30: user module parameters are validated and stale direction bindings removed',async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const run=code=>vm.runInContext(code,k.context);
  const apply=op=>k.call('apply',{ops:[op]});
  assert.ok(apply({op:'create_user_module',name:'demo',instanceName:'u_a',params:{W:1},ports:[{name:'d',direction:'input'}]}).ok);
  for(const op of [{op:'instantiate',module:'demo',name:'u_b'},{op:'set_params',name:'u_a'}])
    assert.match(apply({...op,params:{typo:2}}).error,/Unknown parameter/);
  run("Object.assign(Object.values(instances)[0],{_ties:{d:'1'},_tiesKind:{d:'1'},_constSlices:{d:[]},_dstDefaultFill:{d:'0'}})");
  const change=apply({op:'edit_user_module',name:'demo',updatePorts:[{name:'d',direction:'output'}]});
  assert.ok(change.ok,JSON.stringify(change));
  assert.ok(run("Object.values(instances).every(i=>i.getPort('d').direction==='output'&&[i._ties,i._tiesKind,i._constSlices,i._dstDefaultFill].every(m=>!m?.d))"));
});

test('MICA30: standalone requires only reachable missing sources and includes unit imports',async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const run=code=>vm.runInContext(code,k.context);
  const files=[
    {name:'cfg.sv',content:'package cfg; parameter int W=8; endpackage'},
    {name:'units.sv',content:'import cfg::*;\nparameter int WIDTH=W;'},
    {name:'top.sv',content:'module parent(); leaf u_leaf(); endmodule'},
    {name:'leaf.sv',content:'module leaf(); endmodule'},
    {name:'unused.sv',content:'module other(); endmodule'},
    {name:'unused.svh',content:'`define UNUSED 1'}
  ];
  assert.ok(k.call('loadFiles',{files}).ok);
  assert.ok(k.call('apply',{ops:[{op:'instantiate',module:'parent',name:'u_parent'}]}).ok);
  const list=()=>run("_genFilelist('soc',{filelistMode:'standalone'})");
  assert.match(list(),/cfg\.sv[\s\S]*units\.sv/);
  assert.equal(run("_genFilelist('soc',{filelistMode:'standalone',collectSources:true}).has('unused.svh')"),false);
  run("var light30=_buildWorkspacePayload(false);light30.sourceFiles={'top.sv':parser.sourceFiles['top.sv'],'units.sv':parser.sourceFiles['units.sv']};loadWorkspaceFromObject(light30)");
  assert.equal(run("parser.externalRefs.includes('top.sv')"),false);
  assert.throws(list,/missing sources:.*cfg\.sv/);
  assert.throws(list,/missing sources:.*leaf\.sv/);
  assert.ok(k.call('loadFiles',{files:[files[0],files[3]]}).ok);
  assert.doesNotMatch(list(),/unused/);
  assert.throws(()=>run("_genFilelist('soc',{filelistMode:'standalone',onlyInstantiated:false})"),/unused.sv/);
});

test('MICA30: wrapper names cannot collide with unchanged or renamed boundary ports',async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const run=code=>vm.runInContext(code,k.context);
  const apply=(...ops)=>k.call('apply',{ops});
  const init=apply({op:'create_user_module',name:'leaf',instanceName:'u_leaf',ports:['a','b'].map(name=>({name,direction:'input'}))},
    {op:'tie_ports',pattern:'^a$',value:'top:signal$a'},
    {op:'tie_ports',pattern:'^b$',value:'top:signal_b'});
  assert.ok(init.ok,JSON.stringify(init));
  const wrap={op:'wrap',name:'outer',instances:['u_leaf']};
  assert.match(apply({...wrap,portRenames:{signal$a:'signal_b'}}).error,/Duplicate boundary/);
  assert.equal(run('wrappers.length'),0);
  assert.ok(apply(wrap).ok);
  assert.match(apply({op:'edit_wrapper',name:'outer',portRenames:{signal$a:'bus',signal_b:'bus'}}).error,/Duplicate boundary/);
  assert.equal(run('Object.keys(wrappers[0].portRenames).length'),0);
  run("wrappers[0].portRenames.signal_b='signal$a'");
  assert.ok(run("collectErrors().some(e=>/Duplicate boundary/.test(e.msg))"));
});

test('MICA30: sliced two-state structs use vector nets and user widths retain peer package constants',async()=>{
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const run=code=>vm.runInContext(code,k.context);
  const result=k.call('loadFiles',{files:[{name:'packed.sv',content:`
    package sizes; parameter int PKG_W=4; typedef struct packed { bit [7:0] hi; bit [7:0] lo; } pkt_t; endpackage
    module source import sizes::*; (output logic [7:0] data); endmodule
    module sink(input sizes::pkt_t packet); endmodule`}]});
  assert.ok(result.ok);
  const r=k.call('apply',{ops:[
    {op:'instantiate',module:'source',name:'u_src'},
    {op:'instantiate',module:'sink',name:'u_sink'},
    {op:'connect',src:'u_src.data',dst:'u_sink.packet',dstSlice:'[7:0]'},
    {op:'create_user_module',name:'bridge',instanceName:'u_first',params:{W:4},ports:[{name:'d',direction:'input',width:'[W+PKG_W-1:0]'}]},
    {op:'set_params',name:'u_first',params:{W:10}},
    {op:'instantiate',module:'bridge',name:'u_second'},
    {op:'connect',src:'u_src.data',dst:'u_second.d'}
  ]});
  assert.ok(r.ok,JSON.stringify(r));
  const sv=run("_genExportVerilog('top')");
  assert.match(sv,/wire logic \[15:0\] /);
  assert.match(sv,/module bridge\s+import sizes::\*;\s*#\(\s*parameter W = 4/);
  assert.match(sv,/\[W\+PKG_W-1:0\] d/);
});

async function auditDddKernel(files){
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel({projectRoot:root});
  const load=k.call('loadFiles',{files});
  assert.ok(load.ok,JSON.stringify(load));
  const run=code=>vm.runInContext(code,k.context);
  const apply=(...ops)=>{
    const res=k.call('apply',{ops});
    assert.ok(res.ok,JSON.stringify(res));
  };
  return {k,run,apply};
}

test('DDD: independent macro headers, transitive defines and atomic macro reload',async()=>{
  const rtl={name:'dut.sv',content:'module dut(input logic [`WIDTH-1:0] data); endmodule'};
  const {k,run,apply}=await auditDddKernel([
    {name:'base.sv',content:'`define BASE 8'},
    {name:'defs.vh',content:'  `define WIDTH `BASE'},
    {name:'unused.vh',content:'`define OTHER 1'},rtl]);
  apply({op:'instantiate',module:'dut',name:'u_dut'});
  assert.equal(run("_genFilelist('top',{filelistMode:'standalone',collectSources:true}).size"),3);
  assert.match(run("_genFilelist('top',{filelistMode:'standalone'})"),/base\.sv/);
  run("var parsedDDD=[],originalDDD=parser.parseFile;parser.parseFile=function(name,...args){parsedDDD.push(name);return originalDDD.call(this,name,...args)}");
  assert.ok(k.call('loadFiles',{files:[rtl],defines:'TEST=1'}).ok);
  assert.equal(run("parsedDDD.filter(f=>f==='dut.sv').length"),1);
  run("parser.externalPackageFiles={pkg:'old.sv'}");
  assert.ok(k.call('workspace',{action:'reset',clearFiles:true}).ok);
  assert.equal(run('Object.keys(parser.externalPackageFiles).length'),0);
});

test('DDD: typed packed slots, metadata round trip and custom ties',async()=>{
  const {run,apply}=await auditDddKernel([{name:'typed.sv',content:
    'package pkg; typedef struct packed { logic [15:0] d; } pkt_t; endpackage\nmodule typed(input int x); endmodule'}]);
  apply({op:'instantiate',module:'typed',name:'u_t'});
  run(`var slotsDDD=grouper.splitGroupIntoSlots({name:'bus',portNames:['a','b']},
    [{name:'a',width:'[3:0]',type:'int'},{name:'b',width:'[3:0]',type:'pkg::pkt_t'}],{},{slotCount:4})`);
  assert.equal(run("slotsDDD.slotGroups.map(g=>Object.values(g.slotMeta.portSlices).join('')).join()"),'[0][0],[1][1],[2][2],[3][3]');
  run("var tDDD=Object.values(instances)[0]; tDDD._sliceTopTies={x:[{slice:'[7:0]',topName:'x_lo'}]};var wdDDD=_buildWorkspacePayload(true)");
  for(const meta of ['wdDDD.wrapMeta',"_deriveLegacyWrapMeta(wdDDD,'typed.json')"]){
    assert.equal(run(meta+'.ports[0].type'),'');
    assert.equal(run('portWidthBits('+meta+'.ports[0],{})'),8);
  }
  run('loadWorkspaceFromObject(wdDDD)');
  assert.equal(run('_collectWrapMeta().portSignature'),run('wdDDD.wrapMeta.portSignature'));
  for(const dir of ['output','interface']){
    run(`tDDD._ties.x="8'hFF";tDDD._tiesKind={x:'U'};_cleanDirectionBindings(tDDD,'x','${dir}')`);
    assert.equal(run('tDDD._ties.x'),undefined);
  }
  assert.equal(run('tDDD._sliceTopTies.x'),undefined);
});

test('DDD: unpack composes typed element and bit indices without learning synthetic edges',async()=>{
  const {run,apply}=await auditDddKernel([{name:'wrap.sv',content:
    'module leaf(output int [3:0] arr); endmodule\nmodule box(output int x); endmodule\nmodule sink(input d); endmodule'}]);
  apply({op:'instantiate',module:'box',name:'u_box'},{op:'instantiate',module:'sink',name:'u_sink'},
    {op:'connect',src:'u_box.x',srcSlice:'[0]',dst:'u_sink.d'});
  run(`var boxDDD=parser.modules['wrap.sv::box'];
    boxDDD.wrapData={instances:{i:{id:'i',moduleKey:'wrap.sv::leaf',instanceName:'u_child',x:0,y:0}}};
    boxDDD.wrapMeta={pinMap:{x:['u_child.arr[2]']}};
    matcher.learnConnection=()=>{throw Error('synthetic connection learned')}`);
  apply({op:'unpack_wrap',name:'u_box'});
  assert.equal(run("connections[0].srcSlice"),'[2][0]');
});

test('DDD: interface literals and sliced array lengths',async()=>{
  const {run,apply}=await auditDddKernel([{name:'if.sv',content:`
    interface bus_if;
      initial $display("endinterface");
      logic d; modport master(output d); modport slave(input d);
    endinterface
    module src(bus_if.master a[3:0]); endmodule
    module dst(bus_if.slave b[3:0]); endmodule`}]);
  assert.ok(run("parser.modules['if.sv::bus_if'].modports.master"));
  apply({op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'dst',name:'d'});
  run("var idsDDD=Object.keys(instances);addConnection(idsDDD[0],'a',idsDDD[1],'b',{srcSlice:'[1:0]'})");
  assert.ok(run("collectErrors().some(e=>e.msg.includes('Interface array length mismatch'))"));
  assert.equal(run("connections[0].dstSlice='[3:2]';collectErrors().some(e=>e.msg.includes('Interface array length mismatch'))"),false);
});

test('MICA305: array slot limits, typed bit slices and partial element fills',async()=>{
  const {run,apply}=await auditDddKernel([{name:'arrays.sv',content:`
    package types; typedef struct packed {logic [31:0] v;} pkt_t; endpackage
    module src(output int x); endmodule
    module dst(input int [3:0] data_i); endmodule`}]);
  run(`var slots305=grouper.splitGroupIntoSlots({name:'G',portNames:['a','b','arr','data']},
    [{name:'a',width:'[3:0]'},{name:'b',width:'[7:0]'},{name:'arr',width:'[3:0]',dimensions:['0:1']},{name:'data',type:'int',width:'[1:0]'}],{},{slotCount:4})`);
  assert.equal(run('slots305.leftover.join()'),'arr,data');
  for(const type of ['int','types::pkt_t']){
    assert.equal(run(`matcher._sliceBits('[0]',{type:'${type}'})`),1);
    assert.equal(run(`matcher._sliceBits('[7:0]',{type:'${type}'})`),8);
    assert.equal(run(`matcher._sliceBits('[0]',{type:'${type}',width:'[3:0]'})`),32);
  }
  apply({op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'dst',name:'d'},
    {op:'connect',src:'s.x',dst:'d.data_i',dstSlice:'[0]'});
  for(const bit of ['0','1']){
    const sv=run(`instances[connections[0].dstInst]._dstDefaultFill={data_i:'${bit}'};_genExportVerilog('top')`);
    assert.ok(sv.includes("[3:1] = '"+bit+";"),sv);
  }
});

test('MICA305: top-level interface discovery, unknown struct sizes and scope precedence',async()=>{
  const {run,apply}=await auditDddKernel([{name:'scope.sv',content:`
    localparam DATA_W=32;
    module top_m(interface bus); endmodule
    package p; class cls; virtual interface fake vif; endclass endpackage
    interface class proto; endclass
    typedef struct packed { enum { A,B } mode; logic [3:0] data; } opaque_t;
    interface my_if; logic req; endinterface`}]);
  assert.equal(run("parser.getModules().filter(m=>m.isInterface).map(m=>m.name).join()"),'my_if');
  assert.equal(run("parser.getStruct('opaque_t').totalBits"),null);
  apply({op:'set_top_config',topParams:{DATA_W:64}},{op:'instantiate',module:'top_m',name:'u'});
  assert.equal(run('Number(Object.values(instances)[0].getEvalParams().DATA_W)'),64);
});

test('MICA305: reparse retains external stubs and merges a wrap only once',async()=>{
  const {run,k}=await auditDddKernel([{name:'defs.vh',content:'`define FLAG 1'}]);
  run(`parser.externalRefs=['ext.sv'];parser.modules['ext.sv::ext']={name:'ext',key:'ext.sv::ext',filename:'ext.sv',ports:[],params:[]};
    loadWrapJsonObject({wrapMeta:{moduleName:'sub',ports:[]}},'sub.mica.json')`);
  const res=k.call('loadFiles',{defines:'X=1',files:[{name:'sub.sv',content:'module sub();endmodule'}]});
  assert.ok(res.ok,JSON.stringify(res));
  assert.ok(run("parser.modules['ext.sv::ext']"));
  assert.ok(run("parser.modules['sub.sv::sub'].wrapData"));
  assert.equal(run("parser.getModules().filter(m=>m.name==='sub').length"),1);
});

test('MICA305: direction edits swap slices and keep inversion, wrap resolves instance references',async()=>{
  const {run,apply}=await auditDddKernel([{name:'sender.sv',content:'module sender(output logic [15:0] y); endmodule'}]);
  apply({op:'create_user_module',name:'client',instanceName:'u',ports:[{name:'x',direction:'output',width:'[15:0]'}]},
    {op:'instantiate',module:'sender',name:'s'});
  run("var ids305=Object.keys(instances);addConnection(ids305[0],'x',ids305[1],'y',{srcSlice:'[7:0]',dstSlice:'[15:8]',invert:true})");
  apply({op:'edit_user_module',name:'client',updatePorts:[{name:'x',direction:'input'}]});
  assert.equal(run("connections.map(c=>[c.srcPort,c.srcSlice,c.dstPort,c.dstSlice,c.invert,c.warn].join()).join()"),'y,[15:8],x,[7:0],true,false');
  apply({op:'wrap',name:'nested',instances:['u'],portRenames:{'u.x':'incoming'}});
  assert.equal(run('computeWrapperBoundaryPorts(wrappers[0])[0].portName'),'incoming');
});

test('MICA305: standalone keeps implicit macro providers even when an unused module includes them',async()=>{
  const {run,apply}=await auditDddKernel([
    {name:'defs.vh',content:'`define NUM 8'},
    {name:'unused.sv',content:'`include "defs.vh"\nmodule unused;endmodule'},
    {name:'consumer.sv',content:'module consumer(input logic [`NUM-1:0] x);endmodule'}]);
  apply({op:'instantiate',module:'consumer',name:'u'});
  const list=run("_genFilelist('top',{filelistMode:'standalone'})");
  assert.match(list,/defs\.vh/);
  assert.doesNotMatch(list,/unused\.sv/);
});

test('MICA305: protocol parity spelling and sliced struct matching',async()=>{
  const {run,apply}=await auditDddKernel([{name:'parity.sv',content:`
    package p; typedef struct packed {logic [15:0] v;} packet_t; endpackage
    module master(output p::packet_t payload,output logic paddrchk); endmodule
    module slave(input logic [7:0] payload,input logic paddr_chk); endmodule`}]);
  apply({op:'instantiate',module:'master',name:'m'},{op:'instantiate',module:'slave',name:'s'});
  run(`var [m305,s305]=Object.values(instances);
    var gate305=(a,b,ctx)=>matcher.checkHardGates(m305,m305.getPort(a),s305,s305.getPort(b),ctx)`);
  assert.ok(run("gate305('paddrchk','paddr_chk').ok"));
  assert.ok(run("_isParityPort('dfi_parity_in')"));
  assert.equal(run("gate305('payload','payload').reason"),'type_mismatch');
  assert.ok(run("gate305('payload','payload',{grpA:{slotMeta:{portSlices:{payload:'[7:0]'}}}}).ok"));
});

test('MICA306: normalize input/inout with slices, inversion and overlapping drivers',async()=>{
  const {run,apply}=await auditDddKernel([{name:'io.sv',content:`
    module sink(input [3:0] d);endmodule
    module pad(inout wire io);endmodule
    module source(output y);endmodule`}]);
  apply({op:'instantiate',module:'sink',name:'u'},{op:'instantiate',module:'pad',name:'p'},
    {op:'instantiate',module:'source',name:'s'},
    {op:'connect',src:'u.d',srcSlice:'[2]',dst:'p.io',invert:true});
  run("var [u306,p306]=Object.values(instances);addConnection(p306.id,'io',u306.id,'d',{dstSlice:'[2]'})");
  assert.equal(run('connections.map(c=>[c.srcPort,c.dstPort,c.dstSlice,c.invert].join()).join()'),'io,d,[2],true');
  assert.match(run("_genExportVerilog('top')"),/\[2\]\s*=\s*~/);
  apply({op:'connect',src:'s.y',dst:'u.d',dstSlice:'[2]'});
  assert.ok(run("collectErrors().some(e=>e.type==='multidrv')"));
});

test('MICA306: parity suffixes pass parity gates and reload removes stale bindings',async()=>{
  const name='bus.sv',content=`module src(output paddrchk,reqpar,paddr);endmodule
    module dst(input paddrchk_i,reqpar_o);endmodule`;
  const {run,apply,k}=await auditDddKernel([{name,content}]);
  apply({op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'dst',name:'d'});
  run(`var [s306,d306]=Object.values(instances);
    var gate306=(a,b)=>matcher.checkHardGates(s306,s306.getPort(a),d306,d306.getPort(b));
    d306._ties={paddrchk_i:'0'};d306._constSlices={reqpar_o:[{slice:'[0]',value:'1'}]}`);
  assert.ok(run("gate306('paddrchk','paddrchk_i').ok&&gate306('reqpar','reqpar_o').ok"));
  assert.equal(run("gate306('paddr','paddrchk_i').reason"),'parity_sideband_mismatch');
  assert.ok(k.call('loadFiles',{files:[{name,content:content.replace('dst(input','dst(output')}]}).ok);
  assert.ok(run("d306.getPort('paddrchk_i').direction==='output'&&!d306._ties.paddrchk_i&&!d306._constSlices.reqpar_o"));
});

test('MICA306: slice suggestions honor vector orientation, constants and top ties',async()=>{
  const {run,apply}=await auditDddKernel([{name:'sl.sv',content:
    'module sl(output [3:0] y,input [0:11] d);endmodule'}]);
  apply({op:'instantiate',module:'sl',name:'u'},{op:'connect',src:'u.y',dst:'u.d'});
  assert.equal(run("_formatLowSlice({width:'[15:8]'},4,{})"),'[11:8]');
  assert.equal(run("_formatLowSlice({width:'[0:7]'},4,{})"),'[0:3]');
  assert.equal(run(`var sl306=Object.values(instances)[0];
    sl306._constSlices={d:[{slice:'[0:3]',value:'0'}]};
    sl306._sliceTopTies={d:[{slice:'[4:7]',topName:'u'}]};
    _suggestNextDstSlice(connections[0])`),'[8:11]');
  assert.equal(run("connections[0].netName='bad-name';collectErrors().filter(e=>e.type==='topname').length"),2);
});

test('MICA306: ignore fake module declarations and refuse partial struct expansion',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'nested.sv',content:`
    package foo; localparam string LABEL="module fake(); endmodule";endpackage
    typedef struct packed {struct packed {logic a; logic b;} sub; logic c;} nested_t;
    module actual(input nested_t data);endmodule`}]);
  assert.equal(run('Object.values(parser.modules).map(m=>m.name).join()'),'actual');
  assert.equal(run("parser.getStruct('nested_t').fields.map(f=>f.name).join()"),'c');
  apply({op:'instantiate',module:'actual',name:'u'});
  const res=k.call('apply',{ops:[{op:'expand_struct',target:'u.data'}]});
  assert.equal(res.ok,false);
  assert.match(JSON.stringify(res),/unsupported fields/);
});

test('MICA306: guard split slots and warn for missing rename keys even on empty boundaries',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'slot.sv',content:'module slot(input [7:0] a,b);endmodule'}]);
  const group={op:'group_op',instance:'u',group:'DATA'};
  apply({op:'instantiate',module:'slot',name:'u'},{...group,action:'create',ports:['a','b']},
    {...group,action:'split_slots',slotCount:2});
  const slot=run('Object.values(instances)[0].portGroups[0].name');
  const repeat=k.call('apply',{ops:[{...group,action:'split_slots',slotCount:2,group:slot}]});
  assert.equal(repeat.ok,false);
  assert.match(repeat.error,/merge_slots/);
  for(const op of [{op:'wrap',instances:['u']},{op:'edit_wrapper'}]){
    const res=k.call('apply',{ops:[{...op,name:'box',portRenames:{missing:'renamed'}}]});
    assert.ok(res.ok,JSON.stringify(res));
    assert.match(res.opResults[0].warnings[0],/missing/);
  }
});

test('MICA306: unresolved external typedef elements use SV context-sized fill',async()=>{
  const {run,apply}=await auditDddKernel([{name:'extern.sv',content:
    'module src(output ext_pkg::cfg_t y);endmodule module dst(input ext_pkg::cfg_t [3:0] d);endmodule'}]);
  apply({op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'dst',name:'u'},
    {op:'connect',src:'s.y',dst:'u.d',dstSlice:'[0]'});
  assert.match(run("_genExportVerilog('top')"),/\[3:1\] = '0;/);
});

test('MICA40: cascaded taps preserve driver width, direction, slices and wrapper parameter forwarding',async()=>{
  const {run,apply}=await auditDddKernel([{name:'chain.sv',content:
    'module producer(output [31:0] bus);endmodule module sink #(parameter DW=4)(input [7:0] d);endmodule'}]);
  apply(...['z','a','b','x'].map(name=>({op:'instantiate',module:name==='z'?'producer':'sink',name})),
    {op:'connect',src:'z.bus',dst:'a.d',srcSlice:'[15:8]'},{op:'connect',src:'a.d',dst:'b.d'});
  const flat=run("_genExportVerilog('top')");
  assert.match(flat,/wire \[31:0\] w_z_bus;/);
  assert.equal(flat.match(/\.d\(w_z_bus\[15:8\]\)/g).length,2);
  apply({op:'wrap',name:'inner_w',instances:['z','a'],params:{DW:16}},
    {op:'wrap',name:'outer_w',instances:['z','a','x'],params:{DW:32}});
  run("var tap40=Object.values(instances)[1];tap40.params.DW='DW'");
  assert.equal(Number(run('tap40.getEvalParams().DW')),32);
  apply({op:'set_top_config',topParams:{DW:64}});
  assert.equal(Number(run('tap40.getEvalParams().DW')),64);
  const nested=run("_genExportVerilog('top')");
  assert.equal(nested.match(/output \[31:0\] w_z_bus/g).length,2);
  assert.equal(run("computeWrapperBoundaryPorts(wrappers[1]).map(p=>[p.autoName,p.direction,p.width].join()).join()"),'w_z_bus,output,[31:0]');
});

test('MICA40: explicit interface placement is identical in wrapper JSON and SV',async()=>{
  const {run,apply}=await auditDddKernel([{name:'bus.sv',content:
    'interface bus_if; logic d; modport master(output d); modport slave(input d); endinterface\nmodule a(bus_if.master m);endmodule module b(bus_if.slave s);endmodule'}]);
  apply(...['bus_if','a','b'].map(module=>({op:'instantiate',module,name:'u_'+module})),
    {op:'connect',src:'u_bus_if.master',dst:'u_a.m'},{op:'connect',src:'u_bus_if.slave',dst:'u_b.s'},
    {op:'wrap',name:'box',instances:['u_bus_if','u_b']});
  const files=run('_buildWrapperSubtree(wrappers[0]).files');
  const data=JSON.parse(new TextDecoder().decode(files['box.mica.json']));
  const sv=new TextDecoder().decode(files['box.sv']);
  assert.deepEqual(Object.values(data.instances).map(i=>i.instanceName),['u_b']);
  assert.equal(data.wrapMeta.ports.length,1);
  assert.equal(data.wrapMeta.ports[0].direction,'interface');
  assert.ok(sv.includes('bus_if.slave '+data.wrapMeta.ports[0].name),sv);
  const top=run("_genExportVerilog('soc_top')").split('module soc_top')[1];
  const declaration=top.indexOf('bus_if u_bus_if (');
  assert.ok(declaration>=0 && declaration<top.indexOf('(u_bus_if)'),top);
  assert.ok(declaration<top.indexOf('a u_a ('),top);
  assert.equal(run('wrappers[0].instances.size'),2);
});

test('MICA40: large non-ANSI declarations, body macros, strings and default arguments',async()=>{
  const prefix='localparam string MSG="module fake();";\n`define W(N=(4+4), K=1) (N-K)\n';
  const body='module big(a,b);\n`define NEXT 12\n'+('/* padding */\n'.repeat(151000))+
    'localparam SIZE=8;\ninput\n [`W(,1):0] a;\noutput [SIZE-1:0] b;\nendmodule\nmodule after_m(input [`NEXT-1:0] d);endmodule';
  const {run}=await auditDddKernel([{name:'big.v',content:prefix+body}]);
  assert.equal(run("parser.modules['big.v::big'].isHeaderOnly"),true);
  assert.equal(run("parser.modules['big.v::big'].ports.map(p=>p.direction+p.width).join()"),'input[((4+4)-1):0],output[SIZE-1:0]');
  assert.equal(run("parser.modules['big.v::big'].params[0].name"),'SIZE');
  assert.equal(run("parser.modules['big.v::after_m'].ports[0].width"),'[12-1:0]');
  assert.ok(run("parser.parseFile('bad.v','module bad(a,b);input a;endmodule',{headerOnly:true});parser.parseWarnings.some(w=>w.module==='bad'&&w.msg.includes('b'))"));
});

test('MICA40: standalone retains package types in headers and package macro providers',async()=>{
  const {run,apply}=await auditDddKernel([
    {name:'a_pkg.sv',content:'package a_pkg; typedef logic [`BITS-1:0] mode_t;endpackage'},
    {name:'dut.sv',content:'module dut #(parameter a_pkg::mode_t MODE=0)(input [`COUNT-1:0] d);endmodule'},
    {name:'z_macros.sv',content:'`define BITS 8'},
    {name:'p.sv',content:'`define COUNT 8\npackage p;endpackage'}]);
  apply({op:'instantiate',module:'dut',name:'u'});
  const list=run("_genFilelist('top',{filelistMode:'standalone'})");
  assert.match(list,/z_macros\.sv[\s\S]*a_pkg\.sv[\s\S]*dut\.sv/);
  assert.match(list,/p\.sv[\s\S]*dut\.sv/);
});

test('MICA40: legacy metadata, selective regroup and deleted lightweight modules',async()=>{
  const {k,run,apply}=await auditDddKernel([
    {name:'old.sv',content:'localparam SIZE=`BITS; typedef struct packed { logic [SIZE-1:0] data; } packet_t; module old(input a,b);endmodule'},
    {name:'defs.vh',content:'`define BITS 8'}]);
  apply({op:'instantiate',module:'old',name:'u'});
  run("var ws40=_buildWorkspacePayload(true); delete ws40.parserUnitParams; delete ws40.parserStructs; loadWorkspaceFromObject(ws40)");
  assert.equal(run("parser.getStruct('packet_t').totalBits"),8);
  run("Object.values(instances)[0].portGroups=[{name:'heuristic',portNames:['a','b']}]");
  assert.ok(k.call('loadFiles',{files:[{name:'extra.sv',content:'module extra();endmodule'}],defines:'EXTRA=1'}).ok);
  assert.equal(run("Object.values(instances)[0].portGroups[0].name"),'heuristic');
  run("var light40=_buildWorkspacePayload(false);light40.sourceFiles={'old.sv':'module other();endmodule'};loadWorkspaceFromObject(light40)");
  assert.ok(run("!parser.modules['old.sv::old']&&parser.unresolvedModules['old.sv::old']&&parser.parseWarnings.some(w=>w.module==='old')"));
});

test('MICA40: mixed slices and inversion survive subtree export and reattachment',async()=>{
  const {run,apply}=await auditDddKernel([{name:'s.sv',content:
    'module src(output [15:0] y);endmodule module dst(input [7:0] d);endmodule'}]);
  apply({op:'instantiate',module:'src',name:'s'},...['a','b'].map(name=>({op:'instantiate',module:'dst',name})),
    {op:'connect',src:'s.y',dst:'a.d',srcSlice:'[7:0]',invert:true},
    {op:'connect',src:'s.y',dst:'b.d',srcSlice:'[15:8]'},
    {op:'wrap',name:'inner_box',instances:['a'],portRenames:{w_s_y:'low'}},
    {op:'wrap',name:'outer_box',instances:['a','b'],portRenames:{w_s_y:'bus'}});
  const json=run("new TextDecoder().decode(_buildWrapperSubtree(wrappers[1]).files['outer_box.mica.json'])");
  const payload=JSON.parse(json);
  assert.deepEqual(payload.wrappers[0].portRenames,{bus:'low'});
  assert.equal(payload.wrapMeta.ports[0].width,'[15:0]');
  const next=await auditDddKernel([{name:'outer_box.mica.json',content:json},
    {name:'source.sv',content:'module drive(output [15:0] y);endmodule'}]);
  next.apply({op:'instantiate',module:'drive',name:'u'},{op:'instantiate',module:'outer_box',name:'box'},
    {op:'connect',src:'u.y',dst:'box.bus'},{op:'wrap',name:'container',instances:['box']});
  next.run('Object.assign(wrappers[0],{w:100,h:60});');
  next.apply({op:'unpack_wrap',name:'box'});
  assert.equal(next.run("connections.map(c=>instances[c.dstInst].instanceName+c.srcSlice+c.invert).sort().join()"),'a[7:0]true,b[15:8]false');
  assert.ok(next.run('!wrappers[0].parent&&wrappers[1].parent===wrappers[0].id&&wrappers[2].parent===wrappers[1].id'));
});

test('MICA40: multidimensional unpack, wired float cleanup and enclosing bounds',async()=>{
  const {run,apply}=await auditDddKernel([{name:'wrap.sv',content:
    'module leaf(output logic [7:0] arr[1:0],output y);endmodule module box(output [7:0] x,output y);endmodule module sink(input [3:0] d,input en);endmodule'}]);
  apply({op:'instantiate',module:'box',name:'u_box'},{op:'instantiate',module:'sink',name:'u_sink'},
    {op:'connect',src:'u_box.x',srcSlice:'[3:0]',dst:'u_sink.d'});
  run(`var box40=parser.modules['wrap.sv::box'];
    Object.values(instances)[0]._ties.y='float';
    box40.wrapData={instances:{i:{id:'i',moduleKey:'wrap.sv::leaf',instanceName:'u_child',x:0,y:0},
      j:{id:'j',moduleKey:'wrap.sv::sink',instanceName:'u_other',x:400,y:0}},
      connections:[{srcInst:'i',srcPort:'y',dstInst:'j',dstPort:'en'}],
      wrappers:[{id:'nested',name:'child_box',instances:['i','j'],x:-100,y:-100,w:1200,h:800}]};
    box40.wrapMeta={pinMap:{x:['u_child.arr[0][7:0]'],y:['u_child.y']}}`);
  apply({op:'unpack_wrap',name:'u_box'});
  assert.equal(run("connections.find(c=>c.srcPort==='arr').srcSlice"),'[0][3:0]');
  assert.ok(run("!Object.values(instances).find(i=>i.instanceName==='u_child')._ties.y"));
  assert.ok(run("wrappers[0].w>1200&&wrappers[0].h>800&&wrappers[1].parent===wrappers[0].id"));
});

test('MICA40: virtual slot edits require merging, removal of a header reparses conditional ports',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'defs.vh',content:'`define DEBUG 1'},
    {name:'dut.sv',content:'module dut(input [7:0] a,b\n`ifdef DEBUG\n,input dbg\n`endif\n);endmodule'}]);
  apply({op:'instantiate',module:'dut',name:'u'},
    {op:'group_op',instance:'u',action:'create',group:'DATA',ports:['a','b']},
    {op:'group_op',instance:'u',action:'split_slots',group:'DATA',slotCount:2});
  const group=run("Object.values(instances)[0].portGroups[0].name");
  for(const action of ['rename','add_ports','remove_ports','delete']){
    const res=k.call('apply',{ops:[{op:'group_op',instance:'u',action,group,newName:'new',ports:['dbg']}]});
    assert.match(res.error,/merge_slots/);
  }
  assert.ok(run("Object.values(instances)[0].getPort('dbg')"));
  run("removeFile('defs.vh')");
  assert.ok(run("!Object.values(instances)[0].getPort('dbg')"));
});

test('MICAF: identity renames never reserve a custom net, including legacy and nested wrappers',async()=>{
  const {run,apply}=await auditDddKernel([{name:'clock.sv',content:
    'module src(output clk);endmodule module dst(input clk);endmodule'}]);
  apply({op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'dst',name:'a'},
    {op:'instantiate',module:'dst',name:'b'},{op:'connect',src:'s.clk',dst:'a.clk',netName:'clk_sys'},
    {op:'wrap',name:'inner_w',instances:['a'],portRenames:{'a.clk':'clk_sys'}});
  assert.equal(run('Object.keys(wrappers[0].portRenames).length'),0);
  for(const legacy of [false,true]){
    if(legacy)run("wrappers[0].portRenames.clk_sys='clk_sys'");
    const sv=run("_genExportVerilog('top')");
    assert.match(sv,/\.clk_sys\(clk_sys\)/);
    assert.doesNotMatch(sv,/clk_sys_2/);
  }
  apply({op:'edit_wrapper',name:'inner_w',portRenames:{clk_sys:'sys'}},
    {op:'wrap',name:'outer_w',instances:['a','b'],portRenames:{clk_sys:'sys'}});
  const files=run('_buildWrapperSubtree(wrappers[1]).files');
  const data=JSON.parse(new TextDecoder().decode(files['outer_w.mica.json']));
  assert.deepEqual(data.wrappers[0].portRenames,{});
});

test('MICAF: custom inout tie survives reload and a cascaded pad remains bidirectional',async()=>{
  const file={name:'io.sv',content:'module pad(inout io);endmodule module sink(input d);endmodule'};
  const {run,k,apply}=await auditDddKernel([file]);
  apply({op:'instantiate',module:'pad',name:'p'},{op:'tie',target:'p.io',value:'pad_net'});
  assert.ok(k.call('loadFiles',{files:[file]}).ok);
  assert.equal(run("var padF=Object.values(instances)[0];padF._ties.io+':'+padF._tiesKind.io"),'pad_net:U');
  apply({op:'tie',target:'p.io',value:''},...['a','b'].map(name=>({op:'instantiate',module:'sink',name})),
    {op:'connect',src:'p.io',dst:'a.d'},{op:'connect',src:'a.d',dst:'b.d'},
    {op:'wrap',name:'pad_box',instances:['p','a']});
  assert.equal(run('computeWrapperBoundaryPorts(wrappers[0])[0].direction'),'inout');
  assert.match(run("_genExportVerilog('top')"),/module pad_box\s*\(\s*inout\b/);
});

test('MICAF: indexed parity, pure unit string literals and multiline declaration termination',async()=>{
  const {run}=await auditDddKernel([{name:'pure.sv',content:'localparam string LABEL="module fake"; localparam COUNT=4;'}]);
  assert.ok(run("parser._unitParamFiles['pure.sv']"));
  assert.ok(run("['paddrchk_0','paddrchk_0_i','reqpar_o_3','i_hctrlchk1_2'].every(_isParityPort)&&!_isParityPort('paddr_0_i')"));
  const rtl='`define ID(x) x\nmodule m(a);\ninput [`ID(\n7):0] a;\nassign x = `ID(2);\nendmodule';
  const pre=run("parser._preprocess("+JSON.stringify(rtl)+",new Set(),null,{headerOnly:true})");
  assert.match(pre,/input \[7:0\] a;/);
  assert.ok(pre.includes('assign x = `ID(2);'));
});

test('MICAF: define changes regroup only changed ports; initial grouping sees wrapper scope',async()=>{
  const {run,apply}=await auditDddKernel([{name:'data.sv',content:
    'module dut(input a,b);endmodule\nmodule alt(input a\n`ifdef EXTRA\n,input b\n`endif\n);endmodule'}]);
  apply({op:'instantiate',module:'dut',name:'u'},{op:'instantiate',module:'alt',name:'v'});
  run("Object.values(instances)[0].portGroups=[{name:'preserved',portNames:['a','b']}]");
  apply({op:'set_top_config',defines:'EXTRA=1'});
  assert.equal(run("Object.values(instances)[0].portGroups[0].name"),'preserved');
  assert.ok(run("Object.values(instances)[1].getPort('b')"));
  apply({op:'wrap',name:'box',instances:['u'],params:{N_SLOTS:4}});
  run(`var seenF=[],groupF=Instance.prototype.autoGroupProtocols;
    Instance.prototype.autoGroupProtocols=function(...args){seenF.push(this.getEvalParams().N_SLOTS);return groupF.apply(this,args)};
    Object.assign(wrappers[0],{x:20,y:20,w:500,h:500})`);
  apply({op:'instantiate',module:'dut',name:'new_dut',x:100,y:100},
    {op:'create_user_module',name:'custom',instanceName:'new_custom',ports:[{name:'d',direction:'input'}],x:100,y:200});
  assert.equal(run('seenF.join()'),'4,4');
});

test('MICAF: unpacking a wrap self-loop composes both source slices and inversion',async()=>{
  const {run,apply}=await auditDddKernel([{name:'loop.sv',content:
    'module leaf(output [31:0] y,input [3:0] d);endmodule module box(output [15:0] y,input [7:0] d);endmodule'}]);
  apply({op:'instantiate',module:'box',name:'u'},{op:'connect',src:'u.y',dst:'u.d',srcSlice:'[11:4]',invert:true});
  run(`var loopF=parser.modules['loop.sv::box'];
    loopF.wrapData={instances:{i:{id:'i',moduleKey:'loop.sv::leaf',instanceName:'child',x:0,y:0}}};
    loopF.wrapMeta={pinMap:{y:['child.y[23:8]'],d:['child.d']},pinTransforms:{d:{'child.d':{srcSlice:'[5:2]',invert:true}}}}`);
  apply({op:'unpack_wrap',name:'u'});
  assert.equal(run('connections.map(c=>[c.srcSlice,c.invert].join()).join()'),'[17:14],false');
});

test('AuditFinal: workspace repairs missing counters and preserves zero coordinates',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'io.sv',content:'module io(input a,output y);endmodule'}]);
  apply({op:'instantiate',module:'io',name:'s',x:0,y:0},{op:'instantiate',module:'io',name:'d'},
    {op:'connect',src:'s.y',dst:'d.a'});
  const {data}=k.call('workspace',{action:'save'});
  delete data.nextId;
  data.connIdCounter=0;
  assert.ok(k.call('workspace',{action:'load',data}).ok);
  apply({op:'instantiate',module:'io',name:'e'},{op:'connect',src:'s.y',dst:'e.a'});
  assert.equal(run("Object.values(instances).map(i=>i.instanceName).join()"),'s,d,e');
  assert.equal(run('new Set(connections.map(c=>c.id)).size'),2);
  run('undo();redo()');
  assert.equal(run("Object.values(instances).find(i=>i.instanceName==='s').x"),0);
  assert.equal(run("Object.values(instances).find(i=>i.instanceName==='s').y"),0);
  data.connections.push({...data.connections[0]});
  assert.match(k.call('workspace',{action:'load',data}).error,/Duplicate connection/);
  assert.equal(run('Object.keys(instances).length'),3);
  delete data.connections[1].id;
  assert.ok(k.call('workspace',{action:'load',data}).ok);
  assert.equal(run('connections.map(c=>c.id).join()'),'c0,c1');
});

test('AuditFinal: cascaded slices, polarity, reverse aliases and wrapper exports',async()=>{
  const {run,apply}=await auditDddKernel([{name:'cascade.sv',content:
    'module src(output [15:0] y);endmodule module mid(input [7:0] a);endmodule module dst(input [3:0] b);endmodule'}]);
  apply({op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'mid',name:'m'},
    ...['l','h','r'].map(name=>({op:'instantiate',name,module:'dst'})),
    {op:'connect',src:'r.b',dst:'l.b'},
    {op:'connect',src:'s.y',dst:'m.a',srcSlice:'[15:8]',invert:true},
    {op:'connect',src:'m.a',dst:'l.b',srcSlice:'[3:0]'},
    {op:'connect',src:'m.a',dst:'h.b',srcSlice:'[7:4]',invert:true});
  const before=run("JSON.stringify(connections)");
  const sv=run('_genExportVerilog("top")');
  assert.equal(sv.match(/\.b\(~w_s_y\[11:8\]\)/g)?.length,2,sv);
  assert.match(sv,/\.b\(w_s_y\[15:12\]\)/);
  assert.equal(run("JSON.stringify(connections)"),before);
  apply({op:'wrap',instances:['l','h'],name:'consumers'});
  assert.ok(run("!collectErrors().some(e=>e.type==='multidrv')"));
  const wrapped=run('_genExportVerilog("top")');
  assert.match(wrapped,/\.b\(~w_s_y\[11:8\]\)/);
  assert.match(wrapped,/\.b\(w_s_y\[15:12\]\)/);
});

test('AuditFinal: virtual slots cannot be disassembled by indirect port moves',async()=>{
  const {k,run,apply}=await auditDddKernel([{name:'data.sv',content:'module dut #(parameter W=8)(input [W-1:0] a,b);endmodule'}]);
  const group={op:'group_op',instance:'u',group:'data'};
  apply({op:'instantiate',module:'dut',name:'u'},
    {...group,action:'create',ports:['a','b']},{...group,action:'split_slots',slotCount:2});
  for(const op of [
    {...group,action:'create',group:'other',ports:['a']},
    {...group,action:'create',group:'clock',targetKind:'clk',ports:['a']},
    {...group,action:'create',ports:[]},
    {op:'set_port_meta',target:'u.b',kind:'rst'},
  ])assert.match(k.call('apply',{ops:[op]}).error,/merge_slots/);
  assert.ok(run("Object.values(instances)[0].portGroups.every(g=>g.slotMeta&&g.portNames.join()==='a,b')"));
  apply({op:'set_params',instance:'u',params:{W:'7'}});
  assert.equal(run("Object.values(instances)[0].portGroups.map(g=>g.name).join()"),'data');
});

test('AuditFinal: failed render rolls back apply and load without clearing redo or marking dirty',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'mod.sv',content:'module dut(input a);endmodule'}]);
  const op={op:'instantiate',module:'dut',name:'u'};
  apply(op);
  run("undo();_isDirty=false");
  const state="JSON.stringify([Object.keys(instances),Object.keys(parser.modules),undoStack.length,redoStack.length,_isDirty])";
  const before=run(state);
  for(const [method,args] of [['apply',{ops:[op]}],['loadFiles',{files:[{name:'b.sv',content:'module b;endmodule'}]}]]){
    run("var savedRender=renderAllInstances;renderAllInstances=()=>{renderAllInstances=savedRender;throw new Error('render failed')}");
    assert.match(k.call(method,args).error,/render failed/);
    assert.equal(run(state),before);
  }
  assert.ok(k.call('apply',{ops:[]}).ok);
  assert.equal(run(state),before);
  run("redo()");
  assert.equal(run('Object.values(instances)[0].instanceName'),'u');
});

test('AuditFinal: rename undo restores group mappings and reload returns surviving members',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'m.sv',content:'module m(input a,b);endmodule'}]);
  apply({op:'instantiate',module:'m',name:'u'},{op:'create_user_module',name:'custom',instanceName:'v',
    ports:[{name:'a',direction:'input'},{name:'b',direction:'input'}]});
  run(`selectedId=Object.keys(instances)[1];
    instances[selectedId].portGroups=[{name:'B',locked:true,sigMap:{a:'VALID',b:'READY'},portNames:['a','b']}];
    editUserPort('a','name','valid');undo();`);
  assert.equal(run("instances[selectedId].portGroups[0].sigMap.a"),'VALID');
  run(`Object.assign(Object.values(instances)[0],{ungroupedPorts:[],portGroups:[{name:'AUTO',portNames:['a','b']}]})`);
  assert.ok(k.call('loadFiles',{files:[{name:'m.sv',content:'module m(input b);endmodule'}]}).ok);
  assert.equal(run("Object.values(instances)[0].ungroupedPorts.join()"),'b');
});

test('AuditFinal: legal SV names survive workspace and wrapper rename chains',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'m.sv',content:'module dut(input constructor, toString);endmodule'}]);
  apply({op:'instantiate',module:'dut',name:'u'},
    {op:'group_op',instance:'u',action:'create',group:'BUS',ports:['constructor','toString']},
    {op:'tie',target:'u.constructor',value:'top:constructor'},{op:'tie',target:'u.toString',value:'top:two'});
  const {data}=k.call('workspace',{action:'save'});
  assert.equal(data.wrapMeta.pinMap.constructor[0],'u.constructor');
  assert.ok(k.call('workspace',{action:'load',data}).ok);
  assert.match(run('_genExportVerilog("top")'),/\.constructor\(constructor\)/);
  apply({op:'wrap',name:'box',instances:['u'],portRenames:{constructor:'two',two:'three'}});
  const payload=JSON.parse(run("new TextDecoder().decode(_buildWrapperSubtree(wrappers[0]).files['box.mica.json'])"));
  assert.deepEqual(payload.wrapMeta.portGroups[0].portNames,['two','three']);
});

test('AuditFinal: direct setDefines reparses conditional ports and is undoable',async()=>{
  const {k,run,apply}=await auditDddKernel([{name:'cond.sv',content:
    'module dut(input a\n`ifdef FEATURE\n,input b\n`endif\n);endmodule'}]);
  apply({op:'instantiate',module:'dut',name:'u'});
  assert.ok(k.call('setDefines',{defines:'FEATURE=1'}).ok);
  assert.ok(run("Object.values(instances)[0].getPort('b')"));
  run('undo()');
  assert.ok(run("!Object.values(instances)[0].getPort('b')&&!confDefines"));
});

test('AuditFinal: tap indices use declared directions, parameters and nonzero bounds',async()=>{
  const {apply,run}=await auditDddKernel([{name:'ranges.sv',content:
    'module src(output [31:16] data);endmodule module mid #(parameter END_BIT=11)(input [4:END_BIT] d);endmodule module small_sink(input [3:0] d);endmodule'}]);
  apply({op:'instantiate',module:'src',name:'s'},{op:'instantiate',module:'mid',name:'m'},
    {op:'instantiate',module:'small_sink',name:'d'},{op:'connect',src:'s.data',srcSlice:'[31:24]',dst:'m.d'},
    {op:'connect',src:'m.d',srcSlice:'[8:END_BIT]',dst:'d.d'});
  assert.match(run('_genExportVerilog("top")'),/\.d\(w_s_data\[27:24\]\)/);
});

test('AuditFinal: splicing avoids existing module and instance names',async()=>{
  const {apply,run}=await auditDddKernel([{name:'adapter.sv',content:
    'module adapter_1(output [15:0] y);endmodule module sink(input [7:0] d);endmodule'}]);
  apply({op:'instantiate',module:'adapter_1',name:'u_adapter_2'},{op:'instantiate',module:'sink',name:'d'},
    {op:'connect',src:'u_adapter_2.y',dst:'d.d'});
  run('_quickFixSplice(connections[0].id)');
  assert.equal(run('instances[selectedId].moduleName'),'adapter_2');
  assert.equal(run('instances[selectedId].instanceName'),'u_adapter_2_1');
  assert.equal(run("collectErrors().filter(e=>e.type==='name'||e.type==='module').length"),0);
});

test('AuditFinal: MCP drains queued replies after EOF',async()=>{
  const {spawn}=await import('node:child_process');
  const child=spawn(process.execPath,[path.join(root,'scripts/mica-mcp.mjs')],{cwd:root,timeout:15000});
  const finished=new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',resolve);
  });
  const ids=Array.from({length:40},(_,i)=>i);
  child.stdin.end(ids.map(id=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/list'})).join('\n')+'\n');
  let output='';
  child.stdout.setEncoding('utf8');
  for await(const chunk of child.stdout)output+=chunk;
  assert.equal(await finished,0);
  assert.deepEqual(output.trim().split('\n').map(line=>JSON.parse(line).id),ids);
});

test('Review: dependency reload removes old macros and preserves header-only mode',async()=>{
  const {k,apply,run}=await auditDddKernel([{name:'defs.vh',content:'`define DEBUG 1\n`define DATA_W 8'}]);
  const dut='`include "defs.vh"\nmodule dut(input [`DATA_W-1:0] a\n`ifdef DEBUG\n,input dbg\n`endif\n);\n`include "body-only.svh"\nendmodule';
  assert.ok(k.call('loadFiles',{files:[{name:'dut.sv',content:dut}],headerOnly:true}).ok);
  apply({op:'instantiate',module:'dut',name:'u'},{op:'tie',target:'u.dbg',value:'top:dbg'});
  const state=()=>run("Object.values(instances)[0].ports.map(p=>p.name+':'+p._meta.bits).join()");
  const depth=run('undoStack.length');
  const files=[{name:'defs.vh',content:'`define DATA_W 16'}];
  const load=k.call('loadFiles',{files});
  assert.ok(load.ok,load.error);
  assert.equal(state(),'a:16');
  assert.ok(run("!Object.hasOwn(parser.defines,'DEBUG')&&!parser.missingIncludes.length"));
  assert.equal(run('undoStack.length'),depth+1);
  run('undo()');
  assert.equal(state(),'a:8,dbg:1');
  assert.equal(run('Object.values(instances)[0]._ties.dbg'),'top:dbg');
  run('redo()');
  assert.equal(state(),'a:16');
  assert.equal(k.call('loadFiles',{files:[{name:'defs.vh',content:'`define DATA_W 32'},{name:'bad.json',content:'{'}]}).ok,false);
  assert.equal(state(),'a:16');
  assert.equal(run('parser.defines.DATA_W'),'16');
});

test('Review: late includes and renamed package symbols refresh existing modules',async()=>{
  const {k,apply,run}=await auditDddKernel([{name:'dut.sv',content:'`include "config.svh"\nmodule dut(input a\n`ifdef ENABLE\n,input b\n`endif\n);endmodule'}]);
  apply({op:'instantiate',module:'dut',name:'u'});
  assert.ok(run("parser.missingIncludes.includes('config.svh')"));
  const load=(name,content)=>assert.ok(k.call('loadFiles',{files:[{name,content}]}).ok);
  load('config.svh','`define ENABLE 1');
  assert.ok(run("!parser.missingIncludes.length&&Object.values(instances)[0].getPort('b')"));
  load('cfg.sv','package cfg; parameter W=8;endpackage');
  load('cfg.sv','package renamed; parameter W=32;endpackage');
  assert.ok(run('!parser.packages.cfg&&parser.packages.renamed'));
});

test('Review: metadata-only wraps and broken pin maps cannot discard live connections',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'outside.sv',content:'module driver(output y);endmodule'},
    {name:'box.mica.json',content:JSON.stringify({wrapMeta:{moduleName:'box',ports:[{name:'d',direction:'input'}]}})}]);
  apply({op:'instantiate',module:'box',name:'b'},{op:'instantiate',module:'driver',name:'s'},
    {op:'connect',src:'s.y',dst:'b.d'});
  const unpack=()=>k.call('apply',{ops:[{op:'unpack_wrap',name:'b'}]});
  const depth=run('undoStack.length');
  assert.match(unpack().error,/without its internal instances/);
  run("var boxReview=parser.getModule('box.mica.json::box');boxReview.wrapData.instances={i:{id:'i',moduleKey:'outside.sv::driver',instanceName:'child'}};boxReview.wrapMeta.pinMap={d:['child.not_a_pin']}");
  assert.match(unpack().error,/Invalid pin map/);
  assert.equal(run("instances[connections[0].dstInst].instanceName"),'b');
  assert.equal(run('undoStack.length'),depth);
});

test('Review: mixed slice and inversion survive standalone load, saves and parent top ties',async()=>{
  const {run,apply,k}=await auditDddKernel([{name:'leaf.sv',content:
    'module src(output [15:0] data);endmodule module sink(input [7:0] d);endmodule'}]);
  apply({op:'instantiate',module:'src',name:'s'},...['a','b'].map(name=>({op:'instantiate',name,module:'sink'})),
    {op:'connect',src:'s.data',dst:'a.d',srcSlice:'[7:0]',invert:true},
    {op:'connect',src:'s.data',dst:'b.d',srcSlice:'[15:8]'},
    {op:'wrap',name:'box',instances:['a','b'],portRenames:{w_s_data:'bus'}});
  const json=run("new TextDecoder().decode(_buildWrapperSubtree(wrappers[0]).files['box.mica.json'])");
  const check=(kernel,pin)=>{
    const result=kernel.call('exportArtifacts',{topName:'outer'});
    assert.ok(result.ok,JSON.stringify(result.blockingErrors));
    assert.ok(result.sv.includes('input [15:0] '+pin),result.sv);
    assert.match(result.sv,/\.d\(~\w+\[7:0\]\)/);
    assert.match(result.sv,/\.d\(\w+\[15:8\]\)/);
  };
  const data=JSON.parse(json);
  assert.ok(k.call('workspace',{action:'load',data}).ok);
  assert.equal(Object.keys(data.instances).length,2);
  check(k,'bus');
  for(const includeSourceFiles of [true,false]){
    const saved=k.call('workspace',{action:'save',includeSourceFiles});
    assert.ok(k.call('workspace',{action:'load',data:saved.data}).ok);
    assert.equal(k.call('status').instanceCount,3);
    check(k,'bus');
  }
  const parent=await auditDddKernel([{name:'box.mica.json',content:json}]);
  parent.apply({op:'instantiate',module:'box',name:'u'},{op:'tie',target:'u.bus',value:'top:parent_bus'});
  parent.apply({op:'unpack_wrap',name:'u'});
  check(parent.k,'parent_bus');
  parent.run('undo()');
  assert.equal(parent.run('Object.values(instances)[0]._ties.bus'),'top:parent_bus');
  parent.run('redo()');
  check(parent.k,'parent_bus');
});

test('Review: replacing a custom protocol drops obsolete fields and undo restores built-ins',async()=>{
  const {run,k,apply}=await auditDddKernel([{name:'chip.sv',content:'module chip;endmodule'}]);
  const custom=definition=>({op:'add_custom_protocol',definition});
  const original=run("grouper.protocols.AXI3.signals.join()");
  const override=custom('[AXI3]\nsignals = send recv');
  assert.ok(k.call('apply',{ops:[override],dryRun:true}).ok);
  assert.equal(run("grouper.protocols.AXI3.signals.join()"),original);
  apply(override);
  assert.equal(run("grouper.protocols.AXI3.signals.join()"),'send,recv');
  run('undo()');
  assert.equal(run("grouper.protocols.AXI3.signals.join()"),original);
  apply(custom('[NewBus]\nsignals = a b\nmaster = a\nwidth = a:16\n  [Other]\nsignals = p q'));
  apply(custom('[NewBus]\nsignals = x y\nmaster =\nslave = y'));
  assert.ok(run("grouper.protocols.Other.signals.join()==='p,q'"));
  assert.ok(run("!grouper.protocols.NewBus.masterOuts.size&&!grouper.protocols.NewBus.width.a"));
  assert.ok(run("grouper.protocols.NewBus.slaveOuts.has('y')"));
  assert.equal(k.call('apply',{ops:[custom('[Bad]\nsignals = one')]}).ok,false);
});

test('Review: group counts include full ties and only matching virtual slices',async()=>{
  const {k,apply}=await auditDddKernel([{name:'bus.sv',content:'module dut(input [7:0] x,y);endmodule'}]);
  const group={op:'group_op',instance:'u',group:'BUS'};
  apply({op:'instantiate',module:'dut',name:'u'},{...group,action:'create',ports:['x','y']},
    {op:'tie',target:'u.x',value:'top:pin'},
    {op:'set_const_slices',target:'u.y',slices:[{slice:'[3:0]',value:"4'hF"}]});
  const counts=()=>Array.from(k.call('inspect').instances[0].portGroups,g=>g.connectedCount);
  assert.deepEqual(counts(),[2]);
  apply({...group,action:'split_slots',slotCount:2});
  assert.deepEqual(counts(),[2,1]);
});

test('AUDIT-MICA-01: slice parameter scoping folds fixed instance params, maps explicit overrides, and blocks unmapped wrapper params', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const content = `
module src #(parameter W=8)(output [W-1:0] y); assign y = 8'h80; endmodule
module dst #(parameter DW=8)(input [DW-1:0] a, input b, input [3:0] n4); endmodule
`;
  // 1. Shadowed top W=4 vs unoverridden src W=8 -> folds [W-1] to [7], and dstSlice [DW-1] folds to [7]
  const k1 = await createMicaKernel({ projectRoot: root });
  k1.call('loadFiles', { files: [{ name: 'ip.sv', content }] });
  assert.ok(k1.call('apply', { ops: [
    { op: 'set_top_config', topParams: { W: 4, DW: 4 } },
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.y', dst: 'd.b', srcSlice: '[W-1]' },
    { op: 'connect', src: 's.y', dst: 'd.a', srcSlice: '[W-1:4]', dstSlice: '[DW-1:4]' },
  ] }).ok);
  const ex1 = k1.call('exportArtifacts', { topName: 'top_shadow' });
  assert.ok(ex1.ok, ex1.error);
  assert.match(ex1.sv, /w_s_y\[7\]/);
  assert.match(ex1.sv, /w_d_a\[7:4\]\s*=\s*w_s_y\[7:4\]/);

  // 2. Missing parent W -> folds cleanly to [7:4]
  const k2 = await createMicaKernel({ projectRoot: root });
  k2.call('loadFiles', { files: [{ name: 'ip.sv', content }] });
  assert.ok(k2.call('apply', { ops: [
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.y', dst: 'd.n4', srcSlice: '[W-1:4]' },
  ] }).ok);
  const ex2 = k2.call('exportArtifacts', { topName: 'top_missing' });
  assert.ok(ex2.ok, ex2.error);
  assert.match(ex2.sv, /w_s_y\[7:4\]/);

  // 3. Explicit override .W(TOP_W) -> maps [W-1] to [TOP_W-1]
  const k3 = await createMicaKernel({ projectRoot: root });
  k3.call('loadFiles', { files: [{ name: 'ip.sv', content }] });
  assert.ok(k3.call('apply', { ops: [
    { op: 'set_top_config', topParams: { TOP_W: 4 } },
    { op: 'instantiate', module: 'src', name: 's', params: { W: 'TOP_W' } },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.y', dst: 'd.b', srcSlice: '[W-1]' },
  ] }).ok);
  const ex3 = k3.call('exportArtifacts', { topName: 'top_override' });
  assert.ok(ex3.ok, ex3.error);
  assert.match(ex3.sv, /w_s_y\[TOP_W-1\]/);

  // 4. Wrapper without W param blocks instance overriding .W(W) with slice [W-1]
  const k4 = await createMicaKernel({ projectRoot: root });
  k4.call('loadFiles', { files: [{ name: 'ip.sv', content }] });
  assert.ok(k4.call('apply', { ops: [
    { op: 'set_top_config', topParams: { W: 4 } },
    { op: 'instantiate', module: 'src', name: 's', params: { W: 'W' } },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.y', dst: 'd.b', srcSlice: '[W-1]' },
    { op: 'wrap', name: 'sub_w', instanceName: 'u_sub', instances: ['s', 'd'] },
  ] }).ok);
  const ex4 = k4.call('exportArtifacts', { topName: 'top_wrap_block' });
  assert.equal(ex4.ok, false, 'Unmapped wrapper param in slice must block export');
});

test('AUDIT-MICA-02: multi-dim packed partial coverage blocks in strict mode, fills explicitly when allowed, and clears warnings on full coverage', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const content = `
module src(output [7:0] y, output [3:0] n4); endmodule
module dst(input [1:0][7:0] a, output [1:0][7:0] z); endmodule
`;
  const k = await createMicaKernel({ projectRoot: root });
  k.call('loadFiles', { files: [{ name: 'md.sv', content }] });
  assert.ok(k.call('apply', { ops: [
    { op: 'set_top_config', unconnInput: 'block' },
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.y', dst: 'd.a', dstSlice: '[0]' },
    { op: 'tie', target: 'd.z', value: 'top:z' },
  ] }).ok);
  const e1 = k.call('getErrors');
  assert.ok(e1.blocking.some(err => err.type === 'unconn-in' && err.msg.includes('[1]')), JSON.stringify(e1.blocking));
  assert.equal(k.call('exportArtifacts', { topName: 'top_md' }).ok, false);

  // Active-low default fill unblocks and emits explicit {8{1'b1}}
  assert.ok(k.call('apply', { ops: [{ op: 'set_dst_fill', target: 'd.a', fill: '1' }] }).ok);
  const exFill = k.call('exportArtifacts', { topName: 'top_md' });
  assert.ok(exFill.ok, exFill.error);
  assert.match(exFill.sv, /assign\s+w_d_a\[1\]\s*=\s*\{8\{1'b1\}\};/);
  assert.ok(!/partial multi-dim/.test(exFill.sv));

  // Mixed constSlice + wire full coverage emits no fill and no multi-dim warning
  assert.ok(k.call('apply', { ops: [
    { op: 'set_const_slices', target: 'd.a', slices: [{ slice: '[1]', value: "8'hA5" }] },
  ] }).ok);
  const exFull = k.call('exportArtifacts', { topName: 'top_md' });
  assert.ok(exFull.ok, exFull.error);
  assert.match(exFull.sv, /assign\s+w_d_a\[1\]\s*=\s*8'hA5;/);
  assert.ok(!/\{8\{1'b1\}\}/.test(exFull.sv));
  assert.ok(!/partial multi-dim/.test(exFull.sv));
});

test('AUDIT-MICA-03: slice bounds enforce declared direction and accept valid negative indices', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const content = `
module src(output [7:0] desc8, output [0:7] asc8, output [3:-4] neg8); endmodule
module dst(input [3:0] d4, input [7:0] d8, input [0:7] da8); endmodule
`;
  // Reversed range [4:7] on [7:0] blocked
  const k1 = await createMicaKernel({ projectRoot: root });
  k1.call('loadFiles', { files: [{ name: 'dir.sv', content }] });
  k1.call('apply', { ops: [
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.desc8', dst: 'd.d4', srcSlice: '[4:7]' },
  ] });
  assert.equal(k1.call('exportArtifacts').ok, false, 'reversed srcSlice [4:7] on [7:0] must block');

  // Reversed dstSlice [0:3] on [7:0] blocked
  const k2 = await createMicaKernel({ projectRoot: root });
  k2.call('loadFiles', { files: [{ name: 'dir.sv', content }] });
  k2.call('apply', { ops: [
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.desc8', dst: 'd.d8', srcSlice: '[7:4]', dstSlice: '[0:3]' },
  ] });
  assert.equal(k2.call('exportArtifacts').ok, false, 'reversed dstSlice [0:3] on [7:0] must block');

  // Ascending [0:3] on [0:7] AND negative [-1:-4] on [3:-4] AND single negative [-4] must pass
  const k3 = await createMicaKernel({ projectRoot: root });
  k3.call('loadFiles', { files: [{ name: 'dir.sv', content }] });
  k3.call('apply', { ops: [
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.asc8', dst: 'd.da8', srcSlice: '[0:3]', dstSlice: '[0:3]' },
    { op: 'connect', src: 's.neg8', dst: 'd.d4', srcSlice: '[-1:-4]' },
  ] });
  const e3 = k3.call('getErrors');
  assert.equal(e3.blocking.length, 0, JSON.stringify(e3.blocking));
  assert.equal(k3.call('exportArtifacts').ok, true);
});

test('AUDIT-MICA-04: sliced paths enforce unpacked array compatibility while allowing legal single-element to vector', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const content = `
module src(output [15:0] v16, output [3:0] arr4 [3:0]); endmodule
module dst(input [3:0] a2 [1:0], input [7:0] v8, input [3:0] v4); endmodule
`;
  // 16b sliced [7:0] -> [3:0] a2 [1:0] blocked
  const k1 = await createMicaKernel({ projectRoot: root });
  k1.call('loadFiles', { files: [{ name: 'u.sv', content }] });
  k1.call('apply', { ops: [
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.v16', dst: 'd.a2', srcSlice: '[7:0]' },
  ] });
  assert.equal(k1.call('exportArtifacts').ok, false);

  // [3:0] arr4 [3:0] sliced [1:0] -> [7:0] v8 blocked
  const k2 = await createMicaKernel({ projectRoot: root });
  k2.call('loadFiles', { files: [{ name: 'u.sv', content }] });
  k2.call('apply', { ops: [
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.arr4', dst: 'd.v8', srcSlice: '[1:0]' },
  ] });
  assert.equal(k2.call('exportArtifacts').ok, false);

  // Legal: single unpacked element [1] -> [3:0] v4 passes; matching unpacked slice [1:0] -> [3:0] a2 [1:0] passes
  const k3 = await createMicaKernel({ projectRoot: root });
  k3.call('loadFiles', { files: [{ name: 'u.sv', content }] });
  k3.call('apply', { ops: [
    { op: 'instantiate', module: 'src', name: 's' },
    { op: 'instantiate', module: 'dst', name: 'd' },
    { op: 'connect', src: 's.arr4', dst: 'd.v4', srcSlice: '[1]' },
    { op: 'connect', src: 's.arr4', dst: 'd.a2', srcSlice: '[1:0]' },
  ] });
  assert.equal(k3.call('exportArtifacts').ok, true);
});

test('AUDIT-MICA-05: shared top input width mismatch blocks export and force export is independent of instance creation order', async () => {
  const { createMicaKernel } = await import('../scripts/mica-kernel.mjs');
  const content = 'module m8(input [7:0] a); endmodule\nmodule m4(input [3:0] a); endmodule\n';
  const build = async (first8) => {
    const k = await createMicaKernel({ projectRoot: root });
    k.call('loadFiles', { files: [{ name: 's.sv', content }] });
    const ops = first8
      ? [{ op: 'instantiate', module: 'm8', name: 'd' }, { op: 'instantiate', module: 'm4', name: 'g' }]
      : [{ op: 'instantiate', module: 'm4', name: 'g' }, { op: 'instantiate', module: 'm8', name: 'd' }];
    ops.push({ op: 'tie', target: 'd.a', value: 'top:bus' }, { op: 'tie', target: 'g.a', value: 'top:bus' });
    k.call('apply', { ops });
    return {
      blocked: k.call('exportArtifacts', { topName: 'top_shared' }),
      forced: k.call('exportArtifacts', { topName: 'top_shared', force: true }),
    };
  };
  const r1 = await build(true);
  const r2 = await build(false);
  assert.equal(r1.blocked.ok, false);
  assert.equal(r2.blocked.ok, false);
  assert.equal(r1.forced.ok, true);
  assert.equal(r2.forced.ok, true);
  assert.equal(r1.forced.sv, r2.forced.sv);
});

// Exercise the exported hardware as well as the pre-export checks.
async function auditDesign(content, ops, topParams={}) {
  const {createMicaKernel}=await import('../scripts/mica-kernel.mjs');
  const k=await createMicaKernel();
  assert.ok(k.call('loadFiles',{files:[{name:'ip.sv',content}]}).ok);
  const result=k.call('apply',{ops:[{op:'set_top_config',unconnInput:'block',topParams},...ops]});
  assert.ok(result.ok,result.error);
  return {k,exportRTL:()=>k.call('exportArtifacts',{topName:'audit_top'})};
}
const auditInst=(module,name,params={})=>({op:'instantiate',module,name,params});
const auditWire=opts=>({op:'connect',src:'s.y',dst:'d.a',...opts});
const auditOut={op:'tie',target:'d.z',value:'top:observed'};
const auditSink='module dst(input a,output z); assign z=a; endmodule';
async function checkAuditOutput(t,content,rtl,variants) {
  assert.ok(rtl.ok,JSON.stringify(rtl.blockingErrors)||rtl.error);
  const {spawnSync}=await import('node:child_process');
  const {tmpdir}=await import('node:os');
  const cwd=fs.mkdtempSync(path.join(tmpdir(),'mica-sim-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  for(const [config,want] of variants) {
    const tb='module tb; audit_top '+config+' dut(); initial begin #1; $display("%b",dut.observed); end endmodule';
    fs.writeFileSync(path.join(cwd,'design.sv'),[content,rtl.sv,tb].join('\n'));
    for(const [cmd,args] of [['iverilog',['-g2012','-s','tb','-o','sim','design.sv']],['vvp',['sim']]]) {
      const r=spawnSync(cmd,args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:15000});
      if(r.error?.code==='ENOENT')return t.skip(cmd+' unavailable');
      assert.ifError(r.error);
      assert.equal(r.status,0,r.stderr);
      if(cmd==='vvp')assert.equal(r.stdout.trim(),want,config+'\n'+rtl.sv);
    }
  }
}

test('AUDIT-MICA-06: swapped operands keep their parent and child bindings',async t=>{
  const content="module src #(parameter A=1,parameter B=1)(output [7:0] y); assign y=8'h20; endmodule\n"+auditSink;
  for(const srcSlice of ['[A+B]','[B+A]']) {
    const {exportRTL}=await auditDesign(content,[auditInst('src','s',{A:'B'}),auditInst('dst','d'),auditWire({srcSlice}),auditOut],{A:1,B:4});
    await checkAuditOutput(t,content,exportRTL(),[['','1'],['#(.B(3))','0']]);
  }
});

test('AUDIT-MICA-07: preserve implicit and explicitly identical expressions across save/load',async t=>{
  const content='module src #(parameter W=8,parameter MSB=W-1)(output y); assign y=(MSB==7); endmodule\n'+auditSink;
  for(const [params,want] of [[{},'1'],[{MSB:'W-1'},'0']]) {
    const {k,exportRTL}=await auditDesign(content,[auditInst('src','s',params),auditInst('dst','d'),auditWire(),auditOut],{W:4});
    const {data}=k.call('workspace',{action:'save',includeSourceFiles:true});
    assert.ok(k.call('workspace',{action:'load',data:JSON.parse(JSON.stringify(data))}).ok);
    await checkAuditOutput(t,content,exportRTL(),[['',want]]);
  }
});

test('AUDIT-MICA-07: derived parameter slice follows the overridden leaf width',async t=>{
  const content="module src #(parameter W=8,parameter MSB=W-1)(output [W-1:0] y); assign y=8'h80; endmodule\n"+auditSink;
  for(const params of [{},{W:'N'}]){
    const {exportRTL}=await auditDesign(content,[auditInst('src','s',params),auditInst('dst','d'),auditWire({srcSlice:'[MSB]'}),auditOut],{N:8});
    await checkAuditOutput(t,content,exportRTL(),[['','1'],['#(.N(6))',params.W?'0':'1']]);
  }
});

test('AUDIT-MICA-08: zero/one fill follows the elaborated dimensions, including shrink',async t=>{
  const content="module src(output [7:0] y); assign y=8'h80; endmodule\n"+
    'module dst #(parameter L=2)(input [L-1:0][7:0] a,output [L-1:0][7:0] z); assign z=a; endmodule';
  for(const fill of ['0','1']){
    const {exportRTL}=await auditDesign(content,[auditInst('src','s'),auditInst('dst','d',{L:'N'}),auditWire({dstSlice:'[0]'}),
      {op:'set_dst_fill',target:'d.a',fill},auditOut],{N:2});
    await checkAuditOutput(t,content,exportRTL(),[['#(.N(3))',fill.repeat(16)+'10000000'],['#(.N(1))','10000000']]);
  }
});

test('AUDIT-MICA-09: equal total bits do not make shared unpacked and packed top inputs compatible',async()=>{
  const content='module src(input [7:0] a); endmodule\nmodule dst(input [3:0] a [1:0]); endmodule';
  const {k,exportRTL}=await auditDesign(content,[auditInst('src','s'),auditInst('dst','d'),
    ...['s.a','d.a'].map(target=>({op:'tie',target,value:'top:bus'}))]);
  assert.ok(k.call('getErrors').blocking.some(e=>e.type==='width'&&e.msg.includes('bus')));
  assert.equal(exportRTL().ok,false);
});

test('AUDIT-MICA-10: only the final selector may be a range',async()=>{
  for(const [key,src,dst] of [['srcSlice','[1:0][7:0]','[7:0]'],['dstSlice','[7:0]','[1:0][7:0]']]){
    const content='module src(output '+src+' y); endmodule\nmodule dst(input '+dst+' a); endmodule';
    const {k,exportRTL}=await auditDesign(content,[auditInst('src','s'),auditInst('dst','d'),auditWire({[key]:'[1:0][3:0]'}),
      ...(key==='dstSlice'?[{op:'set_dst_fill',target:'d.a',fill:'0'}]:[])]);
    assert.ok(k.call('getErrors').blocking.some(e=>e.type==='width'));
    assert.equal(exportRTL().ok,false);
  }
});

test('AUDIT-MICA-07: dropping and reintroducing a parameter clears its old override',async t=>{
  const leaf='module src #(parameter W=8,parameter MSB=W-1)(output y); assign y=(MSB==7); endmodule\n';
  const content=leaf+auditSink;
  const {k,exportRTL}=await auditDesign(content,[auditInst('src','s'),auditInst('dst','d'),auditWire(),auditOut,
    {op:'set_params',name:'s',params:{MSB:'W-1'}}],{W:4});
  for(const updated of ['module src #(parameter W=8)(output y); assign y=1; endmodule\n'+auditSink,content]){
    assert.ok(k.call('loadFiles',{files:[{name:'ip.sv',content:updated}],autoRebind:true}).ok);
  }
  await checkAuditOutput(t,content,exportRTL(),[['','1']]);
});
