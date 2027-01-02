module pad_bank(input sel, input [3:0] data, backup, input oe_n,
                inout wire [3:0] pad, output [3:0] sample);
  wire [3:0] drive = sel ? data : backup;
  assign pad = oe_n ? 4'bzzzz : drive;
  assign sample = pad;
endmodule
