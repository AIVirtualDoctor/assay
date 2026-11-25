import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createAssayMcpServer } from "../src/tools.ts";

const ADDRESS = "0x1111111111111111111111111111111111111111";
const verifiedPage = {
  address: ADDRESS,
  bech32: "qor1test",
  verified: { status: "exact_match", contract: "Box", file: "Box.sol", compiler: "0.8.28", evmVersion: "cancun", sourceHash: "0xaa", runtimeCodeHash: "0xbb", verifiedAt: 1, hasCbom: true },
  live: { hasCode: true, codeMatchesVerified: true },
  registry: "0x2222222222222222222222222222222222222222",
  attestations: [{ publisher: "0x3333333333333333333333333333333333333333", state: "active", matchType: "exact_match", sourceHash: "0xaa", attestedAt: 5, keyRotated: false }],
  attestationsError: null,
  pendingAttestations: [{ publisher: "0x4444444444444444444444444444444444444444", sourceHash: "0xaa", deadline: "99", signature: "0xsecretlooking" }],
};

async function connect(respond: () => Response) {
  const server = createAssayMcpServer({ apiUrl: "http://api.test/", fetch: (async () => respond()) as unknown as typeof fetch });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(b);
  return client;
}

const json = (v: unknown, status = 200) => () => new Response(JSON.stringify(v), { status });

describe("Assay MCP tools", () => {
  it("adds both tools to the QoreChain tool list", async () => {
    const client = await connect(json(verifiedPage));
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("get_verification");
    expect(names).toContain("list_attestations");
    expect(names).toContain("read_contract");
  });

  it("get_verification reports a verified contract and the limit of the claim", async () => {
    const client = await connect(json(verifiedPage));
    const r = await client.callTool({ name: "get_verification", arguments: { address: ADDRESS } });
    const out = r.structuredContent as { verified: boolean; matchType: string; note: string };
    expect(out.verified).toBe(true);
    expect(out.matchType).toBe("exact_match");
    expect(out.note).toContain("does not prove");
  });

  it("get_verification distinguishes unverified code from no code", async () => {
    const unverified = await connect(json({ ...verifiedPage, verified: null }));
    expect(((await unverified.callTool({ name: "get_verification", arguments: { address: ADDRESS } })).structuredContent as { verified: boolean; hasCode: boolean }).hasCode).toBe(true);
    const none = await connect(json({ error: "x" }, 404));
    expect(((await none.callTool({ name: "get_verification", arguments: { address: ADDRESS } })).structuredContent as { hasCode: boolean }).hasCode).toBe(false);
  });

  it("get_verification reports a proxy and its implementation", async () => {
    const impl = "0x5555555555555555555555555555555555555555";
    const client = await connect(json({ ...verifiedPage, proxy: { kind: "eip1967", implementation: impl, beacon: null, admin: null, implementationVerified: false } }));
    const out = (await client.callTool({ name: "get_verification", arguments: { address: ADDRESS } })).structuredContent as { proxy: { isProxy: boolean; implementation: string; note: string } };
    expect(out.proxy.isProxy).toBe(true);
    expect(out.proxy.implementation).toBe(impl);
    expect(out.proxy.note).toContain("proxy code only");
    const plain = await connect(json({ ...verifiedPage, proxy: { kind: "none", implementation: null, beacon: null, admin: null, implementationVerified: false } }));
    expect(((await plain.callTool({ name: "get_verification", arguments: { address: ADDRESS } })).structuredContent as { proxy: { isProxy: boolean } }).proxy.isProxy).toBe(false);
  });

  it("get_verification reports precompile use and labels it a heuristic", async () => {
    const client = await connect(json({ ...verifiedPage, pqcUsage: { pqcVerify: true, pqcKeyStatus: false, method: "bytecode-constant" } }));
    const out = (await client.callTool({ name: "get_verification", arguments: { address: ADDRESS } })).structuredContent as { pqcUsage: { referencesPqcVerify: boolean; referencesPqcKeyStatus: boolean; note: string } };
    expect(out.pqcUsage.referencesPqcVerify).toBe(true);
    expect(out.pqcUsage.referencesPqcKeyStatus).toBe(false);
    expect(out.pqcUsage.note).toContain("Heuristic");
    const unknown = await connect(json(verifiedPage));
    expect(((await unknown.callTool({ name: "get_verification", arguments: { address: ADDRESS } })).structuredContent as { pqcUsage: unknown }).pqcUsage).toBeNull();
  });

  it("list_attestations separates recorded from signed", async () => {
    const client = await connect(json(verifiedPage));
    const out = (await client.callTool({ name: "list_attestations", arguments: { address: ADDRESS } })).structuredContent as { onChain: unknown[]; signedNotRecorded: Record<string, unknown>[] };
    expect(out.onChain).toHaveLength(1);
    expect(out.signedNotRecorded).toHaveLength(1);
    expect(out.signedNotRecorded[0]!.signature).toBeUndefined();
  });

  it("reports the registry as not deployed", async () => {
    const client = await connect(json({ ...verifiedPage, registry: null, attestations: [], pendingAttestations: [] }));
    const out = (await client.callTool({ name: "list_attestations", arguments: { address: ADDRESS } })).structuredContent as { registryDeployed: boolean };
    expect(out.registryDeployed).toBe(false);
  });

  it("returns a tool error for a bad address", async () => {
    const client = await connect(json(verifiedPage));
    const r = await client.callTool({ name: "get_verification", arguments: { address: "nope" } });
    expect(r.isError).toBe(true);
  });
});
