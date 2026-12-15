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
    // Illegal vs AXI4: AWID, AWLEN, AWSIZE, AWBURST, AWLOCK, AWCACHE, AWQOS, AWREGION, AWUSER, WLAST, WUSER,
    //                 BID, BUSER, ARID, ARLEN, ARSIZE, ARBURST, ARLOCK, ARCACHE, ARQOS, ARREGION, ARUSER, RID, RLAST, RUSER
    // AW Channel
    awaddr:   'A',    awprot:  3,
    awvalid:  '1',    awready: '1',
    // W Channel — no WLAST (single-beat)
    wdata:    'D',    wstrb:   'D/8',  wvalid:   '1',
    wready:   '1',
    // B Channel
    bresp:    2,      bvalid:  '1',
    bready:   '1',
    // AR Channel
    araddr:   'A',    arprot:  3,
    arvalid:  '1',    arready: '1',
    // R Channel — no RLAST
    rdata:    'D',    rresp:   2,
    rvalid:   '1',    rready:  '1',
    // Global
    aclk:     '1',    aclken:  '1',    aresetn:  '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp',
             'aclk','aresetn'],
  optional: ['aclken'],
  masterOuts: new Set(['awvalid','awaddr','awprot',
                       'wvalid','wdata','wstrb',
                       'bready',
                       'arvalid','araddr','arprot',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bresp','arready','rvalid','rdata','rresp']),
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
  channels: [['aw','w','b'], ['ar','r']],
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
    awuser:     'U',  awtrace:   '1',  awloop:      'U',
    awmmusecsid:'1',  awmmusid:  'U',  awmmussid:   'U',
    awmmussidv: '1',  awmmuatst: '1',  awmmuflow:   2,
    awnsaid:    4,    awatop:    6,    awmpam:      'U',
    awidunq:    '1',  awtagop:   2,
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
    aruser:     'U',  artrace:   '1',  arloop:       'U',
    armmusecsid:'1',  armmusid: 'U',  armmussid:  'U',
    armmussidv: '1',  armmuatst:'1',  armmuflow:  2,
    arnsaid:    4,    armpam:       'U',
    aridunq:    '1',  artagop:   2,
    // R Channel
    rid:        'I',  rdata:     'D',  rresp:        2,
    rlast:      '1',  rvalid:    '1',  rready:       '1',
    ruser:      'U',  rtrace:    '1',  rloop:        'U',
    ridunq:     '1',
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
             'armmussidv', 'armmuatst', 'armmuflow', 'arnsaid', 'armpam',
             'aridunq', 'artagop', 'rid', 'ruser', 'rtrace', 'rloop',
             'ridunq', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awregion','awlen','awsize','awburst','awlock','awcache','awprot','awqos','awuser',
                       'awtrace','awloop','awmmusecsid','awmmusid','awmmussid','awmmussidv','awmmuatst','awmmuflow',
                       'awnsaid','awatop','awmpam','awidunq','awtagop',
                       'wvalid','wdata','wstrb','wlast','wuser',
                       'bready',
                       'arvalid','arid','araddr','arregion','arlen','arsize','arburst','arlock','arcache','arprot','arqos','aruser',
                       'artrace','arloop','armmusecsid','armmusid','armussid','armussidv','armmuatst','armmuflow',
                       'arnsaid','armpam','aridunq','artagop',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready',
                      'rvalid','rid','rdata','rresp','rlast','ruser',
                      'rtrace','rloop','ridunq']),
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
    awuser:     'U',  awtrace:   '1',  awidunq:      '1',
    awakeup:    '1',
    // W Channel — illegal: WLAST
    wdata:      'D',  wstrb:   'D/8',  wvalid:       '1',
    wready:     '1',  wuser:     'U',  wtrace:       '1',
    wpoison:    'U',
    // B Channel
    bid:        'I',  bresp:     2,    bvalid:       '1',
    bready:     '1',  buser:     'U',  btrace:       '1',
    bidunq:     '1',
    // AR Channel — illegal: ARREGION, ARLEN, ARBURST, ARLOCK, ARCACHE, ARQOS,
    //   ARDOMAIN, ARSNOOP, ARUNIQUE, ARLOOP, ARMMU*, ARNSAID, ARATOP, ARMPAM, ARTAGOP
    arid:       'I',  araddr:    'A',  arsize:       3,
    arprot:     3,    arvalid:  '1',   arready:     '1',
    aruser:     'U',  artrace:   '1',  aridunq:      '1',
    // R Channel — illegal: RLAST, RLOOP, RMMU*, RNSAID, RATOP, RMPAM, RTAGOP
    rid:        'I',  rdata:     'D',  rresp:        2,
    rvalid:     '1',  rready:    '1',  ruser:        'U',
    rtrace:     '1',  ridunq:    '1',  rpoison:      'U',
    // Global
    aclk:       '1',  aclken:    '1',  aresetn:      '1',
  },
  required: ['awvalid','awready','awaddr','awprot',
             'wvalid','wready','wdata','wstrb',
             'bvalid','bready','bresp',
             'arvalid','arready','araddr','arprot',
             'rvalid','rready','rdata','rresp',
             'aclk','aresetn'],
  optional: ['awid', 'awsize', 'awuser', 'awtrace', 'awidunq', 'awakeup', 'wuser', 'wtrace', 'wpoison',
             'bid', 'buser', 'btrace', 'bidunq',
             'arid', 'arsize', 'aruser', 'artrace', 'aridunq', 'rid', 'ruser', 
             'rtrace', 'ridunq', 'rpoison', 'aclken'],
  masterOuts: new Set(['awvalid','awid','awaddr','awsize','awprot','awuser','awtrace','awidunq','awakeup',
                       'wvalid','wdata','wstrb','wuser','wtrace','wpoison',
                       'bready',
                       'arvalid','arid','araddr','arsize','arprot','aruser','artrace','aridunq',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','btrace','bidunq','arready',
                      'rvalid','rid','rdata','rresp','ruser','rtrace','ridunq','rpoison']),
  minMatch: 0.35,
},

'AXI5-Stream': {
  family: 'AXI-Stream',
  desc: 'AMBA5 AXI5-Stream r0p0 — enhanced stream with wakeup and parity check signals',
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    tvalid:   '1',    tready:  '1',    tdata:    'D',
    tstrb:    'D/8',  tkeep:   'D/8',  tlast:    '1',
    tid:      'I',    tdest:   'A',    tuser:    'U',
    twakeup:  '1',
    tdatachk: 'U',    tstrbchk: 'U',   tkeepchk: 'U',
    tlastchk: '1',    tidchk:  'U',    tdestchk: 'U',
    tuserchk: 'U',    tvalidchk: '1',  twakeupchk: '1',
    treadychk: '1',
    // Global
    aclk:     '1',    aclken:  '1',    aresetn:  '1',
  },
  required: ['tvalid','tready','tdata','aclk','aresetn'],
  optional: ['tstrb', 'tkeep', 'tlast', 'tid', 'tdest', 'tuser', 'twakeup',
             'tdatachk', 'tstrbchk', 'tkeepchk', 'tlastchk', 'tidchk', 'tdestchk',
             'tuserchk', 'tvalidchk', 'twakeupchk', 'treadychk', 'aclken'],
  masterOuts: new Set(['tvalid','tdata','tstrb','tkeep','tlast','tid','tdest','tuser','twakeup',
                       'tdatachk','tstrbchk','tkeepchk','tlastchk','tidchk','tdestchk',
                       'tuserchk','tvalidchk','twakeupchk']),
  slaveOuts: new Set(['tready','treadychk']),
  minMatch: 0.35,
},

'APB5': {
  family: 'APB',
  desc: 'AMBA5 APB5 r0p0 — extends APB4 with wakeup, user, RME (PNSE), parity check signals',
  global: ['pclk', 'pclken', 'presetn'],
  width: {
    // Requester→Completer
    paddr:      'A',  pprot:     3,    pnse:       '1',
    pselx:      '1',  penable:   '1',
    pwrite:     '1',  pwdata:    'D',  pstrb:     'D/8',
    pwakeup:    '1',  pauser:    'U',  pwuser:     'U',
    paddrchk:   'U',  pwdatachk: 'U',  pstrbchk:   '1',
    pctrlchk:   '1',  pselxchk:  '1',  penablechk: '1',
    pwakeupchk: '1',  pauserchk: 'U',  pwuserchk:  'U',
    // Completer→Requester
    prdata:     'D',  pready:    '1',  pslverr:    '1',
    pruser:     'U',  pbuser:    'U',  prdatachk:  'U',
    preadychk:  '1',  pslverrchk:'1',  pruserchk:  'U',
    pbuserchk:  'U',
    // Global
    pclk:       '1',  pclken:    '1',  presetn:    '1',
  },
  required: ['paddr','pselx','penable','pwrite','pwdata','prdata','pready','pslverr','pclk','presetn'],
  optional: ['pprot', 'pnse', 'pstrb', 'pwakeup', 'pauser', 'pwuser', 'pruser', 'pbuser',
             'paddrchk', 'pwdatachk', 'prdatachk', 'pstrbchk', 'pctrlchk', 'preadychk', 'pselxchk',
             'penablechk', 'pwakeupchk', 'pauserchk', 'pwuserchk', 'pslverrchk', 'pruserchk', 'pbuserchk', 'pclken'],
  masterOuts: new Set(['paddr','pprot','pnse','pselx','penable','pwrite','pwdata','pstrb','pwakeup','pauser','pwuser',
                       'paddrchk','pwdatachk','pstrbchk','pctrlchk','pselxchk','penablechk','pwakeupchk','pauserchk','pwuserchk']),
  slaveOuts: new Set(['prdata','pready','pslverr','pruser','pbuser','prdatachk','preadychk','pslverrchk','pruserchk','pbuserchk']),
  minMatch: 0.35,
},

