// The project account: which key the operator's seed phrase stands for. Key material is never logged.
//
// QORE_ACCOUNT_DERIVATION picks the derivation:
// - "native" (default): m/44'/118'/0'/0/0, the account QoreX shows for a seed phrase. Its EVM address is the
//   same 20 bytes in hex. It cannot sign EVM-lane transactions (no secp256k1 key has a keccak address equal
//   to it), so its EVM calls go through MsgExecuteEVM from a linked key.
// - "unified": m/44'/60'/0'/0/0, an eth_secp256k1 account that also signs EVM-lane transactions.
// Both use the canonical address-bound ML-DSA-87 key: shake256("qorechain:pqc:v1|" + qor1… + "|" + mnemonic).
import { derivePqcCanonical, deriveNativeAccount, deriveUnifiedAccount, qoreAddresses, type PqcKeypair, type UnifiedAccount } from "@qorechain/sdk";
import { bytesToHex, getAddress, type Address, type Hex } from "viem";

export const DERIVATIONS = ["native", "unified"] as const;
export type Derivation = (typeof DERIVATIONS)[number];

export interface ProjectAccount {
  derivation: Derivation;
  /** bech32 qor1… address. */
  cosmos: string;
  /** The same account as an EVM address: msg.sender of its EVM calls, and what pqcKeyStatus is asked about. */
  evm: Address;
  /** 0x-prefixed 32-byte secp256k1 private key. A secret. */
  privateKey: Hex;
  /** The ML-DSA-87 keypair registered for the account. The secret half is a secret. */
  pqc: PqcKeypair;
  /** The full unified account, for the eth_secp256k1 signer; set only for "unified". */
  unified?: UnifiedAccount;
}

export function parseDerivation(value: string | undefined): Derivation {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "") return "native";
  if ((DERIVATIONS as readonly string[]).includes(v)) return v as Derivation;
  throw new Error(`QORE_ACCOUNT_DERIVATION must be one of ${DERIVATIONS.join(", ")}`);
}

export async function deriveProjectAccount(mnemonic: string, derivation: Derivation = "native"): Promise<ProjectAccount> {
  if (derivation === "unified") {
    const u = await deriveUnifiedAccount(mnemonic, 0);
    return { derivation, cosmos: u.cosmos, evm: getAddress(u.evm), privateKey: u.privateKey as Hex, pqc: u.pqc, unified: u };
  }
  const n = await deriveNativeAccount(mnemonic);
  return {
    derivation,
    cosmos: n.address,
    evm: getAddress(qoreAddresses({ cosmos: n.address }).evm),
    privateKey: bytesToHex(n.privateKey),
    pqc: derivePqcCanonical(n.address, mnemonic),
  };
}
