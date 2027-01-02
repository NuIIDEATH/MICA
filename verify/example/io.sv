package io_pkg;
  typedef struct packed { logic [1:0] tag; logic [0:3] data; } packet_t;
endpackage
interface bus_if #(parameter W=3);
  io_pkg::packet_t packet;
  logic [W-1:0] ready;
  modport host(output packet, input ready);
  modport device(input packet, output ready);
endinterface
module producer(bus_if.host p, input clk);
  assign p.packet = '0;
endmodule
module receiver(bus_if.device p, input clk);
  assign p.ready = '0;
endmodule
module bridge(bus_if.host port_in, input clk);
  producer send(.p(port_in), .clk(clk));
endmodule
module io_top(input clk, input sel, input [3:0] data, backup, input oe_n,
              inout wire [3:0] pad, output [3:0] sample);
  bus_if #(.W(2)) bus();
  bridge tx(.port_in(bus), .clk(clk));
  receiver rx(.p(bus), .clk(clk));
  pad_bank pads(.sel(sel), .data(data), .backup(backup), .oe_n(oe_n),
                .pad(pad), .sample(sample));
endmodule