'AHB5-Initiator': {
  family: 'AHB',
  desc: 'AMBA5 AHB5 r0p0 — initiator side (manager→subordinate)',
  global: ['hclk', 'hclken', 'hresetn'],
  width: {
    // Manager→Subordinate
    haddr:    'A',    hburst:   3,      hmastlock: '1',
    hprot:    'U',    hsize:    3,      hnonsec:   '1',
    hexcl:    '1',    hmaster:  'U',    htrans:    2,
    hwrite:   '1',    hwdata:   'D',    hwstrb:   'D/8',
    hauser:   'U',    hwuser:   'U',
    haddrchk: 'U',    hwdatachk:'U',    htranschk: '1',
    hctrlchk1:'1',    hctrlchk2:'1',    hprotchk:  '1',
    // Subordinate→Manager
    hrdata:   'D',    hready:   '1',    hreadyout: '1',   hresp:     1,
    hsel:     '1',    hexokay:  '1',    hruser:    'U',   hbuser:    'U',
    hrdatachk:'U',    hreadychk:'1',    hreadyoutchk:'1', hrespchk:  '1',
    // Global
    hclk:     '1',    hclken:   '1',    hresetn:   '1',
  },
  required: ['haddr','hburst','hsize','htrans','hwrite','hwdata','hrdata','hready','hresp','hclk','hresetn'],
  optional: ['hsel', 'hreadyout', 'hmastlock', 'hprot', 'hnonsec', 'hexcl', 'hmaster', 'hwstrb', 'hauser', 
             'hwuser', 'hexokay', 'hruser', 'hbuser',
             'haddrchk', 'hwdatachk', 'htranschk', 'hctrlchk1', 'hctrlchk2', 'hprotchk',
             'hrdatachk', 'hreadychk', 'hreadyoutchk', 'hrespchk', 'hclken'],
  masterOuts: new Set(['hsel','haddr','hburst','hmastlock','hprot','hsize','hnonsec','hexcl','hmaster','htrans','hwrite','hwdata','hwstrb','hauser','hwuser',
                       'haddrchk','hwdatachk','htranschk','hctrlchk1','hctrlchk2','hprotchk']),
  slaveOuts: new Set(['hrdata','hready','hreadyout','hresp','hexokay','hruser','hbuser',
                      'hrdatachk','hreadychk','hreadyoutchk','hrespchk']),
  minMatch: 0.35,
},

'ACE5-Lite': {
  family: 'ACE',
  desc: 'AMBA5 ACE5-Lite r0p0 — extends ACE5-LiteDVM, adds all AXI5 signals + ACE snoop/domain/barrier/stash',
  channels: [['aw','w','b'], ['ar','r']],
  global: ['aclk', 'aclken', 'aresetn'],
  width: {
    // AW Channel — ACE5-LiteDVM + stash
    awid:          'I', awaddr:       'A', awregion:      4,
    awlen:         8,   awsize:       3,   awburst:        2,
    awlock:        1,   awcache:      4,   awprot:         3,
    awqos:         4,   awvalid:     '1',  awready:       '1',
    awuser:        'U', awdomain:     2,   awsnoop:        4,
    awstashnid:    'U', awstashniden: '1', awstashlpid:    'U',
    awstashlpiden: '1', awtrace:      '1', awloop:         'U',
    awmmusecsid:   '1', awmmusid:     'U', awmmussid:      'U',
    awmmussidv:    '1', awmmuatst:    '1', awmmuflow:      2,
    awnsaid:       4,   awatop:       6,   awmpam:         'U',
    awidunq:       '1', awcmo:        'U', awtagop:        2,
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
    artrace:       '1', arloop:       'U', armusecsid:     '1',
    armusid:       'U', armussid:     'U', armussidv:      '1',
    armuatst:      '1', armuflow:     2,   arnsaid:        4,
    armpam:        'U', aridunq:      '1', artagop:        2,
    // R Channel
    rid:           'I', rdata:        'D', rresp:           2,
    rlast:         '1', rvalid:       '1', rready:         '1',
    ruser:         'U', rtrace:       '1', rloop:          'U',
    ridunq:        '1',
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
             'armuflow', 'arnsaid', 'armpam', 'aridunq', 'artagop', 'rid', 
             'ruser', 'rtrace', 'rloop', 'ridunq', 'aclken'],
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
                       'arnsaid','armpam','aridunq','artagop',
                       'rready']),
  slaveOuts: new Set(['awready','wready','bvalid','bid','bresp','buser','arready',
                      'rvalid','rid','rdata','rresp','rlast','ruser',
                      'rtrace','rloop','ridunq']),
  minMatch: 0.25,
},

'ATB': {
  family: 'ATB',
  desc: 'AMBA5 ATB r0p0 — ARM Trace Bus',
  global: ['atclk', 'atclken', 'atresetn'],
  width: {
    atvalid: '1', atready: '1', atdata: 'D',
    atid:    'I', atbytes: 'U',
    afvalid: '1', afready: '1', syncreq: '1', atwakeup: '1',
    // Global
    atclk:   '1', atclken: '1', atresetn: '1',
  },
  required: ['atvalid','atready','atdata','atid','atbytes','atclk','atresetn'],
  optional: ['atclken', 'afvalid', 'afready', 'syncreq', 'atwakeup'],
  masterOuts: new Set(['atvalid','atdata','atid','atbytes','afready','atwakeup']),
  slaveOuts: new Set(['atready','afvalid','syncreq']),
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
    hwdata:   'D', hsel:   '1', hmastlock: '1',
    hbusreq:  '1', hlock:  '1', hmaster: 4,
    // Slave→Master
    hrdata:   'D', hready:  '1', hreadyout: '1', hresp:   2,
    hgrant:   '1', hsplit:  16,
    // Global
    hclk:     '1', hresetn: '1',
  },
  required: ['haddr','hburst','hprot','hsize','htrans','hwrite','hwdata','hrdata','hready','hresp','hclk','hresetn'],
  optional: ['hsel', 'hreadyout', 'hmastlock', 'hbusreq', 'hgrant', 'hlock', 'hmaster', 'hsplit'],
  masterOuts: new Set(['haddr','hburst','hprot','hsize','htrans','hwrite','hwdata','hsel','hmastlock','hbusreq','hlock','hmaster']),
  slaveOuts: new Set(['hrdata','hready','hreadyout','hresp','hgrant','hsplit']),
  minMatch: 0.40,
},

