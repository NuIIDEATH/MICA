# MICA 独立连线验证

这个命令行工具检查一份已展开的 SystemVerilog 设计是否符合独立维护的 YAML 接线规格。顶层输入和每个叶子 IP 输出都是独立信号源。检查目标覆盖顶层输出和所有叶子 IP 输入。可以跨越多层 wrapper、端口改名和中间导线。

## 运行示例

从 MICA 根目录执行。需要 Python 3.10 以上、PyYAML、slang 和带有 read_slang 命令的 Yosys。回归中的 MICA 实际导出用例还需要 Node.js。Pad 四态仿真使用 PATH 下的 iverilog 和 vvp，缺少时该项会标记为跳过。工具优先使用 PATH，也会检查 /opt/oss-cad-suite/bin。可用 SLANG 和 YOSYS 环境变量指定可执行文件。当前验证环境为 slang 12.1.0 和 Yosys 0.72+151。

```bash
python verify/mica_verify.py \
  --spec verify/example/connect.yaml \
  --filelist verify/example/chip.f \
  --formal --report /tmp/mica-connectivity.html
python -m unittest discover -s verify/tests -v
```

示例应显示 PASS、22/22 和 SAT PASS。增加 `--param N=3` 会得到 UNVERIFIED 和 22/26。新通道要求在独立规格中添加一条规则，例如 `{const: '1', dst: 'rx.d.lanes[2]'}`。每种发布配置都要单独运行。

| 退出码 | 状态 | 含义 |
|---|---|---|
| 0 | PASS | 所有接收位已按规格比对，启用 --formal 时 SAT 也必须通过 |
| 1 | FAIL | 已确定存在错接或形式反例 |
| 2 | UNVERIFIED | 缺少规格、存在未解析路径、遇到不支持的功能或工具异常。命令行参数错误也返回 2 |

CI 应仅放行带 `--formal` 的 0 退出码。报告选择 .html 时另存同名 JSON，选择 .json 时只写 JSON。报告记录各接收位的来源、错接和参数。SAT 反例中的 stimulus 是二进制向量，最右位对应 stimulus_lsb_first 列表第一项。

## 接入真实工程

1. 在 MICA 中导出顶层、所有 wrapper、用户模块和包含 IP 的 standalone 文件清单。清单需列入必要的 package、宏、包含路径及 IP 端口声明。可以使用与实际 IP 端口和类型一致的接口桩。文件清单按 slang 的 -F 解析，相对路径以清单所在目录为准。若部分模块声明了时间单位，按项目要求设置统一的默认值，例如在 .f 中写一行 `--timescale 1ns/1ps`。
2. 由集成人员依据接口文档和连线表维护黄金规格。可参考 MICA 的 manifest，但不要自动把本次导出的连接反过来作为期望。核对报告里的 leaves 列表，确保没有把本应穿透的 wrapper 当作叶子。
3. 在 [示例规格](example/connect.yaml) 中替换 top、wrappers、parameters 和 connections。top 是实际模块名，wrappers 填要穿透的模块名。其他实例按叶子 IP 处理。端点顶层前缀固定为 top，IP 端点使用从顶层开始的相对实例路径。例如 `tx.path.s.y.hdr.code` 中 tx 和 path 是嵌套 wrapper 的实例名，s 为 IP 实例名，y 是端口。具名 generate 循环使用 `lane[3].d.a`。
4. 指定发布用的整数顶层参数。命令行可重复传入 `--param NAME=VALUE` 覆盖 YAML。每个接收位恰好出现一次，允许一个源扇出到多个目的。漏写、重复、方向颠倒、宽度不一致、越界、无效字段或不存在的参数均不放行。

### 连接语义

- 普通向量按声明右端到左端的顺序对应。可以使用常数单索引、末级范围、负下标、多维 packed 和固定大小 unpacked 数组。规格下标填写展开后的整数。含方括号的端点建议加引号。
- 支持 package 限定的 typedef、别名链、嵌套 packed 及固定布局 unpacked struct 和 enum 的底层位。整包绑定默认按相对字段名和下标核对。不同布局直接按位连线可能导致同名字段错接。若期望有意改名、重排或连接到平坦向量，请逐字段明确写出映射。此处验证位对应关系，不验证枚举值的业务含义。
- `invert: true` 表示按位取反。`const: '0'` 和 `const: '1'` 表示整段补零、补一。特定位型用带引号的二进制串，例如 `const: '0b1011'`，最高位在左，宽度必须完全一致。
- 先从 slang AST 解析端点类型、字段偏移和层次，再用 Yosys read_slang 将叶子 IP 黑盒化，展开 wrapper。遇到 Interface 时先保留层次并展开 Modport 成员，随后将叶子黑盒化并展平 wrapper。结构检查沿连接、反相和二选一单元逐位追踪。形式检查保留实际网表单元，切出叶子边界，把所有源作为自由输入，用独立规格构造期望并证明组合输出一致。两路检查共用展开后的类型及网表，仍需保留其他编译器和四态仿真验证。

