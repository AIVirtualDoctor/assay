import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mldsa87 } from "@qorechain/pqc";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bytesToHex, encodeAbiParameters, encodeFunctionResult, keccak256, parseAbi, toFunctionSelector, type Address, type Hex } from "viem";
import { attestDigest, compile, signDigest, type ChainReader } from "@assay/core";
import { Store, createApp } from "../src/index.ts";

const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
contract Box {
    uint256 public immutable start;
    uint256 public value;
    constructor(uint256 s) { start = s; value = s; }
    function add(uint256 a, uint256 b) external pure returns (uint256) { return a + b; }
    function set(uint256 v) external { value = v; }
}
`;
const input = { language: "Solidity" as const, sources: { "src/Box.sol": { content: SOURCE } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris" } };
const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;
const REGISTRY = "0x2222222222222222222222222222222222222222" as Address;
const PUBLISHER = "0x3333333333333333333333333333333333333333" as Address;
const NOW = 1_800_000_000_000;
const keys = mldsa87.keygen(new Uint8Array(32).fill(3));

const statusAbi = parseAbi(["function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)"]);
const nonceSel = toFunctionSelector("nonces(address)");

let runtime: Hex;
let dir: string;
let store: Store;
let keyUsable = true;

function chain(code: () => string): ChainReader {
  return {
    getCode: async (a) => (a.toLowerCase() === ADDRESS ? code() : "0x"),
    getTransaction: async () => null,
    getReceipt: async () => null,
    call: async (to, data) => {
      if (to.endsWith("0a02")) {
        return encodeFunctionResult({ abi: statusAbi, functionName: "pqcKeyStatus", result: [keyUsable, keyUsable ? 1 : 0, keyUsable ? bytesToHex(keys.publicKey) : "0x", keyUsable] });
      }
      if (data.startsWith(nonceSel)) return encodeAbiParameters([{ type: "uint256" }], [0n]);
      return "0x";
    },
  };
}

const post = (app: ReturnType<typeof createApp>, url: string, body: unknown) =>
  app.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const verifyBody = { address: ADDRESS, input, file: "src/Box.sol", contract: "Box", compiler: "0.8.28" };
const fakeCbom = async () => ({ bomFormat: "CycloneDX", specVersion: "1.6", components: [{ name: "ML-DSA-87", properties: [{ name: "qorescan:classification", value: "quantum-safe" }], evidence: { occurrences: [{}] } }] });

beforeAll(async () => {
  const out = await compile(input, "0.8.28");
  const c = out.contracts["src/Box.sol"]!.Box!;
  let code = c.runtime.object;
  for (const ranges of Object.values(c.runtime.immutableReferences)) {
    for (const r of ranges) code = code.slice(0, r.start * 2) + (5).toString(16).padStart(r.length * 2, "0") + code.slice((r.start + r.length) * 2);
  }
  runtime = `0x${code}`;
}, 120_000);

beforeEach(async () => {
  keyUsable = true;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "assay-api-"));
  store = await Store.open(`file:${path.join(dir, "t.sqlite").replace(/\\/g, "/")}`);
});

afterAll(() => {
  store?.close();
});

const app = (registry: Address | null = REGISTRY, code: () => string = () => runtime, extra = {}) =>
  createApp({ store, chain: chain(code), registry, cbom: fakeCbom, now: () => NOW, caller: async () => ({ result: encodeAbiParameters([{ type: "uint256" }], [7n]), reverted: false, revertReason: null }), ...extra });

describe("verify", () => {
  it("verifies, stores and serves a contract with its CBOM", async () => {
    const a = app();
    const res = await post(a, "/verify", verifyBody);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; saved: boolean; input?: unknown };
    expect(body.status).toBe("exact_match");
    expect(body.saved).toBe(true);
    expect(body.input).toBeUndefined();

    const page = (await (await a.request(`/contracts/${ADDRESS}`)).json()) as { verified: { contract: string; hasCbom: boolean }; live: { codeMatchesVerified: boolean }; readFunctions: { name: string }[] };
    expect(page.verified.contract).toBe("Box");
    expect(page.verified.hasCbom).toBe(true);
    expect(page.live.codeMatchesVerified).toBe(true);
    expect(page.readFunctions.map((f) => f.name).sort()).toEqual(["add", "start", "value"]);

    const src = (await (await a.request(`/contracts/${ADDRESS}/source`)).json()) as { input: typeof input };
    expect(src.input.sources["src/Box.sol"]!.content).toBe(SOURCE);
    const cbom = (await (await a.request(`/contracts/${ADDRESS}/cbom`)).json()) as { summary: { name: string }[] };
    expect(cbom.summary[0]!.name).toBe("ML-DSA-87");
    expect(await (await a.request("/stats")).json()).toEqual({ total: 1, exact: 1, partial: 0 });
  }, 60_000);

  it("reports a mismatch and stores nothing", async () => {
    const a = app();
    const changed = { ...input, sources: { "src/Box.sol": { content: SOURCE.replace("a + b", "a + b + 1") } } };
    const body = (await (await post(a, "/verify", { ...verifyBody, input: changed })).json()) as { status: string; saved: boolean };
    expect(body.status).toBe("mismatch");
    expect(body.saved).toBe(false);
    expect((await (await a.request("/stats")).json() as { total: number }).total).toBe(0);
  }, 60_000);

  it("a partial match never replaces an exact match", async () => {
    const a = app();
    await post(a, "/verify", verifyBody);
    const comment = { ...input, sources: { "src/Box.sol": { content: `${SOURCE}// trailing comment\n` } } };
    const body = (await (await post(a, "/verify", { ...verifyBody, input: comment })).json()) as { status: string; saved: boolean };
    expect(body.status).toBe("match");
    expect(body.saved).toBe(false);
    expect(((await (await a.request(`/contracts/${ADDRESS}`)).json()) as { verified: { status: string } }).verified.status).toBe("exact_match");
  }, 60_000);

  it("refuses bad requests", async () => {
    const a = app();
    expect((await post(a, "/verify", { ...verifyBody, address: "nope" })).status).toBe(400);
    expect((await post(a, "/verify", { address: ADDRESS })).status).toBe(400);
    expect((await post(a, "/verify", { ...verifyBody, file: "missing.sol" })).status).toBe(400);
    expect((await post(a, "/verify", { ...verifyBody, deployTx: "0x12" })).status).toBe(400);
    expect((await post(app(REGISTRY, () => "0x"), "/verify", verifyBody)).status).toBe(422);
    expect((await a.request("/verify", { method: "POST", body: "{" })).status).toBe(400);
  }, 60_000);

  it("rate limits writes", async () => {
    const a = app(REGISTRY, () => runtime, { writesPerMinute: 1 });
    expect((await post(a, "/verify", { address: "nope", file: "x", contract: "y" })).status).toBe(400);
    expect((await post(a, "/verify", { address: "nope", file: "x", contract: "y" })).status).toBe(429);
  });

  it("flags code that changed after verification", async () => {
    let code = runtime as string;
    const a = app(REGISTRY, () => code);
    await post(a, "/verify", verifyBody);
    code = "0x6001";
    const page = (await (await a.request(`/contracts/${ADDRESS}`)).json()) as { live: { codeMatchesVerified: boolean } };
    expect(page.live.codeMatchesVerified).toBe(false);
  }, 60_000);
});

