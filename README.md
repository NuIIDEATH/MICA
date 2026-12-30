<h1 align="center">MICA</h1>
<p align="center"><strong>M</strong>odule <strong>I</strong>nstantiate &amp; <strong>C</strong>onnect <strong>A</strong>ssistant</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-3.7.2-green.svg" alt="Version">
  <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License">
  <img src="https://img.shields.io/badge/language-JavaScript-orange.svg" alt="Language">
  <img src="https://img.shields.io/badge/dependencies-zero-brightgreen.svg" alt="Zero Dependencies">
</p>

<video src="doc/mica.mp4" controls></video>

---

A lightweight, zero-dependency, browser-based Verilog/SystemVerilog SoC integration platform. Drag-and-drop module instantiation, deterministic protocol recognition, automatic connectivity inference, hierarchical wrapping, and one-click export. Development uses modular source files under `src/`; release builds are standalone single-file HTML bundles with no backend or runtime dependencies.

## 📸 Screenshots

| Dark Theme            | Light Theme             |
| --------------------- | ----------------------- |
| ![Dark](doc/dark.jpg) | ![Light](doc/light.jpg) |

> 🎬 **[Watch Demo Video](doc/mica.mp4)** — drag-and-drop workflow, auto-grouping, bus connections, and export.

## ✨ Features

### Parsing & Protocol Recognition
- **70 Built-in Protocols & Smart Grouping** — Deterministic protocol recognition (AMBA AXI3/4/5, ACE/ACE5, CHI, APB/AHB, LTI, CXS; PIPE, UTMI+, ULPI, MDIO, XGMII/RGMII, MIPI-PPI/IPI, DPI; TileLink/TL-C, Avalon-MM/ST, OBI, Wishbone; UCIe RDI/FDI; DMA-DW/PL330, SRAM/SRAM-2P, DFI; I2C/I3C, SPI/QSPI/xSPI, SDIO/eMMC, UART, CAN, SWD, etc.) with residual-signature bucketing, width/direction disambiguation, differential pair protection, and 4-axis non-protocol grouping.
- **Flattened Bus Slot Splitting** — Automatically or manually splits flattened N-port interconnect/crossbar buses (e.g. `S_COUNT*ADDR_WIDTH`) into virtual `SLOT0..N-1` groups with `LSB`/`MSB` ordering and slice-aware wiring.
- **Rich SystemVerilog Parsing** — Handles ANSI/non-ANSI ports, `` `include `` resolution, function-like macros (`` `define M(a,b) ``), `package` parameters & `import pkg::*;` passthrough, `interface`/`modport` direct connect & array slicing, and `typedef struct packed` with one-click `Expand Struct`.
- **IP Reload Diff & Re-bind Wizard** — Detects added, removed, width-changed, or direction-changed ports on RTL reload and opens an interactive re-bind modal (or MCP `autoRebind: true`) to migrate wires, ties, and groups safely.

### Canvas & Interactive Editing
- **Drag-and-Drop Instantiation & Bus Wiring** — Drop `.v/.sv/.vh/.svh/.h` RTL or `.mica.json` Wrap files onto the sidebar, drag modules onto the canvas, and drag group headers to bulk-connect buses. Supports interactive waypoints, multi-select (`Ctrl+Click`) batch drag/align/group/connect, and inline User Module splicing (`AND`/`OR`/`MUX`/`Concat`).
- **Canvas-Space SVG & Obstacle-Avoiding Routing** — Renders wires in canvas world space (`vector-effect: non-scaling-stroke`) for smooth 60 FPS pan/zoom. Switch between `Bezier` and `Orthogonal` rounded routing under `Conf → Display`.
- **One-Click Auto-Connect** — Unified `ConnectionMatcher` with hard gates, 1-to-N clock/reset broadcast, Hub/Crossbar topology bias, Dry-Run preview confirmation modal, and online PBE rule mining.
- **Slice, Invert, Tie & Quick-Fix** — Supports `srcSlice`/`dstSlice` bit-slicing (including multi-IRQ vector aggregation), `invert` (`~`) polarity negation with canvas bubble indicator, custom `netName`, active-low default fill (`0`/`1`), constant slices (e.g. `[31:24] = 8'hA5`) with overlap checks, and one-click `Invert`/`Slice`/`Splice` fixes from the Errors panel.
- **Hierarchical Wrappers & `.mica.json` Drill-Down** — Wrap instances into black-box collapsible sub-modules with boundary `portRenames` and per-wrapper parameters. Imported `.mica.json` Wrap modules show `JSON` badges, Pin-Through tooltips, read-only hierarchy drill-down (`Esc` to return), and one-click `Unpack to Local Wrapper`.

