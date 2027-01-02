package link_pkg;
  typedef enum logic [1:0] {IDLE, VALID, ERROR} code_t;
  typedef struct packed {code_t code; logic flag;} hdr_t;
  typedef logic [0:4] payload_t;
  typedef struct packed {hdr_t hdr; payload_t payload;} packet_t;
  typedef packet_t tx_t;
endpackage

module sender(output link_pkg::tx_t y);
  assign y = '0; // The proof treats this as an unconstrained source.
endmodule
module receiver #(parameter N=2) (
  input link_pkg::packet_t a, input reset_n, input [3:0] upper,
  input [N-1:0][3:0] lanes, output z
);
  assign z = a.hdr.flag;
endmodule

module inner(output link_pkg::tx_t p);
  sender s(.y(p));
endmodule
module outer(output link_pkg::packet_t renamed);
  inner path(.p(renamed));
endmodule
module receive #(parameter N=2) (
  input link_pkg::packet_t p, input reset, input [7:0] data, output status
);
  logic [N-1:0][3:0] lane;
  always_comb begin
    lane = '1;
    lane[0] = data[3:0];
  end
  receiver #(.N(N)) d(.a(p), .reset_n(~reset), .upper(data[7:4]), .lanes(lane), .z(status));
endmodule
module chip #(parameter N=2)(input reset,input [7:0] data,output status);
  link_pkg::packet_t w;
  outer tx(.renamed(w));
  receive #(.N(N)) rx(.p(w),.reset(reset),.data(data),.status(status));
endmodule
