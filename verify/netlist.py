"""Cut leaf IPs and compare individual structural drivers with an independent spec."""

import json
import re


def resolve(ports, ref, source):
    if not isinstance(ref, str):
        raise TypeError(f"Expected endpoint name, got {ref!r}")
    for end in re.finditer(r"(?=[.\[]|$)", ref):
        base = ref[: end.start()]
        if base not in ports:
            continue
        direction, layout = ports[base]
        if direction != source:
            raise ValueError(f"Wrong endpoint direction {ref}")
        return layout.select(base, ref[end.start() :])
    raise ValueError(f"Unknown endpoint {ref}")


def align_fields(rule, src, dst):
    """A whole record means named fields. Explicit field-to-field rules may rename."""

    def relative(endpoint, bits):
        base = re.sub(r"\[-?\d+:-?\d+\]$", "", endpoint)
        return [bit[len(base) :] for bit in bits]

    a = relative(rule["src"], src)
    b = relative(rule["dst"], dst)
    if not any("." in name for name in a + b):
        return src
    if set(a) != set(b):
        raise ValueError(
            f"Incompatible fields or indices; specify fields explicitly: {rule}"
        )
    by_name = dict(zip(a, src))
    return [by_name[name] for name in b]


def negate(expr):
    if expr in ("0", "1"):
        return "0" if expr == "1" else "1"
    if isinstance(expr, tuple) and expr[0] == "not":
        return expr[1]
    return ("not", expr)


def mux(sel, high, low):
    if isinstance(sel, tuple) and sel[0] == "not":
        return ("mux", sel[1], low, high)
    return ("mux", sel, high, low)


def render(expr, atom=str):
    if isinstance(expr, str):
        return atom(expr)
    if expr[0] == "not":
        return "~" + render(expr[1], atom)
    _, s, h, l = expr
    return f"({render(s, atom)} ? {render(h, atom)} : {render(l, atom)})"


def expression(ports, item, target, dst):
    """Build a vector of expected bit expressions. No arbitrary SV in the spec."""
    if isinstance(item, str):
        item = {"src": item}
    if not isinstance(item, dict):
        raise TypeError(f"Expected a source expression at {target}")
    if set(item) in ({"src"}, {"src", "invert"}):
        raw = resolve(ports, item["src"], True)
        bits = align_fields({"src": item["src"], "dst": target}, raw, dst)
        inv = item.get("invert", False)
        if not isinstance(inv, bool):
            raise TypeError(f"Expected boolean invert at {target}")
        if inv:
            bits = [negate(x) for x in bits]
    elif set(item) == {"const"}:
        s = str(item["const"])
        if s in ("0", "1"):
            bits = [s] * len(dst)
        elif re.fullmatch("0b[01]+", s):
            bits = list(reversed(s[2:]))
        else:
            raise ValueError(f"Invalid constant {s}")
    elif set(item) == {"mux"}:
        args = item["mux"]
        if not isinstance(args, dict) or set(args) != {"select", "high", "low"}:
            raise ValueError(f"Expected select, high, low at {target}")
        select = resolve(ports, args["select"], True)
        if len(select) != 1:
            raise ValueError(f"Mux selector must be one bit at {target}")
        hi = expression(ports, args["high"], target, dst)
        lo = expression(ports, args["low"], target, dst)
        bits = [mux(select[0], a, b) for a, b in zip(hi, lo)]
    else:
        raise ValueError(f"Invalid expression {item}")
    if len(bits) != len(dst):
        raise ValueError(f"Width mismatch at {target}: {len(bits)} vs {len(dst)}")
    return bits


def rules(ports, connections):
    expected = {}
    if not isinstance(connections, list):
        raise TypeError("connections must be a list")
    for rule in connections:
        if not isinstance(rule, dict) or "dst" not in rule:
            raise ValueError(f"Invalid connection {rule!r}")
        dst = resolve(ports, rule["dst"], False)
        src = expression(
            ports, {k: v for k, v in rule.items() if k != "dst"}, rule["dst"], dst
        )
        for a, b in zip(src, dst):
            if b in expected:
                raise ValueError(f"Duplicate specification for {b}")
            expected[b] = a
    return expected


