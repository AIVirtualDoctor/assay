import { TESTNET, createChainReader, detectProxy, pqcUsage, readHallmark, toBech32, type HallmarkRecord, type PqcUsage } from "@assay/core/browser";
import { keccak256, type Address, type Hex } from "viem";
import type { Prepared } from "./attest-flow.ts";

export const API_URL = (import.meta.env.VITE_ASSAY_API as string | undefined)?.replace(/\/$/, "") ?? "http://127.0.0.1:8791";

/**
 * Snapshot mode: a static, read-only build that needs no API. Verified contracts come from JSON files
 * written by `apps/api/scripts/export-snapshot.ts`. Live code, proxy slots and attestations are read
 * from the chain in the browser on every load.
 */
export const SNAPSHOT = import.meta.env.VITE_ASSAY_SNAPSHOT === "1";
const SNAPSHOT_BASE = "./snapshot";

export const READ_ONLY_MESSAGE = "This is a read-only snapshot. Verifying and signing need a local install: see the README.";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly detail?: string[]) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new ApiError("The Assay API cannot be reached.", 0);
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string; detail?: string[] };
  if (!res.ok) throw new ApiError(body.error ?? `HTTP ${res.status}`, res.status, body.code, body.detail);
  return body;
}

async function file<T>(rel: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${SNAPSHOT_BASE}/${rel}`);
  } catch {
    throw new ApiError("The snapshot cannot be loaded.", 0);
  }
  // Static hosts may answer a missing file with an HTML page, so anything but JSON counts as missing.
  const json = (res.headers.get("content-type") ?? "").includes("json");
  if (res.status === 404 || (res.ok && !json)) throw new ApiError("Not in this snapshot.", 404);
  if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
  return (await res.json()) as T;
}

const post = <T,>(path: string, body: unknown) => {
  if (SNAPSHOT) return Promise.reject(new ApiError(READ_ONLY_MESSAGE, 0, "read_only"));
  return request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
};

export interface Config {
  chainId: string;
  evmChainId: number;
  registry: Address | null;
  registryDeployed: boolean;
  snapshot?: { takenAt: string; contracts: number };
}

export interface ContractSummary {
  address: string;
  status: "exact_match" | "match";
  contract: string;
  compiler: string;
  file: string;
  verifiedAt: number;
  hasCbom: boolean;
}

export interface AbiFn {
  type: string;
  name: string;
  stateMutability: string;
  inputs: { name: string; type: string }[];
  outputs: { name: string; type: string }[];
}

export type ProxyView = { kind: "none" | "eip1167" | "eip1967" | "eip1967-beacon" | "eip1822"; implementation: Address | null; beacon: Address | null; implementationVerified: boolean };

export interface ContractPage {
  address: Address;
  bech32: string;
  verified: (ContractSummary & { runtimeCodeHash: Hex; sourceHash: Hex; evmVersion: string | null; format: string; abi: unknown[]; comparison: { immutableSlots: number; onchainBytes: number }; creation: { status: string; constructorArgs?: string } | null }) | null;
  live: { hasCode: boolean | null; currentCodeHash: Hex | null; codeMatchesVerified: boolean | null };
  registry: Address | null;
  pendingAttestations: { publisher: string; sourceHash: string; deadline: string }[];
  readFunctions: AbiFn[];
  proxy: ProxyView | null;
  /** Heuristic: whether the live code pushes the pqcVerify / pqcKeyStatus addresses as constants. */
  pqcUsage?: PqcUsage | null;
  /** Hallmark's own record for this address, read from its registry; null when it has none. */
  hallmark?: HallmarkRecord | null;
  hallmarkError?: string | null;
  /** Present only in snapshot mode. */
  snapshot?: { takenAt: string; sourceIncluded: boolean; licenses: string[] };
}

export interface VerifyOutcome {
  status: "exact_match" | "match" | "mismatch";
  address: string;
  compiler: string;
  evmVersion: string | null;
  saved: boolean;
  comparison: { firstDiffByte?: number; differingBytes?: number; onchainBytes: number; compiledBytes: number };
  attempts: { evmVersion: string | null; status: string }[];
}

export interface CbomResponse {
  summary: { name: string; classification: string | null; occurrences: number }[];
  cbom: unknown;
}

export interface SourceNotice { name: string; spdx: string; copyright: string | null; text: string; origin: string; commit: string; prefixes: string[] }
export type SourceResponse = {
  input: { sources: Record<string, { content: string }>; settings: Record<string, unknown> };
  /** Snapshot only: where the source comes from, and the licence notice of each file. */
  repo?: string;
  commit?: string;
  notices?: SourceNotice[];
  attribution?: Record<string, number | null>;
};

const chain = createChainReader(TESTNET.evmRpc);

/** Snapshot mode: the stored page, with live code and proxy slots read from the chain now. */
async function snapshotContract(address: string): Promise<ContractPage> {
  const a = address.toLowerCase();
  let page: ContractPage | null = null;
  try {
    page = await file<ContractPage>(`contracts/${a}.json`);
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
  let code: string | null = null;
  try {
    code = await chain.getCode(address);
  } catch {
    code = null;
  }
  const hasCode = code === null ? null : code !== "0x";
  if (!page && hasCode === false) throw new ApiError("no contract code at this address", 404);
  if (!page) {
    const config = await file<Config>("config.json");
    page = { address: address as Address, bech32: toBech32(address), verified: null, live: { hasCode, currentCodeHash: null, codeMatchesVerified: null }, registry: config.registry, pendingAttestations: [], readFunctions: [], proxy: null };
  }
  const currentCodeHash = code && code !== "0x" ? keccak256(code as Hex) : null;
  page.live = { hasCode, currentCodeHash, codeMatchesVerified: page.verified && currentCodeHash ? page.verified.runtimeCodeHash === currentCodeHash : null };
  page.proxy = null;
  page.pqcUsage = code && code !== "0x" ? pqcUsage(code as Hex) : null;
  page.hallmark = null;
  page.hallmarkError = null;
  if (code && code !== "0x") {
    try {
      page.hallmark = await readHallmark(chain, address as Address);
    } catch {
      page.hallmarkError = "could not read the Hallmark registry";
    }
  }
  if (code && code !== "0x") {
    try {
      const p = await detectProxy(chain, address, code);
      let implementationVerified = false;
      if (p.implementation) {
        implementationVerified = await file(`contracts/${p.implementation.toLowerCase()}.json`).then(() => true, () => false);
      }
      page.proxy = { kind: p.kind, implementation: p.implementation, beacon: p.beacon, implementationVerified };
    } catch {
      page.proxy = null;
    }
  }
  return page;
}

/** Where the README badge for an address is served. */
export const badgeUrl = (address: string) => (SNAPSHOT ? `${SNAPSHOT_BASE}/badge/${address.toLowerCase()}.svg` : `${API_URL}/badge/${address}.svg`);

export const api = SNAPSHOT
  ? {
      config: () => file<Config>("config.json"),
      stats: () => file<{ total: number; exact: number; partial: number }>("stats.json"),
      contracts: () => file<{ contracts: ContractSummary[] }>("contracts.json"),
      contract: snapshotContract,
      source: (a: string) =>
        file<SourceResponse>(`source/${a.toLowerCase()}.json`).catch((e: unknown) => {
          throw e instanceof ApiError && e.status === 404 ? new ApiError("The source is not included in this snapshot: it is republished only when every file is MIT or Apache-2.0 and its copyright notice can be shown with it. Run Assay locally to see it.", 404) : e;
        }),
      cbom: (a: string) => file<CbomResponse>(`cbom/${a.toLowerCase()}.json`),
      read: (_a: string, _fn: string, _args: unknown[]) => post<{ reverted: boolean; reason?: string | null; value?: unknown }>("", null),
      verify: (_body: unknown) => post<VerifyOutcome>("", null),
      prepare: (_target: string, _publisher: string) => post<Prepared>("", null),
      submitAttestation: (_body: unknown) => post<{ state: string }>("", null),
    }
  : {
      config: () => request<Config>("/config"),
      stats: () => request<{ total: number; exact: number; partial: number }>("/stats"),
      contracts: () => request<{ contracts: ContractSummary[] }>("/contracts"),
      contract: (a: string) => request<ContractPage>(`/contracts/${a}`),
      source: (a: string) => request<SourceResponse>(`/contracts/${a}/source`),
      cbom: (a: string) => request<CbomResponse>(`/contracts/${a}/cbom`),
      read: (a: string, fn: string, args: unknown[]) => post<{ reverted: boolean; reason?: string | null; value?: unknown }>(`/contracts/${a}/read`, { function: fn, args }),
      verify: (body: unknown) => post<VerifyOutcome>("/verify", body),
      prepare: (target: string, publisher: string) => post<Prepared>("/attestations/prepare", { target, publisher }),
      submitAttestation: (body: unknown) => post<{ state: string }>("/attestations", body),
    };
