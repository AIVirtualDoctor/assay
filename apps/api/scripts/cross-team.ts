// Read-only: re-verifies published contracts against live chain code and writes a summary.
// Compiler inputs are read from a directory outside this repository, because third-party source
// is not redistributed here. Only names, teams, repositories, addresses and results are written.
//   ASSAY_CROSS_TEAM_DIR=<dir> tsx scripts/cross-team.ts [out.json] [--save]
// --save also stores each match in the API store (ASSAY_DATA_DIR), so the snapshot export includes it.
import fs from "node:fs";
import path from "node:path";
import { keccak256, type Hex } from "viem";
import { TESTNET, createChainReader, generateCbom, pqcUsage, verifyContract } from "@assay/core";
import { Store } from "../src/store.ts";

/** Contracts with deployed code and no published source. They are reported, never guessed at. */
const NO_PUBLIC_SOURCE = [
  { name: "fUSD (test token)", address: "0x97143B771D34ddb9130b807b135Ae675A5a963CA" },
  { name: "fETH (test token)", address: "0x02292293c13880a26242690eb70a0e42B8E91c28" },
  { name: "fBTC (test token)", address: "0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A" },
];

const dir = process.env.ASSAY_CROSS_TEAM_DIR;
if (!dir || !fs.existsSync(dir)) throw new Error("set ASSAY_CROSS_TEAM_DIR to a folder of recorded compiler inputs");
const args = process.argv.slice(2).filter((a) => a !== "--");
const save = args.includes("--save");
const out = args.find((a) => !a.startsWith("--")) ?? path.resolve(import.meta.dirname, "../../web/public/fest-checks.json");
const dataDir = path.resolve(process.env.ASSAY_DATA_DIR ?? "./data");
const store = save ? await Store.open(process.env.ASSAY_DB_URL ?? `file:${path.join(dataDir, "assay.sqlite").split(path.sep).join("/")}`, process.env.ASSAY_DB_TOKEN) : null;
const chain = createChainReader(process.env.QORE_EVM_RPC_URL ?? TESTNET.evmRpc);

const results: Record<string, unknown>[] = [];
/** Heuristic precompile use of the live code (see packages/core/src/pqc-usage.ts). */
const festPqc = async (address: string) => {
  const { pqcVerify, pqcKeyStatus } = pqcUsage((await chain.getCode(address)) as Hex);
  return { pqcVerify, pqcKeyStatus };
};
// Contracts whose public source could not be rebuilt to the live code are listed in not-reproduced.json
// ([{ name, team, repo, address, reason }]) and reported as such, never dropped.
const NOT_REPRODUCED = "not-reproduced.json";
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json") && x !== NOT_REPRODUCED).sort()) {
  const g = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  try {
    const r = await verifyContract({ address: g.address, input: g.input, file: g.file, contract: g.contract, compiler: g.compiler }, chain);
    const credit = { ...(typeof g.team === "string" ? { team: g.team } : {}), ...(typeof g.repo === "string" ? { repo: g.repo } : {}) };
    results.push({ name: g.contract, ...credit, address: g.address, status: r.status, compiler: r.compiler.split("+")[0], evmVersion: r.evmVersion, runtimeBytes: r.comparison.onchainBytes, runtimeCodeHash: r.runtimeCodeHash, pqc: await festPqc(g.address) });
    if (store && r.status !== "mismatch" && (await store.saveVerification(r)).saved) {
      try {
        await store.saveCbom(r.address, r.sourceHash, await generateCbom(r.input));
      } catch {
        // No CBOM for this contract; the page says so.
      }
    }
    console.log(`${r.status.padEnd(12)} ${g.contract} ${g.address}`);
  } catch (e) {
    results.push({ name: g.contract, address: g.address, status: "error", ...(typeof g.team === "string" ? { team: g.team } : {}), ...(typeof g.repo === "string" ? { repo: g.repo } : {}) });
    console.log(`error        ${g.contract}: ${e instanceof Error ? e.message : "unknown"}`);
  }
}
const notReproduced = fs.existsSync(path.join(dir, NOT_REPRODUCED)) ? (JSON.parse(fs.readFileSync(path.join(dir, NOT_REPRODUCED), "utf8")) as Record<string, string>[]) : [];
for (const t of notReproduced) {
  results.push({ name: t.name, team: t.team, repo: t.repo, address: t.address, status: "not_reproduced", reason: t.reason });
  console.log(`not reproduced ${t.name} ${t.address}: ${t.reason}`);
}
for (const t of NO_PUBLIC_SOURCE) {
  const code = (await chain.getCode(t.address)) as Hex;
  results.push({ ...t, status: "no_public_source", runtimeBytes: (code.length - 2) / 2, runtimeCodeHash: code === "0x" ? null : keccak256(code) });
  console.log(`no source    ${t.name} ${t.address}`);
}

const count = (s: string) => results.filter((r) => r.status === s).length;
const summary = {
  checkedAt: new Date().toISOString().slice(0, 10),
  network: "qorechain-diana",
  matched: count("exact_match") + count("match"),
  exact: count("exact_match"),
  mismatched: count("mismatch"),
  errors: count("error"),
  notReproduced: count("not_reproduced"),
  noPublicSource: count("no_public_source"),
  contracts: results,
};
store?.close();
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`\n${summary.matched} matched (${summary.exact} exact), ${summary.mismatched} mismatched, ${summary.errors} errors, ${summary.notReproduced} not reproduced, ${summary.noPublicSource} without public source`);
