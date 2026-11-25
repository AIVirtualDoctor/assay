// Normalises the accepted compiler inputs and hashes them canonically.
import { keccak256, toBytes } from "viem";

export const MAX_INPUT_BYTES = 8 * 1024 * 1024;
export const MAX_SOURCE_FILES = 2_000;

export interface StandardJsonInput {
  language: "Solidity";
  sources: Record<string, { content: string }>;
  settings: Record<string, unknown>;
}

export interface NormalizedInput {
  input: StandardJsonInput;
  /** Long compiler version when the input format records one. */
  compiler?: string;
  format: "standard-json" | "hardhat-build-info" | "foundry-build-info";
}

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Accepts standard JSON, Hardhat build-info or Foundry build-info. */
export function normalizeInput(raw: unknown): NormalizedInput {
  if (!isObject(raw)) throw new InputError("compiler input must be a JSON object");
  if (isObject(raw.input) && isObject(raw.input.sources)) {
    const format = typeof raw._format === "string" && raw._format.includes("sol-build-info") ? "hardhat-build-info" : "foundry-build-info";
    const compiler = typeof raw.solcLongVersion === "string" ? raw.solcLongVersion : typeof raw.solcVersion === "string" ? raw.solcVersion : undefined;
    return { input: cleanInput(raw.input), compiler, format };
  }
  return { input: cleanInput(raw), format: "standard-json" };
}

function cleanInput(raw: Record<string, unknown>): StandardJsonInput {
  if (raw.language !== undefined && raw.language !== "Solidity") throw new InputError("only Solidity is supported");
  if (!isObject(raw.sources)) throw new InputError("input has no sources");
  const entries = Object.entries(raw.sources);
  if (entries.length === 0) throw new InputError("input has no sources");
  if (entries.length > MAX_SOURCE_FILES) throw new InputError(`too many source files (max ${MAX_SOURCE_FILES})`);
  const sources: StandardJsonInput["sources"] = {};
  for (const [name, source] of entries) {
    if (!isObject(source) || typeof source.content !== "string") {
      throw new InputError(`source ${name} must carry inline content; URLs are not fetched`);
    }
    sources[name] = { content: source.content };
  }
  const settings = isObject(raw.settings) ? { ...raw.settings } : {};
  delete settings.outputSelection;
  delete settings.modelChecker; // can run for an unbounded time and never changes bytecode
  const input: StandardJsonInput = { language: "Solidity", sources, settings };
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > MAX_INPUT_BYTES) {
    throw new InputError(`input exceeds ${MAX_INPUT_BYTES} bytes`);
  }
  return input;
}

/** JSON with recursively sorted object keys. Source text is kept byte for byte. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObject(value)) {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export interface BundleIdentity {
  compiler: string;
  file: string;
  contract: string;
  input: StandardJsonInput;
}

/** sourceHash: keccak256 of the canonical bundle (compiler, target, input). */
export function bundleHash(bundle: BundleIdentity): `0x${string}` {
  return keccak256(toBytes(canonicalJson({ compiler: bundle.compiler, contract: { file: bundle.file, name: bundle.contract }, input: bundle.input })));
}
