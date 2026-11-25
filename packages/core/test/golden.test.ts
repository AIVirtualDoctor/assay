// Replays recorded contracts: deployed bytecode and deploy transaction against their compiler input.
// The inputs are third-party sources and are not distributed here. Set ASSAY_GOLDEN_DIR to a folder
// of recordings ({ name, address, file, contract, compiler, input, runtime, deployTx, tx, receipt }).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { verifyContract } from "../src/index.ts";
import { fakeChain } from "./helpers.ts";

const dir = process.env.ASSAY_GOLDEN_DIR;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")) : [];

describe.skipIf(files.length === 0)("golden recordings", () => {
  for (const f of files) {
    it(f.replace(/\.json$/, ""), async () => {
      const g = JSON.parse(fs.readFileSync(path.join(dir!, f), "utf8"));
      const chain = fakeChain({ code: { [g.address]: g.runtime }, txs: { [g.deployTx]: g.tx }, receipts: { [g.deployTx]: g.receipt } });
      const r = await verifyContract({ address: g.address, input: g.input, file: g.file, contract: g.contract, compiler: g.compiler, deployTx: g.deployTx }, chain);
      expect(r.status).toBe("exact_match");
      expect(r.creation?.status).toBe("exact_match");
    });
  }
});
