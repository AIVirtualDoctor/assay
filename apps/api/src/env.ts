// Configuration shared by the API server and its scripts, resolved the same way as the CLI:
// the repository's .env (if any) fills unset variables, and the registry falls back to deployments.testnet.json.
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import type { Address } from "viem";
import { requireEvmAddress } from "@assay/core";

/** The repository root: apps/api/src -> ../../.. */
export const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

type Env = Record<string, string | undefined>;

/** Copies variables from `<root>/.env` into `env` without overriding values that are already set. Returns false when there is no .env. */
export function loadRootEnv(env: Env = process.env, root = REPO_ROOT): boolean {
  let text: string;
  try {
    text = fs.readFileSync(path.join(root, ".env"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
  for (const [key, value] of Object.entries(parseEnv(text))) {
    if (env[key] === undefined) env[key] = value;
  }
  return true;
}

/**
 * The AssayRegistry address: ASSAY_REGISTRY_ADDRESS, else the one recorded in `<root>/deployments.testnet.json`,
 * else null (no deployment record). An invalid address or an unreadable record throws instead of being ignored.
 */
export function registryAddress(env: Env = process.env, root = REPO_ROOT): Address | null {
  const raw = env.ASSAY_REGISTRY_ADDRESS?.trim();
  if (raw) return requireEvmAddress(raw);
  let text: string;
  try {
    text = fs.readFileSync(path.join(root, "deployments.testnet.json"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  const recorded = (JSON.parse(text) as { AssayRegistry?: { address?: string } }).AssayRegistry?.address;
  return recorded ? requireEvmAddress(recorded) : null;
}

/** The data folder: ASSAY_DATA_DIR (an empty value counts as unset), default ./data, resolved against `cwd`. */
export function dataDir(env: Env = process.env, cwd = process.cwd()): string {
  return path.resolve(cwd, env.ASSAY_DATA_DIR || "./data");
}

/** The store URL: ASSAY_DB_URL (an empty value counts as unset), else the SQLite file in the data folder. */
export function dbUrl(env: Env = process.env, cwd = process.cwd()): string {
  return env.ASSAY_DB_URL || `file:${path.join(dataDir(env, cwd), "assay.sqlite").split(path.sep).join("/")}`;
}
