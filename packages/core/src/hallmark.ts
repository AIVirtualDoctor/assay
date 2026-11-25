// Read-only view of Hallmark's registry, another fest project that records source verifications on chain.
// Assay shows Hallmark's record next to its own where one exists; it never writes to Hallmark.
// The ABI below is taken from HallmarkRegistry.sol (https://github.com/agvswira/hallmark, MIT licence,
// see NOTICE). The deployed registry matches that source exactly (Assay cross-team check, exact_match).
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address, type Hex } from "viem";
import type { ChainReader } from "./chain.ts";

export const HALLMARK_REGISTRY = "0xa901ee7138266abc456c8d717fa94b043078b8c4" as Address;
export const HALLMARK_REPO = "https://github.com/agvswira/hallmark";

export const hallmarkAbi = parseAbi([
  "struct Hallmark { uint8 matchType; uint8 pqcFlags; uint64 verifiedAt; address deployer; bytes32 runtimeCodeHash; bytes32 sourceHash; string compiler; string sourceUri; }",
  "struct Claim { address claimant; uint64 claimedAt; bool possessionProven; string repo; }",
  "function hallmarkOf(address target) view returns (Hallmark)",
  "function claimOf(address target) view returns (Claim)",
  "function isCurrent(address target) view returns (bool)",
  "function count() view returns (uint256)",
]);

const PQC_USES_VERIFY = 1;
const PQC_USES_KEY_STATUS = 2;

export interface HallmarkRecord {
  registry: Address;
  /** Hallmark's own terms: "full" = bytecode and metadata match, "partial" = bytecode only. */
  matchType: "full" | "partial";
  /** Hallmark's own flags, set by its verifier from the source. */
  usesPqcVerify: boolean;
  usesPqcKeyStatus: boolean;
  verifiedAt: number;
  deployer: Address;
  runtimeCodeHash: Hex;
  sourceHash: Hex;
  compiler: string;
  sourceUri: string;
  /** Hallmark's isCurrent(): recorded and the code has not changed since. */
  current: boolean;
  claim: { claimant: Address; claimedAt: number; possessionProven: boolean; repo: string } | null;
}

/** Text from another contract is untrusted: control characters are removed and the length is capped. */
export const cleanText = (s: string, max = 256) => s.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, "").slice(0, max);

async function call<F extends "hallmarkOf" | "claimOf" | "isCurrent">(chain: ChainReader, registry: Address, functionName: F, target: Address) {
  const data = encodeFunctionData({ abi: hallmarkAbi, functionName, args: [target] } as never);
  const ret = (await chain.call(registry, data)) as Hex;
  if (!ret || ret === "0x") throw new Error(`no Hallmark registry at ${registry}`);
  return decodeFunctionResult({ abi: hallmarkAbi, functionName, data: ret } as never) as unknown;
}

/** Hallmark's record for `target`, or null when Hallmark has none. Throws when the registry cannot be read. */
export async function readHallmark(chain: ChainReader, target: Address, registry: Address = HALLMARK_REGISTRY): Promise<HallmarkRecord | null> {
  const h = (await call(chain, registry, "hallmarkOf", target)) as {
    matchType: number;
    pqcFlags: number;
    verifiedAt: bigint;
    deployer: Address;
    runtimeCodeHash: Hex;
    sourceHash: Hex;
    compiler: string;
    sourceUri: string;
  };
  if (h.matchType !== 1 && h.matchType !== 2) return null;
  const current = (await call(chain, registry, "isCurrent", target)) as boolean;
  const c = (await call(chain, registry, "claimOf", target)) as { claimant: Address; claimedAt: bigint; possessionProven: boolean; repo: string };
  return {
    registry,
    matchType: h.matchType === 2 ? "full" : "partial",
    usesPqcVerify: (h.pqcFlags & PQC_USES_VERIFY) !== 0,
    usesPqcKeyStatus: (h.pqcFlags & PQC_USES_KEY_STATUS) !== 0,
    verifiedAt: Number(h.verifiedAt),
    deployer: h.deployer,
    runtimeCodeHash: h.runtimeCodeHash,
    sourceHash: h.sourceHash,
    compiler: cleanText(h.compiler, 64),
    sourceUri: cleanText(h.sourceUri),
    current,
    claim: /^0x0{40}$/i.test(c.claimant) ? null : { claimant: c.claimant, claimedAt: Number(c.claimedAt), possessionProven: c.possessionProven, repo: cleanText(c.repo) },
  };
}

/** A link is shown only for an https URL; anything else is shown as text. */
export const safeHttpsUrl = (s: string): string | null => {
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
};
