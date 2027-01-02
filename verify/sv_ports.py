"""Convert slang's elaborated types to ordered, fully qualified bit names."""

import re
from dataclasses import dataclass, field

IDENT = r"[A-Za-z_]\w*"
RANGE = re.compile(r"\[(-?\d+)(?::(-?\d+))?\]")


def indices(left, right):
    """Slang and Yosys place the right-hand bound at the least significant end."""
    step = 1 if left >= right else -1
    return range(right, left + step, step)


@dataclass
class Layout:
    children: dict[str, "Layout"] = field(default_factory=dict)
    bounds: tuple[int, int] | None = None

    def bits(self, path):
        if not self.children:
            yield path
        for suffix, child in self.children.items():
            yield from child.bits(path + suffix)

    def select(self, path, tail):
        if not tail:
            return list(self.bits(path))
        m = RANGE.match(tail)
        if m and m[2] is not None:
            left, right = int(m[1]), int(m[2])
            if m.end() != len(tail) or not self.bounds:
                raise ValueError(f"Invalid part select {path}{tail}")
            a, b = self.bounds
            if (left - right) * (a - b) < 0 or not all(
                min(a, b) <= i <= max(a, b) for i in (left, right)
            ):
                raise ValueError(f"Range direction or bounds mismatch {path}{tail}")
            return [
                bit
                for i in indices(left, right)
                for bit in self.children[f"[{i}]"].bits(f"{path}[{i}]")
            ]
        m = m or re.match(r"\." + IDENT, tail)
        if not m or m[0] not in self.children:
            raise ValueError(f"Unknown field or index {path}{tail}")
        return self.children[m[0]].select(path + m[0], tail[m.end() :])


def array(element, left, right):
    return Layout({f"[{i}]": element for i in indices(left, right)}, (left, right))


class Types:
    def __init__(self, tree):
        self.nodes: dict[str, dict] = {}
        self.cache = {}

        def visit(item):
            if isinstance(item, dict):
                if "addr" in item and item.get("kind", "").endswith(
                    ("Type", "TypeAlias", "Modport")
                ):
                    self.nodes[str(item["addr"])] = item
                for child in item.values():
                    visit(child)
            elif isinstance(item, list):
                for child in item:
                    visit(child)

        visit(tree)

    def layout(self, t):
        if isinstance(t, str):
            key = t.split()[0]
            if key not in self.nodes:
                raise ValueError(f"Unresolved type {t}")
            if key not in self.cache:
                self.cache[key] = self.layout(self.nodes[key])
            return self.cache[key]
        kind = t["kind"]
        if kind == "ScalarType":
            return Layout()
        if kind == "PredefinedIntegerType":
            size = {
                "byte": 8,
                "shortint": 16,
                "int": 32,
                "integer": 32,
                "longint": 64,
                "time": 64,
            }[t["name"]]
            return array(Layout(), size - 1, 0)
        if kind == "TypeAlias":
            return self.layout(t["target"])
        if kind == "EnumType":
            return self.layout(t["baseType"])
        if kind in ("PackedArrayType", "FixedSizeUnpackedArrayType"):
            m = RANGE.fullmatch(t["range"])
            if not m or m[2] is None:
                raise ValueError(f"Unresolved range {t['range']}")
            return array(self.layout(t["elementType"]), int(m[1]), int(m[2]))
        if kind in ("PackedStructType", "UnpackedStructType"):
            children = {}
            width = 0
            for f in sorted(
                (f for f in t["members"] if f["kind"] == "Field"),
                key=lambda x: x["bitOffset"],
            ):
                if f["bitOffset"] != width:
                    raise ValueError("Non-contiguous struct")
                child = self.layout(f["type"])
                children["." + f["name"]] = child
                width += sum(1 for _ in child.bits(""))
            if children:
                # slang counts unpacked field offsets from the first field.
                # read_slang puts the last declared field at the low end.
                if kind == "UnpackedStructType":
                    children = dict(reversed(children.items()))
                return Layout(children)
        raise ValueError(f"Unsupported SystemVerilog type {kind}")


