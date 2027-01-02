"""Build a wiring fixture from the soc_crg flagship IR and ANSI port declarations."""

import argparse
import json
import re
import subprocess
from pathlib import Path

import yaml


def declarations(root, modules):
    headers = []
    pins = {}
    for module in sorted(set(modules)):
        text = (root / module / "rtl" / f"{module}.sv").read_text()
        match = re.search(
            rf"^module\s+{module}\s*\((.*?)\);", text, re.MULTILINE | re.DOTALL
        )
        if not match:
            raise ValueError(f"Expected simple ANSI ports for {module}")
        headers.append(match[0] + "\nendmodule\n")
        ports = {}
        body = re.sub(r"//[^\n]*", "", match[1])
        for line in body.split(","):
            m = re.fullmatch(
                r"\s*(input|output)\s+logic\s*(\[[^\]]+\])?\s*(\w+)\s*", line
            )
            if not m:
                raise ValueError(f"Unexpected declaration in {module}: {line[:100]}")
            ports[m[3]] = (m[1], m[2] or "")
        pins[module] = ports
    return "\n".join(headers), pins


def fixture(ir, pins, instances):
    ops = [{"op": "set_top_config", "unconnInput": "block"}]
    ports = {}
    for inst, module in instances.items():
        ops.append({"op": "instantiate", "name": "u_" + inst, "module": module})
        for name, decl in pins[module].items():
            ports[f"u_{inst}.{name}"] = decl
    links = {}
    for edge in ir["cross_links"]:
        src = "u_{src_crg}.{src_signal}".format(**edge)
        dst = "u_{dst_crg}.{dst_signal}".format(**edge)
        if dst in links or ports[dst][0] != "input" or ports[src][1] != ports[dst][1]:
            raise ValueError(f"Invalid IR edge {src} -> {dst}")
        links[dst] = src

    external = {}
    expected = []
    for pin, (direction, width) in ports.items():
        upstream = links.get(pin, pin)
        if direction == "output" and pin in links.values():
            continue
        if pin in links and ports[upstream][0] == "output":
            ops.append({"op": "connect", "src": upstream, "dst": pin})
            expected.append({"src": upstream, "dst": pin})
        else:
            # Shared input roots (e.g. POR) must fan out from the same top pin.
            port = upstream[2:].replace(".", "__")
            external[port] = (direction, width)
            ops.append({"op": "tie", "target": pin, "value": "top:" + port})
            a, b = "top." + port, pin
            if direction == "output":
                a, b = b, a
            expected.append({"src": a, "dst": b})
    return ops, external, expected


def replicate(out, count, external, expected):
    declarations = []
    bodies = []
    rules = []
    for i in range(count):
        bank = f"bank{i}"
        bindings = []
        for name, (direction, width) in external.items():
            port = bank + "__" + name
            declarations.append(f"{direction} wire {width} {port}")
            bindings.append(f".{name}({port})")
        bodies.append(f"mica_crg_top {bank}(" + ",\n".join(bindings) + ");")
        for rule in expected:
            rules.append(
                {
                    k: (
                        "top." + bank + "__" + v[4:]
                        if v.startswith("top.")
                        else bank + "." + v
                    )
                    for k, v in rule.items()
                }
            )
    (out / "stress.sv").write_text(
        "module stress(\n"
        + ",\n".join(declarations)
        + "\n);\n"
        + "\n".join(bodies)
        + "\nendmodule\n"
    )
    (out / "stress.f").write_text("-F crg.f\nstress.sv\n")
    (out / "stress.yaml").write_text(
        yaml.safe_dump(
            {"top": "stress", "wrappers": ["mica_crg_top"], "connections": rules}
        )
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--copies", type=int, default=16)
    parser.add_argument(
        "--direct",
        action="store_true",
        help="Instantiate all banks in MICA, save, reload and re-export",
    )
    args = parser.parse_args()
    if args.copies < int(args.direct):
        parser.error("Invalid number of copies")
    root = args.root.resolve()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    overview = root / "soc_overview"
    ir = yaml.safe_load((overview / "docs/soc_full_ir.yaml").read_text())
    instances = {i["instance_name"]: i["rtl_module"] for i in ir["instances"]}
    headers, pins = declarations(root, instances.values())
    ops, external, expected = fixture(ir, pins, instances)
    (out / "ports.sv").write_text(headers)
    (out / "ops.json").write_text(json.dumps(ops, indent=2))
    (out / "crg.yaml").write_text(
        yaml.safe_dump({"top": "mica_crg_top", "connections": expected})
    )
    (out / "crg.f").write_text("ports.sv\nmica_crg_top.sv\n")
    full = overview / "rtl/soc_full_crg_filelist_abs.f"
    (out / "full.f").write_text(f'--timescale 1ns/1ps\n-F "{full}"\nmica_crg_top.sv\n')
    print(
        len(instances),
        "instances,",
        sum(len(pins[m]) for m in instances.values()),
        "pins,",
        len(ir["cross_links"]),
        "IR links,",
        len(external),
        "top ports",
        flush=True,
    )
    subprocess.run(
        ["node", Path(__file__).with_name("export_crg.mjs").resolve()],
        cwd=out,
        check=True,
    )
    if args.direct:
        subprocess.run(
            [
                "node",
                Path(__file__).with_name("direct_crg.mjs").resolve(),
                root,
                str(args.copies),
            ],
            cwd=out,
            check=True,
        )
        direct = [
            {
                k: f"top.bank{i}__{v[4:]}" if v.startswith("top.") else f"bank{i}__{v}"
                for k, v in rule.items()
            }
            for i in range(args.copies)
            for rule in expected
        ]
        (out / "direct.yaml").write_text(
            yaml.safe_dump({"top": "direct_top", "connections": direct})
        )
        (out / "direct.f").write_text("ports.sv\ndirect.sv\n")
        (out / "direct_full.f").write_text(
            f'--timescale 1ns/1ps\n-F "{full}"\ndirect.sv\n'
        )
    elif args.copies:
        replicate(out, args.copies, external, expected)


if __name__ == "__main__":
    main()