### Navigation, Inspection & Workspace
- **Integrated Workspace UI** — Resizable and collapsible sidebars with grip toggles, grouped canvas zoom controls (`− / % / + / Fit`), live minimap, hierarchical Outline tree, Source/Output RTL viewers (Prism.js One Dark / One Light), Top Ports manager with Tee-to-Top (`assign top_out = wire;`), and Global Quick Find (`Ctrl+F`).
- **Display Focus & `Clk/Rst` Net Stubs** — Configure `Selection Focus` (`Dim unrelated` / `Off` / `Hide unrelated`) and `Clk/Rst Wires` (`Net Stubs` with Hover-to-Peek / `Dimmed` / `Normal`) under `Conf → Display`.
- **Undo / Redo & Safe Persistence** — Full undo/redo history, debounced `localStorage` autosave with `beforeunload` guard and startup restore prompt, plus JSON workspace save/load (compatible with `.mica.json` from exported ZIPs).
- **CSV / TSV Batch Netlist & Multi-Select Workbench** — Bulk import/export connections via CSV or Excel TSV (including self-loops) with Dry-Run validation; align/distribute multi-selected instances, inspect/stage cross-module connections, toggle `🏷 Tied` visibility, batch-tie ports, and edit common parameters.

### Export & Automation
- **SystemVerilog, ZIP & Downstream Artifacts** — Exports `<top>.zip` (`*.sv`, `.mica.json`, `<top>.f` filelist, `<top>_connectivity.md`, `connectivity_manifest.json`) or single `.sv` with selective top-level parameter preservation (`confTopParams`), `Preview RTL`, `Export Wrapper`, and pre-export blocking error gate.
- **Declarative Kernel API (`window.MICA` v3.7.2) & MCP Server** — Exposes deterministic candidate recall (`matchPreview`), atomic undoable `apply(ops, { dryRun })` transactions, and a zero-dependency companion MCP server (`scripts/mica-mcp.mjs` + `scripts/mica-kernel.mjs`) with **9 tools**. Completely dormant with zero network activity when opened offline.

## 🚀 Quick Start

1. **Open `dist/MICA.html`** in any modern browser (Chrome, Firefox, Edge, Safari).
2. **Click `+ Files`** (or drag and drop) to load `.v/.sv/.vh/.svh/.h` RTL or `.mica.json` Wrap files.
3. **Drag modules** from the sidebar onto the canvas.
4. **Auto-group & auto-connect**, or wire ports and buses manually.
5. **Export** to SystemVerilog (`.sv` or `<top>.zip` with `.mica.json`).

The published HTML is self-contained and requires no server or runtime installation.

## 🛠️ Development

Application source lives under `src/` with separate CSS and JavaScript modules:

```bash
npm run dev            # Serve src/MICA.html at http://127.0.0.1:4173/MICA.html
npm run mcp            # Start zero-dependency MCP server (pure Node kernel default)
npm run build          # Inline all CSS/JS into dist/MICA.html
npm run build:release  # Also update the root MICA.html
npm run lint           # Run ESLint across browser scripts and Node modules (Node 22.13+ LTS recommended)
npm test               # Run Node tests, build, and execute Playwright desktop/mobile smoke tests
```