def split_pads(pads, spec, ports, cells, sources, sinks, expected):
    """Cut each tristate at data and EN; pad sense stays unconstrained."""
    if not isinstance(spec, list):
        raise TypeError("pads must be a list")
    drivers: dict[int, list[tuple[int | str, int | str]]] = {}
    for name, cell in list(cells.items()):
        if cell["type"] != "$tribuf":
            continue
        pins = cell["connections"]
        if len(pins["A"]) != len(pins["Y"]) or len(pins["EN"]) != 1:
            raise ValueError(f"Unsupported tristate {name}")
        for bit, data in zip(pins["Y"], pins["A"]):
            drivers.setdefault(bit, []).append((data, pins["EN"][0]))
        del cells[name]
    trace = None
    pending = set(pads)
    for item in spec:
        if not isinstance(item, dict) or set(item) - {
            "port",
            "drive",
            "alternate_drive",
            "enable",
            "active_low",
        }:
            raise ValueError(f"Invalid pad rule {item}")
        port = item["port"]
        if port not in pending:
            raise ValueError(f"Unknown or repeated top-level inout {port}")
        pending.remove(port)
        names = resolve(ports, port, True)
        data = expression(ports, item["drive"], port, names)
        alternate = (
            expression(ports, item["alternate_drive"], port, names)
            if "alternate_drive" in item
            else None
        )
        en = resolve(ports, item["enable"], True)
        if len(en) == 1:
            en *= len(names)
        low = item.get("active_low", False)
        if len(en) != len(names) or not isinstance(low, bool):
            raise ValueError(f"Invalid output enable at {port}")
        for i, (name, d, e) in enumerate(zip(names, data, en, strict=True)):
            owners = drivers.pop(sources[name], [])
            enable = negate(e) if low else e
            if len(owners) != (2 if alternate is not None else 1):
                raise ValueError(
                    f"Unexpected tristate driver count at {name}: {len(owners)}"
                )
            if alternate is not None:
                # Declaration order has no meaning. Match by control polarity
                # and keep both actual enables in the SAT comparison.
                if trace is None:
                    trace = make_trace(cells, sources)
                controls = [trace(owner[1], set()) for owner in owners]
                if enable not in controls or negate(enable) not in controls:
                    raise ValueError(
                        f"Cannot establish complementary enables at {name}"
                    )
                other = owners.pop(controls.index(negate(enable)))
                sinks[name + ".alternate_drive"], sinks[name + ".alternate_enable"] = (
                    other
                )
                expected[name + ".alternate_drive"] = alternate[i]
                expected[name + ".alternate_enable"] = negate(enable)
            sinks[name + ".drive"], sinks[name + ".enable"] = owners[0]
            expected[name + ".drive"] = d
            expected[name + ".enable"] = enable
    if pending or drivers:
        raise ValueError(
            f"Unspecified inout {sorted(pending)} or internal tristate {list(drivers)}"
        )


def expand_interfaces(module, interfaces, ports):
    """Combine AST member types with read_slang's elaborated formal array indices.

    A formal p[4:5] may bind to a differently numbered bus[1:0]. The AST
    connection gives a single Modport even for arrays. The cell keys use
    the formal indices and its connection bits preserve the actual mapping.
    """
    for base in interfaces:
        path, name = base.rsplit(".", 1)
        pins = module["cells"][path]["connections"]
        pattern = re.compile(re.escape(name) + r"(\[-?\d+\])\.(\w+)")
        indices = {m[1] for pin in pins if (m := pattern.fullmatch(pin))}
        if not indices:
            continue
        members = [pin for pin in ports if pin.startswith(base + ".")]
        for pin in members:
            member = pin[len(base) :]
            layout = ports.pop(pin)
            for index in sorted(indices):
                if name + index + member not in pins:
                    raise ValueError(
                        f"Incomplete Modport array at {base}{index}{member}"
                    )
                ports[base + index + member] = layout


def cut(module, leaves, ports):
    """Use real cell connection vectors, not repeated port definitions from IP templates."""
    cells = module["cells"].copy()
    endpoints = {"top": {name: p["bits"] for name, p in module["ports"].items()}}
    directions = {}
    for path, kind in leaves.items():
        cell = cells.pop(path, None)
        if not cell or cell["type"].split("$", 1)[0] != kind:
            raise ValueError(f"Cannot locate leaf {path} ({kind}) in the netlist")
        endpoints[path] = cell["connections"].copy()
        directions[path] = cell.get("port_directions", {})
    sources: dict[str, int] = {}
    sinks: dict[str, int | str] = {}
    for base, (source, layout) in ports.items():
        path, name = base.rsplit(".", 1)
        if path not in endpoints:
            # read_slang represents a Modport signal as one port named "iface.member".
            path, iface = path.rsplit(".", 1)
            name = iface + "." + name
        names = list(layout.bits(base))
        bits = endpoints[path].pop(name, [])
        direction = directions.get(path, {}).get(name)
        if direction and direction != ("output" if source else "input"):
            raise ValueError(f"Inconsistent direction at {base}")
        if not bits and source and path != "top":
            continue  # An unused IP output has no connection obligation.
        if len(names) != len(bits):
            raise ValueError(
                f"Open or inconsistent port {base}: expected {len(names)} bits, found {len(bits)}"
            )
        (sources if source else sinks).update(zip(names, bits))
    for path, remaining in endpoints.items():
        if remaining:
            raise ValueError(
                f"Unrecognized netlist pins at {path}: {sorted(remaining)}"
            )
    if any(type(n) is not int for n in sources.values()) or len(
        set(sources.values())
    ) != len(sources):
        raise ValueError("Shorted or non-independent source pins")
    return cells, sources, sinks


