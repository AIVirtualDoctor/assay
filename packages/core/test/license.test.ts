import { describe, expect, it } from "vitest";
import { attributeSources, copyrightLine, expressionAllows, sourceLicense } from "../src/index.ts";

const file = (id: string | null) => ({ content: `${id ? `// SPDX-License-Identifier: ${id}\n` : ""}pragma solidity ^0.8.0;\ncontract A {}\n` });

describe("source licences", () => {
  it("allows MIT and Apache-2.0, alone or combined", () => {
    expect(expressionAllows("MIT")).toBe(true);
    expect(expressionAllows("Apache-2.0")).toBe(true);
    expect(expressionAllows("MIT OR GPL-3.0")).toBe(true);
    expect(expressionAllows("(MIT AND Apache-2.0)")).toBe(true);
    expect(expressionAllows("MIT AND GPL-3.0")).toBe(false);
    expect(expressionAllows("GPL-3.0-or-later")).toBe(false);
    expect(expressionAllows("UNLICENSED")).toBe(false);
    expect(expressionAllows("")).toBe(false);
  });

  it("needs every file to allow republishing", () => {
    expect(sourceLicense({ "a.sol": file("MIT"), "b.sol": file("Apache-2.0") }).republishable).toBe(true);
    const mixed = sourceLicense({ "a.sol": file("MIT"), "b.sol": file("GPL-3.0") });
    expect(mixed.republishable).toBe(false);
    expect(mixed.licenses).toEqual(["GPL-3.0", "MIT"]);
    expect(sourceLicense({ "a.sol": file("MIT"), "b.sol": file(null) }).republishable).toBe(false);
    expect(sourceLicense({}).republishable).toBe(false);
  });

  it("reads block-comment identifiers", () => {
    expect(sourceLicense({ "a.sol": { content: "/* SPDX-License-Identifier: MIT */\ncontract A {}" } }).files["a.sol"]).toBe("MIT");
  });
});

describe("licence attribution for republishing", () => {
  const MIT = "MIT License\n\nCopyright (c) 2026 Example Team\n\nPermission is hereby granted...";
  const APACHE_TEMPLATE = '"Licensor" shall mean the copyright owner\n   Copyright [yyyy] [name of copyright owner]';
  const src = (spdx: string, extra = "") => ({ content: `// SPDX-License-Identifier: ${spdx}\n${extra}pragma solidity 0.8.28;` });
  const prov = (copyright: string | null, prefixes = ["src/"]) => ({
    repo: "https://github.com/example/repo",
    commit: "abc",
    notices: [
      { name: "repo", spdx: "MIT", copyright, text: MIT, origin: "https://github.com/example/repo", commit: "abc", prefixes },
      { name: "OpenZeppelin Contracts 5.5.0", spdx: "MIT", copyright: "Copyright (c) 2016-2025 Zeppelin Group Ltd", text: "...", origin: "https://github.com/OpenZeppelin/openzeppelin-contracts", commit: "v5.5.0", prefixes: ["@openzeppelin/contracts/"] },
    ],
  });

  it("finds real copyright lines and ignores licence templates", () => {
    expect(copyrightLine(MIT)).toBe("Copyright (c) 2026 Example Team");
    expect(copyrightLine(APACHE_TEMPLATE)).toBeNull();
    expect(copyrightLine("   Copyright 2026 QNS contributors")).toBe("Copyright 2026 QNS contributors");
    expect(copyrightLine("// Copyright © 2025 A")).toBe("Copyright © 2025 A");
    expect(copyrightLine("Copyright Contributors to Forge Standard Library\n")).toBe("Copyright Contributors to Forge Standard Library");
    expect(copyrightLine("Copyright (c) <year> <copyright holders>")).toBeNull();
    expect(copyrightLine("The above copyright notice shall be included")).toBeNull();
    expect(copyrightLine("      copyright notice that is included in or attached to the work")).toBeNull();
    expect(copyrightLine("   Copyright owner or entity")).toBeNull();
  });

  it("covers each file by the longest matching prefix", () => {
    const a = attributeSources({ "src/A.sol": src("MIT"), "@openzeppelin/contracts/access/Ownable.sol": src("MIT") }, prov("Copyright (c) 2026 Example Team"));
    expect(a).toMatchObject({ republishable: true, missing: [] });
    expect(a.files["@openzeppelin/contracts/access/Ownable.sol"]).toBe(1);
  });

  it("withholds a file with no notice, no copyright line or a licence that does not allow it", () => {
    expect(attributeSources({ "src/A.sol": src("MIT"), "lib/x/B.sol": src("MIT") }, prov("c")).missing).toEqual(["lib/x/B.sol"]);
    expect(attributeSources({ "src/A.sol": src("Apache-2.0") }, prov(null)).republishable).toBe(false);
    expect(attributeSources({ "src/A.sol": src("Apache-2.0", "// Copyright 2026 Someone\n") }, prov(null)).republishable).toBe(true);
    expect(attributeSources({ "src/A.sol": src("GPL-3.0") }, prov("c")).republishable).toBe(false);
    expect(attributeSources({ "src/A.sol": src("MIT") }, null).republishable).toBe(false);
  });
});
