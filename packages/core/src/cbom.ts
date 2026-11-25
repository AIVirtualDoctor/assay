// Cryptographic inventory (CycloneDX CBOM) of a verified source, produced by QoreScan.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { StandardJsonInput } from "./input.ts";

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

export interface CbomSummaryEntry {
  name: string;
  classification: string | null;
  occurrences: number;
}

export interface Cbom {
  bomFormat: string;
  specVersion: string;
  components?: {
    name: string;
    properties?: { name: string; value: string }[];
    evidence?: { occurrences?: unknown[] };
  }[];
  [key: string]: unknown;
}

/** Maps a source unit to a safe relative path, or null when it cannot be one. */
export function safeUnitPath(unit: string): string | null {
  const parts = unit.replace(/\\/g, "/").split("/");
  if (parts.some((p) => p === "" || p === "." || p === ".." || p.includes(":") || p.includes("\0"))) return null;
  if (!parts[parts.length - 1]!.endsWith(".sol")) return null;
  return parts.join(path.sep);
}

export type CbomRunner = (binary: string, args: string[]) => Promise<void>;

const defaultRunner: CbomRunner = async (binary, args) => {
  await exec(binary, args, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
};

export async function resolveQorescan(): Promise<string> {
  const kit = require("@qorechain/qorescan") as { ensureBinary(): Promise<string> };
  return kit.ensureBinary();
}

/** Writes the sources to a private temp directory and scans them with QoreScan. */
export async function generateCbom(input: StandardJsonInput, opts: { binary?: string; run?: CbomRunner } = {}): Promise<Cbom> {
  const binary = opts.binary ?? (await resolveQorescan());
  const run = opts.run ?? defaultRunner;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assay-cbom-"));
  try {
    const srcDir = path.join(dir, "src");
    let written = 0;
    for (const [unit, { content }] of Object.entries(input.sources)) {
      const rel = safeUnitPath(unit);
      if (!rel) continue;
      // QoreScan skips dependency folders by default; a flat prefix keeps them in scope.
      const target = path.join(srcDir, rel.split(path.sep).map((p) => (p === "node_modules" || p === "lib" ? `_${p}` : p)).join(path.sep));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
      written++;
    }
    if (written === 0) throw new Error("no scannable Solidity sources");
    const out = path.join(dir, "cbom.json");
    await run(binary, ["solidity", srcDir, "--out", out]);
    const cbom = JSON.parse(fs.readFileSync(out, "utf8")) as Cbom;
    return JSON.parse(JSON.stringify(cbom).split(srcDir.replace(/\\/g, "\\\\")).join("src")) as Cbom;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function summarizeCbom(cbom: Cbom): CbomSummaryEntry[] {
  return (cbom.components ?? []).map((c) => ({
    name: c.name,
    classification: c.properties?.find((p) => p.name === "qorescan:classification")?.value ?? null,
    occurrences: c.evidence?.occurrences?.length ?? 0,
  }));
}
