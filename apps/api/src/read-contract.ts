// "Read contract": view and pure functions of a verified ABI, called through the qore CLI.
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { decodeFunctionResult, encodeFunctionData, type Abi, type AbiFunction, type Hex } from "viem";

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

export type ContractCaller = (to: string, data: Hex) => Promise<{ result: Hex | null; reverted: boolean; revertReason: string | null }>;

export const qoreCliCaller: ContractCaller = async (to, data) => {
  const bin = path.join(path.dirname(require.resolve("@qorechain/qore-cli/package.json")), "dist", "bin.js");
  // No shell: arguments are passed as an array and were validated by the caller.
  const { stdout } = await exec(process.execPath, [bin, "read-contract", "--to", to, "--data", data, "--network", "testnet", "--json"], {
    timeout: 20_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  const out = JSON.parse(stdout) as { result?: Hex | null; reverted?: boolean; revert_reason?: string | null };
  return { result: out.result ?? null, reverted: Boolean(out.reverted), revertReason: out.revert_reason ?? null };
};

export class ReadInputError extends Error {}

const stringify = (v: unknown): unknown => {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(stringify);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stringify(x)]));
  return v;
};

export function readableFunctions(abi: readonly unknown[]): AbiFunction[] {
  return (abi as Abi).filter((x): x is AbiFunction => x.type === "function" && (x.stateMutability === "view" || x.stateMutability === "pure"));
}

const signature = (f: AbiFunction) => `${f.name}(${f.inputs.map((i) => i.type).join(",")})`;

/** Turns JSON arguments into ABI values. Integers arrive as strings so they keep full precision. */
function coerce(type: string, value: unknown): unknown {
  if (type.endsWith("]")) {
    if (!Array.isArray(value)) throw new ReadInputError(`expected an array for ${type}`);
    const inner = type.slice(0, type.lastIndexOf("["));
    return value.map((v) => coerce(inner, v));
  }
  if (/^u?int\d*$/.test(type)) {
    if (typeof value !== "string" && typeof value !== "number") throw new ReadInputError(`expected an integer for ${type}`);
    try {
      return BigInt(value);
    } catch {
      throw new ReadInputError(`invalid integer: ${String(value)}`);
    }
  }
  if (type === "bool") {
    if (value === true || value === "true") return true;
    if (value === false || value === "false") return false;
    throw new ReadInputError("expected true or false");
  }
  return value;
}

export async function readContract(call: ContractCaller, address: string, abi: readonly unknown[], fn: string, args: unknown[]) {
  const f = readableFunctions(abi).find((x) => signature(x) === fn);
  if (!f) throw new ReadInputError(`${fn} is not a read function of this contract`);
  if (f.inputs.some((i) => i.type.startsWith("tuple"))) throw new ReadInputError("struct arguments are not supported here");
  if (args.length !== f.inputs.length) throw new ReadInputError(`${fn} takes ${f.inputs.length} argument(s)`);
  let data: Hex;
  try {
    data = encodeFunctionData({ abi: [f], functionName: f.name, args: f.inputs.map((input, i) => coerce(input.type, args[i])) });
  } catch (e) {
    if (e instanceof ReadInputError) throw e;
    throw new ReadInputError("arguments do not match the function's types");
  }
  const out = await call(address, data);
  if (out.reverted) return { reverted: true, reason: out.revertReason };
  if (!out.result || out.result === "0x") return { reverted: false, value: null, raw: out.result };
  return { reverted: false, value: stringify(decodeFunctionResult({ abi: [f], functionName: f.name, data: out.result })), raw: out.result };
}
