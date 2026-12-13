const PROTOCOL_DEFS = {
// MICA Protocol Definitions
// Source: IP-XACT bus definitions from ARM (AR500-DA-10037-r1p8) and Accellera (1685-2009)
// Format per protocol:
//   family:       protocol family for display grouping (no scoring effect)
//   desc:         human-readable name with spec version
//   width:        { signalName: widthSpec } — '1'=1bit, N=fixed N bit, 'A'=ADDR_WIDTH, 'D'=DATA_WIDTH,
//                 'D/8','D/4' etc., 'I'=ID_WIDTH, or any algebraic like 'D*2'
//   required:     signals that must be present on both sides for a match (minimum set)
//   masterOuts:   set of signals driven by master (appear as output on manager/requester side)
//   slaveOuts:    set of signals driven by slave (appear as output on subordinate/completer side)
//   minMatch:     minimum fraction of required signals that must match for protocol identification
//
// Legend for direction columns in comments: M→S = master drives, S→M = slave drives, ph = phantom (clock/reset)
// ===========================================================================
// AMBA3 (r2p0)
// ===========================================================================

'AXI3': {
  family: 'AXI',
  desc: 'AMBA3 AXI r2p0',
  channels: [['aw','w','b'], ['ar','r']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // AW Channel
    awid:     'I',    awaddr:  'A',    awlen:    4,
    awsize:   3,      awburst: 2,      awlock:    2,
    awcache:  4,      awprot:  3,      awvalid:  '1',
    awready: '1',     awuser:  'U',
    // W Channel
    wid:     'I',     wdata:   'D',    wstrb:   'D/8',
    wlast:   '1',     wvalid:  '1',    wready:   '1',
    wuser:   'U',
    // B Channel
    bid:     'I',     bresp:   2,      bvalid:   '1',
    bready:  '1',     buser:   'U',
    // AR Channel
    arid:    'I',     araddr:  'A',    arlen:    4,
    arsize:  3,       arburst: 2,      arlock:   2,
    arcache: 4,       arprot:  3,      arvalid:  '1',
    arready: '1',     aruser:  'U',
    // R Channel
    rid:     'I',     rdata:   'D',    rresp:    2,
    rlast:   '1',     rvalid:  '1',    rready:   '1',
    ruser:   'U',
    // Global (phantom: in/in)
    aclk:    '1',     aclken:  '1',    aresetn:  '1',
  },
  required: ['awvalid','awready','awaddr','wvalid','wready','wdata','wstrb','wlast',
             'bvalid','bready','bresp','arvalid','arready','araddr','rvalid','rready','rdata','rresp','rlast',
             'aclk','aresetn'],
  optional: ['awid', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awprot', 
             'awuser', 'wid', 'wuser', 'bid', 'buser', 'arid', 'arlen', 'arsize', 
             'arburst', 'arlock', 'arcache', 'arprot', 'aruser', 'rid', 'ruser', 
             'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awlen','awsize','awburst','awlock','awcache','awprot','awuser',
                       'wvalid','wid','wdata','wstrb','wlast','wuser',
                       'bready',
                       'arvalid','arid','araddr','arlen','arsize','arburst','arlock','arcache','arprot','aruser',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready','rvalid','rid','rdata','rresp','rlast','ruser']),
  minMatch: 0.30,
},

// ===========================================================================
// AMBA4 (r0p0)
// ===========================================================================

'AXI4': {
  family: 'AXI',
  desc: 'AMBA4 AXI4 r0p0',
  channels: [['aw','w','b'], ['ar','r']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // AW Channel — WID removed from AXI3; AWLOCK → 1bit; AWLEN → 8bit; +QOS,REGION
    awid:     'I',    awaddr:  'A',    awlen:    8,
    awsize:   3,      awburst: 2,      awlock:   1,
    awcache:  4,      awprot:  3,      awqos:    4,
    awregion: 4,      awvalid: '1',    awready: '1',
    awuser:   'U',
    // W Channel — WID removed; WLAST required on slave
    wdata:    'D',    wstrb:   'D/8',  wlast:   '1',
    wvalid:   '1',    wready:  '1',    wuser:   'U',
    // B Channel
    bid:      'I',    bresp:   2,      bvalid:  '1',
    bready:   '1',    buser:   'U',
    // AR Channel — ARLOCK → 1bit; ARLEN → 8bit; +QOS,REGION
    arid:     'I',    araddr:  'A',    arlen:    8,
    arsize:   3,      arburst: 2,      arlock:   1,
    arcache:  4,      arprot:  3,      arqos:    4,
    arregion: 4,      arvalid: '1',    arready: '1',
    aruser:   'U',
    // R Channel
    rid:      'I',    rdata:   'D',    rresp:    2,
    rlast:    '1',    rvalid:  '1',    rready:   '1',
    ruser:    'U',
    // Global
    aclk:     '1',    aclken:  '1',    aresetn:  '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb','wlast',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp','rlast',
             'aclk','aresetn'],
  optional: ['awid', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awqos', 
             'awregion', 'awuser', 'wuser', 'bid', 'buser', 'arid', 'arlen', 'arsize', 
             'arburst', 'arlock', 'arcache', 'arqos', 'arregion', 'aruser', 'rid', 
             'ruser', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awlen','awsize','awburst','awlock','awcache','awprot','awqos','awregion','awuser',
                       'wvalid','wdata','wstrb','wlast','wuser',
                       'bready',
                       'arvalid','arid','araddr','arlen','arsize','arburst','arlock','arcache','arprot','arqos','arregion','aruser',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready','rvalid','rid','rdata','rresp','rlast','ruser']),
  minMatch: 0.30,
},

'AXI4-Lite': {
  family: 'AXI',
  desc: 'AMBA4 AXI4-Lite r0p0 — single-beat, register interface subset of AXI4',
  channels: [['aw','w','b'], ['ar','r']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // Illegal vs AXI4: AWLEN, AWSIZE, AWBURST, AWLOCK, AWCACHE, AWQOS, AWREGION, WLAST,
    //                 ARLEN, ARSIZE, ARBURST, ARLOCK, ARCACHE, ARQOS, ARREGION, RLAST
    // AW Channel
    awid:     'I',    awaddr:  'A',    awprot:   3,
    awvalid:  '1',    awready: '1',    awuser:   'U',
    // W Channel — no WLAST (single-beat)
    wdata:    'D',    wstrb:   'D/8',  wvalid:   '1',
    wready:   '1',    wuser:   'U',
    // B Channel
    bid:      'I',    bresp:   2,      bvalid:   '1',
    bready:   '1',    buser:   'U',
    // AR Channel
    arid:     'I',    araddr:  'A',    arprot:   3,
    arvalid:  '1',    arready: '1',    aruser:   'U',
    // R Channel — no RLAST
    rid:      'I',    rdata:   'D',    rresp:    2,
    rvalid:   '1',    rready:  '1',    ruser:    'U',
    // Global
    aclk:     '1',    aclken:  '1',    aresetn:  '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp',
             'aclk','aresetn'],
  optional: ['awid', 'awuser', 'wuser', 'bid', 'buser', 'arid', 'aruser', 'rid', 'ruser', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awprot','awuser',
                       'wvalid','wdata','wstrb','wuser',
                       'bready',
                       'arvalid','arid','araddr','arprot','aruser',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready','rvalid','rid','rdata','rresp','ruser']),
  minMatch: 0.35,
},

'AXI4-Stream': {
  family: 'AXI-Stream',
  desc: 'AMBA4 AXI4-Stream r0p0_1 — unidirectional point-to-point streaming',
  global: ['aclk', 'aclken', 'aresetn'],
  // Transmitter→Receiver (not master/slave); Tx drives valid/data, Rx drives ready
  width: {
    tvalid:   '1',    tready:  '1',    tdata:    'D',
    tstrb:    'D/8',  tkeep:   'D/8',  tlast:    '1',
    tid:      'I',    tdest:   'A',    tuser:    'U',
    twakeup:  '1',
    // Global
    aclk:     '1',    aclken:  '1',    aresetn:  '1',
  },
  required: ['tvalid','tready','tdata','aclk','aresetn'],
  optional: ['tstrb', 'tkeep', 'tlast', 'tid', 'tdest', 'tuser', 'twakeup', 'aclken'],
  masterOuts: new Set(['tvalid','tdata','tstrb','tkeep','tlast','tid','tdest','tuser','twakeup']),
  slaveOuts: new Set(['tready']),
  minMatch: 0.40,
},

'APB4': {
  family: 'APB',
  desc: 'AMBA4 APB4 r0p0 — extends APB3 with PPROT, PSTRB',
  global: ['pclk', 'pclken', 'presetn'],
  width: {
    // Requester→Completer
    paddr:    'A',    pprot:   3,       pselx:    '1',
    penable:  '1',    pwrite:  '1',     pwdata:   'D',
    pstrb:    'D/8',
    // Completer→Requester
    prdata:   'D',    pready:  '1',     pslverr:  '1',
    // Global
    pclk:     '1',    pclken:  '1',     presetn:  '1',
  },
  required: ['paddr','pselx','penable','pwrite','pwdata','prdata','pready','pslverr','pclk','presetn'],
  optional: ['pprot', 'pstrb', 'pclken'],
  masterOuts: new Set(['paddr','pprot','pselx','penable','pwrite','pwdata','pstrb']),
  slaveOuts: new Set(['prdata','pready','pslverr']),
  minMatch: 0.40,
},

'ACE-Lite': {
  family: 'ACE',
  desc: 'AMBA4 ACE-Lite r0p0 — I/O coherent, extends AXI4 with snoop/domain/barrier',
  channels: [['aw','w','b'], ['ar','r'], ['ac','cr','cd']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // AW Channel = AXI4 + AWDOMAIN, AWSNOOP, AWBAR
    awid:     'I',    awaddr:  'A',    awregion: 4,
    awdomain: 2,      awsnoop: 3,      awbar:    2,
    awlen:    8,      awsize:  3,      awburst:  2,
    awlock:   1,      awcache: 4,      awprot:   3,
    awqos:    4,      awvalid: '1',    awready:  '1',
    awuser:   'U',
    // W Channel = AXI4
    wdata:    'D',    wstrb:   'D/8',  wlast:    '1',
    wvalid:   '1',    wready:  '1',    wuser:    'U',
    // B Channel = AXI4
    bid:      'I',    bresp:   2,      bvalid:   '1',
    bready:   '1',    buser:   'U',
    // AR Channel = AXI4 + ARDOMAIN, ARSNOOP, ARBAR
    arid:     'I',    araddr:  'A',    arregion: 4,
    ardomain: 2,      arsnoop: 4,      arbar:    2,
    arlen:    8,      arsize:  3,      arburst:  2,
    arlock:   1,      arcache: 4,      arprot:   3,
    arqos:    4,      arvalid: '1',    arready:  '1',
    aruser:   'U',
    // R Channel = AXI4
    rid:      'I',    rdata:   'D',    rresp:    2,
    rlast:    '1',    rvalid:  '1',    rready:   '1',
    ruser:    'U',
    // Global
    aclk:     '1',    aclken:  '1',    aresetn:  '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb','wlast',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp','rlast',
             'aclk','aresetn'],
  optional: ['awid', 'awregion', 'awdomain', 'awsnoop', 'awbar', 'awlen', 'awsize', 
             'awburst', 'awlock', 'awcache', 'awqos', 'awuser', 'wuser', 'bid', 
             'buser', 'arid', 'arregion', 'ardomain', 'arsnoop', 'arbar', 'arlen', 
             'arsize', 'arburst', 'arlock', 'arcache', 'arqos', 'aruser', 'rid', 
             'ruser', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awregion','awdomain','awsnoop','awbar',
                       'awlen','awsize','awburst','awlock','awcache','awprot','awqos','awuser',
                       'wvalid','wdata','wstrb','wlast','wuser',
                       'bready',
                       'arvalid','arid','araddr','arregion','ardomain','arsnoop','arbar',
                       'arlen','arsize','arburst','arlock','arcache','arprot','arqos','aruser',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready','rvalid','rid','rdata','rresp','rlast','ruser']),
  minMatch: 0.30,
},

// ===========================================================================
// AMBA5 (r0p0)
// ===========================================================================

'AXI5': {
  family: 'AXI',
  desc: 'AMBA5 AXI5 r0p0 — extends ACE5-Lite, ACE signals illegal',
  channels: [['aw','w','b'], ['ar','r']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // AW Channel — ACE illegal: AWDOMAIN, AWSNOOP, AWUNIQUE, AWSTASH*, AWCMO
    awid:       'I',  awaddr:    'A',  awregion:   4,
    awlen:      8,    awsize:    3,    awburst:     2,
    awlock:     1,    awcache:   4,    awprot:      3,
    awqos:      4,    awvalid:  '1',   awready:    '1',
    awuser:     'U',  awtrace:   'U',  awloop:      '1',
    awmmusecsid:'U',  awmmusid:  'U',  awmmussid:   'U',
    awmmussidv: 'U',  awmmuatst: 'U',  awmmuflow:   '1',
    awnsaid:    'U',  awatop:    'U',  awmpam:      'U',
    awidunq:    '1',  awtagop:   4,
    // W Channel — no changes vs AXI4
    wdata:      'D',  wstrb:   'D/8',  wlast:       '1',
    wvalid:     '1',  wready:    '1',  wuser:       'U',
    // B Channel
    bid:        'I',  bresp:     2,    bvalid:      '1',
    bready:     '1',  buser:     'U',
    // AR Channel — ACE illegal: ARDOMAIN, ARSNOOP, ARUNIQUE
    arid:       'I',  araddr:    'A',  arregion:    4,
    arlen:      8,    arsize:    3,    arburst:      2,
    arlock:     1,    arcache:   4,    arprot:       3,
    arqos:      4,    arvalid:  '1',   arready:     '1',
    aruser:     'U',  artrace:   'U',  arloop:       '1',
    armmusecsid:'U',  armmusid: 'U',  armmussid:  'U',
    armmussidv: 'U',  armmuatst:'U',  armmuflow:  '1',
    arnsaid:    'U',  aratop:    'U',  armpam:       'U',
    aridunq:    '1',  artagop:   4,
    // R Channel
    rid:        'I',  rdata:     'D',  rresp:        2,
    rlast:      '1',  rvalid:    '1',  rready:       '1',
    ruser:      'U',  rtrace:    'U',  rloop:        '1',
    rnsaid:     'U',  ridunq:    '1',  rtagop:       4,
    // Global
    aclk:       '1',  aclken:    '1',  aresetn:      '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb','wlast',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp','rlast',
             'aclk','aresetn'],
  optional: ['awid', 'awregion', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 
             'awqos', 'awuser', 'awtrace', 'awloop', 'awmmusecsid', 'awmmusid', 
             'awmmussid', 'awmmussidv', 'awmmuatst', 'awmmuflow', 'awnsaid', 'awatop', 
             'awmpam', 'awidunq', 'awtagop', 'wuser', 'bid', 'buser', 'arid', 
             'arregion', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arqos', 
             'aruser', 'artrace', 'arloop', 'armmusecsid', 'armmusid', 'armmussid',
             'armmussidv', 'armmuatst', 'armmuflow', 'arnsaid', 'aratop', 'armpam',
             'aridunq', 'artagop', 'rid', 'ruser', 'rtrace', 'rloop',
             'rnsaid', 'ridunq', 'rtagop', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awregion','awlen','awsize','awburst','awlock','awcache','awprot','awqos','awuser',
                       'awtrace','awloop','awmmusecsid','awmmusid','awmmussid','awmmussidv','awmmuatst','awmmuflow',
                       'awnsaid','awatop','awmpam','awidunq','awtagop',
                       'wvalid','wdata','wstrb','wlast','wuser',
                       'bready',
                       'arvalid','arid','araddr','arregion','arlen','arsize','arburst','arlock','arcache','arprot','arqos','aruser',
                       'artrace','arloop','armmusecsid','armmusid','armussid','armussidv','armmuatst','armmuflow',
                       'arnsaid','aratop','armpam','aridunq','artagop',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready',
                      'rvalid','rid','rdata','rresp','rlast','ruser',
                      'rtrace','rloop','rmmusecsid','rmmusid','rmmussid','rmmussidv','rmmuatst','rmmuflow',
                      'rnsaid','ratop','rmpam','ridunq','rtagop']),
  minMatch: 0.25, // many optional sideband signals
},

'AXI5-Lite': {
  family: 'AXI',
  desc: 'AMBA5 AXI5-Lite r0p0 — single-beat register interface, extends AXI5',
  channels: [['aw','w','b'], ['ar','r']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // AW Channel — illegal: AWREGION, AWLEN, AWBURST, AWLOCK, AWCACHE, AWQOS,
    //   AWDOMAIN, AWSNOOP, AWUNIQUE, AWSTASH*, AWLOOP, AWMMU*, AWNSAID,
    //   AWATOP, AWMPAM, AWCMO, AWTAGOP
    awid:       'I',  awaddr:    'A',  awsize:       3,
    awprot:     3,    awvalid:  '1',   awready:     '1',
    awuser:     'U',  awtrace:   'U',  awidunq:      '1',
    // W Channel — illegal: WLAST
    wdata:      'D',  wstrb:   'D/8',  wvalid:       '1',
    wready:     '1',  wuser:     'U',
    // B Channel
    bid:        'I',  bresp:     2,    bvalid:       '1',
    bready:     '1',  buser:     'U',
    // AR Channel — illegal: ARREGION, ARLEN, ARBURST, ARLOCK, ARCACHE, ARQOS,
    //   ARDOMAIN, ARSNOOP, ARUNIQUE, ARLOOP, ARMMU*, ARNSAID, ARATOP, ARMPAM, ARTAGOP
    arid:       'I',  araddr:    'A',  arsize:       3,
    arprot:     3,    arvalid:  '1',   arready:     '1',
    aruser:     'U',  artrace:   'U',  aridunq:      '1',
    // R Channel — illegal: RLAST, RLOOP, RMMU*, RNSAID, RATOP, RMPAM, RTAGOP
    rid:        'I',  rdata:     'D',  rresp:        2,
    rvalid:     '1',  rready:    '1',  ruser:        'U',
    rtrace:     'U',  ridunq:    '1',
    // Global
    aclk:       '1',  aclken:    '1',  aresetn:      '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp',
             'aclk','aresetn'],
  optional: ['awid', 'awsize', 'awuser', 'awtrace', 'awidunq', 'wuser', 'bid', 'buser', 
             'arid', 'arsize', 'aruser', 'artrace', 'aridunq', 'rid', 'ruser', 
             'rtrace', 'ridunq', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awsize','awprot','awuser','awtrace','awidunq',
                       'wvalid','wdata','wstrb','wuser',
                       'bready',
                       'arvalid','arid','araddr','arsize','arprot','aruser','artrace','aridunq',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready',
                      'rvalid','rid','rdata','rresp','ruser','rtrace','ridunq']),
  minMatch: 0.35,
},

'AXI5-Stream': {
  family: 'AXI-Stream',
  desc: 'AMBA5 AXI5-Stream r0p0 — enhanced stream with wakeup and parity signals',
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    tvalid:   '1',    tready:  '1',    tdata:    'D',
    tstrb:    'D/8',  tkeep:   'D/8',  tlast:    '1',
    tid:      'I',    tdest:   'A',    tuser:    'U',
    twakeup:  '1',    tparity: '1',
    // Global
    aclk:     '1',    aclken:  '1',    aresetn:  '1',
  },
  required: ['tvalid','tready','tdata','aclk','aresetn'],
  optional: ['tstrb', 'tkeep', 'tlast', 'tid', 'tdest', 'tuser', 'twakeup', 'tparity', 'aclken'],
  masterOuts: new Set(['tvalid','tdata','tstrb','tkeep','tlast','tid','tdest','tuser','twakeup','tparity']),
  slaveOuts: new Set(['tready']),
  minMatch: 0.35,
},

'APB5': {
  family: 'APB',
  desc: 'AMBA5 APB5 r0p0 — extends APB4 with wakeup, user, RME (PNSE), subsystem ID',
  global: ['pclk', 'pclken', 'presetn'],
  width: {
    // Requester→Completer
    paddr:      'A',  pprot:     3,    pnse:       '1',
    psubsysid:  'U',  pselx:     '1',  penable:    '1',
    pwrite:     '1',  pwdata:    'D',  pstrb:     'D/8',
    pwakeup:    '1',  pauser:    'U',  pwuser:     'U',
    // Completer→Requester
    prdata:     'D',  pready:    '1',  pslverr:    '1',
    pruser:     'U',  pbuser:    'U',
    // Global
    pclk:       '1',  pclken:    '1',  presetn:    '1',
  },
  required: ['paddr','pselx','penable','pwrite','pwdata','prdata','pready','pslverr','pclk','presetn'],
  optional: ['pprot', 'pnse', 'psubsysid', 'pstrb', 'pwakeup', 'pauser', 'pwuser', 'pruser', 'pbuser', 'pclken'],
  masterOuts: new Set(['paddr','pprot','pnse','psubsysid','pselx','penable','pwrite','pwdata','pstrb','pwakeup','pauser','pwuser']),
  slaveOuts: new Set(['prdata','pready','pslverr','pruser','pbuser']),
  minMatch: 0.35,
},

'AHB5-Initiator': {
  family: 'AHB',
  desc: 'AMBA5 AHB5 r0p0 — initiator side (manager→subordinate)',
  global: ['hclk', 'hclken', 'hresetn'],
  width: {
    // Manager→Subordinate
    haddr:    'A',    hburst:   3,      hmastlock: '1',
    hprot:    7,      hsize:    3,      hnonsec:   '1',
    hexcl:    '1',    hmaster:  4,      htrans:    2,
    hwrite:   '1',    hwdata:   'D',    hwstrb:   'D/8',
    hauser:   'U',    hwuser:   'U',
    // Subordinate→Manager
    hrdata:   'D',    hready:   '1',    hreadyout: '1',   hresp:     1,
    hsel:     '1',    hexokay:  '1',    hruser:   'U',    hbuser:    'U',
    // Global
    hclk:     '1',    hclken:   '1',    hresetn:   '1',
  },
  required: ['haddr','hburst','hsize','htrans','hwrite','hwdata','hrdata','hready','hresp','hclk','hresetn'],
  optional: ['hsel', 'hreadyout', 'hmastlock', 'hprot', 'hnonsec', 'hexcl', 'hmaster', 'hwstrb', 'hauser', 
             'hwuser', 'hexokay', 'hruser', 'hbuser', 'hclken'],
  masterOuts: new Set(['hsel','haddr','hburst','hmastlock','hprot','hsize','hnonsec','hexcl','hmaster','htrans','hwrite','hwdata','hwstrb','hauser','hwuser']),
  slaveOuts: new Set(['hrdata','hready','hreadyout','hresp','hexokay','hruser','hbuser']),
  minMatch: 0.35,
},

'ACE5-Lite': {
  family: 'ACE',
  desc: 'AMBA5 ACE5-Lite r0p0 — extends ACE5-LiteDVM, adds all AXI5 signals + ACE snoop/domain/barrier/stash',
  channels: [['aw','w','b'], ['ar','r'], ['ac','cr','cd']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // AW Channel — ACE5-LiteDVM + stash
    awid:          'I', awaddr:       'A', awregion:      4,
    awlen:         8,   awsize:       3,   awburst:        2,
    awlock:        1,   awcache:      4,   awprot:         3,
    awqos:         4,   awvalid:     '1',  awready:       '1',
    awuser:        'U', awdomain:     2,   awsnoop:        4,
    awstashnid:    'U', awstashniden: '1', awstashlpid:    'U',
    awstashlpiden: '1', awtrace:      'U', awloop:         '1',
    awmmusecsid:   'U', awmmusid:     'U', awmmussid:      'U',
    awmmussidv:    'U', awmmuatst:    'U', awmmuflow:      '1',
    awnsaid:       'U', awatop:       'U', awmpam:         'U',
    awidunq:       '1', awcmo:        'U', awtagop:        4,
    // W Channel
    wdata:         'D', wstrb:      'D/8', wlast:          '1',
    wvalid:        '1', wready:       '1', wuser:          'U',
    // B Channel
    bid:           'I', bresp:        2,   bvalid:         '1',
    bready:        '1', buser:        'U',
    // AR Channel
    arid:          'I', araddr:       'A', arregion:       4,
    arlen:         8,   arsize:       3,   arburst:         2,
    arlock:        1,   arcache:      4,   arprot:          3,
    arqos:         4,   arvalid:     '1',  arready:        '1',
    aruser:        'U', ardomain:     2,   arsnoop:         4,
    artrace:       'U', arloop:       '1', armusecsid:     'U',
    armusid:       'U', armussid:     'U', armussidv:      'U',
    armuatst:      'U', armuflow:     '1', arnsaid:        'U',
    aratop:        'U', armpam:       'U', aridunq:        '1',
    artagop:       4,
    // R Channel
    rid:           'I', rdata:        'D', rresp:           2,
    rlast:         '1', rvalid:       '1', rready:         '1',
    ruser:         'U', rtrace:       'U', rloop:          '1',
    rmmusecsid:    'U', rmmusid:      'U', rmmussid:       'U',
    rmmussidv:     'U', rmmuatst:     'U', rmmuflow:       '1',
    rnsaid:        'U', ratop:        'U', rmpam:          'U',
    ridunq:        '1', rtagop:       4,
    // Global
    aclk:          '1', aclken:       '1', aresetn:        '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb','wlast',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp','rlast',
             'aclk','aresetn'],
  optional: ['awid', 'awregion', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 
             'awqos', 'awuser', 'awdomain', 'awsnoop', 'awstashnid', 'awstashniden', 
             'awstashlpid', 'awstashlpiden', 'awtrace', 'awloop', 'awmmusecsid', 
             'awmmusid', 'awmmussid', 'awmmussidv', 'awmmuatst', 'awmmuflow', 
             'awnsaid', 'awatop', 'awmpam', 'awidunq', 'awcmo', 'awtagop', 'wuser', 
             'bid', 'buser', 'arid', 'arregion', 'arlen', 'arsize', 'arburst', 
             'arlock', 'arcache', 'arqos', 'aruser', 'ardomain', 'arsnoop', 'artrace', 
             'arloop', 'armusecsid', 'armusid', 'armussid', 'armussidv', 'armuatst', 
             'armuflow', 'arnsaid', 'aratop', 'armpam', 'aridunq', 'artagop', 'rid', 
             'ruser', 'rtrace', 'rloop', 'rmmusecsid', 'rmmusid', 'rmmussid', 
             'rmmussidv', 'rmmuatst', 'rmmuflow', 'rnsaid', 'ratop', 'rmpam', 'ridunq', 
             'rtagop', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awregion','awdomain','awsnoop',
                       'awstashnid','awstashniden','awstashlpid','awstashlpiden',
                       'awlen','awsize','awburst','awlock','awcache','awprot','awqos','awuser',
                       'awtrace','awloop','awmmusecsid','awmmusid','awmmussid','awmmussidv','awmmuatst','awmmuflow',
                       'awnsaid','awatop','awmpam','awidunq','awcmo','awtagop',
                       'wvalid','wdata','wstrb','wlast','wuser',
                       'bready',
                       'arvalid','arid','araddr','arregion','ardomain','arsnoop',
                       'arlen','arsize','arburst','arlock','arcache','arprot','arqos','aruser',
                       'artrace','arloop','armmusecsid','armmusid','armussid','armussidv','armmuatst','armmuflow',
                       'arnsaid','aratop','armpam','aridunq','artagop',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready',
                      'rvalid','rid','rdata','rresp','rlast','ruser',
                      'rtrace','rloop','rmmusecsid','rmmusid','rmmussid','rmmussidv','rmmuatst','rmmuflow',
                      'rnsaid','ratop','rmpam','ridunq','rtagop']),
  minMatch: 0.25,
},

'ATB': {
  family: 'ATB',
  desc: 'AMBA5 ATB r0p0 — ARM Trace Bus',
  global: ['atclk', 'atclken', 'atresetn'],
  width: {
    atvalid: '1', atready: '1', atdata: 'D',
    atid:    'I', atbytes: 'D/8',
    // Global
    atclk:   '1', atclken: '1', atresetn: '1',
  },
  required: ['atvalid','atready','atdata','atid','atbytes','atclk','atresetn'],
  optional: ['atclken'],
  masterOuts: new Set(['atvalid','atdata','atid','atbytes']),
  slaveOuts: new Set(['atready']),
  minMatch: 0.50,
},

// ===========================================================================
// AMBA2 (r3p0)
// Note: IP-XACT AMBA2 AHB has no _rtl.xml with signal lists in the AR500 archive.
// Signal definitions here are from the AMBA2 specification.
// ===========================================================================

'AHB': {
  family: 'AHB',
  desc: 'AMBA2 AHB r3p0',
  global: ['hclk', 'hresetn'],
  width: {
    // Master→Slave
    haddr:    'A', hburst:  3, hprot:   4,
    hsize:    3,  htrans:  2, hwrite:  '1',
    hwdata:   'D',
    // Slave→Master
    hrdata:   'D', hready:  '1', hresp:   2,
    // Global
    hclk:     '1', hresetn: '1',
  },
  required: ['haddr','hburst','hprot','hsize','htrans','hwrite','hwdata','hrdata','hready','hresp','hclk','hresetn'],
  optional: [],
  masterOuts: new Set(['haddr','hburst','hprot','hsize','htrans','hwrite','hwdata']),
  slaveOuts: new Set(['hrdata','hready','hresp']),
  minMatch: 0.40,
},

'AHB-Lite': {
  family: 'AHB',
  desc: 'AMBA2 AHB-Lite r3p0 — simplified AHB without SPLIT/RETRY, reduced signals',
  global: ['hclk', 'hresetn'],
  width: {
    haddr:    'A', hsize:   3,  htrans:   2,
    hwrite:   '1', hwdata:  'D',
    hrdata:   'D', hready:  '1', hresp:    '1',
    hclk:     '1', hresetn: '1',
  },
  required: ['haddr','hsize','htrans','hwrite','hwdata','hrdata','hready','hresp','hclk','hresetn'],
  optional: [],
  masterOuts: new Set(['haddr','hsize','htrans','hwrite','hwdata']),
  slaveOuts: new Set(['hrdata','hready','hresp']),
  minMatch: 0.45,
},

'APB': {
  family: 'APB',
  desc: 'AMBA2 APB3 r3p0',
  global: ['pclk', 'presetn'],
  width: {
    paddr:    'A', pselx:  '1', penable: '1',
    pwrite:   '1', pwdata: 'D',
    prdata:   'D', pready: '1', pslverr: '1',
    pclk:     '1', presetn:'1',
  },
  required: ['paddr','pselx','penable','pwrite','pwdata','prdata','pclk','presetn'],
  optional: ['pready', 'pslverr'],
  masterOuts: new Set(['paddr','pselx','penable','pwrite','pwdata']),
  slaveOuts: new Set(['prdata','pready','pslverr']),
  minMatch: 0.45,
},

// ===========================================================================
// CHI (AMBA5) — placeholder; each node type has different signals
// CHI uses FLIT-based communication with different channels per issue revision.
// Full CHI signal lists are very large and protocol-specific.
// Define these on demand based on the specific CHI issue variant used.
// ===========================================================================

// ===========================================================================

'LPI': {
  family: 'ARM-Power',
  desc: 'AMBA3 LPI r3p0 — Low Power Interface',
  global: ['clk', 'clken', 'resetn'],
  width: {
    clk: '1',
    clken: '1',
    resetn: '1',
    csysreq: '1',
    csysack: '1',
    cactive: '1',
  },
  required: ['csysreq', 'csysack'],
  optional: ['clk', 'clken', 'resetn', 'cactive'],
  masterOuts: new Set(['csysreq']),
  slaveOuts: new Set(['csysack', 'cactive']),
  minMatch: 0.4,
},

'P-Channel': {
  family: 'ARM-Power',
  desc: 'AMBA4 P-Channel r0p0 — Power state handshake',
  global: ['resetn'],
  width: {
    resetn: '1',
    pstate: 'A',
    preq: '1',
    paccept: '1',
    pdeny: '1',
    pactive: 'A',
  },
  required: ['pstate', 'preq', 'paccept'],
  optional: ['resetn', 'pdeny', 'pactive'],
  masterOuts: new Set(['pstate', 'preq']),
  slaveOuts: new Set(['paccept', 'pdeny', 'pactive']),
  minMatch: 0.4,
},

'Q-Channel': {
  family: 'ARM-Power',
  desc: 'AMBA4 Q-Channel r0p0 — Quiescence handshake',
  global: [],
  width: {
    qreqn: '1',
    qacceptn: '1',
    qdeny: '1',
    qactive: '1',
  },
  required: ['qreqn', 'qacceptn'],
  optional: ['qdeny', 'qactive'],
  masterOuts: new Set(['qreqn']),
  slaveOuts: new Set(['qacceptn', 'qdeny', 'qactive']),
  minMatch: 0.4,
},

'ACE': {
  family: 'ACE',
  desc: 'AMBA4 ACE r0p0 — Full ACE with snoop channels',
  channels: [['aw','w','b'], ['ar','r'], ['ac','cr','cd']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    awid: 'I',
    awaddr: 'A',
    awregion: 4,
    awdomain: 2,
    awsnoop: 3,
    awbar: 2,
    awunique: '1',
    awlen: 8,
    awsize: 3,
    awburst: 2,
    awlock: '1',
    awcache: 4,
    awprot: 3,
    awqos: 4,
    awvalid: '1',
    awready: '1',
    awuser: 'U',
    wdata: 'D',
    wstrb: 'D/8',
    wlast: '1',
    wvalid: '1',
    wready: '1',
    wuser: 'U',
    bid: 'I',
    bresp: 2,
    bvalid: '1',
    bready: '1',
    buser: 'U',
    arid: 'I',
    araddr: 'A',
    arregion: 4,
    ardomain: 2,
    arsnoop: 4,
    arbar: 2,
    arlen: 8,
    arsize: 3,
    arburst: 2,
    arlock: '1',
    arcache: 4,
    arprot: 3,
    arqos: 4,
    arvalid: '1',
    arready: '1',
    aruser: 'U',
    rid: 'I',
    rdata: 'D',
    rresp: 4,
    rlast: '1',
    rvalid: '1',
    rready: '1',
    ruser: 'U',
    acaddr: 'A',
    acsnoop: 4,
    acprot: 3,
    acvalid: '1',
    acready: '1',
    crresp: 5,
    crvalid: '1',
    crready: '1',
    cddata: 'D',
    cdlast: '1',
    cdvalid: '1',
    cdready: '1',
    rack: '1',
    wack: '1',
    aclk: '1',
    aclken: '1',
    aresetn: '1',
  },
  required: ['awvalid', 'awready', 'awaddr', 'awprot', 'awdomain', 'wvalid', 'wready', 'wdata', 'wstrb', 'wlast', 'bvalid', 'bready', 'bresp', 'arvalid', 'arready', 'araddr', 'arprot', 'ardomain', 'arsnoop', 'rvalid', 'rready', 'rdata', 'rresp', 'rlast', 'acvalid', 'acready', 'acaddr', 'acprot', 'crvalid', 'crready', 'crresp', 'aclk', 'aresetn'],
  optional: ['awid', 'awregion', 'awsnoop', 'awbar', 'awunique', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awqos', 'awuser', 'wuser', 'bid', 'buser', 'arid', 'arregion', 'arbar', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arqos', 'aruser', 'rid', 'ruser', 'acsnoop', 'cddata', 'cdlast', 'cdvalid', 'cdready', 'rack', 'wack', 'aclken'],
  masterOuts: new Set(['awvalid', 'awid', 'awaddr', 'awregion', 'awdomain', 'awsnoop', 'awbar', 'awunique', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awprot', 'awqos', 'awuser', 'wvalid', 'wdata', 'wstrb', 'wlast', 'wuser', 'bready', 'arvalid', 'arid', 'araddr', 'arregion', 'ardomain', 'arsnoop', 'arbar', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arprot', 'arqos', 'aruser', 'rready', 'acready', 'crready', 'cdready', 'rack', 'wack']),
  slaveOuts: new Set(['awready', 'wready', 'bvalid', 'bid', 'bresp', 'buser', 'arready', 'rvalid', 'rid', 'rdata', 'rresp', 'rlast', 'ruser', 'acvalid', 'acaddr', 'acsnoop', 'acprot', 'crvalid', 'crresp', 'cddata', 'cdlast', 'cdvalid']),
  minMatch: 0.25,
},

'ACP': {
  family: 'ACE',
  desc: 'AMBA4 ACP r0p0 — Accelerator Coherency Port (ACE-Lite subset, 128-bit)',
  channels: [['aw','w','b'], ['ar','r']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    awid: 'I',
    awaddr: 'A',
    awregion: 4,
    awdomain: 2,
    awsnoop: 3,
    awbar: 2,
    awlen: 8,
    awsize: 3,
    awburst: 2,
    awlock: '1',
    awcache: 4,
    awprot: 3,
    awqos: 4,
    awvalid: '1',
    awready: '1',
    awuser: 'U',
    wdata: 'D',
    wstrb: 'D/8',
    wlast: '1',
    wvalid: '1',
    wready: '1',
    wuser: 'U',
    bid: 'I',
    bresp: 2,
    bvalid: '1',
    bready: '1',
    buser: 'U',
    arid: 'I',
    araddr: 'A',
    arregion: 4,
    ardomain: 2,
    arsnoop: 4,
    arbar: 2,
    arlen: 8,
    arsize: 3,
    arburst: 2,
    arlock: '1',
    arcache: 4,
    arprot: 3,
    arqos: 4,
    arvalid: '1',
    arready: '1',
    aruser: 'U',
    rid: 'I',
    rdata: 'D',
    rresp: 2,
    rlast: '1',
    rvalid: '1',
    rready: '1',
    ruser: 'U',
    aclk: '1',
    aclken: '1',
    aresetn: '1',
  },
  required: ['awvalid', 'awready', 'awaddr', 'awdomain', 'wvalid', 'wready', 'wdata', 'wstrb', 'wlast', 'bvalid', 'bready', 'bresp', 'arvalid', 'arready', 'araddr', 'ardomain', 'arsnoop', 'rvalid', 'rready', 'rdata', 'rresp', 'rlast', 'aclk', 'aresetn'],
  optional: ['awid', 'awregion', 'awsnoop', 'awbar', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awprot', 'awqos', 'awuser', 'wuser', 'bid', 'buser', 'arid', 'arregion', 'arbar', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arprot', 'arqos', 'aruser', 'rid', 'ruser', 'aclken'],
  masterOuts: new Set(['awvalid', 'awid', 'awaddr', 'awregion', 'awdomain', 'awsnoop', 'awbar', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awprot', 'awqos', 'awuser', 'wvalid', 'wdata', 'wstrb', 'wlast', 'wuser', 'bready', 'arvalid', 'arid', 'araddr', 'arregion', 'ardomain', 'arsnoop', 'arbar', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arprot', 'arqos', 'aruser', 'rready']),
  slaveOuts: new Set(['awready', 'wready', 'bvalid', 'bid', 'bresp', 'buser', 'arready', 'rvalid', 'rid', 'rdata', 'rresp', 'rlast', 'ruser']),
  minMatch: 0.25,
},

'CXS': {
  family: 'CXS',
  desc: 'AMBA5 CXS r0p0 — Credit-based Streaming',
  global: ['clk', 'clken', 'resetn'],
  width: {
    clk: '1',
    clken: '1',
    resetn: '1',
    cxsvalid: '1',
    cxsdata: 'D',
    cxscntl: 'D/8',
    cxslast: '1',
    cxsprcltype: 3,
    cxssrcid: 'I',
    cxstgtid: 'I',
    cxsuser: 'U',
    cxscrdrtn: '1',
    cxsactivereq: '1',
    cxsactiveack: '1',
    cxscrdgnt: '1',
    cxsdeacthint: '1',
  },
  required: ['cxsvalid', 'cxsdata', 'cxscrdgnt'],
  optional: ['clk', 'clken', 'resetn', 'cxscntl', 'cxslast', 'cxsprcltype', 'cxssrcid', 'cxstgtid', 'cxsuser', 'cxscrdrtn', 'cxsactivereq', 'cxsactiveack', 'cxsdeacthint'],
  masterOuts: new Set(['cxsvalid', 'cxsdata', 'cxscntl', 'cxslast', 'cxsprcltype', 'cxssrcid', 'cxstgtid', 'cxsuser', 'cxscrdrtn', 'cxsactivereq']),
  slaveOuts: new Set(['cxscrdgnt', 'cxsactiveack', 'cxsdeacthint']),
  minMatch: 0.35,
},

'CXS-Lite': {
  family: 'CXS',
  desc: 'AMBA5 CXS-Lite r0p0 — Simplified credit-based streaming (no packets)',
  global: ['clk', 'clken', 'resetn'],
  width: {
    clk: '1',
    clken: '1',
    resetn: '1',
    cxsvalid: '1',
    cxsdata: 'D',
    cxssrcid: 'I',
    cxstgtid: 'I',
    cxsuser: 'U',
    cxscrdrtn: '1',
    cxsactivereq: '1',
    cxsactiveack: '1',
    cxscrdgnt: '1',
    cxsdeacthint: '1',
  },
  required: ['cxsvalid', 'cxsdata', 'cxscrdgnt'],
  optional: ['clk', 'clken', 'resetn', 'cxssrcid', 'cxstgtid', 'cxsuser', 'cxscrdrtn', 'cxsactivereq', 'cxsactiveack', 'cxsdeacthint'],
  masterOuts: new Set(['cxsvalid', 'cxsdata', 'cxssrcid', 'cxstgtid', 'cxsuser', 'cxscrdrtn', 'cxsactivereq']),
  slaveOuts: new Set(['cxscrdgnt', 'cxsactiveack', 'cxsdeacthint']),
  minMatch: 0.35,
},

'GFB': {
  family: 'GFB',
  desc: 'AMBA5 GFB r0p0 — Generic Flash Bus',
  global: ['fclk', 'fclken', 'fresetn'],
  width: {
    fclk: '1',
    fclken: '1',
    fresetn: '1',
    faddr: 'A',
    fcmd: 3,
    fwdata: 'D',
    fabort: '1',
    frdata: 'D',
    fready: '1',
    fresp: '1',
  },
  required: ['faddr', 'fcmd', 'fwdata', 'frdata', 'fready', 'fresp'],
  optional: ['fclk', 'fclken', 'fresetn', 'fabort'],
  masterOuts: new Set(['faddr', 'fcmd', 'fwdata', 'fabort']),
  slaveOuts: new Set(['frdata', 'fready', 'fresp']),
  minMatch: 0.35,
},

'LTI': {
  family: 'LTI',
  desc: 'AMBA5 LTI r0p3 — Local Translation Interface',
  global: ['clk', 'clken', 'resetn'],
  width: {
    clk: '1',
    clken: '1',
    resetn: '1',
    lavalid: '1',
    lavc: 'I',
    lacredit: 'I',
    laid: 'I',
    laogv: '1',
    laog: 'I',
    laflow: 2,
    lammu: '1',
    lasecsid: 'I',
    lasid: 'I',
    lassidv: '1',
    lassid: 'I',
    lapm: '1',
    lapasunknown: '1',
    lapas: 'A',
    lapriv: '1',
    lainst: '1',
    laaddr: 'A',
    latrans: 4,
    laattr: 4,
    laloop: 'U',
    latlbloc: 'U',
    lauser: 'U',
    laident: '1',
    lrvalid: '1',
    lrvc: 'I',
    lrcredit: 'I',
    lrid: 'I',
    lrctag: 'I',
    lrresp: 3,
    lrpas: 'A',
    lraddr: 'A',
    lrattr: 4,
    lrhwattr: 4,
    lrmpam: 'U',
    lrmecid: 'U',
    lrsize: 6,
    lripav: '1',
    lripa: 'A',
    lrloop: 'U',
    lruser: 'U',
    lcvalid: '1',
    lccredit: '1',
    lcctag: 'I',
    lcuser: 'U',
    ltvalid: '1',
    ltcredit: '1',
    ltctag: 'I',
    ltuser: 'U',
    lmopenreq: '1',
    lmopenack: '1',
    lmactive: '1',
    lmaskclose: '1',
  },
  required: ['lavalid', 'lamu', 'laogv', 'lapas', 'laaddr', 'latrans', 'laattr', 'lacredit', 'lrvalid', 'lrctag', 'lrresp', 'lrpas', 'lraddr', 'lrattr', 'lrhwattr', 'lrcredit', 'lcvalid', 'lcctag', 'lccredit', 'lmopenreq', 'lmopenack', 'lmactive', 'lmaskclose'],
  optional: ['clk', 'clken', 'resetn', 'lavc', 'laid', 'laog', 'laflow', 'lasecsid', 'lasid', 'lassidv', 'lassid', 'lapm', 'lapasunknown', 'lapriv', 'lainst', 'laloop', 'latlbloc', 'lauser', 'laident', 'lrvc', 'lrid', 'lrmpam', 'lrmecid', 'lrsize', 'lripav', 'lripa', 'lrloop', 'lruser', 'lcuser', 'ltvalid', 'ltcredit', 'ltctag', 'ltuser'],
  masterOuts: new Set(['lavalid', 'laogv', 'lamu', 'lapas', 'laaddr', 'latrans', 'laattr', 'lapm', 'lapasunknown', 'lapriv', 'lainst', 'laident', 'lavc', 'laid', 'laog', 'laflow', 'lasecsid', 'lasid', 'lassidv', 'lassid', 'laloop', 'latlbloc', 'lauser', 'lrcredit', 'lcvalid', 'lcctag', 'lcuser', 'ltcredit', 'lmopenreq', 'lmactive']),
  slaveOuts: new Set(['lacredit', 'lrvalid', 'lrctag', 'lrresp', 'lrpas', 'lraddr', 'lrattr', 'lrhwattr', 'lrvc', 'lrid', 'lrmpam', 'lrmecid', 'lrsize', 'lripav', 'lripa', 'lrloop', 'lruser', 'lccredit', 'ltvalid', 'ltctag', 'ltuser', 'lmopenack', 'lmaskclose']),
  minMatch: 0.2,
},

'ACE5': {
  family: 'ACE',
  desc: 'AMBA5 ACE5 r0p0 — Full ACE5 with snoop and stash',
  channels: [['aw','w','b'], ['ar','r'], ['ac','cr','cd']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    awid: 'I',
    awaddr: 'A',
    awregion: 4,
    awdomain: 2,
    awsnoop: 4,
    awbar: 2,
    awunique: '1',
    awstashnid: 'U',
    awstashniden: '1',
    awstashlpid: 'U',
    awstashlpiden: '1',
    awlen: 8,
    awsize: 3,
    awburst: 2,
    awlock: '1',
    awcache: 4,
    awprot: 3,
    awqos: 4,
    awvalid: '1',
    awready: '1',
    awuser: 'U',
    awtrace: 'U',
    awloop: '1',
    awmusecsid: 'U',
    awusid: 'U',
    awussid: 'U',
    awussidv: 'U',
    awuatst: 'U',
    awuflow: '1',
    awnsaid: 'U',
    awmpam: 'U',
    awidunq: '1',
    awcmo: 'U',
    awtagop: 4,
    wdata: 'D',
    wstrb: 'D/8',
    wlast: '1',
    wvalid: '1',
    wready: '1',
    wuser: 'U',
    bid: 'I',
    bresp: 2,
    bvalid: '1',
    bready: '1',
    buser: 'U',
    arid: 'I',
    araddr: 'A',
    arregion: 4,
    ardomain: 2,
    arsnoop: 4,
    arbar: 2,
    arlen: 8,
    arsize: 3,
    arburst: 2,
    arlock: '1',
    arcache: 4,
    arprot: 3,
    arqos: 4,
    arvalid: '1',
    arready: '1',
    aruser: 'U',
    artrace: 'U',
    arloop: '1',
    armusecsid: 'U',
    arusid: 'U',
    arussid: 'U',
    arussidv: 'U',
    aruatst: 'U',
    aruflow: '1',
    arnsaid: 'U',
    armpam: 'U',
    aridunq: '1',
    artagop: 4,
    rid: 'I',
    rdata: 'D',
    rresp: 4,
    rlast: '1',
    rvalid: '1',
    rready: '1',
    ruser: 'U',
    rtrace: 'U',
    rloop: '1',
    rmusecsid: 'U',
    rusid: 'U',
    russid: 'U',
    russidv: 'U',
    ruatst: 'U',
    ruflow: '1',
    rnsaid: 'U',
    rmpam: 'U',
    ridunq: '1',
    rtagop: 4,
    acaddr: 'A',
    acsnoop: 4,
    acprot: 3,
    acvalid: '1',
    acready: '1',
    crresp: 5,
    crvalid: '1',
    crready: '1',
    cddata: 'D',
    cdlast: '1',
    cdvalid: '1',
    cdready: '1',
    aclk: '1',
    aclken: '1',
    aresetn: '1',
  },
  required: ['awvalid', 'awready', 'awaddr', 'awprot', 'awdomain', 'wvalid', 'wready', 'wdata', 'wstrb', 'wlast', 'bvalid', 'bready', 'bresp', 'arvalid', 'arready', 'araddr', 'arprot', 'ardomain', 'arsnoop', 'rvalid', 'rready', 'rdata', 'rresp', 'rlast', 'acvalid', 'acready', 'acaddr', 'acprot', 'crvalid', 'crready', 'crresp', 'aclk', 'aresetn'],
  optional: ['awid', 'awregion', 'awsnoop', 'awbar', 'awunique', 'awstashnid', 'awstashniden', 'awstashlpid', 'awstashlpiden', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awqos', 'awuser', 'awtrace', 'awloop', 'awmusecsid', 'awusid', 'awussid', 'awussidv', 'awuatst', 'awuflow', 'awnsaid', 'awmpam', 'awidunq', 'awcmo', 'wuser', 'bid', 'buser', 'arid', 'arregion', 'arbar', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arqos', 'aruser', 'artrace', 'arloop', 'armusecsid', 'arusid', 'arussid', 'arussidv', 'aruatst', 'aruflow', 'arnsaid', 'armpam', 'aridunq', 'rid', 'ruser', 'rtrace', 'rloop', 'rmusecsid', 'rusid', 'russid', 'russidv', 'ruatst', 'ruflow', 'rnsaid', 'rmpam', 'ridunq', 'acsnoop', 'cddata', 'cdlast', 'cdvalid', 'cdready', 'aclken', 'awtagop', 'artagop', 'rtagop'],
  masterOuts: new Set(['awvalid', 'awid', 'awaddr', 'awregion', 'awdomain', 'awsnoop', 'awbar', 'awunique', 'awstashnid', 'awstashniden', 'awstashlpid', 'awstashlpiden', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awprot', 'awqos', 'awuser', 'awtrace', 'awloop', 'awmusecsid', 'awusid', 'awussid', 'awussidv', 'awuatst', 'awuflow', 'awnsaid', 'awmpam', 'awidunq', 'awcmo', 'awtagop', 'wvalid', 'wdata', 'wstrb', 'wlast', 'wuser', 'bready', 'arvalid', 'arid', 'araddr', 'arregion', 'ardomain', 'arsnoop', 'arbar', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arprot', 'arqos', 'aruser', 'artrace', 'arloop', 'armusecsid', 'arusid', 'arussid', 'arussidv', 'aruatst', 'aruflow', 'arnsaid', 'armpam', 'aridunq', 'artagop', 'rready', 'acready', 'crready', 'cdready']),
  slaveOuts: new Set(['awready', 'wready', 'bvalid', 'bid', 'bresp', 'buser', 'arready', 'rvalid', 'rid', 'rdata', 'rresp', 'rlast', 'ruser', 'rtrace', 'rloop', 'rmusecsid', 'rusid', 'russid', 'russidv', 'ruatst', 'ruflow', 'rnsaid', 'rmpam', 'ridunq', 'rtagop', 'acvalid', 'acaddr', 'acsnoop', 'acprot', 'crvalid', 'crresp', 'cddata', 'cdlast', 'cdvalid']),
  minMatch: 0.2,
},

// Accellera protocols (IEEE 1685-2009 IP-XACT bus definitions)
// ===========================================================================

'I2C_INT': {
  family: 'I2C',
  desc: 'I2C Internal v1.1 — on-chip with split IN/OUT/OEN/OE signals',
  global: ['scl_in', 'scl_out'],
  width: {
    scl_in: '1', scl_out: '1', scl_oen: '1', scl_oe: '1',
    sda_in: '1', sda_out: '1', sda_oen: '1', sda_oe: '1',
  },
  required: ['scl_out','sda_out'],
  optional: ['scl_in', 'scl_oen', 'scl_oe', 'sda_in', 'sda_oen', 'sda_oe'],
  masterOuts: new Set(['scl_out','sda_out','scl_oen','scl_oe','sda_oen','sda_oe']),
  slaveOuts: new Set(['scl_in','sda_in','scl_oen','scl_oe','sda_oen','sda_oe']),
  minMatch: 0.40,
},

'I2C_EXT': {
  family: 'I2C',
  desc: 'I2C External v1.0 — off-chip with bidirectional SCL/SDA',
  global: ['scl'],
  width: {
    scl: '1', sda: '1',
  },
  required: ['scl','sda'],
  optional: [],
  masterOuts: new Set(['scl']),
  slaveOuts: new Set([]),
  minMatch: 0.45,
},

'SPI': {
  family: 'SPI',
  desc: 'SPI v1.1 — Serial Peripheral Interface',
  global: ['sclk'],
  width: {
    sclk: '1', mosi: '1', miso: '1',
    ssn: '1',
    sclk_oe: '1', sclk_oen: '1', mosi_oe: '1', mosi_oen: '1',
    miso_oe: '1', miso_oen: '1', ssn_oe: '1', ssn_oen: '1',
  },
  required: ['sclk','mosi','miso'],
  optional: ['ssn', 'sclk_oe', 'sclk_oen', 'mosi_oe', 'mosi_oen', 'miso_oe', 'miso_oen', 'ssn_oe', 'ssn_oen'],
  masterOuts: new Set(['sclk','mosi','ssn','sclk_oe','sclk_oen','mosi_oe','mosi_oen','ssn_oe','ssn_oen']),
  slaveOuts: new Set(['miso','miso_oe','miso_oen']),
  minMatch: 0.35,
},

'I2S': {
  family: 'I2S',
  desc: 'I2S v1.1 — Inter-IC Sound',
  global: ['sck', 'ws'],
  width: {
    sck: '1', ws: '1',
    sd_in: '1', sd_out: '1',
    sck_oe: '1', sck_oen: '1', ws_oe: '1', ws_oen: '1',
    sd_oe: '1', sd_oen: '1',
  },
  required: ['sck','ws','sd_out'],
  optional: ['sd_in', 'sck_oe', 'sck_oen', 'ws_oe', 'ws_oen', 'sd_oe', 'sd_oen'],
  masterOuts: new Set(['sck','ws','sd_out','sck_oe','sck_oen','ws_oe','ws_oen','sd_oe','sd_oen']),
  slaveOuts: new Set(['sd_in']),
  minMatch: 0.40,
},

'JTAG': {
  family: 'JTAG',
  desc: 'JTAG IEEE 1149.1 v2001-1.0',
  global: ['tck', 'ntrst'],
  width: {
    tck: '1', ntrst: '1', tdi: '1', tdo: '1', tms: '1',
    tdo_oe: '1', tdo_oen: '1',
  },
  required: ['tck','tdi','tms'],
  optional: ['ntrst', 'tdo', 'tdo_oe', 'tdo_oen'],
  masterOuts: new Set(['tck','ntrst','tdi','tms']),
  slaveOuts: new Set(['tdo','tdo_oe','tdo_oen']),
  minMatch: 0.50,
},

'MII': {
  family: 'Ethernet',
  desc: 'MII v1.0 — Media Independent Interface (IEEE 802.3, 4-bit)',
  global: ['tx_clk', 'rx_clk'],
  width: {
    tx_clk: '1', tx_en: '1', txd: 4, tx_er: '1',
    rx_clk: '1', rx_dv: '1', rxd: 4, rx_er: '1',
    crs: '1', col: '1',
  },
  required: ['tx_clk','tx_en','txd','rx_clk','rx_dv','rxd'],
  optional: ['tx_er', 'rx_er', 'crs', 'col'],
  masterOuts: new Set(['tx_clk','tx_en','txd','tx_er']),
  slaveOuts: new Set(['rx_clk','rx_dv','rxd','rx_er','crs','col']),
  minMatch: 0.35,
},

'RMII': {
  family: 'Ethernet',
  desc: 'RMII v1.0 — Reduced MII (IEEE 802.3, 4-bit, single clock)',
  global: ['ref_clk'],
  width: {
    ref_clk: '1', tx_en: '1', txd: 2,
    crs_dv: '1', rxd: 2, rx_er: '1',
  },
  required: ['ref_clk','tx_en','txd','crs_dv','rxd'],
  optional: ['rx_er'],
  masterOuts: new Set(['tx_en','txd']),
  slaveOuts: new Set(['crs_dv','rxd','rx_er']),
  minMatch: 0.45,
},

'GMII': {
  family: 'Ethernet',
  desc: 'GMII v1.0 — Gigabit MII (IEEE 802.3, 8-bit)',
  global: ['gtx_clk', 'rx_clk'],
  width: {
    gtx_clk: '1', tx_en: '1', txd: 8, tx_er: '1',
    rx_clk: '1', rx_dv: '1', rxd: 8, rx_er: '1',
    crs: '1', col: '1',
  },
  required: ['gtx_clk','tx_en','txd','rx_clk','rx_dv','rxd'],
  optional: ['tx_er', 'rx_er', 'crs', 'col'],
  masterOuts: new Set(['gtx_clk','tx_en','txd','tx_er']),
  slaveOuts: new Set(['rx_clk','rx_dv','rxd','rx_er','crs','col']),
  minMatch: 0.35,
},

// ===========================================================================
// Accellera protocols (IEEE 1685-2009 IP-XACT bus definitions)
// ===========================================================================

'OCP': {
  family: 'OCP',
  desc: 'OCP 2.2 — Open Core Protocol (commonly used subset)',
  global: ['clk'],
  width: {
    clk: '1',
    mcmd: 3, maddr: 'A', mdata: 'D',
    scmdaccept: '1', sdata: 'D', sresp: 2,
    mdatavalid: '1', mrespaccept: '1', sdataaccept: '1',
    mbyteen: 'D/8', mburstlength: 'A', mburstseq: 3,
    mreset_n: '1', merror: '1', serror: '1',
  },
  required: ['clk','mcmd','maddr','mdata','scmdaccept','sresp'],
  optional: ['mdatavalid','mrespaccept','sdataaccept','sdata',
             'mbyteen','mburstlength','mburstseq',
             'mreset_n','merror','serror'],
  masterOuts: new Set(['mcmd','maddr','mdata','mdatavalid','mrespaccept',
                       'mbyteen','mburstlength','mburstseq','mreset_n','merror']),
  slaveOuts: new Set(['scmdaccept','sdata','sresp','sdataaccept','serror']),
  minMatch: 0.30,
},

'WSP': {
  family: 'WSP',
  desc: 'IEEE 1500 WSP v2005-1.1 — Wrapper Serial Port',
  global: ['wrck', 'wrstn'],
  width: {
    wrck: '1', wrstn: '1',
    updatewr: '1', shiftwr: '1', selectwir: '1',
    capturewr: '1', wsmosi: '1', wsmiso: '1',
    auxckn: '1', transferdr: '1',
  },
  required: ['wrck','wrstn','updatewr','shiftwr','selectwir','capturewr','wsmosi'],
  optional: ['wsmiso', 'auxckn', 'transferdr'],
  masterOuts: new Set(['wrck','wrstn','updatewr','shiftwr','selectwir','capturewr','wsmosi','auxckn','transferdr']),
  slaveOuts: new Set(['wsmiso']),
  minMatch: 0.40,
},

'QSPI': {
  family: 'SPI',
  desc: 'Quad SPI — extends SPI with 4-bit data bus',
  global: ['sclk'],
  width: {
    sclk: '1', cs_n: '1', mosi: '1', miso: '1',
    io0: '1', io1: '1', io2: '1', io3: '1',
    io4: '1', io5: '1', io6: '1', io7: '1',
  },
  required: ['sclk','cs_n','io0','io1','io2','io3'],
  optional: ['mosi', 'miso', 'io4', 'io5', 'io6', 'io7'],
  masterOuts: new Set(['sclk','cs_n','mosi','io0','io1','io2','io3','io4','io5','io6','io7']),
  slaveOuts: new Set(['miso','io0','io1','io2','io3']),
  minMatch: 0.40,
},

'UART': {
  family: 'UART',
  desc: 'UART serial interface',
  global: [],
  width: {
    tx: '1', rx: '1', rts: '1', cts: '1',
    dtr: '1', dsr: '1', dcd: '1', ri: '1',
  },
  required: ['tx','rx'],
  optional: ['rts','cts','dtr', 'dsr', 'dcd', 'ri'],
  masterOuts: new Set(['tx','rts','dtr']),
  slaveOuts: new Set(['rx','cts','dsr','dcd','ri']),
  minMatch: 0.50,
},

'SMBus': {
  family: 'SMBus',
  desc: 'System Management Bus (I2C subset)',
  global: ['smclk'],
  width: {
    smclk: '1', smdat: '1', smbalert: '1',
    smbsus: '1', smbclk: '1', smbdat: '1',
  },
  required: ['smclk','smdat'],
  optional: ['smbalert', 'smbsus', 'smbclk', 'smbdat'],
  masterOuts: new Set(['smclk','smbclk','smbsus']),
  slaveOuts: new Set(['smdat','smbdat','smbalert']),
  minMatch: 0.40,
},

'I3C': {
  family: 'I3C',
  desc: 'MIPI I3C serial bus',
  global: ['scl'],
  width: {
    scl: '1', sda: '1',
    i3c_scl: '1', i3c_sda: '1',
  },
  required: ['scl','sda'],
  optional: ['i3c_scl', 'i3c_sda'],
  masterOuts: new Set(['scl','i3c_scl']),
  slaveOuts: new Set(['sda','i3c_sda']),
  minMatch: 0.45,
},

'SDIO': {
  family: 'SDIO',
  desc: 'SD card / SDIO interface',
  global: ['sd_clk'],
  width: {
    sd_clk: '1', sd_cmd: '1', sd_dat0: '1',
    sd_dat1: '1', sd_dat2: '1', sd_dat3: '1',
    sd_cd: '1', sd_wp: '1', sd_rst: '1',
  },
  required: ['sd_clk','sd_cmd','sd_dat0'],
  optional: ['sd_dat1', 'sd_dat2', 'sd_dat3', 'sd_cd', 'sd_wp', 'sd_rst'],
  masterOuts: new Set(['sd_clk','sd_cmd','sd_dat0','sd_dat1','sd_dat2','sd_dat3','sd_rst']),
  slaveOuts: new Set(['sd_dat0','sd_dat1','sd_dat2','sd_dat3','sd_cd','sd_wp']),
  minMatch: 0.35,
},

'SWD': {
  family: 'SWD',
  desc: 'ARM Serial Wire Debug',
  global: ['swclk'],
  width: {
    swclk: '1', swdio: '1', swo: '1', nreset: '1',
  },
  required: ['swclk','swdio'],
  optional: ['swo', 'nreset'],
  masterOuts: new Set(['swclk','nreset']),
  slaveOuts: new Set(['swdio','swo']),
  minMatch: 0.45,
},

'RGMII': {
  family: 'Ethernet',
  desc: 'Reduced Gigabit Media Independent Interface — DDR 4-bit',
  global: ['rgmii_clk'],
  width: {
    rgmii_clk: '1', rgmii_txctl: '1', rgmii_txd: 4,
    rgmii_rxctl: '1', rgmii_rxd: 4,
  },
  required: ['rgmii_clk','rgmii_txctl','rgmii_txd','rgmii_rxctl','rgmii_rxd'],
  optional: [],
  masterOuts: new Set(['rgmii_clk','rgmii_txctl','rgmii_txd']),
  slaveOuts: new Set(['rgmii_rxctl','rgmii_rxd']),
  minMatch: 0.45,
},

'Wishbone': {
  family: 'Wishbone',
  desc: 'Wishbone classic bus',
  global: ['wb_clk', 'wb_rst'],
  width: {
    wb_clk: '1', wb_rst: '1',
    wb_adr: 'A', wb_dat_o: 'D', wb_dat_i: 'D',
    wb_sel: 'D/8', wb_we: '1', wb_stb: '1',
    wb_cyc: '1', wb_ack: '1', wb_err: '1',
  },
  required: ['wb_clk','wb_rst','wb_adr','wb_dat_o','wb_dat_i','wb_sel','wb_we','wb_stb','wb_cyc','wb_ack'],
  optional: ['wb_err'],
  masterOuts: new Set(['wb_adr','wb_dat_o','wb_sel','wb_we','wb_stb','wb_cyc']),
  slaveOuts: new Set(['wb_dat_i','wb_ack','wb_err']),
  minMatch: 0.35,
},

'GPIO': {
  family: 'GPIO',
  desc: 'General Purpose I/O',
  global: [],
  width: {
    gpio_i: '1', gpio_o: '1', gpio_oe: '1',
    gpio_in: '1', gpio_out: '1',
  },
  required: ['gpio_i','gpio_o','gpio_oe'],
  optional: ['gpio_in', 'gpio_out'],
  masterOuts: new Set(['gpio_o','gpio_oe','gpio_out']),
  slaveOuts: new Set(['gpio_i','gpio_in']),
  minMatch: 0.40,
},

'SRAM': {
  family: 'SRAM',
  desc: 'Generic SRAM/register file interface',
  global: ['sram_clk'],
  width: {
    sram_clk: '1',
    sram_addr: 'A', sram_wdata: 'D', sram_rdata: 'D',
    sram_ce: '1', sram_we: '1', sram_wmask: 'D/8',
  },
  required: ['sram_clk','sram_addr','sram_wdata','sram_rdata','sram_ce','sram_we'],
  optional: ['sram_wmask'],
  masterOuts: new Set(['sram_clk','sram_addr','sram_wdata','sram_ce','sram_we','sram_wmask']),
  slaveOuts: new Set(['sram_rdata']),
  minMatch: 0.40,
},

'DFI': {
  family: 'DFI',
  desc: 'DDR PHY Interface (DFI 5.1 compatible signals)',
  global: ['dfi_clk', 'dfi_reset_n'],
  width: {
    dfi_clk: '1',
    dfi_address: 'A', dfi_bank: 'D', dfi_cs_n: '1',
    dfi_ras_n: '1', dfi_cas_n: '1', dfi_we_n: '1',
    dfi_reset_n: '1', dfi_cke: '1', dfi_odt: '1',
    dfi_wrdata: 'D', dfi_wrdata_en: '1', dfi_wrdata_mask: 'D/8',
    dfi_rddata: 'D', dfi_rddata_en: '1', dfi_rddata_valid: '1',
    dfi_act_n: '1', dfi_bg: 'D', dfi_cid: 'D',
    dfi_parity_in: '1', dfi_alert_n: '1',
    dfi_lp_req: '1', dfi_lp_ack: '1',
    dfi_lp_wakeup: '1', dfi_ctrlupd_req: '1', dfi_ctrlupd_ack: '1',
    dfi_dram_clk_disable: '1', dfi_init_complete: '1',
    dfi_freq_req: '1', dfi_freq_ack: '1',
    dfi_phymstr: '1', dfi_phymstr_ack: '1',
  },
  required: ['dfi_clk','dfi_address','dfi_cs_n','dfi_ras_n','dfi_cas_n','dfi_we_n',
             'dfi_wrdata','dfi_wrdata_en','dfi_rddata','dfi_rddata_en','dfi_rddata_valid',
             'dfi_reset_n'],
  optional: ['dfi_bank', 'dfi_cke', 'dfi_odt', 'dfi_wrdata_mask', 'dfi_act_n', 
             'dfi_bg', 'dfi_cid', 'dfi_parity_in', 'dfi_alert_n', 'dfi_lp_req', 
             'dfi_lp_ack', 'dfi_lp_wakeup', 'dfi_ctrlupd_req', 'dfi_ctrlupd_ack', 
             'dfi_dram_clk_disable', 'dfi_init_complete', 'dfi_freq_req', 
             'dfi_freq_ack', 'dfi_phymstr', 'dfi_phymstr_ack'],
  masterOuts: new Set(['dfi_clk','dfi_address','dfi_bank','dfi_cs_n','dfi_ras_n','dfi_cas_n','dfi_we_n',
                       'dfi_reset_n','dfi_cke','dfi_odt','dfi_wrdata','dfi_wrdata_en','dfi_wrdata_mask',
                       'dfi_act_n','dfi_bg','dfi_cid','dfi_parity_in',
                       'dfi_lp_req','dfi_lp_wakeup','dfi_ctrlupd_req','dfi_dram_clk_disable',
                       'dfi_freq_req','dfi_phymstr']),
  slaveOuts: new Set(['dfi_rddata','dfi_rddata_en','dfi_rddata_valid','dfi_alert_n',
                      'dfi_lp_ack','dfi_ctrlupd_ack','dfi_init_complete','dfi_freq_ack',
                       'dfi_phymstr_ack']),
  minMatch: 0.25,
},

// ===========================================================================
// CHI — Coherent Hub Interface (VC-level modeling)
// ===========================================================================

'CHI-DVM': {
  family: 'CHI',
  desc: 'CHI Issue A-H — DVM-capable nodes (RND/RNI/SNF/SNI) with RXSNP',
  channels: [['txreq'], ['txrsp'], ['txdat'], ['rxrsp'], ['rxdat'], ['rxsnp']],
  global: ['clk', 'clken', 'resetn'],
  width: {
    clk: '1', clken: '1', resetn: '1',
    txlinkactivereq: '1', txlinkactiveack: '1',
    rxlinkactivereq: '1', rxlinkactiveack: '1',
    txsactive: '1', rxsactive: '1',
    // per-VC control
    txreqflitpend: '1', txreqflitv: '1', txreqlcrdv: '1',
    txrspflitpend: '1', txrspflitv: '1', txrsplcrdv: '1',
    txdatflitpend: '1', txdatflitv: '1', txdatlcrdv: '1',
    rxrspflitpend: '1', rxrspflitv: '1', rxrsplcrdv: '1',
    rxdatflitpend: '1', rxdatflitv: '1', rxdatlcrdv: '1',
    rxsnpflitpend: '1', rxsnpflitv: '1', rxsnplcrdv: '1',
    // FLIT data fields (common across issues)
    txreqflit_qos: 'A', txreqflit_tgtid: 'A', txreqflit_srcid: 'A', txreqflit_txnid: 'A',
    txreqflit_opcode: 'A', txreqflit_addr: 'A', txreqflit_size: 3,
    txreqflit_ns: '1', txreqflit_memattr: 'A', txreqflit_snpattr: 'A',
    txreqflit_order: 'A', txreqflit_excl: '1', txreqflit_expcompack: '1',
    txreqflit_allowretry: '1', txreqflit_likelyshared: '1',
    txrspflit_opcode: 'A', txrspflit_resperr: 2, txrspflit_resp: 3, txrspflit_dbid: 'A',
    txrspflit_qos: 'A', txrspflit_tgtid: 'A', txrspflit_srcid: 'A', txrspflit_txnid: 'A',
    txdatflit_opcode: 'A', txdatflit_dataid: 2, txdatflit_ccid: 2,
    txdatflit_be: 'D/8', txdatflit_data: 'D', txdatflit_dbid: 'A',
    txdatflit_qos: 'A', txdatflit_tgtid: 'A', txdatflit_srcid: 'A', txdatflit_txnid: 'A',
    rxrspflit_opcode: 'A', rxrspflit_resperr: 2, rxrspflit_resp: 3, rxrspflit_dbid: 'A',
    rxrspflit_qos: 'A', rxrspflit_tgtid: 'A', rxrspflit_srcid: 'A', rxrspflit_txnid: 'A',
    rxdatflit_opcode: 'A', rxdatflit_dataid: 2, rxdatflit_ccid: 2,
    rxdatflit_be: 'D/8', rxdatflit_data: 'D', rxdatflit_dbid: 'A',
    rxdatflit_qos: 'A', rxdatflit_tgtid: 'A', rxdatflit_srcid: 'A', rxdatflit_txnid: 'A',
    rxsnpflit_opcode: 'A', rxsnpflit_addr: 'A', rxsnpflit_ns: '1',
    rxsnpflit_qos: 'A', rxsnpflit_srcid: 'A', rxsnpflit_txnid: 'A',
  },
  required: ['clk','resetn',
             'txlinkactivereq','txlinkactiveack','rxlinkactivereq','rxlinkactiveack',
             'txsactive','rxsactive',
             'txreqflitv','txreqlcrdv','txrspflitv','txrsplcrdv',
             'txdatflitv','txdatlcrdv','rxrspflitv','rxrsplcrdv',
             'rxdatflitv','rxdatlcrdv','rxsnpflitv','rxsnplcrdv'],
  optional: ['clken','txreqflitpend','txrspflitpend','txdatflitpend',
             'rxrspflitpend','rxdatflitpend','rxsnpflitpend'],
  masterOuts: new Set(['txlinkactivereq','rxlinkactiveack','txsactive',
                       'txreqflitv','txreqflitpend','txreqlcrdv',
                       'txrspflitv','txrspflitpend','txrsplcrdv',
                       'txdatflitv','txdatflitpend','txdatlcrdv',
                       'rxrsplcrdv','rxdatlcrdv','rxsnplcrdv']),
  slaveOuts: new Set(['txlinkactiveack','rxlinkactivereq','rxsactive',
                      'rxrspflitv','rxrspflitpend',
                      'rxdatflitv','rxdatflitpend',
                      'rxsnpflitv','rxsnpflitpend']),
  minMatch: 0.25,
},

'CHI-NonDVM': {
  family: 'CHI',
  desc: 'CHI Issue A-H — Non-DVM nodes (RNF) without RXSNP',
  channels: [['txreq'], ['txrsp'], ['txdat'], ['rxrsp'], ['rxdat']],
  global: ['clk', 'clken', 'resetn'],
  width: {
    clk: '1', clken: '1', resetn: '1',
    txlinkactivereq: '1', txlinkactiveack: '1',
    rxlinkactivereq: '1', rxlinkactiveack: '1',
    txsactive: '1', rxsactive: '1',
    txreqflitpend: '1', txreqflitv: '1', txreqlcrdv: '1',
    txrspflitpend: '1', txrspflitv: '1', txrsplcrdv: '1',
    txdatflitpend: '1', txdatflitv: '1', txdatlcrdv: '1',
    rxrspflitpend: '1', rxrspflitv: '1', rxrsplcrdv: '1',
    rxdatflitpend: '1', rxdatflitv: '1', rxdatlcrdv: '1',
    // FLIT data fields
    txreqflit_qos: 'A', txreqflit_tgtid: 'A', txreqflit_srcid: 'A', txreqflit_txnid: 'A',
    txreqflit_opcode: 'A', txreqflit_addr: 'A', txreqflit_size: 3,
    txreqflit_ns: '1', txreqflit_memattr: 'A', txreqflit_snpattr: 'A',
    txreqflit_order: 'A', txreqflit_excl: '1', txreqflit_expcompack: '1',
    txreqflit_allowretry: '1', txreqflit_likelyshared: '1',
    txrspflit_opcode: 'A', txrspflit_resperr: 2, txrspflit_resp: 3, txrspflit_dbid: 'A',
    txrspflit_qos: 'A', txrspflit_tgtid: 'A', txrspflit_srcid: 'A', txrspflit_txnid: 'A',
    txdatflit_opcode: 'A', txdatflit_dataid: 2, txdatflit_ccid: 2,
    txdatflit_be: 'D/8', txdatflit_data: 'D', txdatflit_dbid: 'A',
    txdatflit_qos: 'A', txdatflit_tgtid: 'A', txdatflit_srcid: 'A', txdatflit_txnid: 'A',
    rxrspflit_opcode: 'A', rxrspflit_resperr: 2, rxrspflit_resp: 3, rxrspflit_dbid: 'A',
    rxrspflit_qos: 'A', rxrspflit_tgtid: 'A', rxrspflit_srcid: 'A', rxrspflit_txnid: 'A',
    rxdatflit_opcode: 'A', rxdatflit_dataid: 2, rxdatflit_ccid: 2,
    rxdatflit_be: 'D/8', rxdatflit_data: 'D', rxdatflit_dbid: 'A',
    rxdatflit_qos: 'A', rxdatflit_tgtid: 'A', rxdatflit_srcid: 'A', rxdatflit_txnid: 'A',
  },
  required: ['clk','resetn',
             'txlinkactivereq','txlinkactiveack','rxlinkactivereq','rxlinkactiveack',
             'txsactive','rxsactive',
             'txreqflitv','txreqlcrdv','txrspflitv','txrsplcrdv',
             'txdatflitv','txdatlcrdv','rxrspflitv','rxrsplcrdv',
             'rxdatflitv','rxdatlcrdv'],
  optional: ['clken','txreqflitpend','txrspflitpend','txdatflitpend',
             'rxrspflitpend','rxdatflitpend'],
  masterOuts: new Set(['txlinkactivereq','rxlinkactiveack','txsactive',
                       'txreqflitv','txreqflitpend','txreqlcrdv',
                       'txrspflitv','txrspflitpend','txrsplcrdv',
                       'txdatflitv','txdatflitpend','txdatlcrdv',
                       'rxrsplcrdv','rxdatlcrdv']),
  slaveOuts: new Set(['txlinkactiveack','rxlinkactivereq','rxsactive',
                      'rxrspflitv','rxrspflitpend',
                      'rxdatflitv','rxdatflitpend']),
  minMatch: 0.25,
},

};

