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

- **🧠 Intelligent Auto-Grouping** — Deterministic protocol recognition (AXI3/4/5, ACE5, APB, AHB, Wishbone, I2C, SPI, UART, SWD, etc.) with residual-signature bucketing, width/direction disambiguation, differential pair protection, and 4-axis non-protocol grouping.

- **⚡ One-Click Auto-Connect** — Unified `ConnectionMatcher` with hard gates, 1-to-N clock/reset broadcast, Hub/Crossbar topology bias, Dry-Run preview confirmation modal, and PBE online rule mining.

- **✂️ Slice, Invert & Quick-Fix** — Supports `srcSlice`/`dstSlice` bit-slicing (including multi-IRQ vector aggregation), `invert` (`~`) polarity negation with canvas bubble indicator, custom `netName`, and one-click `Invert` / `Slice` / `Splice` remediation from the Errors panel.

- **🔀 Bus Connection Visualization** — Drag a group header from one instance to another to bulk-connect all ports. Interactive waypoint routing with drag-to-continue and right-click-to-delete.

- **📦 Wrapper / Sub-Module Creation** — Select instances and wrap them into a hierarchical sub-module. Wrappers support black-box collapse, custom boundary port renaming (`portRenames`), and per-wrapper parameters.

- **🔎 Global Quick Find (`Ctrl+F`) & Wire Visibility Filter** — Jump to any instance port, top port, or custom net with `Ctrl+F`; filter canvas wires by `All` / `Hide Clk/Rst` / `Selected Only`.

- **🔝 Top Ports Manager & Tee-to-Top** — Manage all top-level ports in one table (shared inputs, bulk rename, jump-to-pin) and expose already-wired outputs to top (`assign top_out = wire;`).

- **🧩 User-Defined Modules** — Create custom modules with arbitrary ports on the fly (including `AND`/`OR`/`MUX`/`Concat` templates). Drop ports onto existing connections to splice modules inline.

- **📤 Multi-Format & Parameterized Export** — Export to a single Verilog/SystemVerilog file or ZIP package with selective top-level parameter preservation (`confTopParams`), SV-2012 `import pkg::*;` header passthrough, `package` parameter resolution, unpacked/interface array slicing, `Preview RTL`, and pre-export blocking error gate.

- **📊 CSV / TSV Batch Netlist & Multi-Select Batch Properties** — Bulk import/export connections via CSV or Excel TSV with Dry-Run validation; select multiple instances to align/distribute, edit common parameters, or batch-tie ports by RegExp.

- **💾 Local Autosave Draft & OS Drag-and-Drop** — Debounced `localStorage` autosave with `beforeunload` guard and startup restore prompt; drop `.v/.sv/.vh/.svh` RTL files or `.json` workspaces directly onto the sidebar.

- **✂️ Active-Low Fill & Constant Slices** — Configure `dstSlice` unassigned bits to fill `0` or `1` (active-low buses) and bind constant slices (e.g. `[31:24] = 8'hA5`) with full overlap validation.

- **🎨 Dark & Light Themes** — Full light/dark theme support with persistent configuration. Syntax highlighting (One Dark / One Light) for RTL source viewing.

- **📑 Outline Panel** — Hierarchical tree view of all instances, wrappers, and connections. Click to navigate, expand/collapse wrappers.

- **↩️ Undo / Redo** — Full undo/redo stack for all operations: instance creation, deletion, movement, connection, grouping, and wrapper changes.

- **🗺️ Minimap** — Live preview minimap with connected-port indicators. Click to navigate.

- **💾 Save / Load** — Export and restore entire workspace as JSON.

- **🔍 Source RTL Viewer** — Click any module to view its original RTL source with syntax highlighting (Prism.js, SystemVerilog/Verilog grammar). Full-text search across loaded files.

- **⚙️ Configurable** — Configure compile defines, custom protocol definitions, density & layout ratio, top-level naming, and themes.

- **📋 Tie Values** — Set unconnected input ports to `0`, `1`, top-level, or user-defined values.

- **🔌 Multi-Select & Batch Operations** — Ctrl+click to select multiple instances or modules. Batch drag, auto-group, auto-connect.

- **🚀 Zero Dependencies** — Single-file HTML. Everything inlined: Prism.js, WebCola layout engine, fflate ZIP compression. Works offline after first load.

## 🚀 Quick Start

1. **Open `dist/MICA.html`** in any modern browser (Chrome, Firefox, Edge, Safari).
2. **Click `+ RTL Files`** to load your Verilog/SystemVerilog source files.
3. **Drag modules** from the sidebar onto the canvas.
4. **Auto-group & auto-connect** or manually wire ports.
5. **Export** to Verilog.

The published HTML is self-contained and needs no server or runtime installation.

## 🛠️ Development

Application source lives under `src/`. CSS and JavaScript are separate files while developing:

```bash
npm run dev      # Serve src/MICA.html at http://127.0.0.1:4173/MICA.html
npm run build    # Inline all CSS/JS into dist/MICA.html
npm run build:release  # Also replace the root MICA.html
npm test         # Build, then run Playwright desktop/mobile smoke tests
```

| Path | Purpose |
| --- | --- |
| `src/MICA.html` | Development HTML shell |
| `src/styles/mica.css` | Application CSS |
| `src/js/` | Application modules split by responsibility |
| `src/js/vendor/` | Unmodified third-party browser libraries |
| `scripts/build.mjs` | Zero-dependency single-file bundler |
| `dist/MICA.html` | Generated standalone release |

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
- `interface` with `modport` definitions
- Nested module declarations

## 📦 Third-Party

| Library                                                 | License | Purpose                     |
| ------------------------------------------------------- | ------- | --------------------------- |
| [Prism.js](https://prismjs.com/)                        | MIT     | RTL syntax highlighting     |
| [prism-themes](https://github.com/PrismJS/prism-themes) | MIT     | One Dark / One Light themes |
| [webcola](https://github.com/tgdwyer/WebCola)           | MIT     | Graph layout engine         |
| [fflate](https://github.com/101arrowz/fflate)           | MIT     | ZIP export compression      |

## 📄 License

MIT © 2026 NullDEATH☆

---

<p align="center">
  <sub>Built with ❤️ for the hardware design community.</sub>
</p>
