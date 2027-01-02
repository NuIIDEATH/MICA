#!/usr/bin/env python3
"""Independent, bit-level verification of MICA interconnect RTL."""

import argparse
import html
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TypedDict

import yaml
from netlist import compare, cut, expand_interfaces, prove, rules, split_pads
from sv_ports import IDENT, boundaries


class Result(TypedDict):
    status: str
    formal: str
    structural: str
    covered_bits: int
    total_bits: int
    mismatches: int
    bits: dict[str, dict[str, str]]
    issues: list[str]


class SpecLoader(yaml.SafeLoader):
    """Duplicate keys could silently replace the golden connectivity."""

    def construct_mapping(self, node, deep=False):
        mapping = super().construct_mapping(node, deep)
        if len(mapping) != len(node.value):
            raise ValueError(f"Duplicate YAML key near line {node.start_mark.line + 1}")
        return mapping


def tool(name):
    requested = os.getenv(name.upper(), name)
    binary = shutil.which(requested)
    if not binary and requested == name:
        binary = shutil.which(name, path="/opt/oss-cad-suite/bin")
    if not binary:
        raise ValueError(f"Missing tool {requested}")
    return str(Path(binary).absolute())


def run(command, work):
    p = subprocess.run(
        command, check=False, cwd=work, text=True, capture_output=True, timeout=120
    )
    log = p.stdout + "\n" + p.stderr
    if p.returncode:
        raise ValueError(f"{command[0]} failed ({p.returncode})\n{log[-2400:]}")
    return log


def verify(args, work, result):
    spec = yaml.load(args.spec.read_text(), Loader=SpecLoader)
    if not isinstance(spec, dict) or set(spec) - {
        "top",
        "wrappers",
        "parameters",
        "connections",
        "pads",
    }:
        raise ValueError("Expected top, wrappers, parameters and connections")
    top = spec["top"]
    if not re.fullmatch(IDENT, top):
        raise ValueError("Invalid top name")
    wrappers = spec.get("wrappers", [])
    if not isinstance(wrappers, list) or not all(isinstance(s, str) for s in wrappers):
        raise ValueError("wrappers must list module names")
    params = dict(spec.get("parameters", {}))
    for item in args.param:
        key, value = item.split("=", 1)
        params[key] = int(value)
    flags = ["--top", top]
    for key, value in params.items():
        if not re.fullmatch(IDENT, key) or type(value) is not int:
            raise ValueError(f"Expected integer parameter {key}")
        flags += ["-G", f"{key}={value}"]
    result.update(top=top, parameters=params)
    filelist = str(args.filelist.resolve(strict=True))
    if any(c in filelist for c in '"\n\r'):
        raise ValueError("Invalid filelist path")
    (work / "inputs.f").write_text(f'-F "{filelist}"\n')
    script = ["-F", "inputs.f"]
    run(
        [
            tool("slang"),
            *flags,
            *script,
            "--ast-json",
            "ast.json",
            "--ast-json-detailed-types",
            "--disable-instance-caching",
        ],
        work,
    )
    tree = json.loads((work / "ast.json").read_text())
    leaves, ports, pads, interfaces = boundaries(tree, top, set(wrappers), params)
    del tree
    result["leaves"] = leaves
    result["interfaces"] = interfaces
    modules = sorted(set(leaves.values()))
    for name in modules:
        if not re.fullmatch(IDENT, name):
            raise ValueError(f"Unsupported module name {name}")
    # read_slang cannot blackbox interface ports before their Modports
    # have been lowered. Preserve the hierarchy, then cut and flatten.
    after = ""
    if interfaces:
        flags.append("--keep-hierarchy")
        after = (
            "; blackbox "
            + " ".join(name + "$*" for name in modules)
            + "; flatten -noscopeinfo"
        )
    else:
        for name in modules:
            flags += ["--blackboxed-module", name]

    def yosys(commands):
        return run([tool("yosys"), "-p", commands], work)

    yosys("read_slang " + " ".join(flags + script) + after + "; write_json net.json")
    module = json.loads((work / "net.json").read_text())["modules"][top]
    expand_interfaces(module, interfaces, ports)
    cells, sources, sinks = cut(module, leaves, ports)
    expected = rules(ports, spec.get("connections", []))
    result["pads"] = sorted(pads)
    split_pads(pads, spec.get("pads", []), ports, cells, sources, sinks, expected)
    result["total_bits"] = len(sinks)
    if not sinks:
        raise ValueError("No receiving bits found")
    compare(cells, sources, sinks, expected, result)
    if result["covered_bits"] != len(sinks):
        return
    result["structural"] = "FAIL" if result["mismatches"] else "PASS"
    if args.formal:
        prove(work, yosys, cells, sources, sinks, expected, result)
    result["status"] = (
        "FAIL" if "FAIL" in (result["formal"], result["structural"]) else "PASS"
    )


