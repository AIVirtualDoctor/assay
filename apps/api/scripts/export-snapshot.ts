// Writes a read-only snapshot of the verified contracts as static JSON, for a hosted web app that runs
// without the API. Attestations and live code are not frozen: the web app reads them from the chain.
// Source text and the CBOM are republished only when every source file declares MIT or Apache-2.0 AND is covered
// by a licence notice with a copyright line: the full licence text, the copyright and the origin repository and
// commit travel with the source. Notices come from ASSAY_PROVENANCE, a JSON file { "<address>": Provenance },
// kept outside the repository. Without a notice for every file the source is withheld; the result is still shown.
//   tsx scripts/export-snapshot.ts [out dir]     (default: apps/web/snapshot)
// Reads the store at ASSAY_DB_URL, or ASSAY_DATA_DIR/assay.sqlite (default ./data).
import fs from "node:fs";
import path from "node:path";
import { keccak256, type Address, type Hex } from "viem";
import { TESTNET, attributeSources, createChainReader, pqcUsage, readAttestations, requireEvmAddress, sourceLicense, summarizeCbom, toBech32, type Provenance } from "@assay/core";
import { badgeFor, renderBadge } from "../src/badge.ts";
import { readableFunctions } from "../src/read-contract.ts";
import { Store } from "../src/store.ts";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "../../web/snapshot"));
const dataDir = path.resolve(process.env.ASSAY_DATA_DIR ?? "./data");
const dbUrl = process.env.ASSAY_DB_URL ?? `file:${path.join(dataDir, "assay.sqlite").split(path.sep).join("/")}`;

function registryAddress(): Address | null {
  const raw = process.env.ASSAY_REGISTRY_ADDRESS?.trim();
  if (raw) return requireEvmAddress(raw);
  try {
    const d = JSON.parse(fs.readFileSync(path.join(here, "../../../deployments.testnet.json"), "utf8")) as { AssayRegistry?: { address?: string } };
    return d.AssayRegistry?.address ? requireEvmAddress(d.AssayRegistry.address) : null;
  } catch {
    return null;
  }
}

const write = (rel: string, value: unknown) => {
  const file = path.join(out, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
};

const provenanceFile = process.env.ASSAY_PROVENANCE?.trim();
const provenance: Record<string, Provenance> = provenanceFile
  ? Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(provenanceFile, "utf8")) as Record<string, Provenance>).map(([k, v]) => [k.toLowerCase(), v]))
  : {};
const registry = registryAddress();
const chain = createChainReader(process.env.QORE_EVM_RPC_URL ?? TESTNET.evmRpc);
const store = await Store.open(dbUrl, process.env.ASSAY_DB_TOKEN);
const takenAt = new Date().toISOString();

fs.rmSync(out, { recursive: true, force: true });
const rows = await store.listContracts(200);
let withSource = 0;
for (const row of rows) {
  const a = row.address.toLowerCase();
  const bundle = await store.getBundle(row.sourceHash);
  const license = bundle ? sourceLicense(bundle.sources) : { files: {}, licenses: [], republishable: false };
  const prov = provenance[a];
  const attribution = bundle ? attributeSources(bundle.sources, prov) : { files: {}, missing: [], republishable: false };
  const publish = license.republishable && attribution.republishable;
  const cbom = publish ? await store.getCbom(row.address) : null;
  const { abi, ...rest } = row;
  let code: Hex | null = null;
  try {
    code = (await chain.getCode(row.address)) as Hex;
  } catch {
    code = null;
  }
  write(`contracts/${a}.json`, {
    address: requireEvmAddress(row.address),
    bech32: toBech32(row.address),
    verified: { ...rest, abi, hasCbom: cbom !== null, bech32: toBech32(row.address) },
    registry,
    attestations: [],
    attestationsError: null,
    pendingAttestations: [],
    readFunctions: readableFunctions(abi),
    // Heuristic, re-computed in the browser from the live code: see packages/core/src/pqc-usage.ts.
    pqcUsage: code && code !== "0x" ? pqcUsage(code) : null,
    snapshot: { takenAt, sourceIncluded: publish, licenses: license.licenses, ...(prov ? { repo: prov.repo, commit: prov.commit } : {}) },
  });
  if (publish && bundle && prov) {
    withSource++;
    // The notices (full licence text, copyright, origin repository and commit) and which notice covers each file.
    write(`source/${a}.json`, { sourceHash: row.sourceHash, compiler: row.compiler, file: row.file, contract: row.contract, input: bundle, licenses: license.licenses, repo: prov.repo, commit: prov.commit, notices: prov.notices, attribution: attribution.files });
    if (cbom) write(`cbom/${a}.json`, { summary: summarizeCbom(cbom), cbom });
  }

  let codeHash: Hex | null | undefined;
  let attestations: Awaited<ReturnType<typeof readAttestations>> = [];
  try {
    if (code === null) code = (await chain.getCode(row.address)) as Hex;
    codeHash = code && code !== "0x" ? keccak256(code) : null;
    if (registry) attestations = await readAttestations(chain, registry, requireEvmAddress(row.address));
  } catch {
    codeHash = undefined;
  }
  write(`badge/${a}.svg`, renderBadge(badgeFor(row, codeHash, attestations)));
  console.log(`${row.contract.padEnd(28)} ${a}  source ${publish ? "included" : `withheld (${!license.republishable ? license.licenses.join(", ") || "no SPDX identifier" : `no copyright notice for ${attribution.missing.length} file(s)`})`}`);
}

write("contracts.json", { contracts: rows.map(({ abi: _a, comparison: _b, creation: _c, ...x }) => x) });
write("stats.json", await store.counts());
write("config.json", { chainId: TESTNET.chainId, evmChainId: TESTNET.evmChainId, registry, registryDeployed: registry !== null, snapshot: { takenAt, contracts: rows.length } });
store.close();
console.log(`\n${rows.length} contracts, ${withSource} with source, written to ${path.relative(process.cwd(), out) || "."}`);