def make_trace(cells, sources):
    drivers = {n: name for name, n in sources.items()}
    drivers.update({"0": "0", "1": "1"})
    links = {}
    for name, cell in cells.items():
        op = cell["type"]
        pins = cell["connections"]
        if op == "$mux" and len(pins["S"]) == 1:
            args = [
                (pins["S"][0], b, a) for a, b in zip(pins["A"], pins["B"], strict=True)
            ]
        elif op in ("$buf", "$not", "$_BUF_", "$_NOT_") or (
            op == "$logic_not" and len(pins["A"]) == 1
        ):
            args = [(bit,) for bit in pins["A"]]
        else:
            raise ValueError(
                f"Unsupported or unspecified logic {name} ({op}) in wiring"
            )
        if len(args) != len(pins["Y"]):
            raise ValueError(f"Implicit extension at {name}")
        for values, y in zip(args, pins["Y"]):
            if type(y) is not int or y in links or y in drivers:
                raise ValueError(f"Ambiguous or multiple drivers at {name}")
            links[y] = (op, values)

    def trace(bit, active):
        if bit in drivers:
            return drivers[bit]
        if bit in active or bit not in links:
            raise ValueError(f"Floating, X/Z or cyclic bit {bit}")
        active.add(bit)
        op, inputs = links[bit]
        values = [trace(n, active) for n in inputs]
        active.remove(bit)
        if op == "$mux":
            value = mux(*values)
        else:
            value = values[0] if op in ("$buf", "$_BUF_") else negate(values[0])
        drivers[bit] = value
        return value

    return trace


def compare(cells, sources, sinks, expected, result):
    trace = make_trace(cells, sources)

    def require_source(pin):
        if pin not in sources and pin not in ("0", "1"):
            raise ValueError(f"Disconnected source {pin}")
        return pin

    for dst, bit in sinks.items():
        if dst not in expected:
            result["issues"].append(f"Unspecified {dst}")
            continue
        want = expected[dst]
        render(want, require_source)
        try:
            actual = trace(bit, set())
        except ValueError as e:
            result["issues"].append(f"{dst}: {e}")
            continue
        result["bits"][dst] = {"expected": render(want), "actual": render(actual)}
        result["covered_bits"] += 1
        if actual != want:
            result["mismatches"] += 1
            result["issues"].append(
                f"{dst}: expected {render(want)}, got {render(actual)}"
            )


def prove(work, run_yosys, cells, sources, sinks, expected, result):
    """Use the original lowered wiring cells, independent of the structural trace."""
    n, m = len(sources), len(sinks)
    io = {"observed": {"direction": "output", "bits": list(sinks.values())}}
    if n:
        io["stimulus"] = {"direction": "input", "bits": list(sources.values())}
    design = {
        "modules": {
            "cut_dut": {"ports": io, "cells": cells, "netnames": {}, "attributes": {}}
        }
    }
    (work / "cut.json").write_text(json.dumps(design))
    offsets = {name: i for i, name in enumerate(sources)}

    def atom(pin):
        return f"1'b{pin}" if pin in ("0", "1") else f"stimulus[{offsets[pin]}]"

    expressions = [render(expected[dst], atom) for dst in reversed(sinks)]
    arg = f"input [{n - 1}:0] stimulus," if n else ""
    connect = ".stimulus(stimulus)," if n else ""
    reference = ", ".join(expressions)
    (work / "proof.v").write_text(f"""module proof({arg} output ok);
    wire [{m - 1}:0] observed;
    cut_dut dut({connect} .observed(observed));
    assign ok = (observed == {{{reference}}});
endmodule
""")
    log = run_yosys(
        "read_json cut.json; read_verilog proof.v; prep -top proof -flatten; "
        "check -assert; sat -prove ok 1 -show-inputs -show-outputs -dump_json witness.json"
    )
    if "no model found: SUCCESS" in log:
        result["formal"] = "PASS"
    elif "model found: FAIL" in log:
        result["formal"] = "FAIL"
        witness = json.loads((work / "witness.json").read_text())
        result["counterexample"] = {
            "wave": witness,
            "stimulus_lsb_first": list(sources),
        }
    else:
        raise ValueError("SAT returned no conclusive result")
