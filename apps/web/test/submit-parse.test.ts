import { describe, expect, it } from "vitest";
import { contractsIn, parseCompilerInput } from "../src/Submit.tsx";

const SOURCE = "// SPDX-License-Identifier: MIT\npragma solidity ^0.8.24;\ncontract Box {}\n";

describe("parseCompilerInput", () => {
  it("reads Solidity standard JSON", () => {
    const p = parseCompilerInput(JSON.stringify({ language: "Solidity", sources: { "Box.sol": { content: SOURCE } } }));
    expect(p.kind).toBe("Standard JSON");
    expect(Object.keys(p.sources)).toEqual(["Box.sol"]);
    expect(p.compiler).toBe("");
  });

  it("reads a Hardhat build-info with the long compiler version", () => {
    const p = parseCompilerInput(JSON.stringify({ solcVersion: "0.8.28", solcLongVersion: "0.8.28+commit.7893614a", input: { sources: { "Box.sol": { content: SOURCE } } } }));
    expect(p.kind).toBe("Build-info");
    expect(p.compiler).toBe("0.8.28+commit.7893614a");
  });

  it("falls back to solcVersion, then to an empty compiler", () => {
    expect(parseCompilerInput(JSON.stringify({ solcVersion: "0.8.24", input: { sources: { a: {} } } })).compiler).toBe("0.8.24");
    expect(parseCompilerInput(JSON.stringify({ input: { sources: { a: {} } } })).compiler).toBe("");
  });

  it("rejects text that is not JSON", () => {
    expect(() => parseCompilerInput("{ not json")).toThrow("This file is not valid JSON.");
    expect(() => parseCompilerInput("")).toThrow("This file is not valid JSON.");
  });

  it("rejects JSON without sources", () => {
    for (const text of ["null", "[]", "42", '"x"', "{}", '{"input":{}}']) {
      expect(() => parseCompilerInput(text), text).toThrow(/No sources found/);
    }
  });

  it("rejects sources that are not an object of files", () => {
    for (const sources of ['"Box.sol"', "[]", "null", "7", "{}"]) {
      expect(() => parseCompilerInput(`{"sources":${sources}}`), sources).toThrow(/No sources found/);
      expect(() => parseCompilerInput(`{"input":{"sources":${sources}}}`), sources).toThrow(/No sources found/);
    }
  });
});

describe("contractsIn", () => {
  it("lists contracts and libraries in order", () => {
    expect(contractsIn("library L {}\ncontract A {}\ncontract B is A {}\n")).toEqual(["L", "A", "B"]);
  });

  it("skips abstract contracts and interfaces", () => {
    expect(contractsIn("abstract contract Base {}\ninterface I {}\ncontract Impl is Base, I {}\n")).toEqual(["Impl"]);
  });

  it("keeps a contract whose name contains the word abstract", () => {
    expect(contractsIn("contract abstractFactory {}\ncontract RegistryabstractV2 {}\n")).toEqual(["abstractFactory", "RegistryabstractV2"]);
  });

  it("ignores declarations inside comments", () => {
    expect(contractsIn("// contract Old {}\n/* contract Gone {}\n contract AlsoGone {} */\ncontract Live {}\n")).toEqual(["Live"]);
  });

  it("returns nothing for empty or contract-free source", () => {
    expect(contractsIn("")).toEqual([]);
    expect(contractsIn("pragma solidity ^0.8.24;\ninterface I {}\n")).toEqual([]);
  });
});
