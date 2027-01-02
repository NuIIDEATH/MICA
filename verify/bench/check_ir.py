"""Reconcile actual scalar clock/reset sources in a report against archived soc_crg IR."""

import argparse
import json
from collections import Counter
from pathlib import Path

import yaml


def check(ir, report, banks=None):
    if banks is not None and banks < 1:
        raise ValueError("Expected a positive bank count")
    prefixes = [""] if banks is None else [f"bank{i}__" for i in range(banks)]
    modules = {
        prefix + "u_" + item["instance_name"]: item["rtl_module"]
        for prefix in prefixes
        for item in ir["instances"]
    }
    if not modules or modules != report["leaves"]:
        raise ValueError("Leaf inventory differs from the CRG reference")
    counts: Counter[str] = Counter()
    seen = set()
    for prefix in prefixes:
        for edge in ir["cross_links"]:
            src = f"{prefix}u_{edge['src_crg']}.{edge['src_signal']}"
            dst = f"{prefix}u_{edge['dst_crg']}.{edge['dst_signal']}"
            if dst in seen:
                raise ValueError(f"Duplicate target {dst}")
            seen.add(dst)
            # If the reference pin itself receives a shared input, check its
            # independent top source as well as every receiving instance.
            if src in report["bits"]:
                shared = "top." + prefix + edge["src_crg"] + "__" + edge["src_signal"]
                if report["bits"][src]["actual"] != shared:
                    raise ValueError(f"Shared root {src} is not driven from {shared}")
                src = shared
            actual = report["bits"][dst]["actual"]
            if actual != src:
                raise ValueError(f"{dst}: expected {src}, got {actual}")
            counts[edge["kind"]] += 1
    summary = ir["summary"]
    if (
        counts
        != {
            "CLOCK": len(prefixes) * summary["cross_crg_clocks"],
            "RESET": len(prefixes) * summary["cross_crg_resets"],
        }
        or not seen
    ):
        raise ValueError(f"IR link inventory mismatch: {counts}")
    if report["status"] != "PASS" or report["formal"] != "PASS":
        raise ValueError("A complete structural and SAT pass is required")
    print(
        f"PASS {len(modules)} instances, {counts['CLOCK']} clocks, {counts['RESET']} resets"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ir", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument(
        "--banks", type=int, help="Number of banks in a --direct export"
    )
    args = parser.parse_args()
    check(
        yaml.safe_load(args.ir.read_text()),
        json.loads(args.report.read_text()),
        args.banks,
    )