'AHB-Lite': {
  family: 'AHB',
  desc: 'AMBA2 AHB-Lite r3p0 — simplified AHB without SPLIT/RETRY, reduced signals',
  global: ['hclk', 'hresetn'],
  width: {
    haddr:    'A', hsize:   3,  htrans:   2,
    hwrite:   '1', hwdata:  'D',
    hburst:   3,   hprot:   4,  hmastlock: '1', hsel: '1',
    hrdata:   'D', hready:  '1', hreadyout: '1', hresp: '1',
    hclk:     '1', hresetn: '1',
  },
  required: ['haddr','hsize','htrans','hwrite','hwdata','hrdata','hready','hresp','hclk','hresetn'],
  optional: ['hburst', 'hprot', 'hmastlock', 'hsel', 'hreadyout'],
  masterOuts: new Set(['haddr','hsize','htrans','hwrite','hwdata','hburst','hprot','hmastlock','hsel']),
  slaveOuts: new Set(['hrdata','hready','hreadyout','hresp']),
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
    lammuv: '1',
    lasecsid: 'I',
    lasid: 'I',
    lassidv: '1',
    lassid: 'I',
    lapm: '1',
    laprot: 3,
    lanse: '1',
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
    lrprot: 3,
    lrnse: '1',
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
  required: ['lavalid', 'lammuv', 'laogv', 'lapas', 'laaddr', 'latrans', 'laattr', 'lacredit', 'lrvalid', 'lrctag', 'lrresp', 'lrpas', 'lraddr', 'lrattr', 'lrhwattr', 'lrcredit', 'lcvalid', 'lcctag', 'lccredit', 'lmopenreq', 'lmopenack', 'lmactive', 'lmaskclose'],
  optional: ['clk', 'clken', 'resetn', 'lavc', 'laid', 'laog', 'laflow', 'lasecsid', 'lasid', 'lassidv', 'lassid', 'lapm', 'laprot', 'lanse', 'lapasunknown', 'lapriv', 'lainst', 'laloop', 'latlbloc', 'lauser', 'laident', 'lrvc', 'lrid', 'lrprot', 'lrnse', 'lrmpam', 'lrmecid', 'lrsize', 'lripav', 'lripa', 'lrloop', 'lruser', 'lcuser', 'ltvalid', 'ltcredit', 'ltctag', 'ltuser'],
  masterOuts: new Set(['lavalid', 'laogv', 'lammuv', 'lapas', 'laaddr', 'latrans', 'laattr', 'lapm', 'laprot', 'lanse', 'lapasunknown', 'lapriv', 'lainst', 'laident', 'lavc', 'laid', 'laog', 'laflow', 'lasecsid', 'lasid', 'lassidv', 'lassid', 'laloop', 'latlbloc', 'lauser', 'lrcredit', 'lcvalid', 'lcctag', 'lcuser', 'ltcredit', 'lmopenreq', 'lmactive']),
  slaveOuts: new Set(['lacredit', 'lrvalid', 'lrctag', 'lrresp', 'lrprot', 'lrnse', 'lrpas', 'lraddr', 'lrattr', 'lrhwattr', 'lrvc', 'lrid', 'lrmpam', 'lrmecid', 'lrsize', 'lripav', 'lripa', 'lrloop', 'lruser', 'lccredit', 'ltvalid', 'ltctag', 'ltuser', 'lmopenack', 'lmaskclose']),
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
    awtrace: '1',
    awloop: 'U',
    awmusecsid: '1',
    awusid: 'U',
    awussid: 'U',
    awussidv: '1',
    awuatst: '1',
    awuflow: 2,
    awnsaid: 4,
    awmpam: 'U',
    awidunq: '1',
    awcmo: 'U',
    awtagop: 2,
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
    artrace: '1',
    arloop: 'U',
    armusecsid: '1',
    arusid: 'U',
    arussid: 'U',
    arussidv: '1',
    aruatst: '1',
    aruflow: 2,
    arnsaid: 4,
    armpam: 'U',
    aridunq: '1',
    artagop: 2,
    rid: 'I',
    rdata: 'D',
    rresp: 4,
    rlast: '1',
    rvalid: '1',
    rready: '1',
    ruser: 'U',
    rtrace: '1',
    rloop: 'U',
    ridunq: '1',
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
  optional: ['awid', 'awregion', 'awsnoop', 'awunique', 'awstashnid', 'awstashniden', 'awstashlpid', 'awstashlpiden', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awqos', 'awuser', 'awtrace', 'awloop', 'awmusecsid', 'awusid', 'awussid', 'awussidv', 'awuatst', 'awuflow', 'awnsaid', 'awmpam', 'awidunq', 'awcmo', 'wuser', 'bid', 'buser', 'arid', 'arregion', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arqos', 'aruser', 'artrace', 'arloop', 'armusecsid', 'arusid', 'arussid', 'arussidv', 'aruatst', 'aruflow', 'arnsaid', 'armpam', 'aridunq', 'rid', 'ruser', 'rtrace', 'rloop', 'ridunq', 'acsnoop', 'cddata', 'cdlast', 'cdvalid', 'cdready', 'aclken', 'awtagop', 'artagop'],
  masterOuts: new Set(['awvalid', 'awid', 'awaddr', 'awregion', 'awdomain', 'awsnoop', 'awunique', 'awstashnid', 'awstashniden', 'awstashlpid', 'awstashlpiden', 'awlen', 'awsize', 'awburst', 'awlock', 'awcache', 'awprot', 'awqos', 'awuser', 'awtrace', 'awloop', 'awmusecsid', 'awusid', 'awussid', 'awussidv', 'awuatst', 'awuflow', 'awnsaid', 'awmpam', 'awidunq', 'awcmo', 'awtagop', 'wvalid', 'wdata', 'wstrb', 'wlast', 'wuser', 'bready', 'arvalid', 'arid', 'araddr', 'arregion', 'ardomain', 'arsnoop', 'arlen', 'arsize', 'arburst', 'arlock', 'arcache', 'arprot', 'arqos', 'aruser', 'artrace', 'arloop', 'armusecsid', 'arusid', 'arussid', 'arussidv', 'aruatst', 'aruflow', 'arnsaid', 'armpam', 'aridunq', 'artagop', 'rready', 'acready', 'crready', 'cdready']),
  slaveOuts: new Set(['awready', 'wready', 'bvalid', 'bid', 'bresp', 'buser', 'arready', 'rvalid', 'rid', 'rdata', 'rresp', 'rlast', 'ruser', 'rtrace', 'rloop', 'ridunq', 'acvalid', 'acaddr', 'acsnoop', 'acprot', 'crvalid', 'crresp', 'cddata', 'cdlast', 'cdvalid']),
  minMatch: 0.2,
},

// Accellera protocols (IEEE 1685-2009 IP-XACT bus definitions)
// ===========================================================================

'I2C_INT': {
  family: 'I2C',
  desc: 'I2C Internal v1.1 — on-chip with split IN/OUT/OEN/OE signals',
  global: [],
  width: {
    scl_in: '1', scl_out: '1', scl_oen: '1', scl_oe: '1',
    sda_in: '1', sda_out: '1', sda_oen: '1', sda_oe: '1',
  },
  required: ['scl_out','sda_out'],
  optional: ['scl_in', 'scl_oen', 'scl_oe', 'sda_in', 'sda_oen', 'sda_oe'],
  masterOuts: new Set(['scl_out','sda_out','scl_oen','scl_oe','sda_oen','sda_oe']),
  slaveOuts: new Set(['scl_in','sda_in']),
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
  desc: 'RMII v1.0 — Reduced MII (IEEE 802.3, 2-bit, single clock)',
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
    capturewr: '1', wsi: '1', wso: '1',
    auxckn: '1', transferdr: '1',
  },
  required: ['wrck','wrstn','updatewr','shiftwr','selectwir','capturewr','wsi'],
  optional: ['wso', 'auxckn', 'transferdr'],
  masterOuts: new Set(['wrck','wrstn','updatewr','shiftwr','selectwir','capturewr','wsi','auxckn','transferdr']),
  slaveOuts: new Set(['wso']),
  minMatch: 0.40,
},

