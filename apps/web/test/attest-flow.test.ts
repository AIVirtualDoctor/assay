import { addressFromPublicKey, deriveCanonicalPqKey, deriveClassicalKey, signMessage } from "@qorechain/qoresign";
import { describe, expect, it, vi } from "vitest";
import { bytesToHex, encodeFunctionResult, hexToBytes, keccak256, parseAbi, toBytes, type Hex } from "viem";
import { requireEvmAddress, verifyDigestSignature, type ChainReader } from "@assay/core/browser";
import { FlowError, cliFallback, extractPqSignature, signAttestationInWallet, type FlowDeps, type Prepared, type WalletLike } from "../src/attest-flow.ts";

const CHAIN = "qorechain-diana";
// A published BIP-39 test vector, used only to derive throwaway test keys.
const mnemonic = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const classicalKey = deriveClassicalKey({ mnemonic });
const bech32 = addressFromPublicKey(classicalKey.publicKey, "secp256k1").bech32;
const pqKey = deriveCanonicalPqKey({ mnemonic, address: bech32 });
const statusAbi = parseAbi(["function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)"]);
const TARGET = "0x1111111111111111111111111111111111111111";
const digest = keccak256(toBytes("attestation")) as Hex;
const prepared: Prepared = { digest, target: TARGET, publisher: requireEvmAddress(bech32), sourceHash: `0x${"22".repeat(32)}`, matchType: 2, nonce: "0", deadline: "2000000000", registry: "0x2222222222222222222222222222222222222222" };

const chain = (usable = true): ChainReader => ({
  getCode: async () => "0x",
  getTransaction: async () => null,
  getReceipt: async () => null,
  call: async () => encodeFunctionResult({ abi: statusAbi, functionName: "pqcKeyStatus", result: [usable, usable ? 1 : 0, usable ? bytesToHex(pqKey.publicKey) : "0x", usable] }),
});

/** Behaves as QoreSign documents the wallet output: a MessageSignature over the given data. */
const wallet = (over: Partial<WalletLike> = {}): WalletLike => ({
  enable: async () => null,
  getKey: async () => ({ bech32Address: bech32 }),
  signArbitrary: async (chainId, signer, data) => signMessage({ chainId, signer, data, classicalKey, pqKey }),
  ...over,
});

const deps = (over: Partial<FlowDeps> = {}): FlowDeps => ({ wallet: wallet(), chain: chain(), prepare: async () => prepared, submit: vi.fn(async () => ({ state: "signed_not_recorded" })), ...over });

describe("QoreX attestation flow", () => {
  it("submits a QoreSign-format wallet signature that verifies over the registry's bytes", async () => {
    const d = deps();
    const out = await signAttestationInWallet(TARGET, d);
    expect(out.state).toBe("signed_not_recorded");
    const body = (d.submit as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { signature: Hex };
    expect(verifyDigestSignature(pqKey.publicKey, digest, hexToBytes(body.signature))).toBe(true);
  });

  it("does not submit when the wallet signs different bytes", async () => {
    const d = deps({ wallet: wallet({ signArbitrary: async (c, s) => signMessage({ chainId: c, signer: s, data: digest, classicalKey, pqKey }) }) });
    await expect(signAttestationInWallet(TARGET, d)).rejects.toMatchObject({ code: "signature_mismatch" });
    expect(d.submit).not.toHaveBeenCalled();
  });

  it("does not submit a signature bound to the wrong chain id", async () => {
    const d = deps({ wallet: wallet({ signArbitrary: async (_c, s, data) => signMessage({ chainId: "9800", signer: s, data, classicalKey, pqKey }) }) });
    await expect(signAttestationInWallet(TARGET, d)).rejects.toMatchObject({ code: "signature_mismatch" });
    expect(d.submit).not.toHaveBeenCalled();
  });

  it("handles the builds that refuse signArbitrary", async () => {
    const d = deps({ wallet: wallet({ signArbitrary: async () => { throw new Error("QoreX: signArbitrary not yet supported"); } }) });
    await expect(signAttestationInWallet(TARGET, d)).rejects.toMatchObject({ code: "wallet_refused" });
  });

  it("handles a missing wallet and an unusable key", async () => {
    await expect(signAttestationInWallet(TARGET, deps({ wallet: undefined }))).rejects.toMatchObject({ code: "no_wallet" });
    await expect(signAttestationInWallet(TARGET, deps({ chain: chain(false) }))).rejects.toMatchObject({ code: "key_not_usable" });
  });

  it("rejects malformed wallet output", () => {
    for (const bad of [null, {}, { pq: {} }, { pq: { signature: "!!!" } }, { pq: { signature: btoa("short") } }]) {
      expect(() => extractPqSignature(bad)).toThrow(FlowError);
    }
    expect(CHAIN).toBe("qorechain-diana");
  });
});

describe("cliFallback", () => {
  const REG = "0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5";
  const HASH = `0x${"ab".repeat(32)}`;

  it("uses the contract's own source hash and match kind", () => {
    for (const status of ["exact_match", "match"] as const) {
      const cmd = cliFallback(TARGET, REG, { sourceHash: HASH, status });
      expect(cmd).toContain(`--source-hash ${HASH} --match ${status} --registry ${REG}`);
    }
  });

  it("keeps placeholders, not a guessed value, when the contract has no verification or the registry is unknown", () => {
    const cmd = cliFallback(TARGET, null, null);
    expect(cmd).toContain("--source-hash <hash> --match <exact_match|match> --registry <registry>");
    expect(cmd).not.toContain("--match exact_match");
  });
});
