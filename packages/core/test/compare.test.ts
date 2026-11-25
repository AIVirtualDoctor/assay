import { describe, expect, it } from "vitest";
import { canonicalJson, compareRuntime, InputError, isSolidityCbor, maskRanges, normalizeInput, parseCompilerVersion, safeUnitPath, splitMetadata, zeroPlaceholders } from "../src/index.ts";

// a2 "ipfs" <34 bytes> "solc" <3 bytes> followed by the 2-byte length
const cbor = (fill: string) => `a2646970667358 22${fill.repeat(34)}64736f6c63430008 18`.replace(/ /g, "");
const trailer = (fill: string) => {
  const c = cbor(fill);
  return c + (c.length / 2).toString(16).padStart(4, "0");
};

describe("metadata", () => {
  it("splits a solc CBOR trailer", () => {
    const hex = "6080604052" + trailer("ab");
    const { code, meta } = splitMetadata(hex);
    expect(code).toBe("6080604052");
    expect(meta).toBe(trailer("ab"));
  });
  it("treats unknown trailing data as code", () => {
    const hex = "60806040520003";
    expect(splitMetadata(hex)).toEqual({ code: hex, meta: "" });
  });
  it("rejects CBOR with unknown keys", () => {
    expect(isSolidityCbor("a1636576696c01")).toBe(false);
  });
  it("rejects CBOR with trailing bytes", () => {
    expect(isSolidityCbor(cbor("00") + "00")).toBe(false);
  });
});

describe("compareRuntime", () => {
  const code = "6080604052";
  it("exact: identical bytes", () => {
    expect(compareRuntime(code + trailer("ab"), code + trailer("ab")).status).toBe("exact_match");
  });
  it("match: only the metadata hash differs", () => {
    const r = compareRuntime(code + trailer("ab"), code + trailer("cd"));
    expect(r.status).toBe("match");
    expect(r.metadata.identical).toBe(false);
  });
  it("mismatch: one code byte differs, and reports where", () => {
    const r = compareRuntime("6080604053" + trailer("ab"), code + trailer("ab"));
    expect(r.status).toBe("mismatch");
    expect(r.firstDiffByte).toBe(4);
    expect(r.differingBytes).toBe(1);
  });
  it("mismatch: trailing bytes cannot hide behind a metadata difference", () => {
    expect(compareRuntime(code + "5b00" + trailer("ab"), code + trailer("ab")).status).toBe("mismatch");
  });
  it("mismatch: no metadata on chain is never a partial match", () => {
    expect(compareRuntime(code, code + trailer("ab")).status).toBe("mismatch");
  });
  it("masks immutables and reads their values", () => {
    const compiled = "60" + "00".repeat(32) + "56" + trailer("ab");
    const onchain = "60" + "11".repeat(32) + "56" + trailer("ab");
    const r = compareRuntime(onchain, compiled, { immutableReferences: { "7": [{ start: 1, length: 32 }] } });
    expect(r.status).toBe("exact_match");
    expect(r.immutables["7"]).toBe("0x" + "11".repeat(32));
  });
  it("does not mask outside immutable ranges", () => {
    const compiled = "60" + "00".repeat(32) + "56" + trailer("ab");
    const onchain = "61" + "11".repeat(32) + "56" + trailer("ab");
    expect(compareRuntime(onchain, compiled, { immutableReferences: { "7": [{ start: 1, length: 32 }] } }).status).toBe("mismatch");
  });
  it("masks linked library addresses", () => {
    const compiled = "73__$" + "a".repeat(34) + "$__56" + trailer("ab");
    const onchain = "73" + "22".repeat(20) + "56" + trailer("ab");
    const r = compareRuntime(onchain, compiled, { linkReferences: { "a.sol": { L: [{ start: 1, length: 20 }] } } });
    expect(r.status).toBe("exact_match");
    expect(r.libraries["a.sol:L"]).toBe("0x" + "22".repeat(20));
  });
  it("masks library call protection", () => {
    const compiled = "73" + "00".repeat(20) + "3014" + "60" + trailer("ab");
    const onchain = "73" + "ab".repeat(20) + "3014" + "60" + trailer("ab");
    const r = compareRuntime(onchain, compiled);
    expect(r.status).toBe("exact_match");
    expect(r.callProtection).toBe(true);
  });
  it("helpers", () => {
    expect(maskRanges("aabbcc", [{ start: 1, length: 1 }])).toBe("aa00cc");
    expect(zeroPlaceholders("__$" + "b".repeat(34) + "$__")).toBe("0".repeat(40));
  });
});

describe("input handling", () => {
  const sources = { "a.sol": { content: "contract A {}" } };
  it("accepts standard JSON and drops output selection and model checker", () => {
    const { input, format } = normalizeInput({ language: "Solidity", sources, settings: { outputSelection: { x: 1 }, modelChecker: { engine: "chc" }, viaIR: true } });
    expect(format).toBe("standard-json");
    expect(input.settings).toEqual({ viaIR: true });
  });
  it("accepts Hardhat build-info", () => {
    const r = normalizeInput({ _format: "hh-sol-build-info-1", solcLongVersion: "0.8.24+commit.e11b9ed9", input: { language: "Solidity", sources, settings: {} } });
    expect(r.format).toBe("hardhat-build-info");
    expect(r.compiler).toBe("0.8.24+commit.e11b9ed9");
  });
  it("accepts Foundry build-info", () => {
    expect(normalizeInput({ id: "x", input: { language: "Solidity", sources, settings: {} } }).format).toBe("foundry-build-info");
  });
  it("refuses URL sources, other languages, empty input and oversized input", () => {
    expect(() => normalizeInput({ sources: { "a.sol": { urls: ["http://x"] } } })).toThrow(InputError);
    expect(() => normalizeInput({ language: "Vyper", sources })).toThrow(InputError);
    expect(() => normalizeInput({ sources: {} })).toThrow(InputError);
    expect(() => normalizeInput({ sources: { "a.sol": { content: "x".repeat(9 * 1024 * 1024) } } })).toThrow(/exceeds/);
  });
  it("canonical JSON sorts keys and keeps text exactly", () => {
    expect(canonicalJson({ b: 1, a: { d: "x\r\n", c: [2, 1] } })).toBe('{"a":{"c":[2,1],"d":"x\\r\\n"},"b":1}');
  });
  it("parses compiler versions and refuses old ones", () => {
    expect(parseCompilerVersion("v0.8.24+commit.e11b9ed9")).toBe("0.8.24");
    expect(parseCompilerVersion("0.8.28")).toBe("0.8.28");
    expect(() => parseCompilerVersion("0.7.6")).toThrow(InputError);
    expect(() => parseCompilerVersion("../../evil")).toThrow(InputError);
  });
  it("refuses unsafe source paths", () => {
    expect(safeUnitPath("../evil.sol")).toBeNull();
    expect(safeUnitPath("a/../../evil.sol")).toBeNull();
    expect(safeUnitPath("C:/evil.sol")).toBeNull();
    expect(safeUnitPath("/abs/evil.sol")).toBeNull();
    expect(safeUnitPath("a/b.txt")).toBeNull();
    expect(safeUnitPath("@oz/contracts/A.sol")).not.toBeNull();
  });
});