'QSPI': {
  family: 'SPI',
  desc: 'Quad / Octal SPI (xSPI / HyperBus) — extends SPI with 4/8-bit data bus & DQS/RWDS',
  global: ['sclk'],
  width: {
    sclk: '1', cs_n: '1', mosi: '1', miso: '1',
    io0: '1', io1: '1', io2: '1', io3: '1',
    io4: '1', io5: '1', io6: '1', io7: '1',
    dqs: '1', rwds: '1',
  },
  required: ['sclk','cs_n','io0','io1','io2','io3'],
  optional: ['mosi', 'miso', 'io4', 'io5', 'io6', 'io7', 'dqs', 'rwds'],
  masterOuts: new Set(['sclk','cs_n','mosi','io0','io1','io2','io3','io4','io5','io6','io7']),
  slaveOuts: new Set(['miso','io0','io1','io2','io3','dqs','rwds']),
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

'CAN': {
  family: 'CAN',
  desc: 'Controller Area Network (CAN / CAN-FD) transceiver interface',
  global: [],
  width: {
    tx: '1', rx: '1', canh: '1', canl: '1',
    can_stby: '1', stby: '1',
  },
  required: ['tx', 'rx'],
  optional: ['canh', 'canl', 'can_stby', 'stby'],
  masterOuts: new Set(['tx', 'can_stby', 'stby']),
  slaveOuts: new Set(['rx']),
  minMatch: 0.45,
},

'SMBus': {
  family: 'SMBus',
  desc: 'System Management Bus (I2C subset)',
  global: ['smclk'],
  width: {
    smclk: '1', smdat: '1', smbalert: '1', smbalert_n: '1',
    smbsus: '1', smbsus_n: '1', smbclk: '1', smbdat: '1',
  },
  required: ['smclk','smdat'],
  optional: ['smbalert', 'smbalert_n', 'smbsus', 'smbsus_n', 'smbclk', 'smbdat'],
  masterOuts: new Set(['smclk','smbclk','smbsus','smbsus_n']),
  slaveOuts: new Set(['smdat','smbdat','smbalert','smbalert_n']),
  minMatch: 0.40,
},

'I3C': {
  family: 'I3C',
  desc: 'MIPI I3C serial bus',
  global: ['scl'],
  width: {
    scl: '1', sda: '1',
  },
  required: ['scl','sda'],
  optional: [],
  masterOuts: new Set(['scl']),
  slaveOuts: new Set(['sda']),
  minMatch: 0.45,
},

'SDIO': {
  family: 'SDIO',
  desc: 'SD card / SDIO / eMMC (HS400 8-bit) interface',
  global: ['sd_clk'],
  width: {
    sd_clk: '1', sd_cmd: '1', sd_dat0: '1',
    sd_dat1: '1', sd_dat2: '1', sd_dat3: '1',
    sd_dat4: '1', sd_dat5: '1', sd_dat6: '1', sd_dat7: '1',
    sd_ds: '1', sd_cd: '1', sd_wp: '1', sd_rst: '1',
  },
  required: ['sd_clk','sd_cmd','sd_dat0'],
  optional: ['sd_dat1', 'sd_dat2', 'sd_dat3', 'sd_dat4', 'sd_dat5', 'sd_dat6', 'sd_dat7', 'sd_ds', 'sd_cd', 'sd_wp', 'sd_rst'],
  masterOuts: new Set(['sd_clk','sd_cmd','sd_dat0','sd_dat1','sd_dat2','sd_dat3','sd_dat4','sd_dat5','sd_dat6','sd_dat7','sd_rst']),
  slaveOuts: new Set(['sd_dat0','sd_dat1','sd_dat2','sd_dat3','sd_dat4','sd_dat5','sd_dat6','sd_dat7','sd_ds','sd_cd','sd_wp']),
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
  desc: 'Reduced Gigabit Media Independent Interface v2.0 — DDR 4-bit, source-synchronous',
  global: [],
  width: {
    rgmii_txc: '1', rgmii_tx_ctl: '1', rgmii_txd: 4,
    rgmii_rxc: '1', rgmii_rx_ctl: '1', rgmii_rxd: 4,
  },
  required: ['rgmii_txc', 'rgmii_tx_ctl', 'rgmii_txd', 'rgmii_rxc', 'rgmii_rx_ctl', 'rgmii_rxd'],
  optional: [],
  masterOuts: new Set(['rgmii_txc', 'rgmii_tx_ctl', 'rgmii_txd']),
  slaveOuts: new Set(['rgmii_rxc', 'rgmii_rx_ctl', 'rgmii_rxd']),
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
    wb_stall: '1', wb_rty: '1', wb_cti: 3, wb_bte: 2, wb_lock: '1',
  },
  required: ['wb_clk','wb_rst','wb_adr','wb_dat_o','wb_dat_i','wb_sel','wb_we','wb_stb','wb_cyc','wb_ack'],
  optional: ['wb_err', 'wb_stall', 'wb_rty', 'wb_cti', 'wb_bte', 'wb_lock'],
  masterOuts: new Set(['wb_adr','wb_dat_o','wb_sel','wb_we','wb_stb','wb_cyc','wb_cti','wb_bte','wb_lock']),
  slaveOuts: new Set(['wb_dat_i','wb_ack','wb_err','wb_stall','wb_rty']),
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
    dfi_init_start: '1', dfi_lp_ctrl_req: '1', dfi_lp_data_req: '1',
    dfi_phyupd_req: '1', dfi_phyupd_ack: '1', dfi_phyupd_type: 2,
    dfi_wrdata_cs_n: 'U', dfi_rddata_cs_n: 'U',
    dfi_freq_req: '1', dfi_freq_ack: '1',
    dfi_phymstr_req: '1', dfi_phymstr_ack: '1',
    dfi_phymstr_type: 2, dfi_phymstr_cs_state: 'U', dfi_phymstr_state_sel: '1',
  },
  required: ['dfi_clk','dfi_address','dfi_cs_n','dfi_ras_n','dfi_cas_n','dfi_we_n',
             'dfi_wrdata','dfi_wrdata_en','dfi_rddata','dfi_rddata_en','dfi_rddata_valid',
             'dfi_reset_n'],
  optional: ['dfi_bank', 'dfi_cke', 'dfi_odt', 'dfi_wrdata_mask', 'dfi_act_n', 
             'dfi_bg', 'dfi_cid', 'dfi_parity_in', 'dfi_alert_n', 'dfi_lp_req', 
             'dfi_lp_ack', 'dfi_lp_wakeup', 'dfi_ctrlupd_req', 'dfi_ctrlupd_ack', 
             'dfi_dram_clk_disable', 'dfi_init_complete', 'dfi_init_start',
             'dfi_lp_ctrl_req', 'dfi_lp_data_req', 'dfi_phyupd_req', 'dfi_phyupd_ack', 'dfi_phyupd_type',
             'dfi_wrdata_cs_n', 'dfi_rddata_cs_n', 'dfi_freq_req', 'dfi_freq_ack',
             'dfi_phymstr_req', 'dfi_phymstr_ack', 'dfi_phymstr_type',
             'dfi_phymstr_cs_state', 'dfi_phymstr_state_sel'],
  masterOuts: new Set(['dfi_clk','dfi_address','dfi_bank','dfi_cs_n','dfi_ras_n','dfi_cas_n','dfi_we_n',
                       'dfi_reset_n','dfi_cke','dfi_odt','dfi_wrdata','dfi_wrdata_en','dfi_wrdata_mask',
                       'dfi_rddata_en','dfi_act_n','dfi_bg','dfi_cid','dfi_parity_in',
                       'dfi_lp_req','dfi_lp_ctrl_req','dfi_lp_data_req','dfi_lp_wakeup',
                       'dfi_ctrlupd_req','dfi_phyupd_ack','dfi_dram_clk_disable','dfi_init_start',
                       'dfi_wrdata_cs_n','dfi_rddata_cs_n','dfi_freq_req','dfi_phymstr_ack']),
  slaveOuts: new Set(['dfi_rddata','dfi_rddata_valid','dfi_alert_n',
                      'dfi_lp_ack','dfi_ctrlupd_ack','dfi_phyupd_req','dfi_phyupd_type',
                      'dfi_init_complete','dfi_freq_ack',
                      'dfi_phymstr_req','dfi_phymstr_type','dfi_phymstr_cs_state','dfi_phymstr_state_sel']),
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

// ===========================================================================
// High-Speed PHY & Serial Interfaces (PIPE / UTMI+ / ULPI / MDIO / XGMII / MIPI)
// ===========================================================================

'PIPE': {
  family: 'PIPE',
  desc: 'Intel PIPE 4.x/5.x/6.x — PCIe / USB3 / SATA MAC-to-PHY Interface',
  global: ['pclk', 'tx_clk', 'rx_clk', 'reset_n'],
  width: {
    pclk: '1', tx_clk: '1', rx_clk: '1', reset_n: '1',
    // TX (MAC -> PHY)
    tx_data: 'D', tx_data_k: 'U', tx_elec_idle: '1', tx_detect_rx: '1',
    tx_compliance: '1', tx_start_block: '1', tx_sync_header: 2, tx_data_valid: '1',
    tx_deemph: 'U', tx_margin: 3, tx_swing: '1', tx_ones_zeros: '1',
    // RX (PHY -> MAC)
    rx_data: 'D', rx_data_k: 'U', rx_valid: '1', rx_status: 3,
    rx_elec_idle: '1', rx_start_block: '1', rx_sync_header: 2, rx_data_valid: '1',
    // Control & Status
    phy_status: '1', power_down: 'U', rate: 'U',
    rx_polarity: '1', rx_eq_training: '1', rx_termination: '1',
    blk_align_ctl: '1', elastic_buffer_mode: '1',
  },
  required: ['tx_data', 'rx_data', 'tx_elec_idle', 'rx_valid', 'rx_status', 'phy_status', 'power_down'],
  optional: ['pclk', 'tx_clk', 'rx_clk', 'reset_n', 'tx_data_k', 'tx_detect_rx', 'tx_compliance',
             'tx_start_block', 'tx_sync_header', 'tx_data_valid', 'tx_deemph', 'tx_margin', 'tx_swing', 'tx_ones_zeros',
             'rx_data_k', 'rx_elec_idle', 'rx_start_block', 'rx_sync_header', 'rx_data_valid',
             'rate', 'rx_polarity', 'rx_eq_training', 'rx_termination', 'blk_align_ctl', 'elastic_buffer_mode'],
  masterOuts: new Set(['tx_data', 'tx_data_k', 'tx_elec_idle', 'tx_detect_rx', 'tx_compliance',
                       'tx_start_block', 'tx_sync_header', 'tx_data_valid', 'tx_deemph', 'tx_margin', 'tx_swing', 'tx_ones_zeros',
                       'power_down', 'rate', 'rx_polarity', 'rx_eq_training', 'rx_termination', 'blk_align_ctl', 'elastic_buffer_mode']),
  slaveOuts: new Set(['rx_data', 'rx_data_k', 'rx_valid', 'rx_status', 'rx_elec_idle',
                      'rx_start_block', 'rx_sync_header', 'rx_data_valid', 'phy_status']),
  minMatch: 0.40,
},