def save(report, result):
    report.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(result, indent=2, ensure_ascii=False)
    report.with_suffix(".json").write_text(payload + "\n")
    if report.suffix == ".html":
        state = result["status"]
        color = {"PASS": "#047857", "FAIL": "#b91c1c", "UNVERIFIED": "#9a5400"}[state]
        rows = []
        for dst, entry in result["bits"].items():
            match = entry["expected"] == entry["actual"]
            cells = "".join(
                "<td>" + html.escape(value) + "</td>"
                for value in (dst, entry["expected"], entry["actual"])
            )
            rows.append(
                '<tr class="'
                + ("ok" if match else "bad")
                + '">'
                + cells
                + "<td>"
                + ("一致" if match else "错接")
                + "</td></tr>"
            )
        issues = html.escape("\n".join(result["issues"]))
        detail = html.escape(
            json.dumps(
                {k: v for k, v in result.items() if k not in ("issues", "bits")},
                indent=2,
                ensure_ascii=False,
            )
        )
        pad_note = (
            "<p>双向 Pad 分开核对驱动、使能和独立回读。SAT 不模拟高阻或总线争用。</p>"
            if result.get("pads")
            else ""
        )
        summary = html.escape(result.get("top", "—"))
        report.write_text(f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MICA | {summary} · {state}</title>
<style>
body{{font:16px/1.6 system-ui;max-width:1100px;margin:2rem auto;padding:1rem;color:#183449}}
header{{border-top:5px solid {color};padding-top:1rem}}h1{{font-size:1.6rem}}b{{color:{color}}}
section{{display:flex;gap:2rem;flex-wrap:wrap;background:#edf4f7;padding:1rem}}
pre{{background:#f4f7f9;padding:1rem;overflow-wrap:anywhere;white-space:pre-wrap}}
div{{overflow:auto}}table{{border-collapse:collapse;width:100%;text-align:left;font:14px/1.6 monospace}}
td,th{{padding:.5rem .8rem;border-bottom:1px solid #dfebef;white-space:nowrap}}
th{{background:#183449;color:white}}.ok td:last-child{{color:#047857}}.bad{{color:#a21321;background:#fff0ef}}
details{{margin-top:1rem}}summary{{cursor:pointer}}
</style>
<header>MICA　/　独立连线验证　/　{summary}<h1><b>{state}</b>　端口连接核对</h1></header>
<section><span>已核对接收位　{result["covered_bits"]} / {result["total_bits"]}</span>
<span>错接　{result["mismatches"]}</span><span>结构　{result["structural"]}</span>
<span>SAT　{result["formal"]}</span></section>{pad_note}
{("<h3>诊断</h3><pre>" + issues + "</pre>") if issues else ""}
<h3>逐位对照</h3>
<div><table><thead><tr><th>接收位</th><th>预期来源</th><th>实际来源</th><th>结果</th></tr></thead>
<tbody>{"".join(rows)}</tbody></table></div>
<details><summary>层次、参数和证明结果</summary><pre>{detail}</pre></details>
<p>范围为当前配置下的组合连接。叶子 IP 的输出按相互独立的输入处理，波形中的 stimulus 按低位在前列出来源。</p></html>""")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", required=True, type=Path)
    parser.add_argument("--filelist", required=True, type=Path)
    parser.add_argument("--param", action="append", default=[], metavar="NAME=INTEGER")
    parser.add_argument("--formal", action="store_true")
    parser.add_argument("--report", type=Path, default=Path("connectivity.html"))
    args = parser.parse_args()
    if args.report.suffix not in (".json", ".html"):
        parser.error("Report must end in .json or .html")
    if {args.report.resolve(), args.report.with_suffix(".json").resolve()} & {
        args.spec.resolve(),
        args.filelist.resolve(),
    }:
        parser.error("Report must not overwrite an input")
    result: Result = {
        "status": "UNVERIFIED",
        "structural": "UNVERIFIED",
        "formal": "UNVERIFIED" if args.formal else "NOT_REQUESTED",
        "covered_bits": 0,
        "total_bits": 0,
        "mismatches": 0,
        "bits": {},
        "issues": [],
    }
    try:
        with TemporaryDirectory(prefix="mica-verify-") as directory:
            verify(args, Path(directory), result)
    except (
        ValueError,
        RecursionError,
        TypeError,
        KeyError,
        IndexError,
        OSError,
        subprocess.TimeoutExpired,
        yaml.YAMLError,
    ) as e:
        result["issues"].append(str(e))
    save(args.report, result)
    print(
        result["status"],
        f"{result['covered_bits']}/{result['total_bits']} sink bits compared",
        "SAT",
        result["formal"],
        args.report,
    )
    for issue in result["issues"][:10]:
        print(issue)
    return {"PASS": 0, "FAIL": 1, "UNVERIFIED": 2}[result["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
