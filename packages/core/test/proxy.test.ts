import { describe, expect, it } from "vitest";
import { encodeAbiParameters, getAddress, keccak256, toBytes } from "viem";
import {
  EIP1822_LOGIC_SLOT,
  EIP1967_ADMIN_SLOT,
  EIP1967_BEACON_SLOT,
  EIP1967_IMPLEMENTATION_SLOT,
  createChainReader,
  detectProxy,
  minimalProxyTarget,
  type ChainReader,
} from "../src/index.ts";

const IMPL = getAddress("0x1234567890abcdef1234567890abcdef12345678");
const BEACON = getAddress("0x00000000000000000000000000000000000000be");
const ADMIN = getAddress("0x00000000000000000000000000000000000000ad");
const word = (a: string) => `0x${"00".repeat(12)}${a.slice(2).toLowerCase()}`;
const ZERO = `0x${"00".repeat(32)}`;

function reader(slots: Record<string, string>, code = "0x6080", beaconImpl?: string): ChainReader {
  return {
    getCode: async () => code,
    getTransaction: async () => null,
    getReceipt: async () => null,
    getStorageAt: async (_a, slot) => slots[slot] ?? ZERO,
    call: async (to) => (beaconImpl && to.toLowerCase() === BEACON.toLowerCase() ? encodeAbiParameters([{ type: "address" }], [beaconImpl as `0x${string}`]) : "0x"),
  };
}

describe("proxy detection", () => {
  it("uses the standard slot constants", () => {
    const slot = (s: string) => `0x${(BigInt(keccak256(toBytes(s))) - 1n).toString(16).padStart(64, "0")}`;
    expect(EIP1967_IMPLEMENTATION_SLOT).toBe(slot("eip1967.proxy.implementation"));
    expect(EIP1967_BEACON_SLOT).toBe(slot("eip1967.proxy.beacon"));
    expect(EIP1967_ADMIN_SLOT).toBe(slot("eip1967.proxy.admin"));
    expect(EIP1822_LOGIC_SLOT).toBe(keccak256(toBytes("PROXIABLE")));
  });

  it("finds an EIP-1967 implementation and admin", async () => {
    const p = await detectProxy(reader({ [EIP1967_IMPLEMENTATION_SLOT]: word(IMPL), [EIP1967_ADMIN_SLOT]: word(ADMIN) }), "0x01");
    expect(p).toEqual({ kind: "eip1967", implementation: IMPL, beacon: null, admin: ADMIN });
  });

  it("follows an EIP-1967 beacon", async () => {
    const p = await detectProxy(reader({ [EIP1967_BEACON_SLOT]: word(BEACON) }, "0x6080", IMPL), "0x01");
    expect(p).toEqual({ kind: "eip1967-beacon", implementation: IMPL, beacon: BEACON, admin: null });
  });

  it("finds an EIP-1822 logic slot", async () => {
    const p = await detectProxy(reader({ [EIP1822_LOGIC_SLOT]: word(IMPL) }), "0x01");
    expect(p.kind).toBe("eip1822");
    expect(p.implementation).toBe(IMPL);
  });

  it("reads an EIP-1167 clone from its code, without storage", async () => {
    const code = `0x363d3d373d3d3d363d73${IMPL.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
    expect(minimalProxyTarget(code)).toBe(IMPL);
    expect(minimalProxyTarget(`${code}00`)).toBeNull();
    const p = await detectProxy({ ...reader({}), getCode: async () => code, getStorageAt: undefined }, "0x01");
    expect(p).toEqual({ kind: "eip1167", implementation: IMPL, beacon: null, admin: null });
  });

  it("reports none for plain contracts, empty code and slots that hold more than an address", async () => {
    expect((await detectProxy(reader({}), "0x01")).kind).toBe("none");
    expect((await detectProxy(reader({}, "0x"), "0x01")).kind).toBe("none");
    expect((await detectProxy(reader({ [EIP1967_IMPLEMENTATION_SLOT]: `0x${"ff".repeat(32)}` }), "0x01")).kind).toBe("none");
  });

  it("the read-only client allows eth_getStorageAt and still refuses sends", async () => {
    const seen: string[] = [];
    const fake = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      seen.push(body.method);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: ZERO }));
    }) as unknown as typeof fetch;
    const c = createChainReader("http://rpc.test", fake);
    await c.getStorageAt!("0x01", EIP1967_IMPLEMENTATION_SLOT);
    expect(seen).toEqual(["eth_getStorageAt"]);
    await expect(c.rpc("eth_sendRawTransaction", ["0x"])).rejects.toThrow(/refuses/);
  });
});
