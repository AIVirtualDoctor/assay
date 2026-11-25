import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keccak256, type Address, type Hex } from "viem";
import { EIP1967_IMPLEMENTATION_SLOT, type AttestationView, type ChainReader, type VerifyResult } from "@assay/core";
import { Store, badgeFor, createApp, renderBadge } from "../src/index.ts";

const PROXY = "0x1111111111111111111111111111111111111111" as Address;
const IMPL = "0x4444444444444444444444444444444444444444" as Address;
const CODE = "0x6080604052" as Hex;
const ZERO = `0x${"00".repeat(32)}`;

let store: Store;
let slot: string;

const chain: ChainReader = {
  getCode: async (a) => (a.toLowerCase() === PROXY || a.toLowerCase() === IMPL ? CODE : "0x"),
  getTransaction: async () => null,
  getReceipt: async () => null,
  call: async () => "0x",
  getStorageAt: async (_a, s) => (s === EIP1967_IMPLEMENTATION_SLOT ? slot : ZERO),
};

const row = (address: string, status: "exact_match" | "match" = "exact_match") =>
  ({ status, address, runtimeCodeHash: keccak256(CODE), sourceHash: `0x${"11".repeat(32)}`, compiler: "0.8.28+commit.7893614a", file: "A.sol", contract: "A", evmVersion: "cancun", format: "standard-json", abi: [], input: { language: "Solidity", sources: { "A.sol": { content: "" } }, settings: {} }, comparison: { onchainBytes: 5, immutableSlots: 0 }, attempts: [] }) as unknown as VerifyResult;

beforeEach(async () => {
  slot = ZERO;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assay-badge-"));
  store = await Store.open(`file:${path.join(dir, "t.sqlite").replace(/\\/g, "/")}`);
});
afterEach(() => store.close());

describe("proxy on the contract page", () => {
  it("reports an EIP-1967 proxy and whether its implementation is verified", async () => {
    const app = createApp({ store, chain, registry: null });
    slot = `0x${"00".repeat(12)}${IMPL.slice(2)}`;
    let body = (await (await app.request(`/contracts/${PROXY}`)).json()) as { proxy: { kind: string; implementation: string; implementationVerified: boolean } };
    expect(body.proxy.kind).toBe("eip1967");
    expect(body.proxy.implementation.toLowerCase()).toBe(IMPL);
    expect(body.proxy.implementationVerified).toBe(false);
    await store.saveVerification(row(IMPL));
    body = (await (await app.request(`/contracts/${PROXY}`)).json()) as typeof body;
    expect(body.proxy.implementationVerified).toBe(true);
    slot = ZERO;
    body = (await (await app.request(`/contracts/${PROXY}`)).json()) as typeof body;
    expect(body.proxy.kind).toBe("none");
  });
});

describe("badge", () => {
  const view = (state: AttestationView["state"]) => ({ state }) as AttestationView;
  const r = { status: "exact_match" as const, runtimeCodeHash: keccak256(CODE) };

  it("states each case", () => {
    expect(badgeFor(null, keccak256(CODE), []).message).toBe("not verified");
    expect(badgeFor(r, undefined, []).message).toBe("chain unreachable");
    expect(badgeFor(r, null, []).message).toBe("no code");
    expect(badgeFor(r, `0x${"99".repeat(32)}`, [view("active")]).message).toBe("code changed");
    expect(badgeFor(r, keccak256(CODE), [view("active")]).message).toBe("exact match · attested");
    expect(badgeFor(r, keccak256(CODE), [view("revoked")]).message).toBe("exact match · revoked");
    expect(badgeFor({ ...r, status: "match" }, keccak256(CODE), []).message).toBe("code match · not attested");
  });

  it("escapes text and refuses odd colours", () => {
    const svg = renderBadge({ label: "<a>", message: `"&'`, color: "red;x" });
    expect(svg).not.toContain("<a>");
    expect(svg).toContain("&lt;a&gt;");
    expect(svg).toContain("&quot;&amp;&#39;");
    expect(svg).not.toContain("red;x");
  });

  it("serves an SVG per address", async () => {
    const app = createApp({ store, chain, registry: null });
    await store.saveVerification(row(PROXY));
    const res = await app.request(`/badge/${PROXY}.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toContain("exact match · not attested");
    expect((await app.request(`/badge/${PROXY}`)).status).toBe(404);
    expect((await app.request("/badge/nonsense.svg")).status).toBe(400);
  });
});

describe("precompile use on the contract page", () => {
  it("reports the heuristic from the live code", async () => {
    const app = createApp({ store, chain, registry: null });
    const body = (await (await app.request(`/contracts/${PROXY}`)).json()) as { pqcUsage: { pqcVerify: boolean; pqcKeyStatus: boolean; method: string } };
    expect(body.pqcUsage).toEqual({ pqcVerify: false, pqcKeyStatus: false, method: "bytecode-constant" });
    const pushes = createApp({ store, chain: { ...chain, getCode: async () => "0x610a0161a0a0fa610a02" }, registry: null });
    const b2 = (await (await pushes.request(`/contracts/${PROXY}`)).json()) as { pqcUsage: { pqcVerify: boolean; pqcKeyStatus: boolean } };
    expect(b2.pqcUsage).toMatchObject({ pqcVerify: true, pqcKeyStatus: true });
  });
});
