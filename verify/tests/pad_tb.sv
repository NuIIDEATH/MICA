module pad_tb;
  logic sel, oe_n;
  logic [3:0] data, backup, external_drive;
  tri [3:0] pad;
  wire [3:0] sample;
  assign pad = external_drive;
  pad_bank dut(.*);

  task automatic check_bus(input logic [3:0] expected);
    #1;
    if (pad !== expected || sample !== expected)
      $fatal(1, "pad=%b sample=%b expected=%b", pad, sample, expected);
  endtask

  initial begin
    data = 4'b1010;
    backup = 4'b0101;
    sel = 0;
    oe_n = 1;
    external_drive = 'z;
    check_bus('z);
    external_drive = 4'b1001;
    check_bus(4'b1001);
    external_drive = 'z;
    oe_n = 0;
    check_bus(backup);
    sel = 1;
    check_bus(data);
    external_drive = 4'b1001;
    check_bus(4'b10xx);
    external_drive = 'z;
    sel = 'x;
    check_bus('x);
    $display("PASS 6 pad cases");
  end
endmodule
