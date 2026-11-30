import fs from "node:fs";
import { serve } from "@hono/node-server";
import { TESTNET, createChainReader } from "@assay/core";
import { createApp } from "./app.ts";
import { dataDir, dbUrl, loadRootEnv, registryAddress } from "./env.ts";
import { Store } from "./store.ts";

// Like the CLI: the repository's .env fills unset variables; a fresh clone without one uses deployments.testnet.json.
loadRootEnv();
const port = Number(process.env.ASSAY_API_PORT || 8791);
const host = process.env.ASSAY_API_HOST || "127.0.0.1";
fs.mkdirSync(dataDir(), { recursive: true });
const registry = registryAddress();

const store = await Store.open(dbUrl(), process.env.ASSAY_DB_TOKEN);
const app = createApp({
  store,
  chain: createChainReader(process.env.QORE_EVM_RPC_URL || TESTNET.evmRpc),
  registry,
  corsOrigin: process.env.ASSAY_CORS_ORIGIN,
  clientIpHeader: process.env.ASSAY_CLIENT_IP_HEADER,
});

serve({ fetch: app.fetch, port, hostname: host }, () => {
  console.log(`Assay API on http://${host}:${port} (registry: ${registry ?? "not deployed yet"})`);
});
