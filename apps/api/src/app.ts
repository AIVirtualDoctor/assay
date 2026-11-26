// HTTP routes. The API verifies, stores and reads. It holds no key and sends no transaction.
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { hexToBytes, isHex, keccak256, type Address, type Hex } from "viem";
import {
  AddressInputError,
  CompileLimitError,
  CompilerCrash,
  InputError,
  MATCH_TYPE,
  MAX_INPUT_BYTES,
  ML_DSA_87_SIGNATURE_BYTES,
  VerifyError,
  buildAttestationRequest,
  detectProxy,
  generateCbom,
  pqcUsage,
  readHallmark,
  readAttestations,
  readKeyStatus,
  requireEvmAddress,
  summarizeCbom,
  toBech32,
  verifyContract,
  verifyDigestSignature,
  type Cbom,
  type ChainReader,
  type Compiler,
  type ProxyInfo,
  type PqcUsage,
  type HallmarkRecord,
  type StandardJsonInput,
  type VerifyRequest,
  type VerifyResult,
} from "@assay/core";
import { ReadInputError, qoreCliCaller, readContract, readableFunctions, type ContractCaller } from "./read-contract.ts";
import type { ContractRow, Store } from "./store.ts";
import { badgeFor, renderBadge } from "./badge.ts";

export interface AppDeps {
  store: Store;
  chain: ChainReader;
  /** Null until the registry is deployed. */
  registry: Address | null;
  compiler?: Compiler;
  cbom?: (input: StandardJsonInput) => Promise<Cbom>;
  caller?: ContractCaller;
  now?: () => number;
  corsOrigin?: string;
  maxQueuedJobs?: number;
  /** Per-client submissions per minute on the write routes. */
  writesPerMinute?: number;
  /** Set only behind a proxy that overwrites this header. */
  clientIpHeader?: string;
}

const isBytes32 = (v: unknown): v is Hex => typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);

function publicContract(c: ContractRow) {
  return { ...c, bech32: toBech32(c.address) };
}

function verifySummary(r: VerifyResult, saved: boolean) {
  const { input: _input, ...rest } = r;
  return { ...rest, saved };
}

