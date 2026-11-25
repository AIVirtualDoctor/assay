import { beforeAll, describe, expect, it } from "vitest";
import { encodeAbiParameters } from "viem";
import { compile, InputError, strip0x, VerifyError, verifyContract, type CompileOutput } from "../src/index.ts";
import { ADDR, fakeChain, LIB, standardInput, VAULT_SOURCE } from "./helpers.ts";

const VERSION = "0.8.28";
const FILE = "src/Vault.sol";
const OWNER = "0x00000000000000000000000000000000000000aa";
const HASH = "0x" + "ab".repeat(32);

function deployedPlain(out: CompileOutput): string {
  return "0x" + out.contracts[FILE]!.Plain!.runtime.object;
}

/** What the chain would hold for Vault: immutables filled, library linked. */
function deployedVault(out: CompileOutput): string {
  const r = out.contracts[FILE]!.Vault!.runtime;
  const bytes = Buffer.from(r.object.replace(/__\$[0-9a-f]{34}\$__/g, strip0x(LIB)), "hex");
  const ownerWord = Buffer.from(OWNER.slice(2).padStart(64, "0"), "hex");
  const capWord = Buffer.from((1000).toString(16).padStart(64, "0"), "hex");
  const ids = Object.keys(r.immutableReferences).sort((a, b) => Number(a) - Number(b));
  ids.forEach((id, i) => {
    for (const { start } of r.immutableReferences[id]!) (i === 0 ? ownerWord : capWord).copy(bytes, start);
  });
  return "0x" + bytes.toString("hex");
}