'UTMI+': {
  family: 'USB-PHY',
  desc: 'USB 2.0 UTMI+ Rev 1.0 — Controller-to-PHY Interface (DataIn=Ctrl->PHY, DataOut=PHY->Ctrl)',
  global: ['clk', 'reset'],
  width: {
    clk: '1', reset: '1',
    // Data & Handshake
    tx_valid: '1', tx_valid_h: '1', tx_ready: '1', data_in: 'D', data_out: 'D',
    rx_valid: '1', rx_valid_h: '1', rx_active: '1', rx_error: '1',
    // Transceiver Control & Line State
    line_state: 2, op_mode: 2, xcvr_select: 2, term_select: '1', suspend_m: '1',
    tx_bitstuff_enable: '1', tx_bitstuff_enable_h: '1',
    // OTG / Host Extensions
    dp_pulldown: '1', dm_pulldown: '1', id_pullup: '1', id_dig: '1',
    vbus_valid: '1', sess_end: '1', host_disconnect: '1',
    drv_vbus: '1', chrg_vbus: '1', dischrg_vbus: '1',
  },
  required: ['tx_valid', 'tx_ready', 'data_in', 'data_out', 'rx_valid', 'rx_active', 'rx_error',
             'line_state', 'op_mode', 'xcvr_select', 'term_select'],
  optional: ['clk', 'reset', 'tx_valid_h', 'rx_valid_h', 'suspend_m', 'tx_bitstuff_enable', 'tx_bitstuff_enable_h',
             'dp_pulldown', 'dm_pulldown', 'id_pullup', 'id_dig', 'vbus_valid', 'sess_end',
             'host_disconnect', 'drv_vbus', 'chrg_vbus', 'dischrg_vbus'],
  masterOuts: new Set(['tx_valid', 'tx_valid_h', 'data_in', 'op_mode', 'xcvr_select', 'term_select', 'suspend_m',
                       'tx_bitstuff_enable', 'tx_bitstuff_enable_h', 'dp_pulldown', 'dm_pulldown',
                       'id_pullup', 'drv_vbus', 'chrg_vbus', 'dischrg_vbus']),
  slaveOuts: new Set(['tx_ready', 'data_out', 'rx_valid', 'rx_valid_h', 'rx_active', 'rx_error',
                      'line_state', 'id_dig', 'vbus_valid', 'sess_end', 'host_disconnect']),
  minMatch: 0.45,
},

'ULPI': {
  family: 'ULPI',
  desc: 'UTMI+ Low Pin Interface (ULPI v1.1) — 8-bit USB 2.0 Link-to-PHY',
  global: ['ulpi_clk', 'ulpi_rst_n'],
  width: {
    ulpi_clk: '1', ulpi_rst_n: '1',
    ulpi_dir: '1', ulpi_nxt: '1', ulpi_stp: '1',
    ulpi_data: 8, ulpi_data_i: 8, ulpi_data_o: 8, ulpi_data_oe: 'U', ulpi_data_oen: 'U',
  },
  required: ['ulpi_dir', 'ulpi_nxt', 'ulpi_stp'],
  optional: ['ulpi_clk', 'ulpi_rst_n', 'ulpi_data', 'ulpi_data_i', 'ulpi_data_o', 'ulpi_data_oe', 'ulpi_data_oen'],
  masterOuts: new Set(['ulpi_stp', 'ulpi_data_o', 'ulpi_data_oe', 'ulpi_data_oen']),
  slaveOuts: new Set(['ulpi_clk', 'ulpi_dir', 'ulpi_nxt', 'ulpi_data_i']),
  minMatch: 0.65,
},

'MDIO_EXT': {
  family: 'MDIO',
  desc: 'IEEE 802.3 Clause 22/45 MDIO/SMI External — bidirectional MDIO',
  global: [],
  width: { mdc: '1', mdio: '1' },
  required: ['mdc', 'mdio'],
  optional: [],
  masterOuts: new Set(['mdc']),
  slaveOuts: new Set([]),
  minMatch: 0.90,
},

'MDIO_INT': {
  family: 'MDIO',
  desc: 'IEEE 802.3 MDIO/SMI Internal — on-chip split I/O/OE signals',
  global: [],
  width: { mdc: '1', mdio_i: '1', mdio_o: '1', mdio_oe: '1', mdio_oen: '1' },
  required: ['mdc', 'mdio_i', 'mdio_o'],
  optional: ['mdio_oe', 'mdio_oen'],
  masterOuts: new Set(['mdc', 'mdio_o', 'mdio_oe', 'mdio_oen']),
  slaveOuts: new Set(['mdio_i']),
  minMatch: 0.60,
},

'XGMII': {
  family: 'Ethernet',
  desc: 'IEEE 802.3 Clause 46 XGMII — 10GbE MAC-to-PCS (32b DDR / 64b SDR)',
  global: ['xgmii_tx_clk', 'xgmii_rx_clk'],
  width: {
    xgmii_tx_clk: '1', xgmii_txd: 'D', xgmii_txc: 'D/8',
    xgmii_rx_clk: '1', xgmii_rxd: 'D', xgmii_rxc: 'D/8',
  },
  required: ['xgmii_txd', 'xgmii_txc', 'xgmii_rxd', 'xgmii_rxc'],
  optional: ['xgmii_tx_clk', 'xgmii_rx_clk'],
  masterOuts: new Set(['xgmii_tx_clk', 'xgmii_txd', 'xgmii_txc']),
  slaveOuts: new Set(['xgmii_rx_clk', 'xgmii_rxd', 'xgmii_rxc']),
  minMatch: 0.50,
},

'MIPI-PPI-TX': {
  family: 'MIPI-PPI',
  desc: 'MIPI D-PHY / C-PHY PPI Transmit Lane Interface (Protocol->PHY)',
  global: ['tx_byte_clk_hs', 'tx_clk_esc'],
  width: {
    tx_byte_clk_hs: '1', tx_clk_esc: '1',
    tx_data_hs: 'D', tx_request_hs: '1', tx_ready_hs: '1', tx_skewcal_hs: '1',
    tx_request_esc: '1', tx_lpdt_esc: '1', tx_ulps_esc: '1', tx_ulps_exit: '1',
    tx_trigger_esc: 4, tx_data_esc: 8, tx_valid_esc: '1', tx_ready_esc: '1',
    tx_request_clk_hs: '1', tx_ulps_clk: '1', tx_ulps_clk_exit: '1',
    force_tx_stop_mode: '1', turn_request: '1', turn_disable: '1',
    stopstate_data: '1', stopstate_clk: '1', ulps_active_not_data: '1', ulps_active_not_clk: '1',
  },
  required: ['tx_data_hs', 'tx_request_hs', 'tx_ready_hs'],
  optional: ['tx_byte_clk_hs', 'tx_clk_esc', 'tx_skewcal_hs', 'tx_request_esc', 'tx_lpdt_esc',
             'tx_ulps_esc', 'tx_ulps_exit', 'tx_trigger_esc', 'tx_data_esc', 'tx_valid_esc', 'tx_ready_esc',
             'tx_request_clk_hs', 'tx_ulps_clk', 'tx_ulps_clk_exit', 'force_tx_stop_mode', 'turn_request',
             'turn_disable', 'stopstate_data', 'stopstate_clk', 'ulps_active_not_data', 'ulps_active_not_clk'],
  masterOuts: new Set(['tx_data_hs', 'tx_request_hs', 'tx_skewcal_hs', 'tx_request_esc', 'tx_lpdt_esc',
                       'tx_ulps_esc', 'tx_ulps_exit', 'tx_trigger_esc', 'tx_data_esc', 'tx_valid_esc',
                       'tx_request_clk_hs', 'tx_ulps_clk', 'tx_ulps_clk_exit', 'force_tx_stop_mode',
                       'turn_request', 'turn_disable']),
  slaveOuts: new Set(['tx_ready_hs', 'tx_ready_esc', 'stopstate_data', 'stopstate_clk',
                      'ulps_active_not_data', 'ulps_active_not_clk']),
  minMatch: 0.65,
},

