// Runs on Hardhat's simulated network with mock precompiles at 0x...0a01 and 0x...0a02.
// Signatures are real ML-DSA-87 over the exact bytes the contract rebuilds.
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";

import { mldsa87 } from "@qorechain/pqc";
import { network } from "hardhat";
import { bytesToHex, keccak256, toFunctionSelector, type Address, type Hex } from "viem";

import {
  ATTEST_TYPEHASH,
  REVOKE_TYPEHASH,
  SET_VERIFIER_TYPEHASH,
  attestDigest,
  attestationSignBytes,
  revokeDigest,
  setVerifierDigest,
  signDigest,
} from "@assay/core";

const VERIFY = "0x0000000000000000000000000000000000000a01" as const;
const STATUS = "0x0000000000000000000000000000000000000a02" as const;
const SOURCE = ("0x" + "ab".repeat(32)) as Hex;
const Mode = { Normal: 0, Empty: 1, Reverting: 2, Short: 3, Long: 4 } as const;

const publisherKeys = mldsa87.keygen(new Uint8Array(32).fill(7));
const ownerKeys = mldsa87.keygen(new Uint8Array(32).fill(9));
const otherKeys = mldsa87.keygen(new Uint8Array(32).fill(11));
const hex = (b: Uint8Array) => bytesToHex(b);

