<h1 align="center">MICA</h1>
<p align="center"><strong>M</strong>odule <strong>I</strong>nstantiate &amp; <strong>C</strong>onnect <strong>A</strong>ssistant</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License">
  <img src="https://img.shields.io/badge/language-JavaScript-orange.svg" alt="Language">
</p>

<video src="doc/mica.mp4" controls></video>

---

A lightweight, browser-based Verilog/SystemVerilog integration platform. Drag-and-drop module instantiation, intelligent signal grouping, automatic connectivity inference, and one-click export. Development uses modular source files; release builds are standalone HTML files with no backend or runtime dependencies.

## ✨ Features

- **🖱️ Drag-and-Drop Instantiation** — Drag modules from the sidebar onto the canvas to instantiate them. Resize, reposition, and organize instances freely.

- **🧠 Intelligent Auto-Grouping & Flattened Bus Slot Splitting** — Deterministic protocol recognition (70 built-in protocols: AMBA AXI3/4/5, ACE/ACE5, CHI, APB/AHB, LTI, CXS; PIPE, UTMI+, ULPI, MDIO, XGMII/RGMII, MIPI-PPI/IPI, DPI; TileLink/TL-C, Avalon-MM/ST, OBI, Wishbone; UCIe RDI/FDI; DMA-DW/PL330, SRAM/SRAM-2P, DFI; I2C/I3C, SPI/QSPI/xSPI, SDIO/eMMC, UART, CAN, SWD, etc.) with residual-signature bucketing, width/direction disambiguation, differential pair protection, 4-axis non-protocol grouping, and automatic/manual **virtual slot splitting** (`SLOT0..N-1`) for flattened N-port interconnect/crossbar buses (e.g. `S_COUNT*ADDR_WIDTH`) with `LSB`/`MSB` order toggle and slice-aware wiring.

- **⚡ One-Click Auto-Connect** — Unified `ConnectionMatcher` with hard gates, 1-to-N clock/reset broadcast, Hub/Crossbar topology bias, Dry-Run preview confirmation modal, and PBE online rule mining.

- **📐 Canvas-Space SVG & Orthogonal Obstacle-Avoiding Routing** — Wires render in canvas world space (`vector-effect: non-scaling-stroke`) for zero-redraw 60 FPS pan/zoom; switch between `Bezier` and `Orthogonal` obstacle-avoiding rounded routing under `Conf → Display`.

- **🔄 IP Reload Diff & Re-bind Wizard** — Reloading updated RTL modules detects added/removed/width-changed/dir-changed ports and opens an interactive re-bind modal (or MCP `autoRebind: true`) to migrate existing wires, ties, and groups without silent data loss.

- **📦 Packed Structs, Function-Like Macros & `` `include ``** — Parses `typedef struct packed` (including `package`-scoped structs) with one-click `Expand Struct` (unpack/pack User Module generation), function-like macros `` `define M(a,b) `` with token pasting, and `` `include `` resolution with missing-include lint warnings.

- **✂️ Slice, Invert & Quick-Fix** — Supports `srcSlice`/`dstSlice` bit-slicing (including multi-IRQ vector aggregation), `invert` (`~`) polarity negation with canvas bubble indicator, custom `netName`, and one-click `Invert` / `Slice` / `Splice` remediation from the Errors panel.

- **🔀 Bus Connection Visualization** — Drag a group header from one instance to another to bulk-connect all ports. Interactive waypoint routing with drag-to-continue and right-click-to-delete.

- **📦 Wrapper / Sub-Module Creation** — Select instances and wrap them into a hierarchical sub-module. Wrappers support black-box collapse, custom boundary port renaming (`portRenames`), and per-wrapper parameters.

- **🔎 Global Quick Find (`Ctrl+F`), Selection Spotlight & `Clk/Rst` Net Stubs** — Jump to any instance port, top port, or custom net with `Ctrl+F`; configure `Selection Focus` (`Dim unrelated` / `Off` / `Hide unrelated`) and `Clk/Rst Wires` (`Net Stubs` with Hover-to-Peek / `Dimmed` / `Normal`) under `Conf → Display`.

- **🔝 Top Ports Manager & Tee-to-Top** — Manage all top-level ports in one table (shared inputs, bulk rename, jump-to-pin) and expose already-wired outputs to top (`assign top_out = wire;`).

- **🧩 User-Defined Modules** — Create custom modules with arbitrary ports on the fly (including `AND`/`OR`/`MUX`/`Concat` templates). Drop ports onto existing connections to splice modules inline.

- **🔌 SystemVerilog `interface` Direct Connect & Unwrap** — Connect complementary `modport` ports directly on the canvas with automatic LCA implicit instantiation, top-level `interface` synthesis warnings, and one-click `Add User` single/dual-side unwrap into flat port groups.

- **📦 Unified `.mica.json` Wrap & Read-Only Drill-Down** — Export defaults to `<top>.zip` bundling `*.sv` + dual-purpose `<top>.mica.json`. Drop `.mica.json` onto the sidebar to instantiate as a Wrap module with `JSON` badges, Pin-Through hover tooltips, read-only hierarchy drill-down with `Source RTL` viewing (`Esc` to return), and one-click `Unpack to Local Wrapper`.

- **📤 SystemVerilog, ZIP & Downstream Artifact Export** — Export to a `<top>.zip` (`*.sv`, `.mica.json`, `<top>.f` filelist, `<top>_connectivity.md`, `connectivity_manifest.json`) or single `.sv` file with selective top-level parameter preservation (`confTopParams`), SV-2012 `import pkg::*;` header passthrough, `package` parameter resolution, unpacked/interface array slicing, `Preview RTL`, `Export Wrapper`, and pre-export blocking error gate.

- **📊 CSV / TSV Batch Netlist & Multi-Select Interconnect Workbench** — Bulk import/export connections via CSV or Excel TSV (including same-instance self-loops) with Dry-Run validation; select multiple instances to align/distribute without overlap, inspect/stage cross-module connections, toggle `🏷 Tied` visibility in `🧶 Unconnected Ports`, batch-tie ports from the unified pool, and edit common parameters.

- **💾 Local Autosave Draft & OS Drag-and-Drop** — Debounced `localStorage` autosave with `beforeunload` guard and startup restore prompt; drop `.v/.sv/.vh/.svh/.h` RTL or `.mica.json` Wrap files directly onto the sidebar (`+ Files`).

- **✂️ Active-Low Fill & Constant Slices** — Configure `dstSlice` unassigned bits to fill `0` or `1` (active-low buses) and bind constant slices (e.g. `[31:24] = 8'hA5`) with full overlap validation.

