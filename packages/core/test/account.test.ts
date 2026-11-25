import { describe, expect, it } from "vitest";
import { deriveNativeAccount, qoreAddresses, derivePqcCanonical, deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";
import { bytesToHex } from "viem";
import { deriveProjectAccount, parseDerivation } from "../src/index.ts";

describe("project account derivation", () => {
  const mnemonic = generateMnemonic();

  it("defaults to the account QoreX shows (44'/118') with the canonical ML-DSA-87 key", async () => {
    const a = await deriveProjectAccount(mnemonic);
    const n = await deriveNativeAccount(mnemonic);
    expect(a.derivation).toBe("native");
    expect(a.cosmos).toBe(n.address);
    expect(a.evm.toLowerCase()).toBe(qoreAddresses({ cosmos: n.address }).evm.toLowerCase());
    expect(a.privateKey).toBe(bytesToHex(n.privateKey));
    expect(bytesToHex(a.pqc.publicKey)).toBe(bytesToHex(derivePqcCanonical(n.address, mnemonic).publicKey));
    expect(a.unified).toBeUndefined();
  });

  it("can use the unified eth_secp256k1 account (44'/60') instead", async () => {
    const a = await deriveProjectAccount(mnemonic, "unified");
    const u = await deriveUnifiedAccount(mnemonic, 0);
    expect(a.cosmos).toBe(u.cosmos);
    expect(a.evm).toBe(u.evm);
    expect(bytesToHex(a.pqc.publicKey)).toBe(bytesToHex(u.pqc.publicKey));
    expect(a.unified?.cosmos).toBe(u.cosmos);
    expect(a.cosmos).not.toBe((await deriveProjectAccount(mnemonic)).cosmos);
  });

  it("parses QORE_ACCOUNT_DERIVATION", () => {
    expect(parseDerivation(undefined)).toBe("native");
    expect(parseDerivation("")).toBe("native");
    expect(parseDerivation(" Unified ")).toBe("unified");
    expect(() => parseDerivation("coin60")).toThrow(/QORE_ACCOUNT_DERIVATION/);
  });
});