// Normalize protocol metadata that historically drifted from the AMBA signal names.
(function normalizeProtocolMetadata(){
  const renameSignal = (proto, from, to) => {
    if(!proto) return;
    if(Object.prototype.hasOwnProperty.call(proto.width||{}, from)){
      proto.width[to] = proto.width[from];
      delete proto.width[from];
    }
    for(const field of ['required','optional']){
      if(Array.isArray(proto[field])) proto[field] = proto[field].map(s=>s===from?to:s);
    }
    for(const field of ['masterOuts','slaveOuts']){
      if(proto[field] instanceof Set && proto[field].has(from)){
        proto[field].delete(from);
        proto[field].add(to);
      }
    }
  };
  const moveDirection = (proto, names, fromField, toField) => {
    if(!proto || !proto[fromField] || !proto[toField]) return;
    for(const name of names){
      proto[fromField].delete(name);
      proto[toField].add(name);
    }
  };
  for(const name of ['AXI5','ACE5','ACE5-Lite']){
    const p = PROTOCOL_DEFS[name];
    if(!p) continue;
    renameSignal(p,'awmusecsid','awmmusecsid');
    renameSignal(p,'awusid','awmmusid');
    renameSignal(p,'awussid','awmmussid');
    renameSignal(p,'awussidv','awmmussidv');
    renameSignal(p,'awuatst','awmmuatst');
    renameSignal(p,'awuflow','awmmuflow');
    renameSignal(p,'armusecsid','armmusecsid');
    renameSignal(p,'armusid','armmusid');
    renameSignal(p,'arusid','armmusid');
    renameSignal(p,'armussid','armmussid');
    renameSignal(p,'arussid','armmussid');
    renameSignal(p,'armussidv','armmussidv');
    renameSignal(p,'arussidv','armmussidv');
    renameSignal(p,'armuatst','armmuatst');
    renameSignal(p,'aruatst','armmuatst');
    renameSignal(p,'armuflow','armmuflow');
    renameSignal(p,'aruflow','armmuflow');
    for(const dead of ['rmusecsid','rusid','russid','russidv','ruatst','ruflow',
      'rmmusecsid','rmmusid','rmmussid','rmmussidv','rmmuatst','rmmuflow','ratop','rmpam']){
      delete p.width?.[dead];
      p.required = (p.required||[]).filter(s=>s!==dead);
      p.optional = (p.optional||[]).filter(s=>s!==dead);
      p.masterOuts?.delete(dead);
      p.slaveOuts?.delete(dead);
    }
  }
  for(const name of ['ACE','ACE5']){
    const p=PROTOCOL_DEFS[name];
    moveDirection(p,['crvalid','crresp','cdvalid','cddata','cdlast'],'slaveOuts','masterOuts');
    moveDirection(p,['crready','cdready'],'masterOuts','slaveOuts');
  }
  const lti=PROTOCOL_DEFS.LTI;
  if(lti){
    lti.required=lti.required.map(s=>s==='lamu'?'lammu':s);
    if(lti.masterOuts.has('lamu')){lti.masterOuts.delete('lamu');lti.masterOuts.add('lammu');}
    if(!lti.width.lammu)lti.width.lammu='1';
  }
  const dfi=PROTOCOL_DEFS.DFI;
  if(dfi&&!dfi.width.dfi_phymstr_req)dfi.width.dfi_phymstr_req='1';
  moveDirection(dfi,['dfi_rddata_en','dfi_phymstr_ack'],'slaveOuts','masterOuts');
  moveDirection(dfi,['dfi_phymstr','dfi_phymstr_req'],'masterOuts','slaveOuts');
  for(const name of ['CHI-DVM','CHI-NonDVM']){
    const p=PROTOCOL_DEFS[name];
    if(!p) continue;
    moveDirection(p,['txreqlcrdv','txrsplcrdv','txdatlcrdv'],'masterOuts','slaveOuts');
    const packed=['txreqflit','txrspflit','txdatflit','rxrspflit','rxdatflit'];
    if(name==='CHI-DVM')packed.push('rxsnpflit');
    for(const sig of packed){
      if(!p.width[sig])p.width[sig]='D';
      if(!p.required.includes(sig))p.required.push(sig);
    }
    for(const sig of ['txreqflit','txrspflit','txdatflit'])p.masterOuts.add(sig);
    for(const sig of ['rxrspflit','rxdatflit'])p.slaveOuts.add(sig);
    if(name==='CHI-DVM')p.slaveOuts.add('rxsnpflit');
  }
})();