## Interface、条件复用与 Pad

[io.yaml](example/io.yaml) 的 22 位包含 2 个时钟输入、6 位结构体、2 位反向握手、4 位驱动、4 位使能和 4 位回读。

```bash
python verify/mica_verify.py --spec verify/example/io.yaml \
  --filelist verify/example/io.f --formal --report /tmp/mica-io.html
```

- 标量和一维固定大小 Interface 数组上的 Modport 必须能解析出普通 input/output 成员。使用叶子实例路径、接口端口名和成员名，例如 `tx.send.p.packet` 或 `rx.p.packet.data[0]`。按成员方向建立源和接收端。数组使用形式端口实际下标，例如 `a.p[4].d`。当形式端口为 [4:5]，实际数组为 [1:0] 时，形式下标 4 对应实际下标 1。接口的参数值按实际绑定展开，示例中 ready 的宽度从默认的 3 改成了 2。
- 条件复用写成 `{dst: top.y, mux: {select: top.sel, high: top.a, low: top.b}}`。选择信号必须是 1 位。high 对应 1，low 对应 0。分支可以是等宽端点、`{src: top.x, invert: true}`、`{const: '0b01'}` 或嵌套 mux。结构检查要求分支和来源相符，SAT 检查组合功能。即便 SAT 等价，结构不一致也会阻止通过。
- 每个顶层 inout 都要在 `pads` 中声明一次。drive 可写端点或复用表达式。enable 是一个广播位或逐位使能向量，低有效另加 `active_low: true`。回读按普通 connections 填写，源是 `top.pad`。默认每位只有一个内部驱动。添加 `alternate_drive` 后必须有两个三态驱动，两路使能必须为同一信号的相反极性，详见 [dual.yaml](example/dual.yaml)。第二路在第一路禁止时驱动。每一路的使能和数据都会参与 SAT。独立仲裁和三路以上驱动不在支持范围内。规则要求驱动路径在禁止输出时也接对。
- SAT 把回读看成独立输入，分别证明驱动和使能，不求解电气状态。[四态测试台](tests/pad_tb.sv) 用 Icarus 对同一个 pad_bank 检查释放、高阻时外部驱动、两个分支、部分位争用及未知选择信号。六个场景只覆盖这个示例。[双驱动测试台](tests/dual_tb.sv) 另跑 160 组二位数据、互补使能和外部驱动组合。

## 真实 CRG 接口和复制压力回归

下面命令使用本机 soc_crg 旗舰示例。四个入口规格必须一起输入，单独生成 top_crg.yaml 只有 9 个实例。旧输出与当前 crg_lib 版本有差异，命令会在临时目录生成配套的 RTL。需要 soc_crg 的虚拟环境和 PeakRDL。

```bash
set -e
work=$(mktemp -d)
base="$HOME/soc_crg/output/soceda-prep/flagship/soc_overview"
(
  cd "$HOME/soc_crg"
  export PATH="$PWD/.venv/bin:$PATH"
  python tools/crg_gen.py "$base"/specs/{top_crg,media_isp_crg,isp_leaf_crg,peri_io_crg}.yaml \
    --run-peakrdl -o "$work/generated"
)
cd "$HOME/MICA"
python verify/bench/crg.py "$work/generated" "$work/fixture" --copies 16
/opt/oss-cad-suite/bin/slang --top mica_crg_top -F "$work/fixture/full.f"
for name in crg stress; do
  python verify/mica_verify.py --spec "$work/fixture/$name.yaml" \
    --filelist "$work/fixture/$name.f" --formal --report "$work/$name.html"
done
python verify/bench/check_ir.py "$base/docs/soc_full_ir.yaml" "$work/crg.json"
```

