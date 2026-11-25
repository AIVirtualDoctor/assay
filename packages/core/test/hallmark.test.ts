import { describe, expect, it } from "vitest";
import { decodeFunctionData, encodeFunctionResult, type Address, type Hex } from "viem";
import { HALLMARK_REGISTRY, cleanText, hallmarkAbi, readHallmark, safeHttpsUrl, type ChainReader } from "../src/index.ts";

const T = "0x1111111111111111111111111111111111111111" as Address;
const D = "0x2222222222222222222222222222222222222222" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const H = `0x${"ab".repeat(32)}` as Hex;

function reader(matchType: number, claimant: Address = D, current = true, compiler = "0.8.28+commit.7893614a"): ChainReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    getCode: async () => "0x60",
    getTransaction: async () => null,
    getReceipt: async () => null,
    call: async (to, data) => {
      if (to.toLowerCase() !== HALLMARK_REGISTRY) return "0x";
      const { functionName } = decodeFunctionData({ abi: hallmarkAbi, data: data as Hex });
      calls.push(functionName);
      if (functionName === "hallmarkOf") return encodeFunctionResult({ abi: hallmarkAbi, functionName, result: { matchType, pqcFlags: 2, verifiedAt: 1795203665n, deployer: D, runtimeCodeHash: H, sourceHash: H, compiler, sourceUri: "https://example.org/c/1" } });
      if (functionName === "isCurrent") return encodeFunctionResult({ abi: hallmarkAbi, functionName, result: current });
      if (functionName === "claimOf") return encodeFunctionResult({ abi: hallmarkAbi, functionName, result: { claimant, claimedAt: 5n, possessionProven: true, repo: "https://github.com/x/y" } });
      return "0x";
    },
  };
}

describe("Hallmark registry, read-only", () => {
  it("returns null when Hallmark has no record, without further calls", async () => {
    const r = reader(0);
    expect(await readHallmark(r, T)).toBeNull();
    expect(r.calls).toEqual(["hallmarkOf"]);
  });

  it("decodes a record with its flags, freshness and claim", async () => {
    const h = await readHallmark(reader(2, D, false), T);
    expect(h).toMatchObject({ matchType: "full", usesPqcVerify: false, usesPqcKeyStatus: true, current: false, verifiedAt: 1795203665, sourceUri: "https://example.org/c/1" });
    expect(h?.claim).toMatchObject({ claimant: D, possessionProven: true, repo: "https://github.com/x/y" });
    expect((await readHallmark(reader(1, ZERO), T))?.claim).toBeNull();
    expect((await readHallmark(reader(1, ZERO), T))?.matchType).toBe("partial");
  });

  it("treats Hallmark's text as untrusted", async () => {
    const h = await readHallmark(reader(2, D, true, "0.8.28\u001b[31m‮evil"), T);
    expect(h?.compiler).toBe("0.8.28[31mevil");
    expect(cleanText("a".repeat(300))).toHaveLength(256);
    expect(safeHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpsUrl("http://example.org")).toBeNull();
    expect(safeHttpsUrl("https://example.org/x")).toBe("https://example.org/x");
  });

  it("throws when there is no registry to read", async () => {
    const none: ChainReader = { getCode: async () => "0x", getTransaction: async () => null, getReceipt: async () => null, call: async () => "0x" };
    await expect(readHallmark(none, T)).rejects.toThrow(/no Hallmark registry/);
  });
});
