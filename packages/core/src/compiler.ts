// Loads official solc builds, checks their keccak256, and compiles in an isolated process.
// Native builds are preferred: the WebAssembly build can crash on large viaIR inputs.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256 } from "viem";
import type { ImmutableReferences, LinkReferences } from "./compare.ts";
import { InputError, type StandardJsonInput } from "./input.ts";

const BINARIES_ROOT = "https://binaries.soliditylang.org";
const BINARIES = `${BINARIES_ROOT}/bin`;
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const WASM_ATTEMPTS = 6;

/** Oldest compiler accepted. Older releases use a different metadata layout. */
const MIN_MINOR = 8;

interface BuildList {
  releases: Record<string, string>;
  builds: { path: string; version: string; longVersion: string; keccak256?: string }[];
}

export interface CompiledContract {
  abi: unknown[];
  metadata: string;
  creation: { object: string; linkReferences: LinkReferences };
  runtime: { object: string; immutableReferences: ImmutableReferences; linkReferences: LinkReferences };
}

export interface CompileOutput {
  compiler: string;
  contracts: Record<string, Record<string, CompiledContract>>;
  errors: string[];
  warnings: number;
}

const OUTPUT_SELECTION = {
  "*": {
    "*": [
      "abi",
      "metadata",
      "evm.bytecode.object",
      "evm.bytecode.linkReferences",
      "evm.deployedBytecode.object",
      "evm.deployedBytecode.immutableReferences",
      "evm.deployedBytecode.linkReferences",
    ],
  },
};

export function solcCacheDir(): string {
  return process.env.ASSAY_SOLC_CACHE ?? path.join(os.homedir(), ".cache", "assay", "solc");
}

const lists = new Map<string, BuildList>();

async function buildList(cache: string, platform = "bin"): Promise<BuildList> {
  const cached = lists.get(platform);
  if (cached) return cached;
  const listPath = path.join(cache, platform === "bin" ? "list.json" : `list-${platform}.json`);
  if (!fs.existsSync(listPath)) {
    const res = await fetch(`${BINARIES_ROOT}/${platform}/list.json`);
    if (!res.ok) throw new Error(`could not fetch the ${platform} compiler list: HTTP ${res.status}`);
    fs.writeFileSync(listPath, Buffer.from(await res.arrayBuffer()));
  }
  const list = JSON.parse(fs.readFileSync(listPath, "utf8")) as BuildList;
  lists.set(platform, list);
  return list;
}

/** Accepts `0.8.24`, `v0.8.24+commit.e11b9ed9` or `0.8.24+commit.e11b9ed9`. */
export function parseCompilerVersion(version: string): string {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:\+commit\.[0-9a-f]{8})?(?:\.[A-Za-z0-9.-]+)?$/.exec(version.trim());
  if (!m) throw new InputError(`invalid compiler version: ${version}`);
  if (m[1] !== "0" || Number(m[2]) < MIN_MINOR) throw new InputError(`compiler ${version} is not supported (0.8.0 or later)`);
  return `${m[1]}.${m[2]}.${m[3]}`;
}

export const COMPILE_TIMEOUT_MS = Number(process.env.ASSAY_COMPILE_TIMEOUT_MS ?? 180_000);
const COMPILE_MEMORY_MB = Number(process.env.ASSAY_COMPILE_MEMORY_MB ?? 2048);

// One compilation at a time: a compile is CPU and memory heavy.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

export class CompileLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompileLimitError";
  }
}

export class CompilerCrash extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompilerCrash";
  }
}

/** Compiler processes get no inherited environment, so they can never see operator secrets. */
function minimalEnv(): NodeJS.ProcessEnv {
  return process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {};
}