def boundaries(tree, top, wrappers, params):
    """Descend only through explicitly declared wrappers. Other instances are IP cut points."""
    types = Types(tree)
    root = next(
        (
            n
            for n in tree["design"]["members"]
            if n["kind"] == "Instance" and n["name"] == top
        ),
        None,
    )
    if not root:
        raise ValueError(f"Missing elaborated top {top}")
    names = {
        p["name"]
        for p in root["body"]["members"]
        if p["kind"] == "Parameter" and not p.get("isLocal")
    }
    if params.keys() - names:
        raise ValueError(
            f"Unknown or local top parameter: {sorted(params.keys() - names)}"
        )
    leaves = {}
    ports = {}
    seen = set()

    pads = set()
    interfaces = {}

    def pins(path, instance):
        body = instance["body"]
        bindings = {
            str(c["port"]["addr"]): c
            for c in instance.get("connections", [])
            if "modport" in c
        }
        for member in body.get("members", []):
            kind = member["kind"]
            base = path + "." + member["name"]
            if kind == "InterfacePort":
                conn = bindings.get(str(member["addr"]))
                if not conn or not conn.get("modport") or path == "top":
                    raise ValueError(f"Expected a bound leaf Modport at {base}")
                mp = types.nodes[conn["modport"].split()[0]]
                interfaces[base] = member.get("interfaceDef", "") + "." + mp["name"]
                if not mp.get("members"):
                    raise ValueError(f"Empty Modport {base}")
                for pin in mp["members"]:
                    if (
                        pin["kind"] != "ModportPort"
                        or pin.get("direction") not in ("In", "Out")
                        or not pin.get("internalSymbol")
                    ):
                        raise ValueError(f"Unsupported Modport member at {base}")
                    ports[base + "." + pin["name"]] = (
                        pin["direction"] == "Out",
                        types.layout(pin["type"]),
                    )
                continue
            if kind == "MultiPort":
                raise ValueError(f"Unsupported {kind} at {path}")
            if kind != "Port":
                continue
            direction = member["direction"]
            if direction == "InOut" and path == "top":
                pads.add(base)
                ports[base] = (True, types.layout(member["type"]))
                continue
            if direction not in ("In", "Out"):
                raise ValueError(f"Unsupported direction {direction} at {base}")
            source = (direction == "In") == (path == "top")
            ports[base] = (source, types.layout(member["type"]))

    def is_interface(item):
        return item["kind"] == "Instance" and any(
            member["kind"] == "Modport" for member in item["body"].get("members", [])
        )

    def descend(scope, prefix):
        for item in scope.get("members", []):
            name = item.get("name", "")
            path = prefix + name
            kind = item["kind"]
            if kind == "Instance":
                body = item["body"]
                module = body["name"]
                # The interface itself is the transport, not a functional leaf.
                if is_interface(item):
                    continue
                if module in wrappers:
                    seen.add(module)
                    descend(body, path + ".")
                else:
                    if path == "top" or path in leaves:
                        raise ValueError(f"Reserved or repeated instance path {path}")
                    leaves[path] = module
                    pins(path, item)
            elif kind == "GenerateBlockArray":
                for block in item["members"]:
                    if block["kind"] != "GenerateBlock" or block.get(
                        "isUninstantiated"
                    ):
                        continue
                    index = block["members"][0]
                    if not name or index["kind"] != "Parameter":
                        raise ValueError(
                            "Generate loops need a named block and constant index"
                        )
                    descend(block, f"{path}[{int(index['value'])}].")
            elif kind == "GenerateBlock" and not item.get("isUninstantiated"):
                if not name:
                    raise ValueError("Name generate blocks for stable paths")
                descend(item, path + ".")
            elif (
                kind == "InstanceArray"
                and item.get("members")
                and all(is_interface(element) for element in item["members"])
            ):
                continue
            elif kind in ("InstanceArray", "UninstantiatedDef"):
                raise ValueError(f"Unsupported hierarchy {kind} at {path}")

    pins("top", root)
    descend(root["body"], "")
    if wrappers - seen:
        raise ValueError(f"Wrapper modules not found: {sorted(wrappers - seen)}")
    return leaves, ports, pads, interfaces
