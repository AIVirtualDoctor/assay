// The verification flow: compile a bundle and compare it with what is on chain.
import { decodeAbiParameters, keccak256, type AbiParameter } from "viem";
import { compareRuntime, splitMetadata, strip0x, zeroPlaceholders, maskRanges, type MatchStatus, type RuntimeComparison } from "./compare.ts";
import { compile, type CompiledContract, type CompileOutput } from "./compiler.ts";
import type { ChainReader } from "./chain.ts";
import { bundleHash, InputError, normalizeInput, type StandardJsonInput } from "./input.ts";

export const EVM_VERSION_FALLBACKS = ["paris", "shanghai", "cancun", "prague"] as const;

export interface VerifyRequest {
  address: string;
  /** Standard JSON, Hardhat build-info or Foundry build-info. */
  input: unknown;
  /** Source unit, e.g. contracts/Token.sol. */
  file: string;
  contract: string;
  /** Required unless the input format records it. */
  compiler?: string;
  deployTx?: string;
  /** Also try common evmVersions when the given settings do not match. */
  searchEvmVersions?: boolean;
}

export interface CreationResult {
  status: "exact_match" | "match" | "mismatch" | "not_found" | "not_direct_creation";
  constructorArgs?: string;
  decodedArgs?: unknown[];
  note?: string;
}

export interface VerifyResult {
  status: MatchStatus;
  address: string;
  runtimeCodeHash: `0x${string}`;
  sourceHash: `0x${string}`;
  compiler: string;
  file: string;
  contract: string;
  evmVersion: string | null;
  format: string;
  abi: unknown[];
  input: StandardJsonInput;
  comparison: RuntimeComparison;
  creation?: CreationResult;
  attempts: { evmVersion: string | null; status: MatchStatus | "compile_error" }[];
}

export class VerifyError extends Error {
  constructor(message: string, readonly detail?: string[]) {
    super(message);
    this.name = "VerifyError";
  }
}

const RANK: Record<MatchStatus, number> = { exact_match: 3, match: 2, mismatch: 1 };

export type Compiler = (input: StandardJsonInput, version: string) => Promise<CompileOutput>;

export async function verifyContract(req: VerifyRequest, chain: ChainReader, compiler: Compiler = compile): Promise<VerifyResult> {
  const { input: base, compiler: recorded, format } = normalizeInput(req.input);
  const version = req.compiler ?? recorded;
  if (!version) throw new InputError("compiler version is required for this input format");
  if (!base.sources[req.file]) throw new InputError(`source unit ${req.file} is not in the input`);

  const onchain = strip0x(await chain.getCode(req.address));
  if (!onchain) throw new VerifyError(`no contract code at ${req.address}`);

  const given = typeof base.settings.evmVersion === "string" ? base.settings.evmVersion : null;
  const candidates: (string | null)[] = [given];
  if (req.searchEvmVersions) for (const v of EVM_VERSION_FALLBACKS) if (v !== given) candidates.push(v);

  const attempts: VerifyResult["attempts"] = [];
  let best: { rank: number; input: StandardJsonInput; evmVersion: string | null; c: CompiledContract; longVersion: string; cmp: RuntimeComparison } | undefined;
  let firstErrors: string[] | undefined;

  for (const evmVersion of candidates) {
    const settings = { ...base.settings };
    if (evmVersion) settings.evmVersion = evmVersion;
    const input: StandardJsonInput = { ...base, settings };
    const out = await compiler(input, version);
    if (out.errors.length > 0) {
      firstErrors ??= out.errors;
      attempts.push({ evmVersion, status: "compile_error" });
      continue;
    }
    const c = out.contracts[req.file]?.[req.contract];
    if (!c) throw new InputError(`contract ${req.contract} not found in ${req.file}`);
    if (!c.runtime.object) throw new InputError(`${req.contract} has no runtime bytecode (abstract or interface)`);
    const cmp = compareRuntime(onchain, c.runtime.object, { immutableReferences: c.runtime.immutableReferences, linkReferences: c.runtime.linkReferences });
    attempts.push({ evmVersion, status: cmp.status });
    const rank = RANK[cmp.status];
    if (!best || rank > best.rank) best = { rank, input, evmVersion, c, longVersion: out.compiler, cmp };
    if (rank === 3) break;
  }

  if (!best) throw new VerifyError("compilation failed", firstErrors);

  const result: VerifyResult = {
    status: best.cmp.status,
    address: req.address,
    runtimeCodeHash: keccak256(`0x${onchain}`),
    sourceHash: bundleHash({ compiler: best.longVersion, file: req.file, contract: req.contract, input: best.input }),
    compiler: best.longVersion,
    file: req.file,
    contract: req.contract,
    evmVersion: best.evmVersion,
    format,
    abi: best.c.abi,
    input: best.input,
    comparison: best.cmp,
    attempts,
  };
  if (req.deployTx && best.cmp.status !== "mismatch") {
    result.creation = await checkCreation(req.address, req.deployTx, best.c, chain);
  }
  return result;
}

/** The compiled creation code must prefix the deploy input; the rest is constructor args. */
export async function checkCreation(address: string, hash: string, c: CompiledContract, chain: ChainReader): Promise<CreationResult> {
  const tx = await chain.getTransaction(hash);
  if (!tx) return { status: "not_found", note: "transaction not available from this node (it may be pruned)" };
  const receipt = await chain.getReceipt(hash);
  if (tx.to !== null || receipt?.contractAddress?.toLowerCase() !== address.toLowerCase()) {
    return { status: "not_direct_creation", note: "this transaction did not directly create the contract" };
  }
  const input = strip0x(tx.input);
  const creation = zeroPlaceholders(strip0x(c.creation.object));
  if (input.length < creation.length) return { status: "mismatch" };
  const linkRanges = Object.values(c.creation.linkReferences).flatMap((f) => Object.values(f).flat());
  const prefix = maskRanges(input.slice(0, creation.length), linkRanges);
  const expected = maskRanges(creation, linkRanges);
  const argsHex = input.slice(creation.length);
  let status: CreationResult["status"] = "mismatch";
  if (prefix === expected) status = "exact_match";
  else {
    const a = splitMetadata(prefix);
    const b = splitMetadata(expected);
    if (a.meta && a.code === b.code && a.meta.length === b.meta.length) status = "match";
  }
  if (status === "mismatch") return { status };
  const out: CreationResult = { status, constructorArgs: `0x${argsHex}` };
  const ctor = (c.abi as { type: string; inputs?: AbiParameter[] }[]).find((x) => x.type === "constructor");
  if (ctor?.inputs?.length) {
    try {
      out.decodedArgs = decodeAbiParameters(ctor.inputs, `0x${argsHex}`).map((v) => (typeof v === "bigint" ? v.toString() : v));
    } catch {
      out.note = "constructor arguments could not be decoded";
    }
  }
  return out;
}