'MIPI-PPI-RX': {
  family: 'MIPI-PPI',
  desc: 'MIPI D-PHY / C-PHY PPI Receive Lane Interface (Protocol=master, PHY=slave)',
  global: ['rx_byte_clk_hs', 'rx_clk_esc'],
  width: {
    rx_byte_clk_hs: '1', rx_clk_esc: '1',
    rx_data_hs: 'D', rx_valid_hs: '1', rx_active_hs: '1', rx_sync_hs: '1', rx_clk_active_hs: '1',
    rx_data_esc: 8, rx_valid_esc: '1', rx_lpdt_esc: '1', rx_ulps_esc: '1', rx_trigger_esc: 4,
    rx_ulps_clk_not: '1',
    err_sot_hs: '1', err_sot_sync_hs: '1', err_esc: '1', err_sync_esc: '1', err_control: '1',
    force_rx_mode: '1', turn_disable: '1',
    stopstate_data: '1', stopstate_clk: '1', ulps_active_not_data: '1', ulps_active_not_clk: '1',
  },
  required: ['rx_data_hs', 'rx_valid_hs', 'rx_active_hs', 'rx_sync_hs'],
  optional: ['rx_byte_clk_hs', 'rx_clk_esc', 'rx_clk_active_hs', 'rx_data_esc', 'rx_valid_esc',
             'rx_lpdt_esc', 'rx_ulps_esc', 'rx_trigger_esc', 'rx_ulps_clk_not',
             'err_sot_hs', 'err_sot_sync_hs', 'err_esc', 'err_sync_esc', 'err_control',
             'force_rx_mode', 'turn_disable', 'stopstate_data', 'stopstate_clk',
             'ulps_active_not_data', 'ulps_active_not_clk'],
  masterOuts: new Set(['force_rx_mode', 'turn_disable']),
  slaveOuts: new Set(['rx_data_hs', 'rx_valid_hs', 'rx_active_hs', 'rx_sync_hs', 'rx_clk_active_hs',
                      'rx_data_esc', 'rx_valid_esc', 'rx_lpdt_esc', 'rx_ulps_esc', 'rx_trigger_esc',
                      'rx_ulps_clk_not', 'err_sot_hs', 'err_sot_sync_hs', 'err_esc', 'err_sync_esc',
                      'err_control', 'stopstate_data', 'stopstate_clk', 'ulps_active_not_data', 'ulps_active_not_clk']),
  minMatch: 0.50,
},

// ===========================================================================
// Video / Imaging Pixel Streams (DPI / MIPI-IPI)
// ===========================================================================

'DPI': {
  family: 'Video',
  desc: 'MIPI DPI-2 / Parallel Video Interface (HSYNC/VSYNC/DE/Pixel)',
  global: ['pclk', 'pixclk'],
  width: {
    pclk: '1', pixclk: '1',
    hsync: '1', vsync: '1', de: '1', pixel_data: 'D',
    data_r: 'U', data_g: 'U', data_b: 'U',
    hblank: '1', vblank: '1', field: '1', shutdown: '1', colorm: '1',
  },
  required: ['hsync', 'vsync', 'de', 'pixel_data'],
  optional: ['pclk', 'pixclk', 'data_r', 'data_g', 'data_b', 'hblank', 'vblank', 'field', 'shutdown', 'colorm'],
  masterOuts: new Set(['hsync', 'vsync', 'de', 'pixel_data', 'data_r', 'data_g', 'data_b',
                       'hblank', 'vblank', 'field', 'shutdown', 'colorm']),
  slaveOuts: new Set([]),
  minMatch: 0.50,
},

'MIPI-IPI': {
  family: 'MIPI-IPI',
  desc: 'Synopsys DWC MIPI CSI-2/DSI Image Pixel Interface (IPI)',
  global: ['ipi_pixclk'],
  width: {
    ipi_pixclk: '1',
    ipi_vsync: '1', ipi_hsync: '1', ipi_data_en: '1', ipi_data: 'D',
    ipi_odd_line: '1', ipi_odd_field: '1', ipi_embedded: '1', ipi_halt: '1',
    ipi_end_frame: '1', ipi_color_mode: '1', ipi_shutdn: '1', ipi_vcid: 'U', ipi_data_type: 6,
  },
  required: ['ipi_vsync', 'ipi_hsync', 'ipi_data_en', 'ipi_data'],
  optional: ['ipi_pixclk', 'ipi_odd_line', 'ipi_odd_field', 'ipi_embedded', 'ipi_halt',
             'ipi_end_frame', 'ipi_color_mode', 'ipi_shutdn', 'ipi_vcid', 'ipi_data_type'],
  masterOuts: new Set(['ipi_vsync', 'ipi_hsync', 'ipi_data_en', 'ipi_data', 'ipi_odd_line', 'ipi_odd_field',
                       'ipi_embedded', 'ipi_end_frame', 'ipi_color_mode', 'ipi_shutdn', 'ipi_vcid', 'ipi_data_type']),
  slaveOuts: new Set(['ipi_halt']),
  minMatch: 0.50,
},

// ===========================================================================
// RISC-V & FPGA Standard Buses (TileLink / Avalon / OBI)
// ===========================================================================

'TileLink': {
  family: 'TileLink',
  desc: 'SiFive TileLink v1.8.1/1.9.3 (TL-UL / TL-UH — Channels A & D)',
  channels: [['a'], ['d']],
  global: ['clock', 'clk', 'reset'],
  width: {
    clock: '1', clk: '1', reset: '1',
    // Channel A (Master -> Slave except a_ready)
    a_valid: '1', a_ready: '1', a_opcode: 3, a_param: 3, a_size: 'U',
    a_source: 'I', a_address: 'A', a_mask: 'D/8', a_data: 'D', a_corrupt: '1', a_user: 'U',
    // Channel D (Slave -> Master except d_ready)
    d_valid: '1', d_ready: '1', d_opcode: 3, d_param: 2, d_size: 'U',
    d_source: 'I', d_sink: 'I', d_denied: '1', d_data: 'D', d_corrupt: '1', d_user: 'U',
  },
  required: ['a_valid', 'a_ready', 'a_opcode', 'a_size', 'a_source', 'a_address', 'a_mask', 'a_data',
             'd_valid', 'd_ready', 'd_opcode', 'd_size', 'd_source', 'd_data'],
  optional: ['clock', 'clk', 'reset', 'a_param', 'a_corrupt', 'a_user', 'd_param', 'd_sink', 'd_denied', 'd_corrupt', 'd_user'],
  masterOuts: new Set(['a_valid', 'a_opcode', 'a_param', 'a_size', 'a_source', 'a_address', 'a_mask', 'a_data', 'a_corrupt', 'a_user',
                       'd_ready']),
  slaveOuts: new Set(['a_ready',
                      'd_valid', 'd_opcode', 'd_param', 'd_size', 'd_source', 'd_sink', 'd_denied', 'd_data', 'd_corrupt', 'd_user']),
  minMatch: 0.35,
},

'TileLink-C': {
  family: 'TileLink',
  desc: 'SiFive TileLink v1.8.1/1.9.3 Cached Coherent (TL-C — Channels A/B/C/D/E)',
  channels: [['a'], ['b'], ['c'], ['d'], ['e']],
  global: ['clock', 'clk', 'reset'],
  width: {
    clock: '1', clk: '1', reset: '1',
    // Channel A
    a_valid: '1', a_ready: '1', a_opcode: 3, a_param: 3, a_size: 'U',
    a_source: 'I', a_address: 'A', a_mask: 'D/8', a_data: 'D', a_corrupt: '1', a_user: 'U',
    // Channel B (Probe: Slave -> Master except b_ready)
    b_valid: '1', b_ready: '1', b_opcode: 3, b_param: 2, b_size: 'U',
    b_source: 'I', b_address: 'A', b_mask: 'D/8', b_data: 'D', b_corrupt: '1',
    // Channel C (Release: Master -> Slave except c_ready)
    c_valid: '1', c_ready: '1', c_opcode: 3, c_param: 3, c_size: 'U',
    c_source: 'I', c_address: 'A', c_data: 'D', c_corrupt: '1',
    // Channel D
    d_valid: '1', d_ready: '1', d_opcode: 3, d_param: 2, d_size: 'U',
    d_source: 'I', d_sink: 'I', d_denied: '1', d_data: 'D', d_corrupt: '1', d_user: 'U',
    // Channel E (GrantAck: Master -> Slave except e_ready)
    e_valid: '1', e_ready: '1', e_sink: 'I',
  },
  required: ['a_valid', 'a_ready', 'a_opcode', 'a_address', 'b_valid', 'b_ready', 'b_opcode', 'b_address',
             'c_valid', 'c_ready', 'c_opcode', 'c_address', 'd_valid', 'd_ready', 'd_opcode', 'd_data',
             'e_valid', 'e_ready', 'e_sink'],
  optional: ['clock', 'clk', 'reset', 'a_param', 'a_size', 'a_source', 'a_mask', 'a_data', 'a_corrupt', 'a_user',
             'b_param', 'b_size', 'b_source', 'b_mask', 'b_data', 'b_corrupt',
             'c_param', 'c_size', 'c_source', 'c_data', 'c_corrupt',
             'd_param', 'd_size', 'd_source', 'd_sink', 'd_denied', 'd_corrupt', 'd_user'],
  masterOuts: new Set(['a_valid', 'a_opcode', 'a_param', 'a_size', 'a_source', 'a_address', 'a_mask', 'a_data', 'a_corrupt', 'a_user',
                       'b_ready',
                       'c_valid', 'c_opcode', 'c_param', 'c_size', 'c_source', 'c_address', 'c_data', 'c_corrupt',
                       'd_ready',
                       'e_valid', 'e_sink']),
  slaveOuts: new Set(['a_ready',
                      'b_valid', 'b_opcode', 'b_param', 'b_size', 'b_source', 'b_address', 'b_mask', 'b_data', 'b_corrupt',
                      'c_ready',
                      'd_valid', 'd_opcode', 'd_param', 'd_size', 'd_source', 'd_sink', 'd_denied', 'd_data', 'd_corrupt', 'd_user',
                      'e_ready']),
  minMatch: 0.30,
},

