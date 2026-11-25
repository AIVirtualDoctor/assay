import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compile, nativePlatform } from "../src/index.ts";

const importing = (target: string) => ({
  language: "Solidity" as const,
  sources: { "A.sol": { content: `// SPDX-License-Identifier: MIT\npragma solidity ^0.8.24;\nimport "${target}";\ncontract A {}\n` } },
  settings: {},
});

describe("compiler isolation", () => {
  for (const version of ["0.8.28", "0.8.24"]) {
    it(`solc ${version} cannot import a file from the host's disk`, async () => {
      const probe = path.join(os.tmpdir(), `assay-import-probe-${process.pid}.sol`);
      fs.writeFileSync(probe, "// SPDX-License-Identifier: MIT\npragma solidity ^0.8.24;\ncontract Leaked {}\n");
      try {
        for (const target of [probe.replace(/\\/g, "/"), "../../../../package.json", "package.json"]) {
          const out = await compile(importing(target), version);
          expect(out.errors.length).toBeGreaterThan(0);
          expect(out.contracts["A.sol"]).toBeUndefined();
        }
      } finally {
        fs.rmSync(probe, { force: true });
      }
    });
  }

  it("maps platforms to official native builds", () => {
    expect(nativePlatform("win32", "x64")).toBe("windows-amd64");
    expect(nativePlatform("linux", "x64")).toBe("linux-amd64");
    expect(nativePlatform("linux", "arm64")).toBeNull();
  });
});