- **🎨 Dark & Light Themes** — Full light/dark theme support with persistent configuration. Syntax highlighting (One Dark / One Light) for RTL source viewing.

- **📑 Outline Panel** — Hierarchical tree view of all instances, wrappers, and nested Wrap JSON subsystems. Click to navigate, filter, and expand/collapse wrappers.

- **↩️ Undo / Redo** — Full undo/redo stack for all operations: instance creation, deletion, movement, connection, grouping, and wrapper changes.

- **🗺️ Minimap** — Live viewport preview minimap for canvas navigation.

- **💾 Save / Load** — Save and restore entire workspace as JSON (also accepts `.mica.json` files from exported ZIP packages).

- **🔍 Source RTL Viewer** — Click any module or file to view its original RTL source with syntax highlighting (Prism.js, SystemVerilog/Verilog grammar).

- **⚙️ Configurable** — Configure compile defines, custom protocol definitions, layout density & direction (`Left → Right` / `Top → Bottom`), display focus & `Clk/Rst` net stubs, top-level naming, and themes.

- **📋 Tie Values** — Set unconnected input ports to `0`, `1`, top-level, or user-defined values.

- **🔌 Multi-Select & Batch Operations** — Ctrl+click to select multiple instances or modules. Batch drag, auto-group, auto-connect.

- **🤖 Declarative Kernel API (`window.MICA` v3.7.2) & Pure Node.js MCP Server** — Built-in `window.MICA` API with deterministic candidate recall (`matchPreview`), atomic undoable `apply(ops, { dryRun })` transactions (including `set_port_meta`, `connect_pattern`, `edit_connection`, `group_op(rename/clk/rst/split_slots)`, `expand_struct`, `tie_ports`, `set_const_slices`, `edit_wrapper`, `delete_wrapper`, `unpack_wrap`, and SV interface expansion), and zero-dependency companion MCP server (`scripts/mica-mcp.mjs` + `scripts/mica-kernel.mjs`) running on a **pure Node.js headless kernel by default** (zero browser/Playwright dependency, millisecond startup, native `.f` filelist loader & two-tier `.f` filelist export (`self` default / `standalone`), optional `--open` / `--browser-cmd` live browser sync) exposing **9 tools**. Dormant with zero network activity when opened directly offline.

- **🚀 Zero Dependencies** — Single-file HTML with pure JS recursive Sugiyama layered auto-layout. Everything inlined: Prism.js and fflate ZIP compression. Works offline after first load.

## 🚀 Quick Start

1. **Open `dist/MICA.html`** in any modern browser (Chrome, Firefox, Edge, Safari).
2. **Click `+ Files`** to load your Verilog/SystemVerilog (`.v/.sv/.vh/.svh/.h`) or Wrap (`.mica.json`) files.
3. **Drag modules** from the sidebar onto the canvas.
4. **Auto-group & auto-connect** or manually wire ports.
5. **Export** to SystemVerilog (`.sv` / `.zip` with `.mica.json`).

