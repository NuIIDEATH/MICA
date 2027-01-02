"""System tests. The golden connections are never extracted from the DUT."""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
RTL = (ROOT / "example/chip.sv").read_text()
SPEC = yaml.safe_load((ROOT / "example/connect.yaml").read_text())


class Connectivity(unittest.TestCase):
    def verify(self, rtl=RTL, spec=SPEC, expected="PASS", extra=()):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "dut.sv").write_text(rtl)
            (d / "dut.f").write_text("dut.sv\n")
            (d / "spec.yaml").write_text(
                spec if isinstance(spec, str) else yaml.safe_dump(spec)
            )
            p = subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "mica_verify.py"),
                    "--spec",
                    str(d / "spec.yaml"),
                    "--filelist",
                    str(d / "dut.f"),
                    "--formal",
                    "--report",
                    str(d / "result.html"),
                    *extra,
                ],
                capture_output=True,
                text=True,
                timeout=40,
                check=False,
            )
            self.assertEqual(
                p.returncode,
                {"PASS": 0, "FAIL": 1, "UNVERIFIED": 2}[expected],
                p.stdout + p.stderr,
            )
            result = json.loads((d / "result.json").read_text())
            self.assertEqual(result["status"], expected, result)
            self.assertIn(expected, (d / "result.html").read_text())
            return result

    def test_nested_wrappers_struct_alias_enum_ascending_array(self):
        r = self.verify()
        self.assertEqual(
            (r["formal"], r["covered_bits"], r["total_bits"]), ("PASS", 22, 22)
        )

    def test_cross_wrapper_swap_and_sat_counterexample(self):
        r = self.verify(
            RTL.replace("upper(data[7:4])", "upper(data[3:0])"), expected="FAIL"
        )
        self.assertEqual(r["formal"], "FAIL")
        self.assertTrue(r["counterexample"])
        self.assertIn("rx.d.upper[0]", str(r["issues"]))
        self.assertIn("top.data[0]", str(r["issues"]))

    def test_field_reversal_would_be_hidden_by_constant_ip(self):
        rtl = RTL.replace(
            "receiver #(.N(N)) d(.a(p)",
            """link_pkg::packet_t q;
        assign q.hdr=p.hdr;
        assign q.payload={p.payload[4],p.payload[3],p.payload[2],p.payload[1],p.payload[0]};
        receiver #(.N(N)) d(.a(q)""",
        )
        r = self.verify(rtl, expected="FAIL")
        self.assertEqual(r["formal"], "FAIL")
        self.assertIn("rx.d.a.payload[4]", str(r["issues"]))

    def test_polarity_and_fill(self):
        r = self.verify(
            RTL.replace("~reset", "reset").replace("lane = '1", "lane = '0"),
            expected="FAIL",
        )
        self.assertEqual(len(r["issues"]), 5)
        self.assertEqual(r["formal"], "FAIL")

    def test_param_override_missing_spec_is_not_green(self):
        r = self.verify(extra=["--param", "N=3"], expected="UNVERIFIED")
        self.assertEqual(r["total_bits"] - r["covered_bits"], 4)
        self.assertIn("lanes[2]", str(r["issues"]))
        rules = SPEC["connections"] + [{"dst": "rx.d.lanes[2]", "const": "1"}]
        self.verify(spec=dict(SPEC, connections=rules), extra=["--param", "N=3"])

    def test_overlap_bad_typedef_field_and_bad_range(self):
        for rule in [
            {"src": "top.data[0]", "dst": "rx.d.upper[0]"},
            {"src": "tx.path.s.y.foo", "dst": "rx.d.reset_n"},
            {"src": "top.data[0:3]", "dst": "rx.d.upper"},
        ]:
            with self.subTest(rule=rule):
                r = self.verify(
                    spec=dict(SPEC, connections=SPEC["connections"] + [rule]),
                    expected="UNVERIFIED",
                )
                self.assertTrue(r["issues"])

    def test_unpacked_offset_and_generate(self):
        rtl = """module leaf(input [3:-4] a); endmodule
        module chip(input [3:-4] x [0:1]);
          for(genvar i=3;i<5;i++) begin: lane
            leaf d(.a(x[i-3]));
          end
        endmodule"""
        rules = [
            {"src": f"top.x[{i}][3:-4]", "dst": f"lane[{i + 3}].d.a"} for i in range(2)
        ]
        self.verify(rtl, {"top": "chip", "connections": rules})
        self.verify(
            rtl.replace("x[i-3]", "x[4-i]"),
            {"top": "chip", "connections": rules},
            "FAIL",
        )

    def test_unknown_and_unconnected(self):
        for signal in ["4'bzzzz", "4'bxxxx", ""]:
            with self.subTest(signal=signal):
                self.verify(
                    RTL.replace(".upper(data[7:4])", f".upper({signal})"),
                    expected="UNVERIFIED",
                )

    def test_inout_not_silently_skipped(self):
        self.verify(
            RTL.replace(
                "input reset,input [7:0] data,output status",
                "inout wire reset,input [7:0] data,output status",
            ),
            expected="UNVERIFIED",
        )

    def test_same_width_typedef_different_field_order(self):
        rtl = """package t;
        typedef struct packed {logic hi; logic lo;} first_t;
        typedef struct packed {logic lo; logic hi;} second_t;
        endpackage
        module chip(input t::first_t a,output t::second_t y);assign y=a;endmodule"""
        spec = {"top": "chip", "connections": [{"src": "top.a", "dst": "top.y"}]}
        r = self.verify(rtl, spec, "FAIL")
        self.assertEqual((r["mismatches"], r["formal"]), (2, "FAIL"))
        self.verify(rtl.replace("assign y=a;", "assign y={a.lo,a.hi};"), spec)
        self.verify(
            rtl,
            {
                "top": "chip",
                "connections": [
                    {"src": "top.a.lo", "dst": "top.y.hi"},
                    {"src": "top.a.hi", "dst": "top.y.lo"},
                ],
            },
        )

    def test_mica_generated_cross_wrap_typedef(self):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(
                ["node", str(ROOT / "tests/export_wrap.mjs")],
                cwd=tmp,
                check=True,
                timeout=20,
            )
            content = (Path(tmp) / "mica.sv").read_text()
        spec = {
            "top": "soc_top",
            "wrappers": ["send_wrap", "recv_wrap"],
            "connections": [
                {"src": "u_send.s.y.hi", "dst": "u_recv.d.a.hi"},
                {"src": "u_send.s.y.lo", "dst": "u_recv.d.a.lo"},
            ],
        }
        r = self.verify(content, spec)
        self.assertEqual((r["total_bits"], r["formal"]), (8, "PASS"))
        # Replace the receiving connection only. The golden spec stays unchanged.
        import re

        wrong, n = re.subn(r"\.a\((\w+)\)", r".a({\1[4:0],\1[7:5]})", content)
        self.assertEqual(n, 1)
        self.assertEqual(self.verify(wrong, spec, "FAIL")["formal"], "FAIL")

    def test_reject_ignored_override(self):
        self.verify(extra=["--param", "NON_EXISTENT=2"], expected="UNVERIFIED")

    def test_conflicting_drivers_and_unexpected_mux(self):
        spec = {"top": "chip", "connections": [{"src": "top.a", "dst": "top.y"}]}
        header = "module chip(input a,b,sel,output y);"
        self.verify(header + "assign y=a; assign y=b; endmodule", spec, "UNVERIFIED")
        r = self.verify(header + "assign y=sel?a:b; endmodule", spec, "FAIL")
        self.assertEqual((r["formal"], r["mismatches"]), ("FAIL", 1))

    def test_constant_only_and_explicit_binary(self):
        rtl = "module chip(output [3:0] y);assign y=4'b1011;endmodule"
        self.verify(
            rtl, {"top": "chip", "connections": [{"dst": "top.y", "const": "0b1011"}]}
        )
        self.verify(
            rtl,
            {"top": "chip", "connections": [{"dst": "top.y", "const": "0b1101"}]},
            "FAIL",
        )

    def test_duplicate_key_in_golden_spec(self):
        self.verify(spec="top: wrong\n" + yaml.safe_dump(SPEC), expected="UNVERIFIED")

    def test_bit_inventory_keeps_declared_indices(self):
        r = self.verify()
        self.assertEqual(
            r["bits"]["rx.d.a.payload[0]"]["actual"], "tx.path.s.y.payload[0]"
        )
        self.assertEqual(r["bits"]["rx.d.reset_n"]["expected"], "~top.reset")

    def test_modport_mux_pad(self):
        rtl = (ROOT / "example/io.sv").read_text() + (
            ROOT / "example/pad.sv"
        ).read_text()
        spec = yaml.safe_load((ROOT / "example/io.yaml").read_text())
        r = self.verify(rtl, spec)
        self.assertEqual((r["total_bits"], r["formal"]), (22, "PASS"))
        self.assertEqual(
            r["bits"]["rx.p.packet.data[0]"]["actual"], "tx.send.p.packet.data[0]"
        )
        for wrong, want, signal in [
            (rtl.replace("sel ? data : backup", "sel ? backup : data"), 4, "drive"),
            (rtl.replace("oe_n ? 4'bzzzz", "!oe_n ? 4'bzzzz"), 4, "enable"),
            (rtl.replace("sample = pad", "sample = drive"), 4, "sample"),
            (
                rtl.replace("rx(.p(bus), .clk(clk))", "rx(.p(bus), .clk(sel))"),
                1,
                "rx.clk",
            ),
        ]:
            with self.subTest(signal=signal):
                r = self.verify(wrong, spec, "FAIL")
                self.assertEqual((r["formal"], r["mismatches"]), ("FAIL", want))
                self.assertIn(signal, str(r["issues"]))

    def test_modport_swapped_bus(self):
        rtl = """interface link; logic a;modport m(output a);modport s(input a);endinterface
        module master(link.m p);assign p.a=0;endmodule
        module slave(link.s p);endmodule
        module chip;link l0();link l1();
        master m0(.p(l0)); master m1(.p(l1)); slave d0(.p(l1)); slave d1(.p(l0));endmodule"""
        spec = {
            "top": "chip",
            "connections": [{"src": f"m{i}.p.a", "dst": f"d{i}.p.a"} for i in range(2)],
        }
        r = self.verify(rtl, spec, "FAIL")
        self.assertEqual((r["formal"], r["mismatches"]), ("FAIL", 2))

    def test_mux_nested_constant(self):
        rtl = """module chip(input [1:0] a,b,input sel,en, output [1:0] y);
        assign y=en ? (sel ? a : b) : 2'b01; endmodule"""
        spec = {
            "top": "chip",
            "connections": [
                {
                    "dst": "top.y",
                    "mux": {
                        "select": "top.en",
                        "low": {"const": "0b01"},
                        "high": {
                            "mux": {
                                "select": "top.sel",
                                "high": "top.a",
                                "low": "top.b",
                            }
                        },
                    },
                }
            ],
        }
        self.verify(rtl, spec)
        self.assertEqual(
            self.verify(rtl.replace("2'b01", "2'b11"), spec, "FAIL")["formal"], "FAIL"
        )

    def test_pad_missing_and_contention(self):
        rtl = "module chip(inout wire p,input oe,d,output y);assign y=p;assign p=oe?d:1'bz;endmodule"
        spec = {
            "top": "chip",
            "connections": [{"src": "top.p", "dst": "top.y"}],
            "pads": [{"port": "top.p", "drive": "top.d", "enable": "top.oe"}],
        }
        self.verify(rtl, spec)
        self.verify(
            rtl.replace("endmodule", "assign p=oe?~d:1'bz;endmodule"),
            spec,
            "UNVERIFIED",
        )
        self.verify(rtl.replace("assign p=oe?d:1'bz;", ""), spec, "UNVERIFIED")
        self.verify(rtl, {**spec, "pads": []}, "UNVERIFIED")

    def test_mica_interface_wrap_typedef(self):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(
                ["node", ROOT / "tests/export_interface.mjs"],
                cwd=tmp,
                check=True,
                timeout=15,
            )
            rtl = (Path(tmp) / "mica.sv").read_text()
        spec = {
            "top": "soc_top",
            "wrappers": ["box"],
            "connections": [
                {"src": "u_a.m.d", "dst": "u_box.u_b.s.d"},
                {"src": "u_box.u_b.s.ack", "dst": "u_a.m.ack"},
            ],
        }
        r = self.verify(rtl, spec)
        self.assertEqual((r["formal"], r["covered_bits"]), ("PASS", 5))
        self.assertEqual(
            r["bits"]["u_box.u_b.s.d.data[2]"]["actual"], "u_a.m.d.data[2]"
        )
        self.verify(rtl.replace("bus_if.slave ", "bus_if "), spec, "UNVERIFIED")

    def test_pad_per_bit_enable(self):
        rtl = """module chip(inout wire [1:0] p,input [1:0] oe, d, output [1:0] y);
        assign y=p;
        assign p[0]=oe[0]?d[0]:1'bz;
        assign p[1]=oe[1]?d[1]:1'bz;endmodule"""
        spec = {
            "top": "chip",
            "connections": [{"src": "top.p", "dst": "top.y"}],
            "pads": [{"port": "top.p", "drive": "top.d", "enable": "top.oe"}],
        }
        self.verify(rtl, spec)
        r = self.verify(rtl.replace("oe[1]", "oe[0]"), spec, "FAIL")
        self.assertEqual((r["formal"], r["mismatches"]), ("FAIL", 1))

    @unittest.skipUnless(
        shutil.which("iverilog") and shutil.which("vvp"),
        "Icarus required for four-state simulation",
    )
    def test_four_state_pad(self):
        with tempfile.TemporaryDirectory() as tmp:
            image = Path(tmp) / "pad.vvp"
            subprocess.run(
                [
                    "iverilog",
                    "-g2012",
                    "-s",
                    "pad_tb",
                    "-o",
                    image,
                    ROOT / "example/pad.sv",
                    ROOT / "tests/pad_tb.sv",
                ],
                check=True,
                timeout=15,
            )
            run = subprocess.run(
                ["vvp", image], check=True, text=True, capture_output=True, timeout=15
            )
            self.assertIn("PASS 6 pad cases", run.stdout)

    def test_mica_interface_array(self):
        with tempfile.TemporaryDirectory() as folder:
            subprocess.run(
                ["node", ROOT / "tests/export_array.mjs"],
                cwd=folder,
                check=True,
                timeout=15,
            )
            rtl = (Path(folder) / "array.sv").read_text()
        self.assertNotIn("assign w_a_p[", rtl)

        def mapping(indices):
            rules = []
            for i, j in enumerate(indices):
                rules.extend(
                    [
                        {"src": f"a.p[{j}].d", "dst": f"s{i}.p.d"},
                        {"src": f"s{i}.p.ready", "dst": f"a.p[{j}].ready"},
                    ]
                )
            return {"top": "chip", "connections": rules}

        spec = mapping([0, 1])
        r = self.verify(rtl, spec)
        self.assertEqual((r["total_bits"], r["formal"]), (8, "PASS"))
        swapped = (
            rtl.replace(".p(u_a_p_arr[0])", ".p(u_a_p_arr[X])")
            .replace(".p(u_a_p_arr[1])", ".p(u_a_p_arr[0])")
            .replace(".p(u_a_p_arr[X])", ".p(u_a_p_arr[1])")
        )
        bad = self.verify(swapped, spec, "FAIL")
        self.assertEqual((bad["mismatches"], bad["formal"]), (8, "FAIL"))
        shifted = (
            rtl.replace("link.m p[1:0]", "link.m p[4:5]")
            .replace("p[0].d", "p[4].d")
            .replace("p[1].d", "p[5].d")
        )
        self.verify(shifted, mapping([5, 4]))
        self.verify(shifted, mapping([4, 5]), "FAIL")

    def test_unpacked_struct_layout_and_array(self):
        rtl = """package p;
        typedef struct {logic [1:0] a; logic tag; logic [0:2] z;} word_t;
        typedef struct {word_t w[2]; logic x;} frame_t;
        endpackage
        module chip(input p::frame_t a,output logic [12:0] y);
        assign y={a.w[0].a,a.w[0].tag,a.w[0].z,a.w[1].a,a.w[1].tag,a.w[1].z,a.x};
        endmodule"""
        rules = [{"src": "top.a.x", "dst": "top.y[0]"}]
        for i, hi in enumerate((12, 6)):
            for field, sel in [
                ("a", f"{hi}:{hi - 1}"),
                ("tag", str(hi - 2)),
                ("z", f"{hi - 3}:{hi - 5}"),
            ]:
                rules.append({"src": f"top.a.w[{i}].{field}", "dst": f"top.y[{sel}]"})
        spec = {"top": "chip", "connections": rules}
        self.verify(rtl, spec)
        r = self.verify(rtl.replace("w[0].tag", "w[1].tag"), spec, "FAIL")
        self.assertEqual(r["mismatches"], 1)

    def test_complementary_pad_drivers(self):
        rtl = (ROOT / "example/dual.sv").read_text()
        spec = yaml.safe_load((ROOT / "example/dual.yaml").read_text())
        r = self.verify(rtl, spec)
        self.assertEqual((r["total_bits"], r["formal"]), (10, "PASS"))
        r = self.verify(rtl.replace("'z : b", "'z : a"), spec, "FAIL")
        self.assertEqual((r["mismatches"], r["formal"]), (2, "FAIL"))
        self.verify(rtl.replace("sel ? 'z : b", "sel ? b : 'z"), spec, "UNVERIFIED")
        self.verify(rtl.replace("sel ? 'z : b", "a[0] ? 'z : b"), spec, "UNVERIFIED")
        self.verify(
            rtl.replace("endmodule", "assign pad=sel?a:'z;endmodule"),
            spec,
            "UNVERIFIED",
        )
        spec["pads"][0].update(active_low=True, drive="top.b", alternate_drive="top.a")
        self.verify(rtl, spec)

    def test_wrapped_parameter_matrix(self):
        with tempfile.TemporaryDirectory() as folder:
            subprocess.run(
                ["node", ROOT / "tests/export_params.mjs"],
                cwd=folder,
                check=True,
                timeout=15,
            )
            for fill in ["0", "1"]:
                rtl = (Path(folder) / f"params{fill}.sv").read_text()
                for n in [1, 2, 3, 5, 8, 16]:
                    with self.subTest(n=n, fill=fill):
                        rules = [
                            {"src": "u_lanes.s.y", "dst": "u_lanes.d.a[0]"},
                            {"src": "u_lanes.d.z", "dst": "top.z"},
                        ]
                        rules.extend(
                            {"dst": f"u_lanes.d.a[{i}]", "const": fill}
                            for i in range(1, n)
                        )
                        spec = {
                            "top": "chip",
                            "wrappers": ["lanes"],
                            "connections": rules,
                        }
                        r = self.verify(rtl, spec, extra=("--param", f"N={n}"))
                        self.assertEqual(
                            (r["total_bits"], r["formal"]), (16 * n, "PASS")
                        )

    @unittest.skipUnless(
        shutil.which("iverilog") and shutil.which("vvp"), "Icarus required"
    )
    def test_four_state_dual_pad(self):
        with tempfile.TemporaryDirectory() as folder:
            image = Path(folder) / "sim.vvp"
            subprocess.run(
                [
                    "iverilog",
                    "-g2012",
                    "-s",
                    "dual_tb",
                    "-o",
                    image,
                    ROOT / "example/dual.sv",
                    ROOT / "tests/dual_tb.sv",
                ],
                timeout=15,
                check=True,
            )
            out = subprocess.run(
                ["vvp", image], capture_output=True, text=True, check=True, timeout=15
            )
            self.assertIn("PASS 160 dual-driver vectors", out.stdout)
