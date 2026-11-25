// The whole product path on a simulated chain: Assay verifies its own registry from Hardhat
// build-info, the publisher signs with a real ML-DSA-87 key, and the record is read back.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { mldsa87 } from "@qorechain/pqc";
import { network } from "hardhat";
import { bytesToHex, keccak256, type Address, type Hex } from "viem";

import {
  MATCH_TYPE,
  attestationSignBytes,
  buildAttestationRequest,
  readAttestations,
  readKeyStatus,
  revokeDigest,
  signDigest,
  verifyContract,
  verifyDigestSignature,
  type ChainReader,
} from "@assay/core";

const here = path.dirname(fileURLToPath(import.meta.url));
const VERIFY = "0x0000000000000000000000000000000000000a01" as const;
const STATUS = "0x0000000000000000000000000000000000000a02" as const;
const UNIT = "project/contracts/AssayRegistry.sol";

function buildInfoFor(unit: string): Record<string, unknown> {
  const dir = path.resolve(here, "../artifacts/build-info");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json") && !x.endsWith(".output.json"))) {
    const info = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as { input?: { sources?: Record<string, unknown> } };
    if (info.input?.sources?.[unit]) return info as Record<string, unknown>;
  }
  throw new Error(`no build-info holds ${unit}`);
}

describe("end to end on a simulated chain", async () => {
  const { viem, networkHelpers } = await network.create();
  const client = await viem.getPublicClient();
  const [, relayer, publisher] = await viem.getWalletClients();
  const chainId = BigInt(await client.getChainId());

  const chain: ChainReader = {
    getCode: async (a) => (await client.getCode({ address: a as Address })) ?? "0x",
    getTransaction: async (hash) => {
      const tx = await client.getTransaction({ hash: hash as Hex });
      return { from: tx.from, to: tx.to, input: tx.input, blockNumber: tx.blockNumber === null ? null : `0x${tx.blockNumber.toString(16)}` };
    },
    getReceipt: async (hash) => {
      const r = await client.getTransactionReceipt({ hash: hash as Hex });
      return { status: r.status === "success" ? "0x1" : "0x0", contractAddress: r.contractAddress ?? null };
    },
    call: async (to, data) => (await client.call({ to: to as Address, data: data as Hex })).data ?? "0x",
  };

  it("verifies, signs, records, re-reads and revokes", async () => {
    const keys = mldsa87.keygen(new Uint8Array(32).fill(21));
    const pub = publisher!.account.address;
    const v = await viem.deployContract("MockPqcVerify");
    const s = await viem.deployContract("MockPqcKeyStatus");
    await networkHelpers.setCode(VERIFY, (await client.getCode({ address: v.address }))!);
    await networkHelpers.setCode(STATUS, (await client.getCode({ address: s.address }))!);
    const verifyMock = await viem.getContractAt("MockPqcVerify", VERIFY);
    const statusMock = await viem.getContractAt("MockPqcKeyStatus", STATUS);
    await statusMock.write.setKey([pub, true, 1, bytesToHex(keys.publicKey), true]);

    const registry = await viem.deployContract("AssayRegistry", [pub, relayer!.account.address]);

    // 1. Assay verifies its own registry from Hardhat build-info; `owner` is an immutable.
    const result = await verifyContract({ address: registry.address, input: buildInfoFor(UNIT), file: UNIT, contract: "AssayRegistry", compiler: "0.8.28" }, chain);
    assert.equal(result.status, "exact_match");
    assert.equal(result.format, "hardhat-build-info");
    assert.equal(result.comparison.immutableSlots > 0, true);
    assert.equal(result.runtimeCodeHash, keccak256((await client.getCode({ address: registry.address }))!));

    // 2. The publisher signs what the chain state says, with the key the chain reports.
    const key = await readKeyStatus(chain, pub);
    assert.equal(key.usable, true);
    const deadline = (await client.getBlock()).timestamp + 3600n;
    const req = await buildAttestationRequest(chain, { registry: registry.address, target: registry.address, publisher: pub, sourceHash: result.sourceHash, matchType: MATCH_TYPE[result.status as "exact_match"], deadline, chainId });
    const signature = signDigest(keys.secretKey, req.digest);
    assert.equal(verifyDigestSignature(key.publicKey, req.digest, signature), true);
    await verifyMock.write.accept([bytesToHex(keys.publicKey), bytesToHex(signature), bytesToHex(attestationSignBytes(req.digest))]);

    // 3. A relayer records it. It holds no publisher key.
    await registry.write.attest([registry.address, result.sourceHash, 2, pub, deadline, bytesToHex(signature)], { account: relayer!.account });

    // 4. Every client reads the same record through the shared read layer.
    let views = await readAttestations(chain, registry.address, registry.address);
    assert.equal(views.length, 1);
    assert.equal(views[0]!.state, "active");
    assert.equal(views[0]!.matchType, "exact_match");
    assert.equal(views[0]!.sourceHash, result.sourceHash);
    assert.equal(views[0]!.keyRotated, false);

    // 5. A rotated key is visible, and the old attestation stays attributable to the old key.
    const rotated = mldsa87.keygen(new Uint8Array(32).fill(22));
    await statusMock.write.setKey([pub, true, 1, bytesToHex(rotated.publicKey), true]);
    views = await readAttestations(chain, registry.address, registry.address);
    assert.equal(views[0]!.keyRotated, true);
    await statusMock.write.setKey([pub, true, 1, bytesToHex(keys.publicKey), true]);

    // 6. The publisher withdraws it, relayed by someone else.
    const nonce = await registry.read.nonces([pub]);
    const rd = revokeDigest({ chainId, registry: registry.address, target: registry.address, publisher: pub, nonce, deadline });
    const rsig = signDigest(keys.secretKey, rd);
    await verifyMock.write.accept([bytesToHex(keys.publicKey), bytesToHex(rsig), bytesToHex(attestationSignBytes(rd))]);
    await registry.write.revoke([registry.address, pub, deadline, bytesToHex(rsig)], { account: relayer!.account });
    views = await readAttestations(chain, registry.address, registry.address);
    assert.equal(views[0]!.state, "revoked");
  });
});
