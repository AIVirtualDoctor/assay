// Reads pqcKeyStatus with the same acceptance rules as AssayRegistry.
import { decodeAbiParameters, encodeFunctionData, hexToBytes, parseAbi, type Address, type Hex } from "viem";
import { ML_DSA_87_PUBLIC_KEY_BYTES } from "./attestation.ts";
import { PQC_KEY_STATUS_ADDRESS, type ChainReader } from "./chain.ts";

const abi = parseAbi(["function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)"]);

export interface KeyStatus {
  active: boolean;
  registered: boolean;
  algorithmId: number;
  publicKey: Uint8Array;
  possessionProven: boolean;
  /** Registered ML-DSA-87 key with proof of possession, as the registry requires. */
  usable: boolean;
}

export async function readKeyStatus(chain: ChainReader, account: Address): Promise<KeyStatus> {
  const data = encodeFunctionData({ abi, functionName: "pqcKeyStatus", args: [account] });
  const ret = (await chain.call(PQC_KEY_STATUS_ADDRESS, data)) as Hex;
  if (!ret || ret === "0x" || (ret.length - 2) / 2 < 160) {
    return { active: false, registered: false, algorithmId: 0, publicKey: new Uint8Array(), possessionProven: false, usable: false };
  }
  const [registered, algorithmId, pubkey, possessionProven] = decodeAbiParameters(
    [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }],
    ret,
  );
  const publicKey = hexToBytes(pubkey);
  return {
    active: true,
    registered,
    algorithmId,
    publicKey,
    possessionProven,
    usable: registered && algorithmId === 1 && possessionProven && publicKey.length === ML_DSA_87_PUBLIC_KEY_BYTES,
  };
}
