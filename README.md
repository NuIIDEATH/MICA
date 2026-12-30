<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/readme/hero-light.svg">
    <img src="./assets/readme/hero-light.svg" width="100%" alt="MICA — Module Instantiate & Connect Assistant: visual Verilog and SystemVerilog SoC wiring in one zero-dependency HTML file or pure Node.js MCP server">
  </picture>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-3.7.2-2f855a.svg" alt="Version 3.7.2">
  <img src="https://img.shields.io/badge/license-MIT-2b6cb0.svg" alt="MIT License">
  <img src="https://img.shields.io/badge/language-JavaScript-d19a66.svg" alt="JavaScript">
  <img src="https://img.shields.io/badge/protocols-70%20built--in-6b46c1.svg" alt="70 Built-in Protocols">
  <img src="https://img.shields.io/badge/MCP-9%20tools-2c7a7b.svg" alt="9 MCP Tools">
  <img src="https://img.shields.io/badge/dependencies-zero-2f855a.svg" alt="Zero Dependencies">
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#capabilities">Capabilities</a> ·
  <a href="#mcp-integration">MCP Server</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#development">Development</a> ·
  <a href="#license">License</a>
</p>

---

**MICA** turns Verilog/SystemVerilog module files into an interactive SoC schematic: drag modules onto the canvas, auto-group 70+ standard buses, infer interconnect wiring, wrap subsystems hierarchically, and export clean `soc_top.sv` + `.f` filelists. Runs completely offline as a single self-contained HTML file—or headlessly through a zero-dependency Node.js MCP server.

## Screenshots

| Dark Theme | Light Theme |
| --- | --- |
| ![MICA Dark Theme Workspace](doc/dark.jpg) | ![MICA Light Theme Workspace](doc/light.jpg) |

> 🎬 **[Watch Demo Video](doc/mica.mp4)** — drag-and-drop instantiation, auto-grouping, bus wiring, and SystemVerilog export.

## Quick Start

### Browser (Zero Install)

1. Open [`dist/MICA.html`](dist/MICA.html) directly in Chrome, Firefox, Edge, or Safari.
2. Click **`+ Files`** (or drag and drop) to load `.v` / `.sv` / `.vh` / `.svh` / `.h` RTL or `.mica.json` Wrap files.
3. Drag modules from the sidebar onto the canvas, click **Auto Group** / **Auto Connect**, and wire remaining ports.
4. Click **Export** to download `<top>.zip` (`*.sv`, `.mica.json`, `<top>.f`, connectivity table, and manifest) or a single `.sv` file.

### AI Agents (MCP Server)

Add MICA's zero-dependency stdio MCP server (runs on a pure Node.js headless kernel by default, no browser or Playwright required):

```json
{
  "mcpServers": {
    "mica": {
      "command": "node",
      "args": [
        "/path/to/MICA/scripts/mica-mcp.mjs",
        "--root",
        "/path/to/your/rtl-workspace"
      ]
    }
  }
}
```

## How It Works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/readme/workflow-light.svg">
    <img src="./assets/readme/workflow-light.svg" width="100%" alt="MICA four-step workflow: Load RTL, Auto-Group 70 bus protocols and virtual slots, Auto-Connect and wrap subsystems, and Verify and Export SystemVerilog artifacts">
  </picture>
</p>

## Capabilities

### Protocol Recognition & RTL Parsing
- **70 Built-in Bus Protocols** — Deterministically groups AMBA (`AXI3/4/5`, `ACE/ACE5`, `CHI`, `APB/AHB`, `LTI`, `CXS`), High-Speed PHY (`PIPE`, `UTMI+`, `ULPI`, `MDIO`, `XGMII/RGMII`, `MIPI-PPI/IPI`, `DPI`), RISC-V/FPGA (`TileLink/TL-C`, `Avalon-MM/ST`, `OBI`, `Wishbone`), `UCIe RDI/FDI`, `DMA`, `SRAM`, `DFI`, `I2C/I3C`, `SPI/QSPI/xSPI`, `UART`, `CAN`, `SWD`, and custom definitions.
- **Flattened Bus Slot Splitting** — Automatically or manually splits flattened N-port crossbar buses (e.g., `S_COUNT*ADDR_WIDTH`) into virtual `SLOT0..N-1` groups with `LSB`/`MSB` order toggle and slice-aware wiring.
- **IP Reload Diff & Re-bind Wizard** — Reloading modified RTL detects added, removed, width-changed, and direction-changed ports and migrates existing wires, ties, and groups without silent loss.