function runProcess(command: string, args: string[], input: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: minimalEnv(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new CompileLimitError(`compilation exceeded ${COMPILE_TIMEOUT_MS} ms`)));
    }, COMPILE_TIMEOUT_MS);
    child.stdout.on("data", (d: Buffer) => {
      size += d.length;
      if (size > MAX_OUTPUT_BYTES) {
        child.kill("SIGKILL");
        finish(() => reject(new CompileLimitError("compiler output is too large")));
        return;
      }
      chunks.push(d);
    });
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.once("error", (err) => finish(() => reject(err)));
    child.once("close", (code, signal) => {
      finish(() => {
        if (code === 0) resolve(Buffer.concat(chunks).toString("utf8"));
        else reject(new CompilerCrash(`compiler exited with ${signal ?? code}`));
      });
    });
    child.stdin.end(input);
  });
}

/** Runs in an empty directory, so a source cannot import a file from the host's disk. */
async function inEmptyDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assay-solc-"));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const noCallbackSupport = new Map<string, boolean>();

async function supportsNoImportCallback(binary: string, cwd: string): Promise<boolean> {
  const known = noCallbackSupport.get(binary);
  if (known !== undefined) return known;
  const help = await runProcess(binary, ["--help"], "", cwd).catch(() => "");
  const yes = help.includes("--no-import-callback");
  noCallbackSupport.set(binary, yes);
  return yes;
}

function runNative(binary: string, input: string): Promise<string> {
  return inEmptyDir(async (dir) => {
    const args = ["--standard-json", "--base-path", dir];
    if (await supportsNoImportCallback(binary, dir)) args.push("--no-import-callback");
    return runProcess(binary, args, input, dir);
  });
}

/** A crash of the WebAssembly build is retried in a new process. Output is still byte-compared. */
async function runWasm(compilerPath: string, input: string): Promise<string> {
  const worker = fileURLToPath(new URL("./compile-worker.cjs", import.meta.url));
  const args = [`--max-old-space-size=${COMPILE_MEMORY_MB}`, worker, compilerPath];
  let last: unknown;
  for (let attempt = 0; attempt < WASM_ATTEMPTS; attempt++) {
    try {
      const out = await inEmptyDir((dir) => runProcess(process.execPath, args, input, dir));
      const parsed = JSON.parse(out) as { contracts?: Record<string, Record<string, { evm?: { bytecode?: unknown; deployedBytecode?: unknown } }>> };
      const complete = Object.values(parsed.contracts ?? {}).every((file) => Object.values(file).every((c) => c.evm?.bytecode && c.evm.deployedBytecode));
      if (!complete) throw new CompilerCrash("the compiler returned incomplete output");
      return out;
    } catch (e) {
      if (e instanceof CompileLimitError) throw e;
      last = e;
    }
  }
  throw new CompilerCrash(`the WebAssembly compiler failed ${WASM_ATTEMPTS} times: ${last instanceof Error ? last.message : "unknown"}`);
}

/** Platform folder of the official native builds, or null when there is none. */
export function nativePlatform(platform: string = process.platform, arch: string = process.arch): string | null {
  if (platform === "win32" && arch === "x64") return "windows-amd64";
  if (platform === "linux" && arch === "x64") return "linux-amd64";
  if (platform === "darwin") return "macosx-amd64";
  return null;
}

const verifiedFiles = new Map<string, string>();