describe("read contract", () => {
  it("calls view functions and refuses others", async () => {
    const a = app();
    await post(a, "/verify", verifyBody);
    const ok = (await (await post(a, `/contracts/${ADDRESS}/read`, { function: "add(uint256,uint256)", args: ["2", "5"] })).json()) as { value: string };
    expect(ok.value).toBe("7");
    expect((await post(a, `/contracts/${ADDRESS}/read`, { function: "set(uint256)", args: ["1"] })).status).toBe(400);
    expect((await post(a, `/contracts/${ADDRESS}/read`, { function: "add(uint256,uint256)", args: ["x", "1"] })).status).toBe(400);
    expect((await post(a, `/contracts/${ADDRESS}/read`, { function: "add(uint256,uint256)", args: ["1"] })).status).toBe(400);
  }, 60_000);
});

describe("attestations", () => {
  async function prepared(a: ReturnType<typeof createApp>) {
    await post(a, "/verify", verifyBody);
    const p = (await (await post(a, "/attestations/prepare", { target: ADDRESS, publisher: PUBLISHER })).json()) as { digest: Hex; sourceHash: Hex; matchType: number; deadline: string; nonce: string };
    return p;
  }

  it("says plainly when the registry is not deployed", async () => {
    const a = app(null);
    expect(((await (await a.request("/config")).json()) as { registryDeployed: boolean }).registryDeployed).toBe(false);
    const res = await post(a, "/attestations", { target: ADDRESS, publisher: PUBLISHER });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("registry_not_deployed");
  });

  it("prepares the digest the registry will rebuild", async () => {
    const a = app();
    const p = await prepared(a);
    expect(p.digest).toBe(attestDigest({ chainId: 9800n, registry: REGISTRY, target: ADDRESS, runtimeCodeHash: keccak256(runtime), sourceHash: p.sourceHash, matchType: 2, publisher: PUBLISHER, nonce: 0n, deadline: BigInt(p.deadline) }));
  }, 60_000);

  it("accepts a real signature as signed, not recorded", async () => {
    const a = app();
    const p = await prepared(a);
    const signature = bytesToHex(signDigest(keys.secretKey, p.digest));
    const res = await post(a, "/attestations", { target: ADDRESS, publisher: PUBLISHER, sourceHash: p.sourceHash, matchType: p.matchType, deadline: p.deadline, signature });
    expect(res.status).toBe(202);
    expect(((await res.json()) as { state: string }).state).toBe("signed_not_recorded");
    const page = (await (await a.request(`/contracts/${ADDRESS}`)).json()) as { pendingAttestations: unknown[] };
    expect(page.pendingAttestations).toHaveLength(1);
  }, 60_000);

  it("refuses forged, mistyped and unregistered submissions", async () => {
    const a = app();
    const p = await prepared(a);
    const signature = bytesToHex(signDigest(keys.secretKey, p.digest));
    const base = { target: ADDRESS, publisher: PUBLISHER, sourceHash: p.sourceHash, matchType: p.matchType, deadline: p.deadline, signature };
    const other = mldsa87.keygen(new Uint8Array(32).fill(4));
    expect((await post(a, "/attestations", { ...base, signature: bytesToHex(signDigest(other.secretKey, p.digest)) })).status).toBe(422);
    expect((await post(a, "/attestations", { ...base, matchType: 1 })).status).toBe(422);
    expect((await post(a, "/attestations", { ...base, sourceHash: `0x${"ab".repeat(32)}` })).status).toBe(422);
    expect((await post(a, "/attestations", { ...base, deadline: "1" })).status).toBe(422);
    expect((await post(a, "/attestations", { ...base, signature: "0x12" })).status).toBe(400);
    keyUsable = false;
    expect((await post(a, "/attestations", base)).status).toBe(422);
  }, 60_000);
});