describe("AssayRegistry", async () => {
  const { viem, networkHelpers } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [deployer, verifier, publisher, stranger, ownerWallet] = await viem.getWalletClients();
  const chainId = BigInt(await publicClient.getChainId());

  let registry: Awaited<ReturnType<typeof deploy>>["registry"];
  let target: Awaited<ReturnType<typeof deploy>>["target"];
  let verifyMock: Awaited<ReturnType<typeof deploy>>["verifyMock"];
  let statusMock: Awaited<ReturnType<typeof deploy>>["statusMock"];

  const pub = publisher!.account.address;
  const own = ownerWallet!.account.address;

  async function deploy() {
    const v = await viem.deployContract("MockPqcVerify");
    const s = await viem.deployContract("MockPqcKeyStatus");
    await networkHelpers.setCode(VERIFY, (await publicClient.getCode({ address: v.address }))!);
    await networkHelpers.setCode(STATUS, (await publicClient.getCode({ address: s.address }))!);
    // Precompile mocks keep state across tests at the fixed address, so reset it by clearing slots.
    await networkHelpers.setStorageAt(VERIFY, 0, 0);
    await networkHelpers.setStorageAt(STATUS, 0, 0);
    const verifyMock = await viem.getContractAt("MockPqcVerify", VERIFY);
    const statusMock = await viem.getContractAt("MockPqcKeyStatus", STATUS);
    const registry = await viem.deployContract("AssayRegistry", [own, verifier!.account.address]);
    const target = await viem.deployContract("MockTarget");
    await statusMock.write.setKey([pub, true, 1, hex(publisherKeys.publicKey), true]);
    await statusMock.write.setKey([own, true, 1, hex(ownerKeys.publicKey), true]);
    return { registry, target, verifyMock, statusMock };
  }

  beforeEach(async () => {
    ({ registry, target, verifyMock, statusMock } = await deploy());
  });

  const deadlineIn = async (s = 3600n) => (await publicClient.getBlock()).timestamp + s;
  const codeHash = async (a: Address) => keccak256((await publicClient.getCode({ address: a }))!);

  /** Signs for real, verifies in JS, then lets the mock accept exactly that tuple. */
  async function approved(keys: { publicKey: Uint8Array; secretKey: Uint8Array }, digest: Hex): Promise<Hex> {
    const signature = signDigest(keys.secretKey, digest);
    const message = attestationSignBytes(digest);
    assert.equal(mldsa87.verify(keys.publicKey, message, signature), true);
    await verifyMock.write.accept([hex(keys.publicKey), hex(signature), hex(message)]);
    return hex(signature);
  }

  async function signAttest(over: Partial<{ nonce: bigint; deadline: bigint; matchType: number; sourceHash: Hex; target: Address }> = {}) {
    const t = over.target ?? target.address;
    const deadline = over.deadline ?? (await deadlineIn());
    const nonce = over.nonce ?? (await registry.read.nonces([pub]));
    const matchType = over.matchType ?? 2;
    const sourceHash = over.sourceHash ?? SOURCE;
    const digest = attestDigest({ chainId, registry: registry.address, target: t, runtimeCodeHash: await codeHash(t), sourceHash, matchType, publisher: pub, nonce, deadline });
    return { signature: await approved(publisherKeys, digest), deadline, matchType, sourceHash, target: t };
  }

  const asVerifier = { account: () => verifier!.account };
  const sendAttest = async (s: Awaited<ReturnType<typeof signAttest>>) =>
    registry.write.attest([s.target, s.sourceHash, s.matchType, pub, s.deadline, s.signature], { account: asVerifier.account() });

  async function reverts(p: Promise<unknown>, name: string) {
    await assert.rejects(p, (e: Error) => {
      assert.match(e.message, new RegExp(name));
      return true;
    });
  }

  async function signRevoke(deadline?: bigint) {
    const d = deadline ?? (await deadlineIn());
    const nonce = await registry.read.nonces([pub]);
    const digest = revokeDigest({ chainId, registry: registry.address, target: target.address, publisher: pub, nonce, deadline: d });
    return { signature: await approved(publisherKeys, digest), deadline: d };
  }

  describe("interfaces", () => {
    it("uses the documented precompile selectors", () => {
      assert.equal(toFunctionSelector("pqcVerify(bytes,bytes,bytes)"), "0xf52bde0a");
      assert.equal(toFunctionSelector("pqcKeyStatus(address)"), "0x850dfe51");
    });
    it("agrees with the off-chain digests", async () => {
      assert.equal(await registry.read.ATTEST_TYPEHASH(), ATTEST_TYPEHASH);
      assert.equal(await registry.read.REVOKE_TYPEHASH(), REVOKE_TYPEHASH);
      assert.equal(await registry.read.SET_VERIFIER_TYPEHASH(), SET_VERIFIER_TYPEHASH);
      const f = { chainId, registry: registry.address, target: target.address, publisher: pub, nonce: 3n, deadline: 99n };
      const rc = await codeHash(target.address);
      assert.equal(await registry.read.hashAttest([f.target, rc, SOURCE, 2, f.publisher, f.nonce, f.deadline]), attestDigest({ ...f, runtimeCodeHash: rc, sourceHash: SOURCE, matchType: 2 }));
      assert.equal(await registry.read.hashRevoke([f.target, f.publisher, f.nonce, f.deadline]), revokeDigest(f));
      assert.equal(
        await registry.read.hashSetVerifier([stranger!.account.address, true, 3n, 99n]),
        setVerifierDigest({ chainId, registry: registry.address, who: stranger!.account.address, allowed: true, owner: own, nonce: 3n, deadline: 99n }),
      );
    });
  });

  describe("constructor", () => {
    it("refuses zero addresses", async () => {
      const zero = "0x0000000000000000000000000000000000000000" as const;
      await reverts(viem.deployContract("AssayRegistry", [zero, own]), "ZeroAddress");
      await reverts(viem.deployContract("AssayRegistry", [own, zero]), "ZeroAddress");
    });
    it("sets owner and first verifier", async () => {
      assert.equal((await registry.read.owner()).toLowerCase(), own.toLowerCase());
      assert.equal(await registry.read.verifiers([verifier!.account.address]), true);
      assert.equal(await registry.read.verifiers([stranger!.account.address]), false);
    });
  });

  describe("attest", () => {
    it("records a valid attestation", async () => {
      const s = await signAttest();
      await viem.assertions.emit(sendAttest(s), registry, "Attested");
      const a = await registry.read.getAttestation([target.address, pub]);
      assert.equal(a.runtimeCodeHash, await codeHash(target.address));
      assert.equal(a.sourceHash, SOURCE);
      assert.equal(a.publisherKeyHash, keccak256(hex(publisherKeys.publicKey)));
      assert.equal(a.matchType, 2);
      assert.equal(a.revoked, false);
      assert.equal(await registry.read.nonces([pub]), 1n);
      assert.equal(await registry.read.isAttested([target.address, pub]), true);
      assert.equal(await registry.read.statusOf([target.address, pub]), 1);
      assert.equal(await registry.read.publisherCount([target.address]), 1n);
      assert.equal((await registry.read.publisherAt([target.address, 0n])).toLowerCase(), pub.toLowerCase());
    });
    it("accepts a partial match type", async () => {
      await sendAttest(await signAttest({ matchType: 1 }));
      assert.equal((await registry.read.getAttestation([target.address, pub])).matchType, 1);
    });
    it("refuses a non-verifier caller", async () => {
      const s = await signAttest();
      await reverts(registry.write.attest([s.target, s.sourceHash, s.matchType, pub, s.deadline, s.signature], { account: stranger!.account }), "NotVerifier");
    });
    it("refuses the publisher's own classical key when it is not a verifier", async () => {
      const s = await signAttest();
      await reverts(registry.write.attest([s.target, s.sourceHash, s.matchType, pub, s.deadline, s.signature], { account: publisher!.account }), "NotVerifier");
    });
    it("refuses a bad signature", async () => {
      const s = await signAttest();
      const bad = (s.signature.slice(0, -2) + (s.signature.endsWith("00") ? "01" : "00")) as Hex;
      await reverts(sendAttest({ ...s, signature: bad }), "InvalidSignature");
    });
    it("refuses a signature from a different key", async () => {
      const s = await signAttest();
      const digest = attestDigest({ chainId, registry: registry.address, target: target.address, runtimeCodeHash: await codeHash(target.address), sourceHash: SOURCE, matchType: 2, publisher: pub, nonce: 0n, deadline: s.deadline });
      const forged = await approved(otherKeys, digest);
      await reverts(sendAttest({ ...s, signature: forged }), "InvalidSignature");
    });
    it("refuses a signature over the unprefixed digest", async () => {
      const s = await signAttest();
      const digest = attestDigest({ chainId, registry: registry.address, target: target.address, runtimeCodeHash: await codeHash(target.address), sourceHash: SOURCE, matchType: 2, publisher: pub, nonce: 0n, deadline: s.deadline });
      const raw = mldsa87.sign(publisherKeys.secretKey, Buffer.from(digest.slice(2), "hex"));
      await verifyMock.write.accept([hex(publisherKeys.publicKey), hex(raw), digest]);
      await reverts(sendAttest({ ...s, signature: hex(raw) }), "InvalidSignature");
    });
    it("refuses a wrong signature length", async () => {
      const s = await signAttest();
      await reverts(sendAttest({ ...s, signature: "0x1234" }), "BadSignatureLength");
    });
    it("refuses an unregistered key", async () => {
      const s = await signAttest();
      await statusMock.write.setKey([pub, false, 0, "0x", false]);
      await reverts(sendAttest(s), "KeyNotRegistered");
    });
    it("refuses a key without proof of possession", async () => {
      const s = await signAttest();
      await statusMock.write.setKey([pub, true, 1, hex(publisherKeys.publicKey), false]);
      await reverts(sendAttest(s), "PossessionNotProven");
    });
    it("refuses the wrong algorithm", async () => {
      const s = await signAttest();
      await statusMock.write.setKey([pub, true, 2, hex(publisherKeys.publicKey), true]);
      await reverts(sendAttest(s), "WrongAlgorithm");
    });
    it("refuses a public key of the wrong length", async () => {
      const s = await signAttest();
      await statusMock.write.setKey([pub, true, 1, "0x1234", true]);
      await reverts(sendAttest(s), "BadPublicKeyLength");
    });
    it("refuses an expired deadline", async () => {
      const s = await signAttest({ deadline: (await publicClient.getBlock()).timestamp - 1n });
      await reverts(sendAttest(s), "Expired");
    });
    it("refuses a replayed signature", async () => {
      const s = await signAttest();
      await sendAttest(s);
      await reverts(sendAttest(s), "InvalidSignature");
    });
    it("refuses a signature bound to other code", async () => {
      const s = await signAttest();
      const other = await viem.deployContract("MockTargetB");
      await networkHelpers.setCode(target.address, (await publicClient.getCode({ address: other.address }))!);
      await reverts(sendAttest(s), "InvalidSignature");
    });
    it("refuses a signature for another target, source or match type", async () => {
      const s = await signAttest();
      const other = await viem.deployContract("MockTarget");
      await reverts(sendAttest({ ...s, target: other.address }), "InvalidSignature");
      await reverts(sendAttest({ ...s, sourceHash: ("0x" + "cd".repeat(32)) as Hex }), "InvalidSignature");
      await reverts(sendAttest({ ...s, matchType: 1 }), "InvalidSignature");
    });
    it("refuses a signature made for another registry", async () => {
      const s = await signAttest();
      const second = await viem.deployContract("AssayRegistry", [own, verifier!.account.address]);
      await reverts(second.write.attest([s.target, s.sourceHash, s.matchType, pub, s.deadline, s.signature], { account: verifier!.account }), "InvalidSignature");
    });
    it("refuses a target with no code", async () => {
      const s = await signAttest();
      await reverts(sendAttest({ ...s, target: stranger!.account.address }), "NoCode");
    });
    it("refuses an invalid match type and an empty source hash", async () => {
      const s = await signAttest();
      await reverts(sendAttest({ ...s, matchType: 0 }), "InvalidMatchType");
      await reverts(sendAttest({ ...s, matchType: 3 }), "InvalidMatchType");
      await reverts(sendAttest({ ...s, sourceHash: ("0x" + "00".repeat(32)) as Hex }), "EmptySourceHash");
    });
    it("refuses a zero publisher", async () => {
      const s = await signAttest();
      await reverts(registry.write.attest([s.target, s.sourceHash, s.matchType, "0x0000000000000000000000000000000000000000", s.deadline, s.signature], { account: verifier!.account }), "ZeroAddress");
    });
    it("does not list a publisher twice on re-attestation", async () => {
      await sendAttest(await signAttest());
      await sendAttest(await signAttest({ sourceHash: ("0x" + "ef".repeat(32)) as Hex }));
      assert.equal(await registry.read.publisherCount([target.address]), 1n);
      assert.equal(await registry.read.nonces([pub]), 2n);
    });
  });

  describe("inactive precompile (empty return)", () => {
    for (const [name, mode] of [["empty", Mode.Empty], ["reverting", Mode.Reverting], ["short", Mode.Short]] as const) {
      it(`fails closed when pqcKeyStatus is ${name}`, async () => {
        const s = await signAttest();
        await statusMock.write.setMode([mode]);
        await reverts(sendAttest(s), "PrecompileInactive");
      });
    }
    for (const [name, mode] of [["empty", Mode.Empty], ["reverting", Mode.Reverting], ["short", Mode.Short], ["long", Mode.Long]] as const) {
      it(`fails closed when pqcVerify is ${name}`, async () => {
        const s = await signAttest();
        await verifyMock.write.setMode([mode]);
        await reverts(sendAttest(s), "PrecompileInactive");
      });
    }
    it("fails closed with no code at the precompile addresses", async () => {
      const s = await signAttest();
      await networkHelpers.setCode(VERIFY, "0x");
      await reverts(sendAttest(s), "PrecompileInactive");
    });
  });

  describe("revoke", () => {
    beforeEach(async () => {
      await sendAttest(await signAttest());
    });
    it("revokes with the publisher's signature, relayed by anyone", async () => {
      const r = await signRevoke();
      await viem.assertions.emit(registry.write.revoke([target.address, pub, r.deadline, r.signature], { account: stranger!.account }), registry, "Revoked");
      assert.equal((await registry.read.getAttestation([target.address, pub])).revoked, true);
      assert.equal(await registry.read.statusOf([target.address, pub]), 2);
      assert.equal(await registry.read.isAttested([target.address, pub]), false);
    });
    it("refuses a second revoke", async () => {
      const r = await signRevoke();
      await registry.write.revoke([target.address, pub, r.deadline, r.signature]);
      const again = await signRevoke();
      await reverts(registry.write.revoke([target.address, pub, again.deadline, again.signature]), "AlreadyRevoked");
    });
    it("refuses an attestation that does not exist", async () => {
      const r = await signRevoke();
      await reverts(registry.write.revoke([stranger!.account.address, pub, r.deadline, r.signature]), "NotAttested");
    });
    it("refuses an expired or wrong signature", async () => {
      const past = (await publicClient.getBlock()).timestamp - 1n;
      const r = await signRevoke(past);
      await reverts(registry.write.revoke([target.address, pub, past, r.signature]), "Expired");
      const ok = await signRevoke();
      await reverts(registry.write.revoke([target.address, pub, ok.deadline + 1n, ok.signature]), "InvalidSignature");
    });
    it("cannot reuse an attest signature as a revoke", async () => {
      const s = await signAttest();
      await reverts(registry.write.revoke([target.address, pub, s.deadline, s.signature]), "InvalidSignature");
    });
    it("allows a fresh attestation after a revoke", async () => {
      const r = await signRevoke();
      await registry.write.revoke([target.address, pub, r.deadline, r.signature]);
      await sendAttest(await signAttest());
      assert.equal(await registry.read.isAttested([target.address, pub]), true);
    });
  });

  describe("setVerifier", () => {
    async function signSet(who: Address, allowed: boolean, keys = ownerKeys) {
      const deadline = await deadlineIn();
      const nonce = await registry.read.nonces([own]);
      const digest = setVerifierDigest({ chainId, registry: registry.address, who, allowed, owner: own, nonce, deadline });
      return { signature: await approved(keys, digest), deadline };
    }
    it("adds and removes a verifier with the owner's signature", async () => {
      const who = stranger!.account.address;
      const a = await signSet(who, true);
      await viem.assertions.emit(registry.write.setVerifier([who, true, a.deadline, a.signature]), registry, "VerifierSet");
      assert.equal(await registry.read.verifiers([who]), true);
      const b = await signSet(who, false);
      await registry.write.setVerifier([who, false, b.deadline, b.signature]);
      assert.equal(await registry.read.verifiers([who]), false);
    });
    it("refuses another key, a flipped flag, a replay and a zero address", async () => {
      const who = stranger!.account.address;
      const forged = await signSet(who, true, publisherKeys);
      await reverts(registry.write.setVerifier([who, true, forged.deadline, forged.signature]), "InvalidSignature");
      const a = await signSet(who, true);
      await reverts(registry.write.setVerifier([who, false, a.deadline, a.signature]), "InvalidSignature");
      await registry.write.setVerifier([who, true, a.deadline, a.signature]);
      await reverts(registry.write.setVerifier([who, true, a.deadline, a.signature]), "InvalidSignature");
      await reverts(registry.write.setVerifier(["0x0000000000000000000000000000000000000000", true, a.deadline, a.signature]), "ZeroAddress");
    });
    it("a removed verifier can no longer attest", async () => {
      const b = await signSet(verifier!.account.address, false);
      await registry.write.setVerifier([verifier!.account.address, false, b.deadline, b.signature]);
      await reverts(sendAttest(await signAttest()), "NotVerifier");
    });
  });

  describe("code change after attestation", () => {
    it("reports CodeChanged and stops counting as attested", async () => {
      await sendAttest(await signAttest());
      const other = await viem.deployContract("MockTargetB");
      await networkHelpers.setCode(target.address, (await publicClient.getCode({ address: other.address }))!);
      assert.equal(await registry.read.statusOf([target.address, pub]), 3);
      assert.equal(await registry.read.isAttested([target.address, pub]), false);
    });
  });

  describe("leaked classical key", () => {
    it("control registry is fooled; AssayRegistry refuses", async () => {
      // The attacker holds the publisher's classical key, so it can send as the publisher.
      const naive = await viem.deployContract("NaiveRegistry");
      const forgedSource = ("0x" + "66".repeat(32)) as Hex;
      await naive.write.attest([target.address, forgedSource, 2], { account: publisher!.account });
      const rec = await naive.read.records([target.address, pub]);
      assert.equal(rec[0], forgedSource);
      assert.equal(rec[3], true);

      const junk = ("0x" + "42".repeat(4627)) as Hex;
      const deadline = await deadlineIn();
      await reverts(registry.write.attest([target.address, forgedSource, 2, pub, deadline, junk], { account: publisher!.account }), "NotVerifier");
      await reverts(registry.write.attest([target.address, forgedSource, 2, pub, deadline, junk], { account: verifier!.account }), "InvalidSignature");
      assert.equal(await registry.read.statusOf([target.address, pub]), 0);

      await sendAttest(await signAttest());
      await reverts(registry.write.revoke([target.address, pub, deadline, junk], { account: publisher!.account }), "InvalidSignature");
      assert.equal(await registry.read.isAttested([target.address, pub]), true);
    });
  });

  before(() => {
    assert.ok(deployer);
  });
});
