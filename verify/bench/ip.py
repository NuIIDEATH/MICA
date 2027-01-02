"""Exercise real vision CSR and AON/MAIN pinmux interfaces with MICA wrappers."""

import argparse
import json
import re
import subprocess
from pathlib import Path

import yaml


def build(root, out, kind):
    out.mkdir(parents=True, exist_ok=True)
    modules = (
        ["vision"]
        if kind == "vision"
        else [
            "pinmux_core_main",
            "pinmux_core_aon",
            "dft_pad_bypass_main",
            "dft_pad_bypass_aon",
        ]
    )
    paths = [str(root / "vision_pkg.sv")] if kind == "vision" else []
    ops: list[dict[str, object]] = [{"op": "set_top_config", "unconnInput": "block"}]
    pins: dict[str, dict[str, tuple[str, str | None]]] = {}
    groups = {}
    for name in modules:
        path = root / f"{name}.sv"
        paths.append(str(path))
        match = re.search(rf"module\s+{name}\s*\((.*?)\);", path.read_text(), re.DOTALL)
        if not match:
            raise ValueError(name)
        inst = "u_" + name
        ops.append({"op": "instantiate", "module": name, "name": inst})
        groups[inst] = "bypass" if name.startswith("dft") else "core"
        pins[inst] = {}
        for item in re.sub(r"//[^\n]*", "", match[1]).split(","):
            port = re.fullmatch(
                r"\s*(input|output)\s+([\w:]+)\s*(\[[^\]]+\])?\s*(\w+)\s*", item
            )
            if not port:
                raise ValueError(f"Unsupported declaration: {item}")
            pins[inst][port[4]] = (port[1], port[3])
    rules = []
    internal = 0

    def full(pin):
        return "u_" + groups[pin.split(".")[0]] + "." + pin

    for inst, ports in pins.items():
        for pin, (direction, width) in ports.items():
            endpoint = f"{inst}.{pin}"
            if "_core_" in pin and kind == "pinmux":
                if groups[inst] == "bypass":
                    continue
                peer = inst.replace("pinmux_core", "dft_pad_bypass")
                reverse = "input" if direction == "output" else "output"
                if pins[peer][pin] != (reverse, width):
                    raise ValueError(f"Invalid peer {peer}.{pin}")
                a, b = endpoint, f"{peer}.{pin}"
                if direction == "input":
                    a, b = b, a
                ops.append({"op": "connect", "src": a, "dst": b})
                rules.append({"src": full(a), "dst": full(b)})
                internal += 1
            else:
                top_port = inst + "__" + pin
                ops.append(
                    {"op": "tie", "target": endpoint, "value": "top:" + top_port}
                )
                a, b = full(endpoint), "top." + top_port
                if direction == "input":
                    a, b = b, a
                rules.append({"src": a, "dst": b})
    wrappers = sorted(set(groups.values()))
    for group in wrappers:
        ops.append(
            {
                "op": "wrap",
                "name": group,
                "instanceName": "u_" + group,
                "instances": [n for n, g in groups.items() if g == group],
            }
        )
    (out / "design.json").write_text(json.dumps({"paths": paths, "ops": ops}, indent=2))
    (out / "ip.yaml").write_text(
        yaml.safe_dump(
            {"top": "integration", "wrappers": wrappers, "connections": rules}
        )
    )
    if kind == "pinmux":
        # Model only the two library clock muxes used inside pinmux_core.
        stubs = (root.parents[1] / "tests/_stubs.py").read_text()
        cells = re.findall(
            r"^module (?:CKMUX2D2BWP30P140|BUFGMUX)\b.*?endmodule",
            stubs,
            re.MULTILINE | re.DOTALL,
        )
        if len(cells) != 2:
            raise ValueError("Missing clock mux test models")
        (out / "clock_models.sv").write_text("\n".join(cells) + "\n")
        paths.insert(0, "clock_models.sv")
    (out / "ip.f").write_text("\n".join(paths + ["integration.sv"]) + "\n")
    print(
        kind,
        len(modules),
        "modules,",
        len(rules),
        "rules,",
        internal,
        "cross-wrapper links",
        flush=True,
    )
    subprocess.run(
        ["node", Path(__file__).resolve().with_name("export_ip.mjs")],
        cwd=out,
        check=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=["pinmux", "vision"])
    parser.add_argument("rtl", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    build(args.rtl.resolve(), args.out, args.kind)