> **Note:** `npm run lint` passes `--no-opt` to avoid an intermittent V8 crash observed on Node 26.15; this flag applies only to the lint process. Browser scripts share the HTML load order and are validated against direct calls in inline event attributes, skipping unmodified vendor libraries.

| Path | Purpose |
| --- | --- |
| `src/MICA.html` | Development HTML shell and explicit script load order |
| `src/styles/mica.css` | Application CSS (Dark & Light themes) |
| `src/js/` | Modular application scripts by responsibility |
| `src/js/vendor/` | Unmodified third-party browser libraries |
| `scripts/build.mjs` | Zero-dependency single-file bundler |
| `scripts/lint.mjs` | ESLint runner for browser globals and Node modules |
| `scripts/mica-kernel.mjs` | Zero-dependency pure Node.js headless MICA engine (`node:vm`) |
| `scripts/mica-mcp.mjs` | Zero-dependency companion MCP stdio server (optional `--open` HTTP/SSE bridge) |
| `dist/MICA.html` | Generated standalone release |

## 🤖 MCP Integration

MICA ships a zero-dependency Model Context Protocol server (`scripts/mica-mcp.mjs`) powered by a **pure Node.js headless kernel** (`scripts/mica-kernel.mjs`, zero browser/Playwright dependency) by default, with optional `--open` live browser canvas sync over HTTP/SSE.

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
| *(default)* | Run on pure Node.js headless kernel (millisecond startup, no browser/Playwright required) |
| `--open` | Start HTTP/SSE bridge and open the live MICA canvas in your browser (Linux auto-detects Firefox `/tmp` profile for NFS/VNC safety) |
| `--browser-cmd <cmd>` | Custom browser command for `--open` (or set `MICA_BROWSER_CMD` env var) |
| `--src` | Serve modular `src/MICA.html` instead of bundled `dist/MICA.html` in `--open` mode |
| `--port <n>` | Bind the local HTTP/SSE bridge to a fixed port in `--open` mode (default: ephemeral `127.0.0.1:0`) |
| `--root <dir>` | Restrict local file read/write access to `<dir>`. Optional; when omitted, relative paths resolve from cwd without a root restriction |
| `--ro-root <dir>` | Allow additional read-only directories for `.f`/RTL/`include` loading (repeatable; writes stay locked to `--root`) |
| `--env KEY=VAL` | Set environment variable for `.f` filelist expansion (repeatable; overrides `--env-file` and `process.env`) |
| `--env-file <file>` | Load environment variables from a `.env` / `export` / `setenv` file for `.f` expansion (repeatable) |

### Available Tools (9)

