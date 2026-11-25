import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { TESTNET, createChainReader, requireEvmAddress } from "@assay/core";
import type { Address } from "viem";
import { createApp } from "./app.ts";
import { Store } from "./store.ts";

const port = Number(process.env.ASSAY_API_PORT ?? 8791);
const host = process.env.ASSAY_API_HOST ?? "127.0.0.1";
const dataDir = path.resolve(process.env.ASSAY_DATA_DIR ?? "./data");
fs.mkdirSync(dataDir, { recursive: true });
const dbUrl = process.env.ASSAY_DB_URL ?? `file:${path.join(dataDir, "assay.sqlite").replace(/\\/g, "/")}`;

const raw = process.env.ASSAY_REGISTRY_ADDRESS?.trim();
const registry: Address | null = raw ? requireEvmAddress(raw) : null;

const store = await Store.open(dbUrl, process.env.ASSAY_DB_TOKEN);
const app = createApp({
  store,
  chain: createChainReader(process.env.QORE_EVM_RPC_URL ?? TESTNET.evmRpc),
  registry,
  corsOrigin: process.env.ASSAY_CORS_ORIGIN,
  clientIpHeader: process.env.ASSAY_CLIENT_IP_HEADER,
});

serve({ fetch: app.fetch, port, hostname: host }, () => {
  console.log(`Assay API on http://${host}:${port} (registry: ${registry ?? "not deployed yet"})`);
});
