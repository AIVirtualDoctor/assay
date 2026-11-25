// `assay check` and `assay revoke` against a simulated registry. No network.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateMnemonic } from "@qorechain/sdk";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bytesToHex, decodeFunctionData, encodeFunctionResult, hexToBytes, keccak256, parseAbi, type Address, type Hex } from "viem";
import { EIP1967_IMPLEMENTATION_SLOT, compile, deriveProjectAccount, registryReadAbi, revokeDigest, setVerifierDigest, verifyDigestSignature, type ChainReader } from "@assay/core";
import { CliError, check, revoke, setVerifier, status, verify, type Deps } from "../src/commands.ts";

const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
contract Note { uint256 public n = 4; function bump() external { n += 1; } }
`;
const input = { language: "Solidity", sources: { "Note.sol": { content: SOURCE } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris" } };
const TARGET = "0x1111111111111111111111111111111111111111" as Address;
const REGISTRY = "0x2222222222222222222222222222222222222222" as Address;
const IMPL = "0x3333333333333333333333333333333333333333" as Address;
const statusAbi = parseAbi(["function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)"]);
const ZERO = `0x${"00".repeat(32)}`;

interface Record_ {
  publisher: Address;
  sourceHash: Hex;
  runtimeCodeHash: Hex;
  matchType: number;
  state: number;
}

let runtime: Hex;
let dir: string;
let lines: string[];
let mnemonic: string;
let account: Awaited<ReturnType<typeof deriveProjectAccount>>;
let records: Record_[];
let implSlot: string;
let owner: Address | undefined;
let verifierSet: Set<string>;

const chain = (): ChainReader => ({
  getCode: async (a) => (a.toLowerCase() === TARGET ? runtime : "0x"),
  getTransaction: async () => null,
  getReceipt: async () => null,
  getStorageAt: async (_a, slot) => (slot === EIP1967_IMPLEMENTATION_SLOT ? implSlot : ZERO),
  call: async (to, data) => {
    if (to.endsWith("0a02")) return encodeFunctionResult({ abi: statusAbi, functionName: "pqcKeyStatus", result: [true, 1, bytesToHex(account.pqc.publicKey), true] });
    if (to.toLowerCase() !== REGISTRY) return "0x";
    const { functionName, args } = decodeFunctionData({ abi: registryReadAbi, data: data as Hex });
    const find = (p: unknown) => records.find((r) => r.publisher.toLowerCase() === String(p).toLowerCase());
    switch (functionName) {
      case "publisherCount":
        return encodeFunctionResult({ abi: registryReadAbi, functionName, result: BigInt(records.length) });
      case "publisherAt":
        return encodeFunctionResult({ abi: registryReadAbi, functionName, result: records[Number(args[1])]!.publisher });
      case "owner":
        return encodeFunctionResult({ abi: registryReadAbi, functionName, result: owner ?? (account.evm as Address) });
      case "verifiers":
        return encodeFunctionResult({ abi: registryReadAbi, functionName, result: verifierSet.has(String(args[0]).toLowerCase()) });
      case "nonces":
        return encodeFunctionResult({ abi: registryReadAbi, functionName, result: 7n });
      case "statusOf":
        return encodeFunctionResult({ abi: registryReadAbi, functionName, result: find(args[1])?.state ?? 0 });
      case "getAttestation": {
        const r = find(args[1])!;
        return encodeFunctionResult({
          abi: registryReadAbi,
          functionName,
          result: { runtimeCodeHash: r.runtimeCodeHash, sourceHash: r.sourceHash, publisherKeyHash: keccak256(account.pqc.publicKey), publisher: r.publisher, attestedAt: 1n, matchType: r.matchType, revoked: r.state === 2 },
        });
      }
      default:
        return "0x";
    }
  },
});

const deps = (over: Partial<Deps> = {}): Deps => ({ chain: chain(), env: { QORE_MNEMONIC: mnemonic, ASSAY_REGISTRY_ADDRESS: REGISTRY }, log: (l) => lines.push(l), fetch: (async () => { throw new Error("no network in this test"); }) as typeof fetch, now: () => 1_800_000_000_000, ...over });
const p = (f: string) => path.join(dir, f);
let sourceHash: Hex;

beforeAll(async () => {
  const out = await compile(input as never, "0.8.28");
  runtime = `0x${out.contracts["Note.sol"]!.Note!.runtime.object}`;
  mnemonic = generateMnemonic();
  account = await deriveProjectAccount(mnemonic);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "assay-check-"));
  lines = [];
  fs.writeFileSync(p("input.json"), JSON.stringify(input));
  await verify({ address: TARGET, input: p("input.json"), file: "Note.sol", contract: "Note", compiler: "0.8.28", out: p("result.json") }, deps({ env: {} }));
  sourceHash = JSON.parse(fs.readFileSync(p("result.json"), "utf8")).sourceHash;
}, 120_000);

beforeEach(() => {
  lines = [];
  implSlot = ZERO;
  records = [{ publisher: account.evm as Address, sourceHash, runtimeCodeHash: keccak256(runtime), matchType: 2, state: 1 }];
  fs.writeFileSync(p("bundle.json"), JSON.stringify({ input, file: "Note.sol", contract: "Note", compiler: "0.8.28", sourceHash }));
});

const run = (flags: Record<string, string | boolean>, over?: Partial<Deps>) => check({ address: TARGET, bundle: p("bundle.json"), ...flags }, deps(over));

describe("assay check", () => {
  it("exits 0 when the bundle, the live code and the attestation agree", async () => {
    expect(await run({})).toBe(0);
    expect(lines.join("\n")).toContain("agrees");
    expect(lines.at(-1)).toMatch(/^ok:/);
  }, 60_000);

  it("exits 3 for a tampered source", async () => {
    fs.writeFileSync(p("bundle.json"), JSON.stringify({ input: { ...input, sources: { "Note.sol": { content: SOURCE.replace("n += 1", "n += 2") } } }, file: "Note.sol", contract: "Note", compiler: "0.8.28" }));
    expect(await run({})).toBe(3);
    expect(lines.join("\n")).toContain("does not compile to the code on chain");
  }, 60_000);

  it("exits 3 when only a comment changed: the code matches but the signed source hash does not", async () => {
    fs.writeFileSync(p("bundle.json"), JSON.stringify({ input: { ...input, sources: { "Note.sol": { content: `${SOURCE}// edited\n` } } }, file: "Note.sol", contract: "Note", compiler: "0.8.28" }));
    expect(await run({})).toBe(3);
    const text = lines.join("\n");
    expect(text).toContain("bytecode: match");
    expect(text).toContain("signed a different source hash");
  }, 60_000);

  it("exits 3 when the bundle's claimed hash is not its real hash", async () => {
    fs.writeFileSync(p("bundle.json"), JSON.stringify({ input, file: "Note.sol", contract: "Note", compiler: "0.8.28", sourceHash: `0x${"ab".repeat(32)}` }));
    expect(await run({})).toBe(3);
    expect(lines.join("\n")).toContain("claims source hash");
  }, 60_000);

  it("exits 3 when the attestation is revoked or the code changed", async () => {
    records[0]!.state = 2;
    expect(await run({})).toBe(3);
    expect(lines.join("\n")).toContain("state revoked");
    lines = [];
    records[0]!.state = 1;
    records[0]!.runtimeCodeHash = `0x${"99".repeat(32)}`;
    expect(await run({})).toBe(3);
    expect(lines.join("\n")).toContain("signed different code");
  }, 60_000);

  it("passes with no attestation, unless one is required", async () => {
    records = [];
    expect(await run({})).toBe(0);
    expect(await run({ "require-attestation": true })).toBe(3);
    records = [{ publisher: account.evm as Address, sourceHash, runtimeCodeHash: keccak256(runtime), matchType: 2, state: 1 }];
    expect(await run({ publisher: TARGET })).toBe(3);
  }, 60_000);

  it("reports an EIP-1967 proxy", async () => {
    implSlot = `0x${"00".repeat(12)}${IMPL.slice(2)}`;
    expect(await run({})).toBe(0);
    expect(lines.join("\n")).toContain(`proxy:    eip1967, implementation ${IMPL}`);
  }, 60_000);

  it("reads the bundle from an API, and refuses without one", async () => {
    const fakeFetch = (async (url: string) => {
      expect(url).toBe(`http://api.test/contracts/${TARGET}/source`);
      return new Response(JSON.stringify({ input, file: "Note.sol", contract: "Note", compiler: "0.8.28", sourceHash }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await check({ address: TARGET, api: "http://api.test" }, deps({ fetch: fakeFetch }))).toBe(0);
    await expect(check({ address: TARGET }, deps())).rejects.toSatisfy((e: CliError) => e.exitCode === 2);
  }, 60_000);
});

describe("assay revoke", () => {
  it("signs a revocation over the registry's revoke digest", async () => {
    expect(await revoke({ target: TARGET, out: p("revoke.json") }, deps())).toBe(0);
    const s = JSON.parse(fs.readFileSync(p("revoke.json"), "utf8"));
    expect(s.kind).toBe("revoke");
    const digest = revokeDigest({ chainId: 9800n, registry: REGISTRY, target: TARGET, publisher: account.evm as Address, nonce: 7n, deadline: BigInt(s.deadline) });
    expect(s.digest).toBe(digest);
    expect(verifyDigestSignature(account.pqc.publicKey, digest, hexToBytes(s.signature))).toBe(true);
    expect(fs.readFileSync(p("revoke.json"), "utf8")).not.toContain(mnemonic);
  });

  it("signs as the 44'/60' account only when QORE_ACCOUNT_DERIVATION=unified", async () => {
    const env = { QORE_MNEMONIC: mnemonic, ASSAY_REGISTRY_ADDRESS: REGISTRY, QORE_ACCOUNT_DERIVATION: "unified" };
    await expect(revoke({ target: TARGET }, deps({ env }))).rejects.toThrow(/has no attestation/);
    await expect(revoke({ target: TARGET }, deps({ env: { ...env, QORE_ACCOUNT_DERIVATION: "coin60" } }))).rejects.toThrow(/QORE_ACCOUNT_DERIVATION/);
  });

  it("refuses when there is nothing to revoke", async () => {
    records[0]!.state = 2;
    await expect(revoke({ target: TARGET }, deps())).rejects.toThrow(/already revoked/);
    records = [];
    await expect(revoke({ target: TARGET }, deps())).rejects.toThrow(/has no attestation/);
  });
});

describe("assay set-verifier", () => {
  const WHO = "0x4444444444444444444444444444444444444444" as Address;
  beforeEach(() => {
    owner = undefined;
    verifierSet = new Set([WHO.toLowerCase()]);
  });

  it("signs the owner's setVerifier digest and says when nothing changes", async () => {
    expect(await setVerifier({ who: WHO, allowed: "true", out: p("sv.json") }, deps())).toBe(0);
    const s = JSON.parse(fs.readFileSync(p("sv.json"), "utf8"));
    expect(s.kind).toBe("setVerifier");
    expect(s.allowed).toBe(true);
    const digest = setVerifierDigest({ chainId: 9800n, registry: REGISTRY, who: WHO, allowed: true, owner: account.evm as Address, nonce: 7n, deadline: BigInt(s.deadline) });
    expect(s.digest).toBe(digest);
    expect(verifyDigestSignature(account.pqc.publicKey, digest, hexToBytes(s.signature))).toBe(true);
    expect(lines.join("\n")).toContain("leaves that unchanged");
    expect(fs.readFileSync(p("sv.json"), "utf8")).not.toContain(mnemonic);
  });

  it("refuses a key that is not the owner's, and a bad --allowed", async () => {
    owner = "0x5555555555555555555555555555555555555555";
    await expect(setVerifier({ who: WHO, allowed: "true" }, deps())).rejects.toThrow(/only the registry owner/);
    await expect(setVerifier({ who: WHO, allowed: "yes" }, deps())).rejects.toSatisfy((e: CliError) => e.exitCode === 2);
  });
});

describe("assay status and Hallmark", () => {
  it("still succeeds and says so when Hallmark's registry cannot be read", async () => {
    records = [];
    expect(await status({ address: TARGET }, deps())).toBe(0);
    expect(lines.join("\n")).toContain("hallmark: could not read Hallmark's registry");
  });
});