`bench/crg.py` 针对此示例的简单 ANSI 声明生成接口桩。用新 IR 构造 MICA 操作和预期连接，外部端口采用测试约定，未在 IR 中指定的输入输出按实例独立引到顶层。共享 POR 使用同一顶层输入。完整 RTL 用 full.f 编译，组合证明用 crg.f 的接口桩。为降低预期生成与操作生成共用代码带来的风险，`check_ir.py` 只读取结果中的实际来源，独立对照归档 IR 的 31 条时钟和 22 条复位映射。其余引出端口不代表产品连线要求。

stress.f 复制 16 份已导出的顶层，外包一层 RTL 并穿透到 192 个叶子。该用例测量验证器的规模能力。MICA 编辑、导出和完整 RTL 编译只对单份的 12 实例执行。

## 直接创建大规模设计

沿用上一节的 work、base 和生成目录。下面的命令让 MICA 内核直接创建 64 组共 768 个实例并完成编辑、保存、重载、再导出。也可将 n 设为 1、4 或 16。

```bash
n=64
run="$work/direct-$n"
python verify/bench/crg.py "$work/generated" "$run" --direct --copies "$n"
/opt/oss-cad-suite/bin/slang --top direct_top -F "$run/direct_full.f"
python verify/mica_verify.py --spec "$run/direct.yaml" --filelist "$run/direct.f" \
  --formal --report "$run/result.json"
python verify/bench/check_ir.py "$base/docs/soc_full_ir.yaml" "$run/result.json" --banks "$n"
```

内核读取七种 CRG 的完整模块源文件。每组接线参照同一份 IR，组间前缀不同。两次导出若不完全相同，命令报错。metrics.json 中的耗时只包含相应 API 的执行时间，存取 JSON 的序列化与反序列化另计。完整编译使用真实模块和依赖，连线证明使用接口桩。批量编辑耗时不包含浏览器绘制时间。

## 本地 IP 联调及独立回归

```bash
work=$(mktemp -d)
python verify/bench/ip.py vision "$HOME/csr_gen/examples/output/vision/rtl" "$work/vision"
python verify/bench/ip.py pinmux "$HOME/pinmux/out/rtl" "$work/asic"
python verify/bench/ip.py pinmux "$HOME/pinmux/out-fpga/rtl" "$work/fpga"
for name in vision asic fpga; do
  python verify/mica_verify.py --spec "$work/$name/ip.yaml" --filelist "$work/$name/ip.f" \
    --formal --report "$work/$name.html"
done
python verify/mica_verify.py --spec verify/example/dual.yaml --filelist verify/example/dual.f \
  --formal --report "$work/dual.html"
```

Vision 整体包在一个 wrapper 内。pinmux 将 AON 和 MAIN 的核心模块放在 core，将两个 DFT 模块放在 bypass，同名的 core 信号按方向配对。其余引脚独立引出。这些映射以测试约定构造，适合检查导出和封装行为。该脚本从 pinmux 项目的 tests/_stubs.py 提取时钟选择单元的行为模型，不涵盖完整 Pad 环或工艺库检查。

当 Node 默认的子进程标准流无法收发、系统支持命名管道时，可从仓库根目录执行以下测试。适配器仅对测试进程创建的 mica-mcp.mjs 子进程使用 FIFO，保持原有 RPC 和断言。需要 mkfifo。该模式不覆盖浏览器或默认的子进程传输。

```bash
node --require ./verify/bench/mcp_fifo.cjs --test --test-isolation=none test/matching.test.mjs
```

## 边界与回归

当前目标是组合接线。不支持直接暴露到顶层的接口、无可解析 Modport 的叶子接口、多维接口数组、叶子 inout、内部多驱动总线、union、非固定数组、实例数组、无法稳定命名的生成层级、浮空或 X/Z 数据源、循环和时序单元。遇到未支持的连接或工具失败时应按 UNVERIFIED 阻断。综合前端可能优化掉冗余逻辑，工具检查的是展开后可见的端到端连线。它不要求信号通过指定的中间 wrapper 引脚，不检查未使用的源输出、IP 内部功能、CDC、时序或全部参数取值。请单独运行 lint、四态仿真及项目签核。

`tests/export_wrap.mjs` 和 `tests/export_interface.mjs` 使用仓库内核实际生成 wrapper、package 端口和显式 Interface。回归还包含字段交换、同型总线交换、错接选择分支、逐位使能、回读旁路、漏规格及不支持的连接。手写示例和实际导出用例分别验证。
