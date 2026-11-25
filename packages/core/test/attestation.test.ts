import { mldsa87 } from "@qorechain/pqc";
import { describe, expect, it } from "vitest";
import { encodeAbiParameters, keccak256, toBytes, type Address, type Hex } from "viem";
import {
  attestationSignBytes,
  attestDigest,
  ATTEST_TYPE,
  ATTEST_TYPEHASH,
  createChainReader,
  generateCbom,
  readKeyStatus,
  requireEvmAddress,
  revokeDigest,
  setVerifierDigest,
  signDigest,
  summarizeCbom,
  toBech32,
  validateAddress,
  verifyDigestSignature,
  type ChainReader,
} from "../src/index.ts";

const base = {
  chainId: 9800n,
  registry: "0x00000000000000000000000000000000000000a1" as Address,
  target: "0x00000000000000000000000000000000000000a2" as Address,
  runtimeCodeHash: ("0x" + "11".repeat(32)) as Hex,
  sourceHash: ("0x" + "22".repeat(32)) as Hex,
  matchType: 2,
  publisher: "0x00000000000000000000000000000000000000a3" as Address,
  nonce: 0n,
  deadline: 2000000000n,
};
const keys = mldsa87.keygen(new Uint8Array(32).fill(5));

describe("attestation digests", () => {
  it("binds every field", () => {
    const d = attestDigest(base);
    const variants = [
      { chainId: 9801n },
      { registry: base.target },
      { target: base.registry },
      { runtimeCodeHash: base.sourceHash },
      { sourceHash: base.runtimeCodeHash },
      { matchType: 1 },
      { publisher: base.target },
      { nonce: 1n },
      { deadline: 1n },
    ];
    for (const v of variants) expect(attestDigest({ ...base, ...v })).not.toBe(d);
  });
  it("matches the documented encoding", () => {
    expect(ATTEST_TYPEHASH).toBe(keccak256(toBytes(ATTEST_TYPE)));
    const manual = keccak256(
      encodeAbiParameters(
        ["bytes32", "uint256", "address", "address", "bytes32", "bytes32", "uint8", "address", "uint256", "uint256"].map((type) => ({ type })),
        [ATTEST_TYPEHASH, 9800n, base.registry, base.target, base.runtimeCodeHash, base.sourceHash, 2, base.publisher, 0n, base.deadline],
      ),
    );
    expect(attestDigest(base)).toBe(manual);
  });
  it("uses a different domain per action", () => {
    const r = { chainId: 9800n, registry: base.registry, target: base.target, publisher: base.publisher, nonce: 0n, deadline: base.deadline };
    const s = { chainId: 9800n, registry: base.registry, who: base.target, allowed: true, owner: base.publisher, nonce: 0n, deadline: base.deadline };
    expect(new Set([attestDigest(base), revokeDigest(r), setVerifierDigest(s)]).size).toBe(3);
  });
  it("signs the 65-byte QoreSign frame", () => {
    const bytes = attestationSignBytes(attestDigest(base));
    expect(bytes.length).toBe(65);
    expect(new TextDecoder().decode(bytes.slice(0, 33))).toBe("qorechain-msg-v1|qorechain-diana|");
  });
});

describe("ML-DSA-87 signatures", () => {
  const d = attestDigest(base);
  const sig = signDigest(keys.secretKey, d);
  it("verifies", () => {
    expect(sig.length).toBe(4627);
    expect(verifyDigestSignature(keys.publicKey, d, sig)).toBe(true);
  });
  it("refuses a tampered signature, another digest, another key, another chain, wrong sizes", () => {
    const bad = Uint8Array.from(sig);
    bad[10]! ^= 1;
    expect(verifyDigestSignature(keys.publicKey, d, bad)).toBe(false);
    expect(verifyDigestSignature(keys.publicKey, attestDigest({ ...base, nonce: 1n }), sig)).toBe(false);
    expect(verifyDigestSignature(mldsa87.keygen(new Uint8Array(32).fill(6)).publicKey, d, sig)).toBe(false);
    expect(verifyDigestSignature(keys.publicKey, d, sig, "qorechain-vladi")).toBe(false);
    expect(verifyDigestSignature(keys.publicKey, d, sig.slice(0, 100))).toBe(false);
    expect(verifyDigestSignature(keys.publicKey.slice(0, 32), d, sig)).toBe(false);
  });
  it("a raw signature without the frame is refused", () => {
    expect(verifyDigestSignature(keys.publicKey, d, mldsa87.sign(keys.secretKey, toBytes(d)))).toBe(false);
  });
});

