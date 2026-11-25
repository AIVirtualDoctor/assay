// Attestation digests. These must stay identical to AssayRegistry.sol.
import { mldsa87 } from "@qorechain/pqc";
import { messagePqSignBytes } from "@qorechain/qoresign";
import { encodeAbiParameters, keccak256, toBytes, type Address, type Hex } from "viem";

export const SIGNING_CHAIN_ID = "qorechain-diana";
export const ML_DSA_87_PUBLIC_KEY_BYTES = 2592;
export const ML_DSA_87_SIGNATURE_BYTES = 4627;

export const ATTEST_TYPE =
  "AssayAttest(uint256 chainId,address registry,address target,bytes32 runtimeCodeHash,bytes32 sourceHash,uint8 matchType,address publisher,uint256 nonce,uint256 deadline)";
export const REVOKE_TYPE = "AssayRevoke(uint256 chainId,address registry,address target,address publisher,uint256 nonce,uint256 deadline)";
export const SET_VERIFIER_TYPE = "AssaySetVerifier(uint256 chainId,address registry,address who,bool allowed,address owner,uint256 nonce,uint256 deadline)";

export const ATTEST_TYPEHASH = keccak256(toBytes(ATTEST_TYPE));
export const REVOKE_TYPEHASH = keccak256(toBytes(REVOKE_TYPE));
export const SET_VERIFIER_TYPEHASH = keccak256(toBytes(SET_VERIFIER_TYPE));

export const MATCH_TYPE = { match: 1, exact_match: 2 } as const;

export interface AttestFields {
  chainId: bigint;
  registry: Address;
  target: Address;
  runtimeCodeHash: Hex;
  sourceHash: Hex;
  matchType: number;
  publisher: Address;
  nonce: bigint;
  deadline: bigint;
}

export function attestDigest(f: AttestFields): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint8" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint256" },
      ],
      [ATTEST_TYPEHASH, f.chainId, f.registry, f.target, f.runtimeCodeHash, f.sourceHash, f.matchType, f.publisher, f.nonce, f.deadline],
    ),
  );
}

export interface RevokeFields {
  chainId: bigint;
  registry: Address;
  target: Address;
  publisher: Address;
  nonce: bigint;
  deadline: bigint;
}

export function revokeDigest(f: RevokeFields): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }],
      [REVOKE_TYPEHASH, f.chainId, f.registry, f.target, f.publisher, f.nonce, f.deadline],
    ),
  );
}

export interface SetVerifierFields {
  chainId: bigint;
  registry: Address;
  who: Address;
  allowed: boolean;
  owner: Address;
  nonce: bigint;
  deadline: bigint;
}

export function setVerifierDigest(f: SetVerifierFields): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "bool" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }],
      [SET_VERIFIER_TYPEHASH, f.chainId, f.registry, f.who, f.allowed, f.owner, f.nonce, f.deadline],
    ),
  );
}

/** QoreSign message signing v1 bytes: prefix plus the raw 32-byte digest. */
export function attestationSignBytes(digest: Hex, chainId: string = SIGNING_CHAIN_ID): Uint8Array {
  return messagePqSignBytes(chainId, toBytes(digest));
}

export function signDigest(secretKey: Uint8Array, digest: Hex, chainId: string = SIGNING_CHAIN_ID): Uint8Array {
  return mldsa87.sign(secretKey, attestationSignBytes(digest, chainId));
}

export function verifyDigestSignature(publicKey: Uint8Array, digest: Hex, signature: Uint8Array, chainId: string = SIGNING_CHAIN_ID): boolean {
  if (publicKey.length !== ML_DSA_87_PUBLIC_KEY_BYTES || signature.length !== ML_DSA_87_SIGNATURE_BYTES) return false;
  return mldsa87.verify(publicKey, attestationSignBytes(digest, chainId), signature);
}