'Avalon-MM': {
  family: 'Avalon-MM',
  desc: 'Intel/Altera Avalon Memory-Mapped Interface',
  global: ['clk', 'reset'],
  width: {
    clk: '1', reset: '1',
    address: 'A', byteenable: 'D/8', read: '1', readdata: 'D', readdatavalid: '1',
    write: '1', writedata: 'D', waitrequest: '1',
    burstcount: 'U', beginbursttransfer: '1', response: 2, writeresponsevalid: '1',
    lock: '1', chipselect: '1', debugaccess: '1',
  },
  required: ['address', 'read', 'write', 'writedata', 'readdata', 'waitrequest'],
  optional: ['clk', 'reset', 'byteenable', 'readdatavalid', 'burstcount', 'beginbursttransfer',
             'response', 'writeresponsevalid', 'lock', 'chipselect', 'debugaccess'],
  masterOuts: new Set(['address', 'byteenable', 'read', 'write', 'writedata', 'burstcount',
                       'beginbursttransfer', 'lock', 'chipselect', 'debugaccess']),
  slaveOuts: new Set(['readdata', 'readdatavalid', 'waitrequest', 'response', 'writeresponsevalid']),
  minMatch: 0.45,
},

'Avalon-ST': {
  family: 'Avalon-ST',
  desc: 'Intel/Altera Avalon Streaming Packet Interface',
  global: ['clk', 'reset'],
  width: {
    clk: '1', reset: '1',
    valid: '1', ready: '1', data: 'D',
    startofpacket: '1', endofpacket: '1', empty: 'U', channel: 'U', error: 'U',
  },
  required: ['valid', 'ready', 'data', 'startofpacket', 'endofpacket'],
  optional: ['clk', 'reset', 'empty', 'channel', 'error'],
  masterOuts: new Set(['valid', 'data', 'startofpacket', 'endofpacket', 'empty', 'channel', 'error']),
  slaveOuts: new Set(['ready']),
  minMatch: 0.55,
},

'OBI': {
  family: 'OBI',
  desc: 'OpenHW Group Open Bus Interface (OBI v1.2/v1.5)',
  global: ['clk', 'reset_n'],
  width: {
    clk: '1', reset_n: '1',
    // Address Channel (A)
    req: '1', gnt: '1', addr: 'A', we: '1', be: 'D/8', wdata: 'D',
    aid: 'I', auser: 'U', wuser: 'U', prot: 3, memtype: 2, atop: 6,
    reqpar: '1', gntpar: '1', achk: 'U',
    // Response Channel (R)
    rvalid: '1', rready: '1', rdata: 'D', err: '1',
    rid: 'I', ruser: 'U', exokay: '1',
    rvalidpar: '1', rreadypar: '1', rchk: 'U',
  },
  required: ['req', 'gnt', 'addr', 'we', 'be', 'wdata', 'rvalid', 'rdata'],
  optional: ['clk', 'reset_n', 'aid', 'auser', 'wuser', 'prot', 'memtype', 'atop',
             'reqpar', 'gntpar', 'achk', 'rready', 'err', 'rid', 'ruser', 'exokay',
             'rvalidpar', 'rreadypar', 'rchk'],
  masterOuts: new Set(['req', 'addr', 'we', 'be', 'wdata', 'aid', 'auser', 'wuser', 'prot', 'memtype', 'atop',
                       'reqpar', 'achk', 'rready', 'rreadypar']),
  slaveOuts: new Set(['gnt', 'gntpar', 'rvalid', 'rdata', 'err', 'rid', 'ruser', 'exokay', 'rvalidpar', 'rchk']),
  minMatch: 0.50,
},

// ===========================================================================
// Chiplet Die-to-Die (UCIe RDI / FDI)
// ===========================================================================

'UCIe-RDI': {
  family: 'UCIe',
  desc: 'UCIe Rev 1.1/2.0 Raw Die-to-Die Interface (RDI — Adapter<->PHY)',
  global: ['lclk'],
  width: {
    lclk: '1',
    lp_irdy: '1', lp_valid: '1', lp_data: 'D', lp_retimer_crd: '1',
    pl_trdy: '1', pl_valid: '1', pl_data: 'D', pl_retimer_crd: '1',
    lp_state_req: 4, pl_state_sts: 4, lp_linkerror: '1', lp_force_detect: '1',
    lp_stallack: '1', pl_stallreq: '1', lp_clk_ack: '1', pl_clk_req: '1',
    lp_wake_req: '1', pl_wake_ack: '1',
    pl_inband_pres: '1', pl_error: '1', pl_cerror: '1', pl_nferror: '1', pl_trainerror: '1',
    pl_phyinrecenter: '1', pl_speedmode: 3, pl_lnk_cfg: 3,
    lp_cfg: 'U', lp_cfg_vld: '1', lp_cfg_crd: '1',
    pl_cfg: 'U', pl_cfg_vld: '1', pl_cfg_crd: '1',
  },
  required: ['lp_irdy', 'lp_valid', 'lp_data', 'pl_trdy', 'pl_valid', 'pl_data', 'lp_state_req', 'pl_state_sts'],
  optional: ['lclk', 'lp_retimer_crd', 'pl_retimer_crd', 'lp_linkerror', 'lp_force_detect',
             'lp_stallack', 'pl_stallreq', 'lp_clk_ack', 'pl_clk_req', 'lp_wake_req', 'pl_wake_ack',
             'pl_inband_pres', 'pl_error', 'pl_cerror', 'pl_nferror', 'pl_trainerror', 'pl_phyinrecenter',
             'pl_speedmode', 'pl_lnk_cfg', 'lp_cfg', 'lp_cfg_vld', 'lp_cfg_crd', 'pl_cfg', 'pl_cfg_vld', 'pl_cfg_crd'],
  masterOuts: new Set(['lp_irdy', 'lp_valid', 'lp_data', 'lp_retimer_crd', 'lp_state_req', 'lp_linkerror',
                       'lp_force_detect', 'lp_stallack', 'lp_clk_ack', 'lp_wake_req',
                       'lp_cfg', 'lp_cfg_vld', 'lp_cfg_crd']),
  slaveOuts: new Set(['pl_trdy', 'pl_valid', 'pl_data', 'pl_retimer_crd', 'pl_state_sts', 'pl_stallreq',
                      'pl_clk_req', 'pl_wake_ack', 'pl_inband_pres', 'pl_error', 'pl_cerror', 'pl_nferror',
                      'pl_trainerror', 'pl_phyinrecenter', 'pl_speedmode', 'pl_lnk_cfg',
                      'pl_cfg', 'pl_cfg_vld', 'pl_cfg_crd']),
  minMatch: 0.35,
},

'UCIe-FDI': {
  family: 'UCIe',
  desc: 'UCIe Rev 1.1/2.0 Flit-Aware Die-to-Die Interface (FDI — Protocol<->Adapter)',
  global: ['lclk'],
  width: {
    lclk: '1',
    lp_irdy: '1', lp_valid: '1', lp_data: 'D', lp_stream: 'U', lp_retimer_crd: '1',
    lp_corrupt_crc: '1', lp_dllp: 'U', lp_dllp_valid: '1', lp_dllp_ofc: '1',
    pl_trdy: '1', pl_valid: '1', pl_data: 'D', pl_stream: 'U', pl_retimer_crd: '1',
    pl_dllp: 'U', pl_dllp_valid: '1', pl_dllp_ofc: '1', pl_flit_cancel: '1',
    lp_state_req: 4, pl_state_sts: 4, lp_linkerror: '1', lp_rx_active_sts: '1', pl_rx_active_req: '1',
    lp_stallack: '1', pl_stallreq: '1', lp_clk_ack: '1', pl_clk_req: '1',
    lp_wake_req: '1', pl_wake_ack: '1',
    pl_inband_pres: '1', pl_error: '1', pl_cerror: '1', pl_nferror: '1', pl_trainerror: '1',
    pl_phyinrecenter: '1', pl_speedmode: 3, pl_lnk_cfg: 3,
    pl_protocol: 3, pl_protocol_flitfmt: 4, pl_protocol_vld: '1',
    lp_cfg: 'U', lp_cfg_vld: '1', lp_cfg_crd: '1',
    pl_cfg: 'U', pl_cfg_vld: '1', pl_cfg_crd: '1',
  },
  required: ['lp_irdy', 'lp_valid', 'lp_data', 'pl_trdy', 'pl_valid', 'pl_data', 'lp_state_req', 'pl_state_sts'],
  optional: ['lclk', 'lp_stream', 'lp_retimer_crd', 'lp_corrupt_crc', 'lp_dllp', 'lp_dllp_valid', 'lp_dllp_ofc',
             'pl_stream', 'pl_retimer_crd', 'pl_dllp', 'pl_dllp_valid', 'pl_dllp_ofc', 'pl_flit_cancel',
             'lp_linkerror', 'lp_rx_active_sts', 'pl_rx_active_req',
             'lp_stallack', 'pl_stallreq', 'lp_clk_ack', 'pl_clk_req', 'lp_wake_req', 'pl_wake_ack',
             'pl_inband_pres', 'pl_error', 'pl_cerror', 'pl_nferror', 'pl_trainerror', 'pl_phyinrecenter',
             'pl_speedmode', 'pl_lnk_cfg', 'pl_protocol', 'pl_protocol_flitfmt', 'pl_protocol_vld',
             'lp_cfg', 'lp_cfg_vld', 'lp_cfg_crd', 'pl_cfg', 'pl_cfg_vld', 'pl_cfg_crd'],
  masterOuts: new Set(['lp_irdy', 'lp_valid', 'lp_data', 'lp_stream', 'lp_retimer_crd', 'lp_corrupt_crc',
                       'lp_dllp', 'lp_dllp_valid', 'lp_dllp_ofc', 'lp_state_req', 'lp_linkerror',
                       'lp_rx_active_sts', 'lp_stallack', 'lp_clk_ack', 'lp_wake_req',
                       'lp_cfg', 'lp_cfg_vld', 'lp_cfg_crd']),
  slaveOuts: new Set(['pl_trdy', 'pl_valid', 'pl_data', 'pl_stream', 'pl_retimer_crd', 'pl_dllp',
                      'pl_dllp_valid', 'pl_dllp_ofc', 'pl_flit_cancel', 'pl_state_sts', 'pl_rx_active_req',
                      'pl_stallreq', 'pl_clk_req', 'pl_wake_ack', 'pl_inband_pres', 'pl_error', 'pl_cerror',
                      'pl_nferror', 'pl_trainerror', 'pl_phyinrecenter', 'pl_speedmode', 'pl_lnk_cfg',
                      'pl_protocol', 'pl_protocol_flitfmt', 'pl_protocol_vld',
                      'pl_cfg', 'pl_cfg_vld', 'pl_cfg_crd']),
  minMatch: 0.35,
},

