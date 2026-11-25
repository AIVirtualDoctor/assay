import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** `vite build --mode snapshot`: a static, read-only build that ships the exported snapshot data. */
function copySnapshot(): Plugin {
  const from = path.resolve(import.meta.dirname, "snapshot");
  return {
    name: "assay-snapshot",
    apply: "build",
    buildStart() {
      if (!fs.existsSync(path.join(from, "config.json"))) this.error("no snapshot data: run `pnpm --filter @assay/api snapshot` first");
    },
    writeBundle(options) {
      fs.cpSync(from, path.join(options.dir!, "snapshot"), { recursive: true });
    },
  };
}

export default defineConfig(({ mode }) => {
  const snapshot = mode === "snapshot";
  return {
    plugins: snapshot ? [react(), copySnapshot()] : [react()],
    base: "./",
    define: { "import.meta.env.VITE_ASSAY_SNAPSHOT": JSON.stringify(snapshot ? "1" : "") },
    build: { target: "es2022", chunkSizeWarningLimit: 1500, outDir: snapshot ? "dist-snapshot" : "dist" },
  };
});
