module dual_tb;
  logic sel;
  logic [1:0] a,b,ext;
  tri [1:0] pad;
  wire [1:0] sense;
  dual dut(.*);
  assign pad = ext;
  logic [1:0] chosen, expected;
  integer i;
  initial begin
    for (i=0;i<160;i=i+1) begin
      {sel,a,b}=i[4:0];
      if (i<32) ext='z;
      else ext=(i/32)-1;
      chosen=sel?a:b;
      expected=chosen;
      for (int k=0;k<2;k=k+1)
        if (ext[k]!==1'bz && ext[k]!==chosen[k]) expected[k]=1'bx;
      #1;
      if (pad!==expected || sense!==expected) $fatal(1,"vector %d mismatch",i);
    end
    $display("PASS 160 dual-driver vectors");
  end
endmodule
