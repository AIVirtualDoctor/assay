// Adds Assay's lookups to the official QoreChain MCP server. Every tool is read-only.
import { createServer } from "@qorechain/mcp";
import { z } from "zod";
import { requireEvmAddress } from "@assay/core/browser";

export interface ToolOptions {
  apiUrl: string;
  fetch?: typeof fetch;
}

interface ContractPage {
  address: string;
  bech32: string;
  verified: {
    status: string;
    contract: string;
    file: string;
    compiler: string;
    evmVersion: string | null;
    sourceHash: string;
    runtimeCodeHash: string;
    verifiedAt: number;
    hasCbom: boolean;
  } | null;
  live: { hasCode: boolean | null; codeMatchesVerified: boolean | null };
  registry: string | null;
  attestations: { publisher: string; state: string; matchType: string; sourceHash: string; attestedAt: number; keyRotated: boolean | null }[];
  attestationsError: string | null;
  pendingAttestations: { publisher: string; sourceHash: string; deadline: string }[];
  proxy?: { kind: string; implementation: string | null; beacon: string | null; implementationVerified: boolean } | null;
  pqcUsage?: { pqcVerify: boolean; pqcKeyStatus: boolean; method: string } | null;
  hallmark?: { matchType: string; current: boolean; verifiedAt: number; sourceHash: string; sourceUri: string; usesPqcVerify: boolean; usesPqcKeyStatus: boolean } | null;
}

/** Hallmark's record, labelled as another project's; null when it has none or could not be read. */
const hallmarkOf = (p: ContractPage) =>
  p.hallmark ? { ...p.hallmark, note: "Recorded by Hallmark, a separate project with its own registry. Assay did not check or sign this record." } : null;

/** Precompile use for an agent, labelled as the heuristic it is; null when the code was not read. */
const pqcOf = (p: ContractPage) =>
  p.pqcUsage
    ? { referencesPqcVerify: p.pqcUsage.pqcVerify, referencesPqcKeyStatus: p.pqcUsage.pqcKeyStatus, method: p.pqcUsage.method, note: "Heuristic: the precompile address appears as a constant in the live code. It does not prove the call is reached or its result checked; addresses computed at run time are missed." }
    : null;

/** Proxy facts for an agent; null when the API could not read the storage slots. */
const proxyOf = (p: ContractPage) => {
  if (p.proxy === undefined || p.proxy === null) return null;
  if (p.proxy.kind === "none") return { isProxy: false };
  return { isProxy: true, kind: p.proxy.kind, implementation: p.proxy.implementation, beacon: p.proxy.beacon, implementationVerified: p.proxy.implementationVerified, note: "The logic runs from the implementation. Attestations of this address cover the proxy code only." };
};

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], structuredContent: value as Record<string, unknown> });
const failure = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

async function page(opts: ToolOptions, address: string): Promise<ContractPage | null> {
  const f = opts.fetch ?? fetch;
  const res = await f(`${opts.apiUrl.replace(/\/$/, "")}/contracts/${address}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Assay API answered ${res.status}`);
  return (await res.json()) as ContractPage;
}

export async function getVerification(opts: ToolOptions, rawAddress: string) {
  const address = requireEvmAddress(rawAddress);
  const p = await page(opts, address);
  if (!p) return { address, verified: false, hasCode: false, note: "no contract code at this address" };
  if (!p.verified) return { address, bech32: p.bech32, verified: false, hasCode: p.live.hasCode, proxy: proxyOf(p), pqcUsage: pqcOf(p), hallmark: hallmarkOf(p), note: "code is on chain but no source has been verified" };
  const v = p.verified;
  return {
    address,
    bech32: p.bech32,
    verified: true,
    matchType: v.status,
    contract: v.contract,
    file: v.file,
    compiler: v.compiler,
    evmVersion: v.evmVersion,
    sourceHash: v.sourceHash,
    runtimeCodeHash: v.runtimeCodeHash,
    codeStillMatches: p.live.codeMatchesVerified,
    hasCbom: v.hasCbom,
    attestations: p.attestations.length,
    proxy: proxyOf(p),
    pqcUsage: pqcOf(p),
    hallmark: hallmarkOf(p),
    note: "A match proves the source compiles to the deployed code. It does not prove the code is safe.",
  };
}

export async function listAttestations(opts: ToolOptions, rawAddress: string) {
  const address = requireEvmAddress(rawAddress);
  const p = await page(opts, address);
  if (!p) return { address, registryDeployed: false, onChain: [], signedNotRecorded: [] };
  return {
    address,
    registry: p.registry,
    registryDeployed: p.registry !== null,
    onChain: p.attestations,
    signedNotRecorded: p.pendingAttestations.map((a) => ({ publisher: a.publisher, sourceHash: a.sourceHash, deadline: a.deadline })),
    error: p.attestationsError,
  };
}

export function createAssayMcpServer(opts: ToolOptions) {
  const server = createServer({ defaultNetwork: "testnet" });
  const inputSchema = { address: z.string().describe("Contract address, 0x or qor1") };
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
  const wrap = (fn: (o: ToolOptions, a: string) => Promise<unknown>) => async ({ address }: { address: string }) => {
    try {
      return text(await fn(opts, address));
    } catch (e) {
      return failure(e instanceof Error ? e.message : "lookup failed");
    }
  };
  server.registerTool(
    "get_verification",
    { title: "Get contract verification", description: "Whether a QoreChain testnet contract has verified source on Assay, with match type, compiler, whether the code still matches, and whether it is a proxy (EIP-1967, EIP-1822, EIP-1167), and whether the live code references the pqcVerify / pqcKeyStatus precompiles (a bytecode heuristic).", inputSchema, annotations },
    wrap(getVerification),
  );
  server.registerTool(
    "list_attestations",
    { title: "List publisher attestations", description: "ML-DSA-87 publisher attestations for a contract: those recorded in AssayRegistry and those signed but not yet recorded.", inputSchema, annotations },
    wrap(listAttestations),
  );
  return server;
}
