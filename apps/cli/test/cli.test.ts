import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mldsa87 } from "@qorechain/pqc";
import { generateMnemonic } from "@qorechain/sdk";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bytesToHex, encodeAbiParameters, encodeFunctionResult, hexToBytes, keccak256, parseAbi, toFunctionSelector, type Address, type Hex } from "viem";
import { attestDigest, compile, deriveProjectAccount, verifyDigestSignature, type ChainReader } from "@assay/core";
import { CliError, publish, sign, verify, type Deps } from "../src/commands.ts";

const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
contract Note { uint256 public n = 4; function bump() external { n += 1; } }
`;
const input = { language: "Solidity", sources: { "Note.sol": { content: SOURCE } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris" } };
const TARGET = "0x1111111111111111111111111111111111111111" as Address;
const REGISTRY = "0x2222222222222222222222222222222222222222" as Address;
const statusAbi = parseAbi(["function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)"]);
const nonceSel = toFunctionSelector("nonces(address)");
const NOW = 1_800_000_000_000;

let runtime: Hex;
let dir: string;
let lines: string[];
let mnemonic: string;
let account: Awaited<ReturnType<typeof deriveProjectAccount>>;
let registeredKey: Uint8Array;

const chain = (): ChainReader => ({
  getCode: async (a) => (a.toLowerCase() === TARGET ? runtime : "0x"),
  getTransaction: async () => null,
  getReceipt: async () => null,
  call: async (to, data) => {
    if (to.endsWith("0a02")) return encodeFunctionResult({ abi: statusAbi, functionName: "pqcKeyStatus", result: [true, 1, bytesToHex(registeredKey), true] });
    if (data.startsWith(nonceSel)) return encodeAbiParameters([{ type: "uint256" }], [5n]);
    return "0x";
  },
});

const deps = (over: Partial<Deps> = {}): Deps => ({ chain: chain(), env: { QORE_MNEMONIC: mnemonic }, log: (l) => lines.push(l), fetch: (async () => { throw new Error("no network in this test"); }) as typeof fetch, now: () => NOW, ...over });

beforeAll(async () => {
  const out = await compile(input as never, "0.8.28");
  runtime = `0x${out.contracts["Note.sol"]!.Note!.runtime.object}`;
  mnemonic = generateMnemonic();
  account = await deriveProjectAccount(mnemonic);
}, 120_000);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "assay-cli-"));
  lines = [];
  registeredKey = account.pqc.publicKey;
  fs.writeFileSync(path.join(dir, "input.json"), JSON.stringify(input));
});

const p = (f: string) => path.join(dir, f);
const verifyFlags = () => ({ address: TARGET, input: p("input.json"), file: "Note.sol", contract: "Note", compiler: "0.8.28", out: p("result.json") });

describe("assay CLI", () => {
  it("verify, sign and publish, end to end", async () => {
    expect(await verify(verifyFlags(), deps())).toBe(0);
    expect(lines[0]).toContain("exact_match");

    expect(await sign({ result: p("result.json"), registry: REGISTRY, out: p("signed.json") }, deps())).toBe(0);
    const signed = JSON.parse(fs.readFileSync(p("signed.json"), "utf8"));
    const digest = attestDigest({ chainId: 9800n, registry: REGISTRY, target: TARGET, runtimeCodeHash: keccak256(runtime), sourceHash: signed.sourceHash, matchType: 2, publisher: account.evm as Address, nonce: 5n, deadline: BigInt(signed.deadline) });
    expect(signed.digest).toBe(digest);
    expect(verifyDigestSignature(account.pqc.publicKey, digest, hexToBytes(signed.signature))).toBe(true);

    const text = fs.readFileSync(p("signed.json"), "utf8") + lines.join("\n");
    expect(text).not.toContain(mnemonic);
    expect(text).not.toContain(bytesToHex(account.pqc.secretKey).slice(2, 200));

    let posted: Record<string, unknown> | undefined;
    const fakeFetch = (async (_u: string, init: RequestInit) => {
      posted = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ state: "signed_not_recorded" }), { status: 202 });
    }) as unknown as typeof fetch;
    expect(await publish({ signed: p("signed.json"), api: "http://api.test" }, deps({ fetch: fakeFetch }))).toBe(0);
    expect(posted?.signature).toBe(signed.signature);
    expect(lines.at(-1)).toContain("not on chain");
  }, 60_000);

  it("exits 3 on a mismatch", async () => {
    fs.writeFileSync(p("input.json"), JSON.stringify({ ...input, sources: { "Note.sol": { content: SOURCE.replace("n += 1", "n += 2") } } }));
    expect(await verify(verifyFlags(), deps())).toBe(3);
  }, 60_000);

  it("refuses to attest a mismatch", async () => {
    fs.writeFileSync(p("r.json"), JSON.stringify({ target: TARGET, status: "mismatch", sourceHash: `0x${"11".repeat(32)}` }));
    await expect(sign({ result: p("r.json"), registry: REGISTRY }, deps())).rejects.toThrow(/cannot attest/);
  });

  it("refuses to sign when the key is not the registered one", async () => {
    registeredKey = mldsa87.keygen(new Uint8Array(32).fill(8)).publicKey;
    await verify(verifyFlags(), deps());
    await expect(sign({ result: p("result.json"), registry: REGISTRY, out: p("s.json") }, deps())).rejects.toThrow(/not the publisher's registered key/);
    expect(fs.existsSync(p("s.json"))).toBe(false);
  }, 60_000);

  it("refuses when the code changed since verification", async () => {
    await verify(verifyFlags(), deps());
    const r = JSON.parse(fs.readFileSync(p("result.json"), "utf8"));
    fs.writeFileSync(p("result.json"), JSON.stringify({ ...r, runtimeCodeHash: `0x${"99".repeat(32)}` }));
    await expect(sign({ result: p("result.json"), registry: REGISTRY }, deps())).rejects.toThrow(/changed/);
  }, 60_000);

  it("says when the registry is not deployed", async () => {
    await expect(sign({ target: TARGET, "source-hash": `0x${"11".repeat(32)}`, match: "exact_match" }, deps())).rejects.toThrow(/not deployed yet/);
  });

  it("signs with a secret key file", async () => {
    await verify(verifyFlags(), deps());
    const k = mldsa87.keygen(new Uint8Array(32).fill(6));
    registeredKey = k.publicKey;
    fs.writeFileSync(p("pq.key"), bytesToHex(k.secretKey));
    const code = await sign({ result: p("result.json"), registry: REGISTRY, "secret-key-file": p("pq.key"), publisher: TARGET, out: p("s2.json") }, deps({ env: {} }));
    expect(code).toBe(0);
  }, 60_000);

  it("reports missing flags as usage errors", async () => {
    await expect(verify({}, deps())).rejects.toSatisfy((e: CliError) => e.exitCode === 2);
  });
});