The published HTML is self-contained and needs no server or runtime installation.

## 🛠️ Development

Application source lives under `src/`. CSS and JavaScript are separate files while developing:

```bash
npm run dev      # Serve src/MICA.html at http://127.0.0.1:4173/MICA.html
npm run mcp      # Start zero-dependency MCP server (pure Node kernel default; supports --port, --open, --src, --root, --ro-root, --env, --env-file)
npm run build    # Inline all CSS/JS into dist/MICA.html
npm run build:release  # Also replace the root MICA.html
npm run lint     # Check browser scripts and Node modules with 28 ESLint rules (Node 22.13+ LTS recommended)
npm test         # Run Node tests, build, then run Playwright desktop/mobile smoke tests
```

The lint command uses `--no-opt` to avoid an intermittent V8 crash observed on Node 26.15. This flag applies only to the lint process. Browser scripts share the HTML load order. The check recognizes direct calls in double-quoted inline event attributes and skips third-party vendor files.

| Path | Purpose |
| --- | --- |
| `src/MICA.html` | Development HTML shell |
| `src/styles/mica.css` | Application CSS |
| `src/js/` | Application modules split by responsibility |
| `src/js/vendor/` | Unmodified third-party browser libraries |
| `scripts/build.mjs` | Zero-dependency single-file bundler |
| `scripts/mica-kernel.mjs` | Zero-dependency pure Node.js headless MICA engine (`node:vm`) |
| `scripts/mica-mcp.mjs` | Zero-dependency companion MCP stdio server (pure Node kernel by default; optional `--open` HTTP/SSE bridge) |
| `dist/MICA.html` | Generated standalone release |

## 🤖 MCP Integration

Mica ships a zero-dependency Model Context Protocol server (`scripts/mica-mcp.mjs`) powered by a **pure Node.js headless kernel** (`scripts/mica-kernel.mjs`, zero browser/Playwright dependency) by default, with optional `--open` live browser canvas sync over HTTP/SSE.

### Client Configuration

```json
{
  "mcpServers": {
    "mica": {
      "command": "node",
      "args": [
        "/abs/path/to/MICA/scripts/mica-mcp.mjs",
        "--root",
        "/abs/path/to/your/rtl-workspace"
      ]
    }
  }
}
```

### CLI Options

| Flag | Description |
| --- | --- |
| *(default)* | Run on pure Node.js headless kernel (zero browser/Playwright dependency, millisecond startup) |
| `--open` | Start HTTP/SSE bridge and open the live MICA canvas in your browser (Linux auto-detects Firefox `/tmp` profile for NFS/VNC safety) |
| `--browser-cmd <cmd>` | Custom browser command for `--open` (or set `MICA_BROWSER_CMD` env var) |
| `--src` | Serve modular `src/MICA.html` instead of bundled `dist/MICA.html` in `--open` mode |
| `--port <n>` | Bind the local HTTP/SSE bridge to a fixed port in `--open` mode (default: ephemeral `127.0.0.1:0`) |
| `--root <dir>` | Restrict local file read/write access to `<dir>`. Optional. When omitted, relative paths resolve from the current working directory without an MCP root restriction. |
| `--ro-root <dir>` | Allow additional read-only directories for `.f`/RTL/`include` loading (repeatable; writes stay locked to `--root`) |
| `--env KEY=VAL` | Set environment variable for `.f` filelist expansion (repeatable; overrides `--env-file` & `process.env`) |
| `--env-file <file>` | Load environment variables from a `.env` / `export` / `setenv` file for `.f` expansion (repeatable) |

### Available Tools (9)