describe("addresses (custody kit)", () => {
  const hex = "0xF96398c21a48c00AB4aB36410ceddDde8b1942D0";
  it("accepts both spellings of one account", () => {
    const qor = toBech32(hex);
    expect(qor.startsWith("qor1")).toBe(true);
    expect(requireEvmAddress(qor)).toBe(hex);
    expect(requireEvmAddress(hex.toLowerCase())).toBe(hex);
  });
  it("refuses bad input", () => {
    expect(() => requireEvmAddress("")).toThrow(/EMPTY/);
    expect(() => requireEvmAddress(" " + hex)).toThrow(/WHITESPACE/);
    expect(() => requireEvmAddress("0x1234")).toThrow();
    expect(() => requireEvmAddress(hex.slice(0, 3) + (hex[3] === "F" ? "f" : "F") + hex.slice(4))).toThrow(/EIP55/);
    const q = toBech32(hex);
    expect(validateAddress(q.slice(0, -1) + (q.endsWith("a") ? "c" : "a")).valid).toBe(false);
  });
});

describe("pqcKeyStatus rules", () => {
  const encode = (registered: boolean, alg: number, pk: Uint8Array, pop: boolean) =>
    encodeAbiParameters([{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }], [registered, alg, `0x${Buffer.from(pk).toString("hex")}`, pop]);
  const reader = (ret: string): ChainReader => ({ getCode: async () => "0x", getTransaction: async () => null, getReceipt: async () => null, call: async () => ret });
  const who = base.publisher;
  it("accepts only a registered, proven ML-DSA-87 key", async () => {
    expect((await readKeyStatus(reader(encode(true, 1, keys.publicKey, true)), who)).usable).toBe(true);
    expect((await readKeyStatus(reader(encode(false, 1, keys.publicKey, true)), who)).usable).toBe(false);
    expect((await readKeyStatus(reader(encode(true, 2, keys.publicKey, true)), who)).usable).toBe(false);
    expect((await readKeyStatus(reader(encode(true, 1, keys.publicKey, false)), who)).usable).toBe(false);
    expect((await readKeyStatus(reader(encode(true, 1, keys.publicKey.slice(1), true)), who)).usable).toBe(false);
  });
  it("treats empty return data as an inactive precompile", async () => {
    const s = await readKeyStatus(reader("0x"), who);
    expect(s.active).toBe(false);
    expect(s.usable).toBe(false);
  });
});

describe("read-only chain client", () => {
  it("refuses to send a transaction", async () => {
    let called = false;
    const c = createChainReader("http://localhost:1", (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch);
    await expect(c.rpc("eth_sendRawTransaction", ["0x"])).rejects.toThrow(/read-only/);
    expect(called).toBe(false);
  });
});

describe("CBOM", () => {
  const input = {
    language: "Solidity" as const,
    settings: {},
    sources: {
      "src/A.sol": { content: "contract A { bytes32 h = keccak256('x'); }" },
      "../escape.sol": { content: "contract Evil {}" },
    },
  };
  it("writes only safe paths and parses the scanner output", async () => {
    const seen: string[] = [];
    const fsMod = await import("node:fs");
    const pathMod = await import("node:path");
    const cbom = await generateCbom(input, {
      binary: "qorescan",
      run: async (_bin, args) => {
        const src = args[1]!;
        const walk = (d: string): string[] => fsMod.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(pathMod.join(d, e.name)) : [pathMod.relative(src, pathMod.join(d, e.name))]));
        seen.push(...walk(src));
        fsMod.writeFileSync(args[3]!, JSON.stringify({ bomFormat: "CycloneDX", specVersion: "1.6", components: [{ name: "Keccak-256", properties: [{ name: "qorescan:classification", value: "symmetric" }], evidence: { occurrences: [{}, {}] } }] }));
      },
    });
    expect(seen).toEqual([pathMod.join("src", "A.sol")].map((p) => p));
    expect(summarizeCbom(cbom)).toEqual([{ name: "Keccak-256", classification: "symmetric", occurrences: 2 }]);
  });
});
