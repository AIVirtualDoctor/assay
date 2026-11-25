// Read-only views of AssayRegistry, shared by the API, CLI, MCP tools and web app.
import { decodeFunctionResult, encodeFunctionData, keccak256, parseAbi, type Address, type Hex } from "viem";
import { attestDigest, revokeDigest, setVerifierDigest, type AttestFields, type RevokeFields, type SetVerifierFields } from "./attestation.ts";
import type { ChainReader } from "./chain.ts";
import { readKeyStatus } from "./keystatus.ts";

export const registryReadAbi = parseAbi([
  "struct Attestation { bytes32 runtimeCodeHash; bytes32 sourceHash; bytes32 publisherKeyHash; address publisher; uint64 attestedAt; uint8 matchType; bool revoked; }",
  "function getAttestation(address target, address publisher) view returns (Attestation)",
  "function statusOf(address target, address publisher) view returns (uint8)",
  "function publisherCount(address target) view returns (uint256)",
  "function publisherAt(address target, uint256 index) view returns (address)",
  "function nonces(address signer) view returns (uint256)",
  "function verifiers(address account) view returns (bool)",
  "function owner() view returns (address)",
]);

export type AttestationState = "none" | "active" | "revoked" | "code_changed";
const STATES: AttestationState[] = ["none", "active", "revoked", "code_changed"];

export interface AttestationView {
  publisher: Address;
  state: AttestationState;
  runtimeCodeHash: Hex;
  sourceHash: Hex;
  publisherKeyHash: Hex;
  attestedAt: number;
  matchType: "match" | "exact_match";
  /** True when the publisher's current registered key differs from the key that signed. */
  keyRotated: boolean | null;
}

/** Most attestations read for one target, so a page load stays bounded. */
export const MAX_PUBLISHERS_READ = 25;

async function read<F extends "statusOf" | "publisherCount" | "publisherAt" | "nonces" | "getAttestation" | "owner" | "verifiers">(
  chain: ChainReader,
  registry: Address,
  functionName: F,
  args: readonly unknown[],
) {
  const data = encodeFunctionData({ abi: registryReadAbi, functionName, args } as never);
  const ret = (await chain.call(registry, data)) as Hex;
  if (!ret || ret === "0x") throw new Error(`no registry at ${registry}`);
  return decodeFunctionResult({ abi: registryReadAbi, functionName, data: ret } as never) as unknown;
}

export const readNonce = async (chain: ChainReader, registry: Address, signer: Address) => (await read(chain, registry, "nonces", [signer])) as bigint;
export const readOwner = async (chain: ChainReader, registry: Address) => (await read(chain, registry, "owner", [])) as Address;
export const readVerifier = async (chain: ChainReader, registry: Address, account: Address) => (await read(chain, registry, "verifiers", [account])) as boolean;

export async function readAttestations(chain: ChainReader, registry: Address, target: Address): Promise<AttestationView[]> {
  const count = (await read(chain, registry, "publisherCount", [target])) as bigint;
  const n = Math.min(Number(count), MAX_PUBLISHERS_READ);
  const out: AttestationView[] = [];
  for (let i = 0; i < n; i++) {
    const publisher = (await read(chain, registry, "publisherAt", [target, BigInt(i)])) as Address;
    const a = (await read(chain, registry, "getAttestation", [target, publisher])) as {
      runtimeCodeHash: Hex;
      sourceHash: Hex;
      publisherKeyHash: Hex;
      attestedAt: bigint;
      matchType: number;
    };
    const state = STATES[Number(await read(chain, registry, "statusOf", [target, publisher]))] ?? "none";
    let keyRotated: boolean | null = null;
    try {
      const key = await readKeyStatus(chain, publisher);
      if (key.active && key.registered) keyRotated = keccak256(key.publicKey) !== a.publisherKeyHash;
    } catch {
      keyRotated = null;
    }
    out.push({
      publisher,
      state,
      runtimeCodeHash: a.runtimeCodeHash,
      sourceHash: a.sourceHash,
      publisherKeyHash: a.publisherKeyHash,
      attestedAt: Number(a.attestedAt),
      matchType: a.matchType === 2 ? "exact_match" : "match",
      keyRotated,
    });
  }
  return out;
}

export interface AttestationRequest {
  fields: AttestFields;
  digest: Hex;
}

/** Builds the digest a publisher signs, from the code and nonce currently on chain. */
export async function buildAttestationRequest(
  chain: ChainReader,
  opts: { registry: Address; target: Address; publisher: Address; sourceHash: Hex; matchType: number; deadline: bigint; chainId?: bigint },
): Promise<AttestationRequest> {
  const code = (await chain.getCode(opts.target)) as Hex;
  if (!code || code === "0x") throw new Error(`no contract code at ${opts.target}`);
  const nonce = await readNonce(chain, opts.registry, opts.publisher);
  const fields: AttestFields = {
    chainId: opts.chainId ?? 9800n,
    registry: opts.registry,
    target: opts.target,
    runtimeCodeHash: keccak256(code),
    sourceHash: opts.sourceHash,
    matchType: opts.matchType,
    publisher: opts.publisher,
    nonce,
    deadline: opts.deadline,
  };
  return { fields, digest: attestDigest(fields) };
}

/** The on-chain state of one publisher's attestation for a target. */
export const readState = async (chain: ChainReader, registry: Address, target: Address, publisher: Address): Promise<AttestationState> =>
  STATES[Number(await read(chain, registry, "statusOf", [target, publisher]))] ?? "none";

export interface RevokeRequest {
  fields: RevokeFields;
  digest: Hex;
}

/** Builds the digest a publisher signs to withdraw an attestation, from the nonce on chain. */
export async function buildRevokeRequest(
  chain: ChainReader,
  opts: { registry: Address; target: Address; publisher: Address; deadline: bigint; chainId?: bigint },
): Promise<RevokeRequest> {
  const nonce = await readNonce(chain, opts.registry, opts.publisher);
  const fields: RevokeFields = { chainId: opts.chainId ?? 9800n, registry: opts.registry, target: opts.target, publisher: opts.publisher, nonce, deadline: opts.deadline };
  return { fields, digest: revokeDigest(fields) };
}

export interface SetVerifierRequest {
  fields: SetVerifierFields;
  digest: Hex;
}

/**
 * Builds the digest the registry owner signs to add or remove a verifier. The owner and its nonce
 * are read from the chain. The owner's nonce is shared with its own attestations and revocations.
 */
export async function buildSetVerifierRequest(
  chain: ChainReader,
  opts: { registry: Address; who: Address; allowed: boolean; deadline: bigint; chainId?: bigint },
): Promise<SetVerifierRequest> {
  const owner = await readOwner(chain, opts.registry);
  const nonce = await readNonce(chain, opts.registry, owner);
  const fields: SetVerifierFields = { chainId: opts.chainId ?? 9800n, registry: opts.registry, who: opts.who, allowed: opts.allowed, owner, nonce, deadline: opts.deadline };
  return { fields, digest: setVerifierDigest(fields) };
}
