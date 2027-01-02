module dual(input sel, input [1:0] a,b, inout wire [1:0] pad,output [1:0] sense);
assign pad = sel ? a : 'z;
assign pad = sel ? 'z : b;
assign sense=pad;
endmodule
