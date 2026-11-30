import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REPO_ROOT, dataDir, dbUrl, loadRootEnv, registryAddress } from "../src/env.ts";

const A = "0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5";
const B = "0x93A5d92AD47C6364eda623A6473A852BF6C63Ffc";
let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "assay-env-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("loadRootEnv", () => {
  it("returns false and changes nothing without a .env", () => {
    const env: Record<string, string | undefined> = {};
    expect(loadRootEnv(env, root)).toBe(false);
    expect(env).toEqual({});
  });

  it("fills unset variables and never overrides set ones", () => {
    fs.writeFileSync(path.join(root, ".env"), `ASSAY_REGISTRY_ADDRESS="${A}"\nASSAY_API_PORT="9000"\n# comment\n`);
    const env: Record<string, string | undefined> = { ASSAY_API_PORT: "8791" };
    expect(loadRootEnv(env, root)).toBe(true);
    expect(env.ASSAY_REGISTRY_ADDRESS).toBe(A);
    expect(env.ASSAY_API_PORT).toBe("8791");
  });

  it("keeps a variable set to an empty string in the environment", () => {
    fs.writeFileSync(path.join(root, ".env"), `ASSAY_CORS_ORIGIN="https://example.org"\n`);
    const env: Record<string, string | undefined> = { ASSAY_CORS_ORIGIN: "" };
    loadRootEnv(env, root);
    expect(env.ASSAY_CORS_ORIGIN).toBe("");
  });
});

describe("registryAddress", () => {
  const record = (address?: string) =>
    fs.writeFileSync(path.join(root, "deployments.testnet.json"), JSON.stringify({ AssayRegistry: address ? { address } : undefined }));

  it("uses ASSAY_REGISTRY_ADDRESS first", () => {
    record(B);
    expect(registryAddress({ ASSAY_REGISTRY_ADDRESS: ` ${A} ` }, root)).toBe(A);
  });

  it("falls back to deployments.testnet.json when the variable is unset or empty", () => {
    record(B);
    expect(registryAddress({}, root)).toBe(B);
    expect(registryAddress({ ASSAY_REGISTRY_ADDRESS: "" }, root)).toBe(B);
  });

  it("is null when there is no record and no variable", () => {
    expect(registryAddress({}, root)).toBeNull();
    record();
    expect(registryAddress({}, root)).toBeNull();
  });

  it("throws on an invalid address instead of ignoring it", () => {
    expect(() => registryAddress({ ASSAY_REGISTRY_ADDRESS: "0x1234" }, root)).toThrow(/invalid address/);
    record("not-an-address");
    expect(() => registryAddress({}, root)).toThrow(/invalid address/);
  });

  it("throws on an unreadable deployment record", () => {
    fs.writeFileSync(path.join(root, "deployments.testnet.json"), "{ broken");
    expect(() => registryAddress({}, root)).toThrow();
  });

  it("reads the repository's own deployment record", () => {
    const recorded = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "deployments.testnet.json"), "utf8")).AssayRegistry.address;
    expect(registryAddress({}, REPO_ROOT)).toBe(recorded);
  });
});

describe("dataDir and dbUrl", () => {
  it("default to ./data/assay.sqlite under the working folder, also for empty values", () => {
    for (const env of [{}, { ASSAY_DATA_DIR: "", ASSAY_DB_URL: "" }]) {
      expect(dataDir(env, root)).toBe(path.join(root, "data"));
      expect(dbUrl(env, root)).toBe(`file:${path.join(root, "data", "assay.sqlite").split(path.sep).join("/")}`);
    }
  });

  it("use the configured values", () => {
    expect(dataDir({ ASSAY_DATA_DIR: "store" }, root)).toBe(path.join(root, "store"));
    expect(dbUrl({ ASSAY_DB_URL: "libsql://db.example" }, root)).toBe("libsql://db.example");
  });
});
