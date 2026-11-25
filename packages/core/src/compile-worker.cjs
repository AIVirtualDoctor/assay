// Runs one compilation with the WebAssembly compiler in its own process.
// Input arrives on stdin and output leaves on stdout. No import callback is passed,
// so solc cannot read files or the network.
"use strict";
const wrapper = require("solc/wrapper");

const chunks = [];
process.stdin.on("data", (d) => chunks.push(d));
process.stdin.on("end", () => {
  const solc = wrapper(require(process.argv[2]));
  const out = solc.compile(Buffer.concat(chunks).toString("utf8"));
  process.stdout.write(out, () => process.exit(0));
});