| Tool | Purpose |
| --- | --- |
| `mica_status` | Check engine mode (`node-kernel` / `browser`), canvas counts, and error summary |
| `mica_load_files` | Load local `.v`/`.sv`/`.vh`/`.svh`/`.h`/`.json` files or native `.f` filelists (`-f`, `+incdir+`, `+define+`, `$ENV`); supports `autoRebind`, `topOnly`, `headerOnly` (>2MB auto header-only) |
| `mica_inspect` | Inspect loaded modules, instances, wrappers, `slotMeta`, top config; supports `summaryOnly`, `topOnly`, `limit` & `offset` pagination |
| `mica_get_instance` | Inspect detailed ports, groups (`slotMeta`), `clockGroups`/`resetGroups`, `portOverrides`, ties, and connections; supports `summaryOnly`, `limit` & `offset` pagination |
| `mica_match_preview` | Dry-run `ConnectionMatcher` (`high` / `medium` edges with `srcSlice`/`dstSlice` + scores/warnings) without mutating canvas |
| `mica_apply` | Execute atomic, undoable batches (`instantiate`, `set_params`, `set_port_meta` & `group_op` with default module-level `syncPeers: true` / optional `false`, `auto_connect`, `connect`, `edit_connection`, `connect_pattern`, `connect_bus`, `tie`, `tie_ports` incl. `top:<sharedName>`, `set_const_slices`, `set_dst_fill`, `tie_group`, `promote_group_to_top`, `clear_group_conns`, `add_custom_protocol`, `expand_interface`, `expand_struct`, `create_user_module` auto-instantiating `u_<name>`, `edit_user_module`, `wrap`, `edit_wrapper`, `delete_wrapper`, `unpack_wrap`, `set_top_config`, `layout`) |
| `mica_lint` | Run full RTL/connectivity validation (incl. missing `` `include ``, parse warnings & slice bounds/overlap); supports `severity` (`blocking`/`all`), `limit` & `offset` pagination |
| `mica_export` | Export `.sv` (unconnected inputs default to `.port() /* UNCONNECTED */`, optional `group` port order) / `.mica.json` / `.zip` + `extras` (`filelist` with `filelistMode: "self"` default relative generated `.sv` only, or `"standalone"` with `+define+`/`+incdir+`/upstream RTL; `connectivity`; `manifest`) |
| `mica_workspace` | Reset canvas (optionally `clearFiles: true`), load a saved `.mica.json`, or save workspace (`includeSourceFiles: false` ultra-lightweight ref mode with `incDirs`) |

### Recommended Agent Workflow

1. `mica_load_files` → `mica_apply([{ op: "instantiate", ... }])` → `mica_inspect`
2. Audit & adjust metadata and grouping (`set_port_meta` / `group_op`, default module-level `syncPeers: true`)
3. `mica_match_preview({ categories: ["clkrst"] })` → `auto_connect({ categories: ["clkrst"] })`
4. Bus & rule wiring (`connect_bus` / `auto_connect({ categories: ["protocol"] })` / `connect_pattern` / `mica_match_preview`)
5. `tie` / `tie_ports` / `tie_group` / `promote_group_to_top` / `wrap` / `layout`
6. `mica_lint` (confirm 0 blocking errors) → `mica_export` (`filelistMode: "self"` default, or `"standalone"`)

## 📸 Screenshots

| Dark Theme            | Light Theme             |
| --------------------- | ----------------------- |
| ![Dark](doc/dark.jpg) | ![Light](doc/light.jpg) |

> 🎬 **[Watch Demo Video](doc/mica.mp4)** — drag-and-drop workflow, auto-grouping, bus connections, and export.

## 🏗️ Architecture

| Component           | Description                                                                            |
| ------------------- | -------------------------------------------------------------------------------------- |
| `VerilogParser`     | Parses Verilog/SV files, line-based blocks, `X_INTERFACE_INFO` pragmas & body co-occur |
| `PortMeta IR`       | Unified morphological IR (`port-ir.js` + `corpus.js`): CamelCase/Chisel, diff-pairs    |
| `PortGrouper`       | Deterministic protocol recognition (`sigMap`) + 4-axis non-protocol factorization      |
| `ConnectionMatcher` | Hard gates, Hub topology bias, 1-to-N broadcast, Top-K sparse scaling & 2-round BP     |
| `Instance`          | Canvas object: locked/auto port groups, connections, position, wrapper hierarchy       |
| `Connection`        | Wire between ports with waypoints, bus aggregation, `srcSlice`/`dstSlice` & `invert`   |

The build order is declared explicitly in `src/MICA.html`. Each script remains a classic browser script, preserving the current global API without introducing a framework or module loader.

## 🧪 Supported Constructs

- `module` / `endmodule` with ANSI and non-ANSI port declarations
- `input` / `output` / `inout` ports with `[width-1:0]` ranges
- `parameter` / `localparam` with default values
- `interface` with `modport` definitions, implicit direct connect & array slicing
- SystemVerilog `package` parameter resolution & `import pkg::*;` header passthrough

## 📦 Third-Party

| Library                                                 | License | Purpose                     |
| ------------------------------------------------------- | ------- | --------------------------- |
| [Prism.js](https://prismjs.com/)                        | MIT     | RTL syntax highlighting     |
| [prism-themes](https://github.com/PrismJS/prism-themes) | MIT     | One Dark / One Light themes |
| [fflate](https://github.com/101arrowz/fflate)           | MIT     | ZIP export compression      |

## 📄 License

MIT © 2026 NullDEATH☆

---

<p align="center">
  <sub>Built with ❤️ for the hardware design community.</sub>
</p>


### MCP standalone filelist paths

For absolute RTL paths in a `standalone` filelist, load the RTL from disk with `mica_load_files` or restore a workspace with valid disk paths. Embedded source text alone provides no absolute path. When exporting `sv` to `outDir`, resolve any remaining relative entries from the RTL directory or update them before compilation.