| Tool | Purpose |
| --- | --- |
| `mica_status` | Check engine mode (`node-kernel` / `browser`), canvas counts, and error summary |
| `mica_load_files` | Load local `.v`/`.sv`/`.vh`/`.svh`/`.h`/`.json` files or native `.f` filelists (`-f`, `+incdir+`, `+define+`, `$ENV`); supports `autoRebind`, `topOnly`, `headerOnly` (>2MB auto header-only) |
| `mica_inspect` | Inspect loaded modules, instances, wrappers, `slotMeta`, and top config; supports `summaryOnly`, `topOnly`, `limit` & `offset` pagination |
| `mica_get_instance` | Inspect detailed ports, groups (`slotMeta`), `clockGroups`/`resetGroups`, `portOverrides`, ties, and connections; supports `summaryOnly`, `limit` & `offset` pagination |
| `mica_match_preview` | Dry-run `ConnectionMatcher` (`high`/`medium` edges with `srcSlice`/`dstSlice` + scores/warnings) without mutating canvas |
| `mica_apply` | Execute atomic, undoable batches (`instantiate`, `set_params`, `set_port_meta` & `group_op` with default `syncPeers: true`, `auto_connect`, `connect`, `edit_connection`, `connect_pattern`, `connect_bus`, `tie`, `tie_ports` incl. `top:<sharedName>`, `set_const_slices`, `set_dst_fill`, `tie_group`, `promote_group_to_top`, `clear_group_conns`, `add_custom_protocol`, `expand_interface`, `expand_struct`, `create_user_module`, `edit_user_module`, `wrap`, `edit_wrapper`, `delete_wrapper`, `unpack_wrap`, `set_top_config`, `layout`) |
| `mica_lint` | Run full RTL/connectivity validation (incl. missing `` `include ``, parse warnings, and slice bounds/overlap); supports `severity` (`blocking`/`all`), `limit` & `offset` pagination |
| `mica_export` | Export `.sv` (unconnected inputs default to `.port() /* UNCONNECTED */`, optional `group` port order), `.mica.json`, or `.zip` + `extras` (`filelist` with `filelistMode: "self"` default or `"standalone"`; `connectivity`; `manifest`) |
| `mica_workspace` | Reset canvas (optionally `clearFiles: true`), load a saved `.mica.json`, or save workspace (`includeSourceFiles: false` ultra-lightweight ref mode with `incDirs`) |

### Standalone Filelist Paths

For absolute RTL paths in a `standalone` filelist, load the RTL from disk with `mica_load_files` or restore a workspace with valid disk paths. Embedded source text alone provides no absolute path. When exporting `sv` to `outDir`, resolve any remaining relative entries from the RTL directory or update them before compilation.

### Recommended Agent Workflow

1. `mica_load_files` → `mica_apply([{ op: "instantiate", ... }])` → `mica_inspect`
2. Audit & adjust metadata and grouping (`set_port_meta` / `group_op`, default module-level `syncPeers: true`)
3. `mica_match_preview({ categories: ["clkrst"] })` → `auto_connect({ categories: ["clkrst"] })`
4. Bus & rule wiring (`connect_bus` / `auto_connect({ categories: ["protocol"] })` / `connect_pattern` / `mica_match_preview`)
5. `tie` / `tie_ports` / `tie_group` / `promote_group_to_top` / `wrap` / `layout`
6. `mica_lint` (confirm 0 blocking errors) → `mica_export` (`filelistMode: "self"` default, or `"standalone"`)

## 🏗️ Architecture

| Component           | Description                                                                            |
| ------------------- | -------------------------------------------------------------------------------------- |
| `VerilogParser`     | Parses Verilog/SV files, line-based blocks, `X_INTERFACE_INFO` pragmas & body co-occur |
| `PortMeta IR`       | Unified morphological IR (`port-ir.js` + `corpus.js`): CamelCase/Chisel, diff-pairs    |
| `PortGrouper`       | Deterministic protocol recognition (`sigMap`) + 4-axis non-protocol factorization      |
| `ConnectionMatcher` | Hard gates, Hub topology bias, 1-to-N broadcast, Top-K sparse scaling & 2-round BP     |
| `Instance`          | Canvas object: locked/auto port groups, connections, position, wrapper hierarchy       |
| `Connection`        | Wire between ports with waypoints, bus aggregation, `srcSlice`/`dstSlice` & `invert`   |

The build order is declared explicitly in `src/MICA.html`. Each script remains a classic browser script, preserving the global API without introducing a framework or module loader.

## 🧪 Supported Constructs

- `module` / `macromodule` / `endmodule` with ANSI and non-ANSI port declarations
- `input` / `output` / `inout` ports with packed ranges, unpacked dimensions & custom types
- `parameter` / `localparam` with default values and `$unit` / `package` scoping
- `interface` with `modport` definitions, implicit direct connect & array slicing
- SystemVerilog `package` parameter resolution, `typedef struct packed` & `import pkg::*;` header passthrough
- `` `include `` headers and function-like macros `` `define M(a,b) ``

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
