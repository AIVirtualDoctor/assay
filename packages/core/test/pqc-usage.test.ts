import { describe, expect, it } from "vitest";
import { compile, pqcUsage, withoutMetadata } from "../src/index.ts";

const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
contract UsesBoth {
  address constant V = address(0x0000000000000000000000000000000000000a01);
  address constant K = address(0x0000000000000000000000000000000000000a02);
  function check(bytes calldata m) external view returns (bool ok) { (ok, ) = V.staticcall(m); }
  function key(address a) external view returns (bool ok) { (ok, ) = K.staticcall(abi.encodeWithSelector(0x850dfe51, a)); }
}
contract UsesNone { uint256 public n = 2562; function f() external pure returns (uint256) { return 7; } }
`;

describe("pqc usage heuristic", () => {
  it("finds the precompile addresses pushed as constants", () => {
    expect(pqcUsage("0x610a01fa")).toMatchObject({ pqcVerify: true, pqcKeyStatus: false });
    expect(pqcUsage("0x730000000000000000000000000000000000000a02fa")).toMatchObject({ pqcVerify: false, pqcKeyStatus: true });
  });

  it("skips push data and ignores the bytes 0a01 inside a larger constant", () => {
    expect(pqcUsage("0x630a010000")).toMatchObject({ pqcVerify: false, pqcKeyStatus: false });
    expect(pqcUsage("0x620a01")).toMatchObject({ pqcVerify: false });
  });

  it("cuts the CBOR metadata tail before scanning", () => {
    const tail = "a1610a01" + "0004"; // a CBOR map whose bytes contain PUSH2 0x0a01
    expect(withoutMetadata(Uint8Array.from([0x60, 0x01, 0xa1, 0x61, 0x0a, 0x01, 0x00, 0x04])).length).toBe(2);
    expect(pqcUsage(`0x6001${tail}`)).toMatchObject({ pqcVerify: false });
  });

  it("works on compiled code, and counts a constant equal to 0xa02 (the known false positive)", async () => {
    const input = { language: "Solidity" as const, sources: { "U.sol": { content: SOURCE } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } };
    const out = await compile(input, "0.8.28");
    expect(out.errors).toEqual([]);
    const both = pqcUsage(`0x${out.contracts["U.sol"]!.UsesBoth!.runtime.object}`);
    expect(both).toEqual({ pqcVerify: true, pqcKeyStatus: true, method: "bytecode-constant" });
    const none = pqcUsage(`0x${out.contracts["U.sol"]!.UsesNone!.runtime.object}`);
    expect(none.pqcVerify).toBe(false);
  }, 120_000);
});