describe("engine with a real compiler", () => {
  let out: CompileOutput;
  beforeAll(async () => {
    out = await compile(standardInput(), VERSION);
    expect(out.errors).toEqual([]);
  });

  it("exact match, including metadata", async () => {
    const r = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Plain", compiler: VERSION }, fakeChain({ code: { [ADDR]: deployedPlain(out) } }));
    expect(r.status).toBe("exact_match");
    expect(r.compiler).toContain("0.8.28");
    expect(r.sourceHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("masks immutables and a linked library, and reads their values", async () => {
    const r = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Vault", compiler: VERSION }, fakeChain({ code: { [ADDR]: deployedVault(out) } }));
    expect(r.status).toBe("exact_match");
    expect(r.comparison.immutableSlots).toBeGreaterThan(1);
    expect(Object.values(r.comparison.libraries)).toContain(LIB);
    expect(Object.values(r.comparison.immutables)).toContain("0x" + OWNER.slice(2).padStart(64, "0"));
  });

  it("CRLF line endings: code matches, metadata hash does not", async () => {
    const crlf = standardInput(VAULT_SOURCE.replace(/\n/g, "\r\n"));
    const r = await verifyContract({ address: ADDR, input: crlf, file: FILE, contract: "Plain", compiler: VERSION }, fakeChain({ code: { [ADDR]: deployedPlain(out) } }));
    expect(r.status).toBe("match");
    expect(r.comparison.metadata.identical).toBe(false);
  });

  it("a changed line is a mismatch", async () => {
    const edited = standardInput(VAULT_SOURCE.replace("value = v;", "value = v + 1;"));
    const r = await verifyContract({ address: ADDR, input: edited, file: FILE, contract: "Plain", compiler: VERSION }, fakeChain({ code: { [ADDR]: deployedPlain(out) } }));
    expect(r.status).toBe("mismatch");
    expect(r.comparison.firstDiffByte).toBeGreaterThanOrEqual(0);
  });

  it("a constructor-only change is not exact, and the creation check catches it", async () => {
    const edited = standardInput(VAULT_SOURCE.replace("uint256 public value = 7;", "uint256 public value = 8;"));
    const chain = fakeChain({
      code: { [ADDR]: deployedPlain(out) },
      txs: { [HASH]: { from: OWNER, to: null, input: "0x" + out.contracts[FILE]!.Plain!.creation.object, blockNumber: "0x1" } },
      receipts: { [HASH]: { status: "0x1", contractAddress: ADDR } },
    });
    const r = await verifyContract({ address: ADDR, input: edited, file: FILE, contract: "Plain", compiler: VERSION, deployTx: HASH }, chain);
    expect(r.status).toBe("match");
    expect(r.creation?.status).toBe("mismatch");
  });

  it("wrong evmVersion mismatches; the fallback search finds the right one", async () => {
    const shanghaiOut = await compile(standardInput(VAULT_SOURCE, { evmVersion: "shanghai" }), VERSION);
    const code = "0x" + shanghaiOut.contracts[FILE]!.Plain!.runtime.object;
    const wrong = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Plain", compiler: VERSION }, fakeChain({ code: { [ADDR]: code } }));
    expect(wrong.status).not.toBe("exact_match");
    const found = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Plain", compiler: VERSION, searchEvmVersions: true }, fakeChain({ code: { [ADDR]: code } }));
    expect(found.status).toBe("exact_match");
    expect(found.evmVersion).toBe("shanghai");
  });

  it("the source hash changes with source, settings and target", async () => {
    const chain = fakeChain({ code: { [ADDR]: deployedPlain(out) } });
    const a = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Plain", compiler: VERSION }, chain);
    const b = await verifyContract({ address: ADDR, input: standardInput(VAULT_SOURCE + "\n"), file: FILE, contract: "Plain", compiler: VERSION }, chain);
    const c = await verifyContract({ address: ADDR, input: standardInput(VAULT_SOURCE, { optimizer: { enabled: true, runs: 201 } }), file: FILE, contract: "Plain", compiler: VERSION }, chain);
    const d = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Vault", compiler: VERSION }, chain);
    expect(new Set([a.sourceHash, b.sourceHash, c.sourceHash, d.sourceHash]).size).toBe(4);
  });

  it("creation: decodes constructor arguments", async () => {
    const creation = out.contracts[FILE]!.Vault!.creation.object.replace(/__\$[0-9a-f]{34}\$__/g, strip0x(LIB));
    const args = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "string" }], [OWNER, 1000n, "main"]);
    const chain = fakeChain({
      code: { [ADDR]: deployedVault(out) },
      txs: { [HASH]: { from: OWNER, to: null, input: "0x" + creation + args.slice(2), blockNumber: "0x1" } },
      receipts: { [HASH]: { status: "0x1", contractAddress: ADDR } },
    });
    const r = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Vault", compiler: VERSION, deployTx: HASH }, chain);
    expect(r.creation?.status).toBe("exact_match");
    expect(r.creation?.decodedArgs?.[1]).toBe("1000");
    expect(r.creation?.decodedArgs?.[2]).toBe("main");
  });

  it("creation: a transaction that created another address is refused", async () => {
    const chain = fakeChain({
      code: { [ADDR]: deployedPlain(out) },
      txs: { [HASH]: { from: OWNER, to: null, input: "0x" + out.contracts[FILE]!.Plain!.creation.object, blockNumber: "0x1" } },
      receipts: { [HASH]: { status: "0x1", contractAddress: LIB } },
    });
    const r = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Plain", compiler: VERSION, deployTx: HASH }, chain);
    expect(r.creation?.status).toBe("not_direct_creation");
  });

  it("creation: a pruned transaction leaves the runtime result standing", async () => {
    const r = await verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Plain", compiler: VERSION, deployTx: HASH }, fakeChain({ code: { [ADDR]: deployedPlain(out) } }));
    expect(r.status).toBe("exact_match");
    expect(r.creation?.status).toBe("not_found");
  });

  it("errors: no code, unknown unit, unknown contract, abstract target, bad source", async () => {
    const chain = fakeChain({ code: { [ADDR]: deployedPlain(out) } });
    await expect(verifyContract({ address: LIB, input: standardInput(), file: FILE, contract: "Plain", compiler: VERSION }, chain)).rejects.toThrow(VerifyError);
    await expect(verifyContract({ address: ADDR, input: standardInput(), file: "nope.sol", contract: "Plain", compiler: VERSION }, chain)).rejects.toThrow(InputError);
    await expect(verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Nope", compiler: VERSION }, chain)).rejects.toThrow(InputError);
    await expect(verifyContract({ address: ADDR, input: standardInput("pragma solidity ^0.8.0; interface I { function f() external; }"), file: FILE, contract: "I", compiler: VERSION }, chain)).rejects.toThrow(/no runtime bytecode/);
    await expect(verifyContract({ address: ADDR, input: standardInput("this is not solidity"), file: FILE, contract: "Plain", compiler: VERSION }, chain)).rejects.toThrow(/compilation failed/);
    await expect(verifyContract({ address: ADDR, input: standardInput(), file: FILE, contract: "Plain" }, chain)).rejects.toThrow(/compiler version/);
  });

  it("an import is not resolved from disk or network", async () => {
    const input = standardInput('pragma solidity ^0.8.0; import "./secret.sol"; contract Plain {}');
    const chain = fakeChain({ code: { [ADDR]: deployedPlain(out) } });
    await expect(verifyContract({ address: ADDR, input, file: FILE, contract: "Plain", compiler: VERSION }, chain)).rejects.toThrow(/compilation failed/);
  });
});