export function createApp(deps: AppDeps) {
  const { store, chain, registry } = deps;
  const now = deps.now ?? Date.now;
  const caller = deps.caller ?? qoreCliCaller;
  const cbomFor = deps.cbom ?? ((input: StandardJsonInput) => generateCbom(input));
  const maxQueued = deps.maxQueuedJobs ?? 3;
  const writeLimit = deps.writesPerMinute ?? 20;
  let activeJobs = 0;
  const hits = new Map<string, { start: number; n: number }>();

  const app = new Hono();
  // By default only pages served from this machine may call the API, so a website open in the same browser
  // cannot use a local Assay to compile or read on its behalf. ASSAY_CORS_ORIGIN sets an explicit origin.
  const localOnly = (origin: string) => (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin) ? origin : null);
  app.use("*", cors({ origin: deps.corsOrigin || localOnly, allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["content-type"] }));

  function limited(c: Context): boolean {
    const id = (deps.clientIpHeader && c.req.header(deps.clientIpHeader)) || "local";
    const t = now();
    const h = hits.get(id);
    if (!h || t - h.start > 60_000) {
      if (hits.size > 10_000) hits.clear();
      hits.set(id, { start: t, n: 1 });
      return false;
    }
    h.n++;
    return h.n > writeLimit;
  }

  app.onError((err, c) => {
    if (err instanceof InputError || err instanceof AddressInputError || err instanceof ReadInputError) return c.json({ error: err.message }, 400);
    if (err instanceof VerifyError) return c.json({ error: err.message, detail: err.detail }, 422);
    if (err instanceof CompileLimitError) return c.json({ error: err.message }, 413);
    if (err instanceof CompilerCrash) return c.json({ error: "the compiler failed on this input; nothing was recorded" }, 503);
    console.error("request failed:", err instanceof Error ? err.message : "unknown error");
    return c.json({ error: "internal error" }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/config", (c) => c.json({ chainId: "qorechain-diana", evmChainId: 9800, registry, registryDeployed: registry !== null }));

  app.get("/stats", async (c) => c.json(await store.counts()));

  app.post("/verify", bodyLimit({ maxSize: MAX_INPUT_BYTES + 64 * 1024, onError: (c) => c.json({ error: "request too large" }, 413) }), async (c) => {
    if (limited(c)) return c.json({ error: "too many requests" }, 429);
    if (activeJobs >= maxQueued) return c.json({ error: "the compile queue is full, try again shortly" }, 429);
    const body = await c.req.json<Partial<VerifyRequest>>().catch(() => null);
    if (!body || typeof body !== "object") return c.json({ error: "body must be JSON" }, 400);
    if (typeof body.address !== "string" || typeof body.file !== "string" || typeof body.contract !== "string") {
      return c.json({ error: "address, file and contract are required" }, 400);
    }
    if (body.deployTx !== undefined && !isBytes32(body.deployTx)) return c.json({ error: "deployTx must be a 32-byte hash" }, 400);
    if (body.compiler !== undefined && typeof body.compiler !== "string") return c.json({ error: "compiler must be a string" }, 400);
    const address = requireEvmAddress(body.address);
    activeJobs++;
    try {
      const result = await verifyContract(
        { address, input: body.input, file: body.file, contract: body.contract, compiler: body.compiler, deployTx: body.deployTx, searchEvmVersions: body.searchEvmVersions === true },
        chain,
        deps.compiler,
      );
      const { saved } = await store.saveVerification(result, now());
      if (saved) {
        try {
          await store.saveCbom(address, result.sourceHash, await cbomFor(result.input));
        } catch (e) {
          console.error("cbom failed:", e instanceof Error ? e.message : "unknown error");
        }
      }
      return c.json(verifySummary(result, saved));
    } finally {
      activeJobs--;
    }
  });

  app.get("/contracts", async (c) => {
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 200);
    const offset = Math.max(Number(c.req.query("offset") ?? 0) || 0, 0);
    const rows = await store.listContracts(limit, offset);
    return c.json({ contracts: rows.map(({ abi: _a, comparison: _b, creation: _c, ...x }) => x) });
  });

  app.get("/contracts/:address", async (c) => {
    const address = requireEvmAddress(c.req.param("address"));
    const row = await store.getContract(address);
    let currentCodeHash: Hex | null = null;
    let hasCode: boolean | null = null;
    let pqc: PqcUsage | null = null;
    try {
      const code = (await chain.getCode(address)) as Hex;
      hasCode = Boolean(code && code !== "0x");
      currentCodeHash = hasCode ? keccak256(code) : null;
      // Heuristic: does the live code push the pqcVerify / pqcKeyStatus addresses as constants?
      pqc = hasCode ? pqcUsage(code) : null;
    } catch {
      /* chain unreachable: reported as unknown */
    }
    let attestations: Awaited<ReturnType<typeof readAttestations>> = [];
    let attestationsError: string | null = null;
    if (registry && row) {
      try {
        attestations = await readAttestations(chain, registry, address);
      } catch {
        attestationsError = "could not read the registry";
      }
    }
    let proxy: (ProxyInfo & { implementationVerified: boolean }) | null = null;
    if (hasCode) {
      try {
        const p = await detectProxy(chain, address);
        proxy = { ...p, implementationVerified: p.implementation ? (await store.getContract(p.implementation)) !== null : false };
      } catch {
        /* storage not readable: reported as unknown */
      }
    }
    // Hallmark's registry, read-only: shown as another project's record, never merged with Assay's.
    let hallmark: HallmarkRecord | null = null;
    let hallmarkError: string | null = null;
    if (hasCode) {
      try {
        hallmark = await readHallmark(chain, address);
      } catch {
        hallmarkError = "could not read the Hallmark registry";
      }
    }
    const pending = row ? await store.listPending(address) : [];
    const recorded = new Set(attestations.map((a) => `${a.publisher.toLowerCase()}:${a.sourceHash}`));
    const stillPending = pending.filter((p) => !recorded.has(`${p.publisher}:${p.sourceHash}`) && BigInt(p.deadline) * 1000n > BigInt(now()));
    const body = {
      address,
      bech32: toBech32(address),
      verified: row ? publicContract(row) : null,
      live: { hasCode, currentCodeHash, codeMatchesVerified: row && currentCodeHash ? row.runtimeCodeHash === currentCodeHash : null },
      registry,
      attestations,
      attestationsError,
      pendingAttestations: stillPending,
      readFunctions: row ? readableFunctions(row.abi) : [],
      proxy,
      pqcUsage: pqc,
      hallmark,
      hallmarkError,
    };
    return c.json(body, row || hasCode ? 200 : 404);
  });

  /** A README badge. It re-reads the live code and the registry on every request. */
  app.get("/badge/:file", async (c) => {
    const m = /^(.+)\.svg$/.exec(c.req.param("file"));
    if (!m) return c.json({ error: "use /badge/<address>.svg" }, 404);
    const address = requireEvmAddress(m[1]!);
    const row = await store.getContract(address);
    let codeHash: Hex | null = null;
    let attestations: Awaited<ReturnType<typeof readAttestations>> = [];
    try {
      const code = (await chain.getCode(address)) as Hex;
      codeHash = code && code !== "0x" ? keccak256(code) : null;
      if (registry && row) attestations = await readAttestations(chain, registry, address);
    } catch {
      /* chain unreachable: the badge says so */
      return c.body(renderBadge(badgeFor(row, undefined, [])), 200, { "content-type": "image/svg+xml", "cache-control": "no-cache, max-age=0" });
    }
    return c.body(renderBadge(badgeFor(row, codeHash, attestations)), 200, { "content-type": "image/svg+xml", "cache-control": "no-cache, max-age=0" });
  });

  app.get("/contracts/:address/source", async (c) => {
    const row = await store.getContract(requireEvmAddress(c.req.param("address")));
    if (!row) return c.json({ error: "not verified" }, 404);
    const bundle = await store.getBundle(row.sourceHash);
    if (!bundle) return c.json({ error: "bundle missing" }, 404);
    return c.json({ sourceHash: row.sourceHash, compiler: row.compiler, file: row.file, contract: row.contract, input: bundle });
  });

  app.get("/contracts/:address/cbom", async (c) => {
    const cbom = await store.getCbom(requireEvmAddress(c.req.param("address")));
    if (!cbom) return c.json({ error: "no CBOM for this contract" }, 404);
    return c.json({ summary: summarizeCbom(cbom), cbom });
  });

  app.post("/contracts/:address/read", bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: "request too large" }, 413) }), async (c) => {
    if (limited(c)) return c.json({ error: "too many requests" }, 429);
    const address = requireEvmAddress(c.req.param("address"));
    const row = await store.getContract(address);
    if (!row) return c.json({ error: "not verified" }, 404);
    const body = await c.req.json<{ function?: unknown; args?: unknown }>().catch(() => null);
    if (!body || typeof body.function !== "string") return c.json({ error: "function is required" }, 400);
    const args = body.args === undefined ? [] : body.args;
    if (!Array.isArray(args)) return c.json({ error: "args must be an array" }, 400);
    return c.json(await readContract(caller, address, row.abi, body.function, args));
  });

  /** Builds what the publisher must sign, from live chain state. */
  app.post("/attestations/prepare", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
    if (!registry) return c.json({ error: "the registry is not deployed yet", code: "registry_not_deployed" }, 409);
    const body = await c.req.json<{ target?: string; publisher?: string; deadlineSeconds?: number }>().catch(() => null);
    if (!body?.target || !body.publisher) return c.json({ error: "target and publisher are required" }, 400);
    const target = requireEvmAddress(body.target);
    const publisher = requireEvmAddress(body.publisher);
    const row = await store.getContract(target);
    if (!row) return c.json({ error: "this contract is not verified" }, 404);
    const ttl = Math.min(Math.max(Number(body.deadlineSeconds ?? 3600) || 3600, 60), 7 * 86_400);
    const deadline = BigInt(Math.floor(now() / 1000) + ttl);
    const { fields, digest } = await buildAttestationRequest(chain, { registry, target, publisher, sourceHash: row.sourceHash, matchType: MATCH_TYPE[row.status], deadline });
    if (fields.runtimeCodeHash !== row.runtimeCodeHash) return c.json({ error: "the code on chain no longer matches the verified code" }, 409);
    return c.json({ digest, target, publisher, sourceHash: row.sourceHash, matchType: fields.matchType, nonce: fields.nonce.toString(), deadline: deadline.toString(), registry });
  });

  /**
   * Accepts a publisher's signature after checking it off chain against the registered key.
   * It is stored as "signed, not yet recorded". A relayer submits it on chain separately.
   */
  app.post("/attestations", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ error: "request too large" }, 413) }), async (c) => {
    if (limited(c)) return c.json({ error: "too many requests" }, 429);
    if (!registry) return c.json({ error: "the registry is not deployed yet", code: "registry_not_deployed" }, 409);
    const b = await c.req.json<{ target?: string; publisher?: string; sourceHash?: unknown; matchType?: unknown; deadline?: unknown; signature?: unknown }>().catch(() => null);
    if (!b?.target || !b.publisher) return c.json({ error: "target and publisher are required" }, 400);
    const target = requireEvmAddress(b.target);
    const publisher = requireEvmAddress(b.publisher);
    if (!isBytes32(b.sourceHash)) return c.json({ error: "sourceHash must be 32 bytes" }, 400);
    if (b.matchType !== 1 && b.matchType !== 2) return c.json({ error: "matchType must be 1 or 2" }, 400);
    if (typeof b.deadline !== "string" || !/^\d{1,20}$/.test(b.deadline)) return c.json({ error: "deadline must be a decimal string" }, 400);
    if (typeof b.signature !== "string" || !isHex(b.signature) || (b.signature.length - 2) / 2 !== ML_DSA_87_SIGNATURE_BYTES) {
      return c.json({ error: `signature must be ${ML_DSA_87_SIGNATURE_BYTES} bytes of hex` }, 400);
    }
    const deadline = BigInt(b.deadline);
    if (deadline * 1000n <= BigInt(now())) return c.json({ error: "the deadline has passed" }, 422);

    const row = await store.getContract(target);
    if (!row) return c.json({ error: "this contract is not verified" }, 404);
    if (row.sourceHash !== b.sourceHash) return c.json({ error: "sourceHash does not match the verified bundle" }, 422);
    if (MATCH_TYPE[row.status] !== b.matchType) return c.json({ error: `this contract verified as ${row.status}` }, 422);

    const key = await readKeyStatus(chain, publisher);
    if (!key.active) return c.json({ error: "pqcKeyStatus is not answering" }, 503);
    if (!key.usable) return c.json({ error: "the publisher has no registered ML-DSA-87 key with proof of possession" }, 422);

    const { fields, digest } = await buildAttestationRequest(chain, { registry, target, publisher, sourceHash: b.sourceHash, matchType: b.matchType, deadline });
    if (fields.runtimeCodeHash !== row.runtimeCodeHash) return c.json({ error: "the code on chain no longer matches the verified code" }, 409);
    if (!verifyDigestSignature(key.publicKey, digest, hexToBytes(b.signature))) return c.json({ error: "the signature does not verify against the publisher's registered key" }, 422);

    await store.savePending({ digest, target, publisher, sourceHash: b.sourceHash, matchType: b.matchType, nonce: fields.nonce.toString(), deadline: b.deadline, signature: b.signature, createdAt: now() });
    return c.json({ state: "signed_not_recorded", digest }, 202);
  });

  return app;
}
