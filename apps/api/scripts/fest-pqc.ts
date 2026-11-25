// Adds the precompile-use heuristic to fest-checks.json without recompiling anything. Read-only on chain.
// For every matched contract, the live runtime code is read and scanned for the pqcVerify (0x…0a01) and
// pqcKeyStatus (0x…0a02) addresses pushed as constants. See packages/core/src/pqc-usage.ts for the limits.
//   tsx scripts/fest-pqc.ts [fest-checks.json]
import fs from "node:fs";
import path from "node:path";
import { keccak256, type Hex } from "viem";
import { TESTNET, createChainReader, pqcUsage } from "@assay/core";

const file = process.argv[2] ?? path.resolve(import.meta.dirname, "../../web/public/fest-checks.json");
const chain = createChainReader(process.env.QORE_EVM_RPC_URL ?? TESTNET.evmRpc);
const fest = JSON.parse(fs.readFileSync(file, "utf8")) as { pqcCheckedAt?: string; contracts: { name: string; address: string; status: string; runtimeCodeHash?: string | null; pqc?: unknown }[] };

let hits = 0;
for (const c of fest.contracts) {
  if (c.status !== "exact_match" && c.status !== "match") continue;
  const code = (await chain.getCode(c.address)) as Hex;
  if (!code || code === "0x") throw new Error(`${c.address} has no code`);
  if (c.runtimeCodeHash && keccak256(code) !== c.runtimeCodeHash) throw new Error(`${c.address}: the code changed since it was checked; re-run cross-team.ts`);
  const { pqcVerify, pqcKeyStatus } = pqcUsage(code);
  c.pqc = { pqcVerify, pqcKeyStatus };
  if (pqcVerify || pqcKeyStatus) hits++;
  console.log(`${c.name.padEnd(28)} ${c.address}  pqcVerify ${pqcVerify ? "yes" : "no "}  pqcKeyStatus ${pqcKeyStatus ? "yes" : "no"}`);
}
fest.pqcCheckedAt = new Date().toISOString().slice(0, 10);
fs.writeFileSync(file, `${JSON.stringify(fest, null, 2)}\n`);
console.log(`${hits} matched contracts reference at least one PQC precompile`);
