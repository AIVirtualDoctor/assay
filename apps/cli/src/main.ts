#!/usr/bin/env -S npx tsx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { TESTNET, createChainReader } from "@assay/core";
import { CliError, USAGE, check, publish, revoke, setVerifier, sign, status, verify, type Deps, type Flags } from "./commands.ts";

const options = {
  address: { type: "string" },
  input: { type: "string" },
  file: { type: "string" },
  contract: { type: "string" },
  compiler: { type: "string" },
  "deploy-tx": { type: "string" },
  "search-evm": { type: "boolean" },
  api: { type: "string" },
  out: { type: "string" },
  result: { type: "string" },
  target: { type: "string" },
  "source-hash": { type: "string" },
  match: { type: "string" },
  registry: { type: "string" },
  "deadline-hours": { type: "string" },
  "secret-key-file": { type: "string" },
  publisher: { type: "string" },
  signed: { type: "string" },
  bundle: { type: "string" },
  "require-attestation": { type: "boolean" },
  who: { type: "string" },
  allowed: { type: "string" },
  help: { type: "boolean" },
} as const;

const commands = { verify, sign, publish, status, check, revoke, "set-verifier": setVerifier };

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const name = positionals[0];
  if (values.help || !name) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  const run = commands[name as keyof typeof commands];
  if (!run) {
    console.error(`unknown command "${name}"\n\n${USAGE}`);
    return 2;
  }
  try {
    process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
  } catch {
    // No .env: use the environment as it is.
  }
  if (!process.env.ASSAY_REGISTRY_ADDRESS?.trim()) {
    // A fresh clone has no .env: use the registry recorded in deployments.testnet.json.
    try {
      const d = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../../deployments.testnet.json", import.meta.url)), "utf8")) as { AssayRegistry?: { address?: string } };
      if (d.AssayRegistry?.address) process.env.ASSAY_REGISTRY_ADDRESS = d.AssayRegistry.address;
    } catch {
      // No deployment record: commands that need the registry say so.
    }
  }
  // pnpm runs this from the package folder; paths are relative to where the user typed them.
  const base = process.env.INIT_CWD ?? process.cwd();
  const flags: Flags = { ...values };
  for (const name of ["input", "out", "result", "signed", "secret-key-file", "bundle"]) {
    const v = flags[name];
    if (typeof v === "string") flags[name] = path.resolve(base, v);
  }
  const deps: Deps = {
    chain: createChainReader(process.env.QORE_EVM_RPC_URL ?? TESTNET.evmRpc),
    env: process.env,
    log: (line) => console.log(line),
    fetch,
  };
  return run(flags, deps);
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = err instanceof CliError ? err.exitCode : 1;
  });