/** Downloads a build once and checks its published keccak256 before it is ever executed. */
async function fetchChecked(url: string, target: string, expected: string): Promise<void> {
  const stamp = () => {
    const st = fs.statSync(target);
    return `${expected}:${st.size}:${st.mtimeMs}`;
  };
  if (fs.existsSync(target)) {
    if (verifiedFiles.get(target) === stamp()) return;
    if (keccak256(fs.readFileSync(target)) === expected) {
      verifiedFiles.set(target, stamp());
      return;
    }
    fs.rmSync(target);
    throw new Error(`cached compiler ${path.basename(target)} failed its checksum and was removed; retry`);
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not fetch ${path.basename(target)}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (keccak256(buf) !== expected) throw new Error(`checksum mismatch for ${path.basename(target)}`);
  const partial = `${target}.${process.pid}.partial`;
  fs.writeFileSync(partial, buf, { mode: 0o755 });
  try {
    fs.renameSync(partial, target);
  } catch (e) {
    // Another process finished the same download first; its file is checked on next use.
    fs.rmSync(partial, { force: true });
    if (!fs.existsSync(target)) throw e;
    if (keccak256(fs.readFileSync(target)) !== expected) throw new Error(`checksum mismatch for ${path.basename(target)}`);
  }
  verifiedFiles.set(target, stamp());
}

interface LoadedCompiler {
  kind: "native" | "wasm";
  path: string;
  longVersion: string;
}

async function loadNative(short: string, cache: string): Promise<LoadedCompiler | null> {
  const platform = nativePlatform();
  if (!platform || process.env.ASSAY_SOLC_BACKEND === "wasm") return null;
  try {
    const list = await buildList(cache, platform);
    const file = list.releases[short];
    const build = list.builds.find((b) => b.path === file);
    if (!file || !build?.keccak256) return null;
    const dir = path.join(cache, platform);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, path.basename(file));
    await fetchChecked(`${BINARIES_ROOT}/${platform}/${file}`, target, build.keccak256);
    return { kind: "native", path: target, longVersion: build.longVersion };
  } catch (e) {
    // A failed checksum is a security event, never a reason to fall back quietly.
    if (e instanceof Error && e.message.includes("checksum")) throw e;
    return null;
  }
}

async function loadSolc(version: string): Promise<LoadedCompiler> {
  const short = parseCompilerVersion(version);
  const cache = solcCacheDir();
  fs.mkdirSync(cache, { recursive: true });
  const native = await loadNative(short, cache);
  if (native) return native;
  const list = await buildList(cache);
  const file = list.releases[short];
  if (!file) throw new InputError(`unknown solc release ${short}`);
  const build = list.builds.find((b) => b.path === file);
  if (!build?.keccak256) throw new Error(`no checksum published for ${file}`);
  const target = path.join(cache, file.replace(/\.js$/, ".cjs"));
  await fetchChecked(`${BINARIES}/${file}`, target, build.keccak256);
  return { kind: "wasm", path: target, longVersion: build.longVersion };
}

export async function compile(input: StandardJsonInput, version: string): Promise<CompileOutput> {
  const solc = await loadSolc(version);
  const request = JSON.stringify({ ...input, settings: { ...input.settings, outputSelection: OUTPUT_SELECTION } });
  const output = await enqueue(() => (solc.kind === "native" ? runNative(solc.path, request) : runWasm(solc.path, request)));
  const raw = JSON.parse(output) as {
    errors?: { severity: string; formattedMessage?: string; message: string }[];
    contracts?: Record<string, Record<string, { abi: unknown[]; metadata: string; evm?: { bytecode?: CompiledContract["creation"]; deployedBytecode?: CompiledContract["runtime"] } }>>;
  };
  const diagnostics = raw.errors ?? [];
  const errors = diagnostics.filter((e) => e.severity === "error").map((e) => (e.formattedMessage ?? e.message).slice(0, 2_000));
  const contracts: CompileOutput["contracts"] = {};
  for (const [file, byName] of Object.entries(raw.contracts ?? {})) {
    contracts[file] = {};
    for (const [name, c] of Object.entries(byName)) {
      // solc can omit bytecode for some entries; they are treated like abstract contracts, never as a crash.
      const creation = c.evm?.bytecode;
      const deployed = c.evm?.deployedBytecode;
      contracts[file]![name] = {
        abi: c.abi ?? [],
        metadata: c.metadata ?? "",
        creation: { object: creation?.object ?? "", linkReferences: creation?.linkReferences ?? {} },
        runtime: {
          object: deployed?.object ?? "",
          immutableReferences: deployed?.immutableReferences ?? {},
          linkReferences: deployed?.linkReferences ?? {},
        },
      };
    }
  }
  return { compiler: solc.longVersion, contracts, errors, warnings: diagnostics.length - errors.length };
}