### Visual Canvas & Smart Interconnect
- **60 FPS World-Space SVG & Routing** — Smooth pan/zoom with `Bezier` or obstacle-avoiding `Orthogonal` rounded routing, configurable `Selection Focus` (`Dim` / `Hide` / `Off`), and `Clk/Rst` `Net Stubs` with Hover-to-Peek.
- **One-Click Auto-Connect** — Deterministic `ConnectionMatcher` with hard gates, 1-to-N clock/reset broadcast, Hub/Crossbar topology bias, Dry-Run preview confirmation modal, and online PBE rule mining.
- **Bit Slicing, Polarity Invert & Quick-Fix** — Supports `srcSlice`/`dstSlice` vector aggregation, `invert` (`~`) bubbles, custom `netName`, active-low default fill (`0`/`1`), constant slices (`[31:24] = 8'hA5`), and one-click `Invert`/`Slice`/`Splice` fixes from the Errors panel.
- **Hierarchical Wrappers & `.mica.json` Drill-Down** — Wrap instances into collapsible black-box sub-modules with custom `portRenames` and parameters. Imported `.mica.json` subsystems support Pin-Through tooltips, read-only drill-down (`Esc` to return), and one-click `Unpack to Local Wrapper`.

### Workspace, Batch Editing & Export
- **Integrated Navigation** — Resizable/collapsible sidebars with integrated grip toggles, grouped zoom controls, live minimap, hierarchical Outline tree, Source/Output RTL viewers (Prism.js One Dark / One Light), Top Ports manager with Tee-to-Top, and Global Quick Find (`Ctrl+F`).
- **CSV / TSV Netlist & Multi-Select Workbench** — Bulk import/export connections via CSV or Excel TSV with Dry-Run checks; align/distribute selected cards, stage cross-module wiring, batch-tie ports, and edit shared parameters.
- **Safe Persistence & Downstream Artifacts** — Full undo/redo, debounced `localStorage` autosave, and pre-export blocking lint gate emitting `*.sv`, `<top>.mica.json`, `<top>.f` (`self` or `standalone`), `<top>_connectivity.md`, and `connectivity_manifest.json`.

## MCP Integration

`scripts/mica-mcp.mjs` exposes **9 tools** over stdio via the pure Node.js kernel (`scripts/mica-kernel.mjs`), with optional `--open` live browser sync over HTTP/SSE.