// ===========================================================================
// DMA Peripheral Handshake & Two-Port SRAM
// ===========================================================================

'DMA-DW': {
  family: 'DMA-DW',
  desc: 'Synopsys DesignWare DMAC Hardware Handshaking (Peripheral=master, DMAC=slave)',
  global: [],
  width: {
    dma_req: '1', dma_single: '1', dma_last: '1',
    dma_ack: '1', dma_finish: '1',
  },
  required: ['dma_req', 'dma_ack'],
  optional: ['dma_single', 'dma_last', 'dma_finish'],
  masterOuts: new Set(['dma_req', 'dma_single', 'dma_last']),
  slaveOuts: new Set(['dma_ack', 'dma_finish']),
  minMatch: 0.80,
},

'DMA-PL330': {
  family: 'DMA-PL330',
  desc: 'ARM PrimeCell PL330 Peripheral Request Interface (Peripheral=master, DMAC=slave)',
  global: ['aclk', 'aresetn'],
  width: {
    aclk: '1', aresetn: '1',
    drvalid: '1', drready: '1', drtype: 2, drlast: '1',
    davalid: '1', daready: '1', datype: 2,
  },
  required: ['drvalid', 'drready', 'drtype', 'drlast', 'davalid', 'daready', 'datype'],
  optional: ['aclk', 'aresetn'],
  masterOuts: new Set(['drvalid', 'drtype', 'drlast', 'daready']),
  slaveOuts: new Set(['drready', 'davalid', 'datype']),
  minMatch: 0.40,
},

'SRAM-2P': {
  family: 'SRAM-2P',
  desc: 'Two-Port / Pseudo-Dual-Port SRAM Interface (separate WR & RD ports)',
  global: ['wr_clk', 'rd_clk', 'clk'],
  width: {
    wr_clk: '1', rd_clk: '1', clk: '1',
    wr_en: '1', wr_addr: 'A', wr_data: 'D', wr_mask: 'D/8',
    rd_en: '1', rd_addr: 'A', rd_data: 'D', rd_valid: '1',
  },
  required: ['wr_en', 'wr_addr', 'wr_data', 'rd_en', 'rd_addr', 'rd_data'],
  optional: ['wr_clk', 'rd_clk', 'clk', 'wr_mask', 'rd_valid'],
  masterOuts: new Set(['wr_en', 'wr_addr', 'wr_data', 'wr_mask', 'rd_en', 'rd_addr']),
  slaveOuts: new Set(['rd_data', 'rd_valid']),
  minMatch: 0.65,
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
      'rmmusecsid','rmmusid','rmmussid','rmmussidv','rmmuatst','rmmuflow','ratop','rmpam',
      'aratop','rnsaid','rtagop']){
      delete p.width?.[dead];
      p.required = (p.required||[]).filter(s=>s!==dead);
      p.optional = (p.optional||[]).filter(s=>s!==dead);
      p.masterOuts?.delete(dead);
      p.slaveOuts?.delete(dead);
    }
    // [v3.7.1 P2-12 + P2-9 + Spec Alignment] AXI5 / ACE5 / ACE5-Lite optional RME, poison, chunking, wakeup, MTE & trace signals
    if(name==='AXI5'||name==='ACE5'||name==='ACE5-Lite'){
      const extraM=[['awakeup','1'],['wpoison','U'],['arnse','1'],['awnse','1'],['armecid','U'],['awmecid','U'],['archunken','1'],
        ['wtrace','1'],['wtag','U'],['wtagupdate','U']];
      const extraS=[['rpoison','U'],['rchunkv','1'],['rchunknum','U'],['rchunkstrb','U'],['bidunq','1'],
        ['btrace','1'],['bloop','U'],['rtag','U'],['btagmatch',2],['bcomp','1'],['bpersist','1']];
      for(const [sig,w] of extraM){
        if(!p.width[sig])p.width[sig]=w;
        if(!p.optional.includes(sig))p.optional.push(sig);
        p.masterOuts?.add(sig);
      }
      for(const [sig,w] of extraS){
        if(!p.width[sig])p.width[sig]=w;
        if(!p.optional.includes(sig))p.optional.push(sig);
        p.slaveOuts?.add(sig);
      }
    }
  }
  for(const name of ['ACE','ACE5']){
    const p=PROTOCOL_DEFS[name];
    moveDirection(p,['crvalid','crresp','cdvalid','cddata','cdlast'],'slaveOuts','masterOuts');
    moveDirection(p,['crready','cdready'],'masterOuts','slaveOuts');
  }
  const lti=PROTOCOL_DEFS.LTI;
  if(lti){
    lti.required=lti.required.map(s=>(s==='lamu'||s==='lammu')?'lammuv':s);
    for(const old of ['lamu','lammu']){
      if(lti.masterOuts.has(old)){lti.masterOuts.delete(old);lti.masterOuts.add('lammuv');}
      delete lti.width[old];
    }
    if(!lti.width.lammuv)lti.width.lammuv='1';
  }
  const dfi=PROTOCOL_DEFS.DFI;
  if(dfi&&!dfi.width.dfi_phymstr_req)dfi.width.dfi_phymstr_req='1';
  moveDirection(dfi,['dfi_rddata_en','dfi_phymstr_ack'],'slaveOuts','masterOuts');
  moveDirection(dfi,['dfi_phymstr_req'],'masterOuts','slaveOuts');
  for(const name of ['CHI-DVM','CHI-NonDVM']){
    const p=PROTOCOL_DEFS[name];
    if(!p) continue;
    moveDirection(p,['txreqlcrdv','txrsplcrdv','txdatlcrdv'],'masterOuts','slaveOuts');
    if(!p.width.syscoreq)p.width.syscoreq='1';
    if(!p.width.syscoack)p.width.syscoack='1';
    if(!p.optional.includes('syscoreq'))p.optional.push('syscoreq');
    if(!p.optional.includes('syscoack'))p.optional.push('syscoack');
    p.masterOuts.add('syscoreq');
    p.slaveOuts.add('syscoack');
    const packed=['txreqflit','txrspflit','txdatflit','rxrspflit','rxdatflit'];
    if(name==='CHI-DVM')packed.push('rxsnpflit');
    for(const sig of packed){
      if(!p.width[sig])p.width[sig]='D';
      if(!p.required.includes(sig))p.required.push(sig);
    }
    for(const sig of ['txreqflit','txrspflit','txdatflit'])p.masterOuts.add(sig);
    for(const sig of ['rxrspflit','rxdatflit'])p.slaveOuts.add(sig);
    if(name==='CHI-DVM')p.slaveOuts.add('rxsnpflit');
    for(const sig of Object.keys(p.width||{})){
      if(/^(?:txreqflit|txrspflit|txdatflit)_/.test(sig))p.masterOuts.add(sig);
      else if(/^(?:rxrspflit|rxdatflit|rxsnpflit)_/.test(sig))p.slaveOuts.add(sig);
    }
  }
})();
