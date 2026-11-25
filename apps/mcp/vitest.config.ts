import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 180_000,
    hookTimeout: 180_000,
    pool: "forks",
    env: { ASSAY_SOLC_CACHE: process.env.ASSAY_SOLC_CACHE ?? path.resolve(import.meta.dirname, "../../.solc-cache") },
  },
});