| Tool | Purpose |
| --- | --- |
| `mica_status` | Engine mode (`node-kernel` / `browser`), canvas counts, and error summary |
| `mica_load_files` | Load `.v`/`.sv`/`.vh`/`.svh`/`.h`/`.json` or native `.f` filelists (`-f`, `+incdir+`, `+define+`, `$ENV`) |
| `mica_inspect` | Inspect loaded modules, instances, wrappers, `slotMeta`, and top config (paginated) |
| `mica_get_instance` | Detailed ports, groups, `clockGroups`/`resetGroups`, ties, and connections (paginated) |
| `mica_match_preview` | Dry-run `ConnectionMatcher` (`high`/`medium` edges, slices, scores, warnings) |
| `mica_apply` | Atomic, undoable batch ops (`instantiate`, `auto_connect`, `connect`, `connect_bus`, `connect_pattern`, `tie`, `tie_ports`, `group_op`, `expand_interface`, `expand_struct`, `create_user_module`, `edit_user_module`, `wrap`, `edit_wrapper`, `unpack_wrap`, `layout`, etc.) |
| `mica_lint` | Full RTL & connectivity lint (missing `` `include ``, parse warnings, slice bounds/overlap) |
| `mica_export` | Export `.sv`, `.mica.json`, `.zip`, `.f` (`self` default / `standalone`), connectivity table, and manifest |
| `mica_workspace` | Reset canvas, load `.mica.json`, or save lightweight/full workspace |

**Recommended Agent Flow:** `mica_load_files` → `instantiate` → audit `group_op` / `set_port_meta` → `auto_connect` (`clkrst`, then `protocol`) → `connect_bus` / `connect_pattern` → `tie` / `wrap` / `layout` → `mica_lint` → `mica_export`.

<details>
<summary>MCP CLI options &amp; standalone filelist notes</summary>

| Flag | Description |
| --- | --- |
| *(default)* | Pure Node.js headless kernel (millisecond startup, zero browser dependency) |
| `--open` | Start local HTTP/SSE bridge and open the live MICA canvas in your browser |
| `--browser-cmd <cmd>` | Custom browser command for `--open` (or `MICA_BROWSER_CMD` env var) |
| `--src` | Serve modular `src/MICA.html` instead of `dist/MICA.html` in `--open` mode |
| `--port <n>` | Bind the local HTTP/SSE bridge to a fixed port (default: ephemeral `127.0.0.1:0`) |
| `--root <dir>` | Restrict local file read/write access to `<dir>` (optional) |
| `--ro-root <dir>` | Additional read-only directories for `.f`/RTL/`include` loading (repeatable) |
| `--env KEY=VAL` | Environment variable for `.f` expansion (repeatable; overrides `--env-file`) |
| `--env-file <file>` | Load variables from `.env` / `export` / `setenv` for `.f` expansion (repeatable) |

**Standalone filelist paths:** For absolute RTL paths in a `standalone` filelist, load RTL from disk via `mica_load_files` or restore a workspace with valid disk paths. Embedded source text alone has no absolute path; when exporting `sv` to `outDir`, resolve any remaining relative entries from the RTL directory before compilation.

</details>

## Architecture

| Component | Responsibility |
| --- | --- |
| `VerilogParser` | Parses Verilog/SV files, line blocks, `X_INTERFACE_INFO` pragmas, and body co-occurrence |
| `PortMeta IR` | Morphological IR (`port-ir.js` + `corpus.js`): CamelCase/Chisel tokens and diff-pairs |
| `PortGrouper` | Deterministic protocol recognition (`sigMap`) + 4-axis non-protocol factorization |
| `ConnectionMatcher` | Hard gates, Hub bias, 1-to-N broadcast, Top-K sparse recall, and 2-round BP |
| `Instance` / `Connection` | Canvas cards, port groups, wrappers, waypoints, bus aggregation, slices, and invert |

The build order is declared explicitly in `src/MICA.html`. Each script remains a classic browser script, preserving the global API without introducing a framework or module loader.

## Supported SystemVerilog

- `module` / `macromodule` / `endmodule` with ANSI and non-ANSI port declarations
- `input` / `output` / `inout` ports with packed ranges, unpacked dimensions, and custom types
- `parameter` / `localparam` with default values and `$unit` / `package` scoping
- `interface` with `modport` definitions, LCA direct connect, array slicing, and single/dual-side unwrap
- `package` parameter resolution, `typedef struct packed` (with one-click `Expand Struct`), and `import pkg::*;` header passthrough
- `` `include `` headers and function-like macros `` `define M(a,b) ``

## Development

Source files live under `src/` (`src/MICA.html`, `src/styles/mica.css`, `src/js/`) and bundle into a single zero-dependency HTML file via `scripts/build.mjs`:

```bash
npm run dev            # Serve src/MICA.html at http://127.0.0.1:4173/MICA.html
npm run mcp            # Start zero-dependency MCP server (pure Node kernel default)
npm run build          # Inline all CSS/JS into dist/MICA.html
npm run build:release  # Also update root MICA.html
npm run lint           # Run ESLint across browser scripts and Node modules
npm test               # Run Node tests, build, and execute Playwright E2E tests
```

## Third-Party

| Library | License | Purpose |
| --- | --- | --- |
| [Prism.js](https://prismjs.com/) | MIT | RTL syntax highlighting |
| [prism-themes](https://github.com/PrismJS/prism-themes) | MIT | One Dark / One Light themes |
| [fflate](https://github.com/101arrowz/fflate) | MIT | ZIP export compression |

## License

MIT © 2026 NullDEATH☆
