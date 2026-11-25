// Offline checks of the transaction builders. Nothing here touches a network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EthNativeSigner, buildMetaMaskExecuteEvm, deriveUnifiedAccount, evmAuthSignBytesV2, generateMnemonic, verifyAuthenticatorLinkProof } from "@qorechain/sdk";
import { decodeFunctionData, hashMessage, hexToBytes, recoverAddress, toFunctionSelector, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { assayRegistryAbi } from "../abi.ts";
import { BroadcastRefused, assertBroadcastAllowed, broadcastAllowed } from "../scripts/lib/gate.ts";
import {
  ATTEST_SELECTOR,
  REVOKE_SELECTOR,
  SET_VERIFIER_SELECTOR,
  assertRelayerRuleAllows,
  buildLinkMessages,
  buildUnlinkMessage,
  encodeAttest,
  encodeCall,
  encodeRevoke,
  encodeSetVerifier,
  localPersonalSigner,
  parseSignedCall,
  relayerSpendingRule,
} from "../scripts/lib/relay.ts";
import { scopedWindowMsg } from "../scripts/lib/scoped-window.ts";

const REGISTRY = "0x00000000000000000000000000000000000000A1" as const;
const KEY = `0x${"3c".repeat(32)}` as Hex;

describe("broadcast gate", () => {
  it("needs both the flag and the environment variable", () => {
    assert.equal(broadcastAllowed(["node", "x"], {}), false);
    assert.equal(broadcastAllowed(["node", "x", "--broadcast"], {}), false);
    assert.equal(broadcastAllowed(["node", "x"], { ASSAY_ALLOW_BROADCAST: "yes" }), false);
    assert.equal(broadcastAllowed(["node", "x", "--broadcast"], { ASSAY_ALLOW_BROADCAST: "1" }), false);
    assert.equal(broadcastAllowed(["node", "x", "--broadcast"], { ASSAY_ALLOW_BROADCAST: "yes" }), true);
    assert.throws(() => assertBroadcastAllowed("deploy", ["node"], {}), BroadcastRefused);
  });
});

describe("relayer rule", () => {
  it("pins the registry's attest, revoke and setVerifier selectors, with no value", () => {
    assert.equal(ATTEST_SELECTOR, toFunctionSelector(assayRegistryAbi.find((x) => x.type === "function" && x.name === "attest")!));
    assert.equal(REVOKE_SELECTOR, toFunctionSelector(assayRegistryAbi.find((x) => x.type === "function" && x.name === "revoke")!));
    const rule = relayerSpendingRule(REGISTRY);
    assert.deepEqual(rule.allowedEvmCalls, [`${REGISTRY.toLowerCase()}/${ATTEST_SELECTOR}`, `${REGISTRY.toLowerCase()}/${REVOKE_SELECTOR}`, `${REGISTRY.toLowerCase()}/${SET_VERIFIER_SELECTOR}`]);
    // Before the registry exists the rule allows no contract call at all; only a deploy key can create one.
    assert.deepEqual(relayerSpendingRule(null).allowedEvmCalls, []);
    assert.equal(rule.perTxLimit, "1");
    assert.equal(rule.dailyLimit, "1");
  });
  it("builds link messages with a valid possession proof and the rule", async () => {
    const acc = await deriveUnifiedAccount(generateMnemonic(), 0);
    const msgs = buildLinkMessages(acc.cosmos, REGISTRY, KEY, 2_000_000_000n);
    assert.equal(msgs.length, 2);
    assert.match(msgs[0]!.typeUrl, /MsgUpdateSpendingRules$/);
    assert.match(msgs[1]!.typeUrl, /MsgRegisterAuthenticator$/);
    const reg = msgs[1]!.value as { pubkey: Uint8Array; possessionProof: Uint8Array; permissions: string[] };
    assert.deepEqual(reg.permissions, ["evm"]);
    assert.equal(verifyAuthenticatorLinkProof({ chainId: "qorechain-diana", account: acc.cosmos, scheme: "secp256k1", pubkey: reg.pubkey, possessionProof: reg.possessionProof }), true);
    const rules = (msgs[0]!.value as { rules: { allowedEvmCalls: string[] }[] }).rules;
    assert.equal(rules[0]!.allowedEvmCalls.length, 3);
  });
  it("the local signer produces an EIP-191 signature by the linked key", async () => {
    const signer = localPersonalSigner(KEY);
    const digest = evmAuthSignBytesV2({ chainId: "qorechain-diana", account: "qor1test", pubkey: hexToBytes(signer.address), to: REGISTRY, value: "0", data: new Uint8Array([1]), nonce: 0, gasLimit: 500000 });
    const raw = `0x${Buffer.from(digest).toString("hex")}` as Hex;
    const sig = (await signer.provider.request({ method: "personal_sign", params: [raw, signer.address] })) as Hex;
    assert.equal(await recoverAddress({ hash: hashMessage({ raw }), signature: sig }), privateKeyToAccount(KEY).address);
    await assert.rejects(signer.provider.request({ method: "eth_sendTransaction" }));
  });
});

describe("scoped window message", () => {
  it("carries the registry as the only allowed target", async () => {
    const acc = await deriveUnifiedAccount(generateMnemonic(), 0);
    const msg = scopedWindowMsg(acc.cosmos, REGISTRY);
    assert.match(msg.typeUrl, /MsgOpenEVMWindow$/);
    const v = msg.value as { allowedTargets: string[]; nativeOnly?: boolean };
    assert.deepEqual(v.allowedTargets.map((a) => a.toLowerCase()), [REGISTRY.toLowerCase()]);
    assert.ok(!v.nativeOnly);
  });
});

describe("transaction encoding (signed locally, never sent)", () => {
  const params = { chainId: "qorechain-diana", accountNumber: 1n, sequence: 0n, fee: { amount: [{ denom: "uqor", amount: "250000" }], gas: "1500000" }, signBytesVersion: "v2" as const };
  const bodyHas = (bodyBytes: Uint8Array, text: string) => Buffer.from(bodyBytes).includes(Buffer.from(text));

  it("encodes the scoped window with its allowed target", async () => {
    const acc = await deriveUnifiedAccount(generateMnemonic(), 0);
    const signed = new EthNativeSigner(acc, { signMode: "hybrid" }).sign({ ...params, messages: [scopedWindowMsg(acc.cosmos, REGISTRY)] });
    assert.ok(bodyHas(signed.txRaw.bodyBytes, "MsgOpenEVMWindow"));
    assert.ok(bodyHas(signed.txRaw.bodyBytes, REGISTRY));
  });

  it("encodes the relayer link with its selector-pinned rule", async () => {
    const acc = await deriveUnifiedAccount(generateMnemonic(), 0);
    const msgs = buildLinkMessages(acc.cosmos, REGISTRY, KEY, 2_000_000_000n);
    const signed = new EthNativeSigner(acc, { signMode: "hybrid" }).sign({ ...params, messages: msgs });
    assert.ok(bodyHas(signed.txRaw.bodyBytes, `${REGISTRY.toLowerCase()}/${ATTEST_SELECTOR}`));
    assert.ok(bodyHas(signed.txRaw.bodyBytes, `${REGISTRY.toLowerCase()}/${REVOKE_SELECTOR}`));
  });

  it("encodes a relayed attest through the linked key", async () => {
    const acc = await deriveUnifiedAccount(generateMnemonic(), 0);
    const signer = localPersonalSigner(KEY);
    const data = encodeAttest({ target: REGISTRY, sourceHash: `0x${"11".repeat(32)}`, matchType: 2, publisher: REGISTRY, deadline: 1n, signature: "0x01" });
    const msg = await buildMetaMaskExecuteEvm({ provider: signer.provider, address: signer.address, relayer: acc.cosmos, chainId: "qorechain-diana", account: acc.cosmos, to: REGISTRY, value: "0", data: hexToBytes(data), gasLimit: 500_000, nonce: 0, digestVersion: "v2" });
    const signed = new EthNativeSigner(acc, { signMode: "hybrid" }).sign({ ...params, messages: [msg] });
    assert.ok(bodyHas(signed.txRaw.bodyBytes, "MsgExecuteEVM"));
    assert.ok(Buffer.from(signed.txRaw.bodyBytes).includes(Buffer.from(hexToBytes(data))));
  });
});

describe("calldata", () => {
  it("encodes attest with its selector", () => {
    const data = encodeAttest({ target: REGISTRY, sourceHash: `0x${"11".repeat(32)}`, matchType: 2, publisher: REGISTRY, deadline: 1n, signature: "0x01" });
    assert.equal(data.slice(0, 10), ATTEST_SELECTOR);
  });
});

describe("revoke call", () => {
  const T = "0x00000000000000000000000000000000000000b2" as const;
  const P = "0x00000000000000000000000000000000000000c3" as const;
  const sig = `0x${"ab".repeat(4627)}` as Hex;

  it("encodes revoke with the selector the relayer rule allows", () => {
    const data = encodeRevoke({ target: T, publisher: P, deadline: 99n, signature: sig });
    assert.equal(data.slice(0, 10), REVOKE_SELECTOR);
    const d = decodeFunctionData({ abi: assayRegistryAbi, data });
    assert.equal(d.functionName, "revoke");
    assert.deepEqual(d.args.map((x) => (typeof x === "string" ? x.toLowerCase() : x)), [T, P, 99n, sig]);
  });

  it("reads signed files of both kinds and picks the right call", () => {
    const rv = parseSignedCall({ kind: "revoke", target: T, publisher: P, deadline: "99", signature: sig, nonce: "2" });
    assert.equal(rv.kind, "revoke");
    assert.equal(encodeCall(rv).slice(0, 10), REVOKE_SELECTOR);
    const at = parseSignedCall({ target: T, publisher: P, sourceHash: `0x${"11".repeat(32)}`, matchType: 2, deadline: "99", signature: sig });
    assert.equal(at.kind, "attest");
    assert.equal(encodeCall(at), encodeAttest(at as Parameters<typeof encodeAttest>[0]));
    assert.equal(encodeCall(at).slice(0, 10), ATTEST_SELECTOR);
    assert.throws(() => parseSignedCall({ kind: "transferOwnership" }), /unknown kind/);
    assert.throws(() => parseSignedCall({ kind: "revoke", target: T }), /no publisher/);
  });
});

describe("setVerifier call", () => {
  const W = "0x00000000000000000000000000000000000000d4" as const;
  const sig = `0x${"cd".repeat(4627)}` as Hex;

  it("encodes setVerifier with the contract's selector", () => {
    assert.equal(SET_VERIFIER_SELECTOR, toFunctionSelector("setVerifier(address,bool,uint256,bytes)"));
    const data = encodeSetVerifier({ who: W, allowed: true, deadline: 77n, signature: sig });
    assert.equal(data.slice(0, 10), SET_VERIFIER_SELECTOR);
    const d = decodeFunctionData({ abi: assayRegistryAbi, data });
    assert.equal(d.functionName, "setVerifier");
    assert.deepEqual(d.args.map((x) => (typeof x === "string" ? x.toLowerCase() : x)), [W, true, 77n, sig]);
  });

  it("reads the file written by assay set-verifier", () => {
    const c = parseSignedCall({ kind: "setVerifier", who: W, allowed: false, owner: REGISTRY, nonce: "4", deadline: "77", signature: sig });
    assert.equal(c.kind, "setVerifier");
    assert.equal(encodeCall(c), encodeSetVerifier({ who: W, allowed: false, deadline: 77n, signature: sig }));
    assert.throws(() => parseSignedCall({ kind: "setVerifier", who: W, allowed: "true", deadline: "77", signature: sig }), /allowed/);
  });

  it("is listed by the relayer rule, so the owner's signature can go through the smart account", () => {
    const c = parseSignedCall({ kind: "setVerifier", who: W, allowed: true, deadline: "77", signature: sig });
    assert.doesNotThrow(() => assertRelayerRuleAllows(c));
    assert.ok(relayerSpendingRule(REGISTRY).allowedEvmCalls.some((x) => x.endsWith(SET_VERIFIER_SELECTOR)));
    assert.throws(() => assertRelayerRuleAllows({ ...c, kind: "transferOwnership" } as never), /does not list/);
  });

  it("links a deploy key with the deploy permission, and unlinks keys by address", async () => {
    const acc = await deriveUnifiedAccount(generateMnemonic(), 0);
    const msgs = buildLinkMessages(acc.cosmos, null, KEY, 2_000_000_000n, "deployer");
    const reg = msgs[1]!.value as { permissions: string[]; label: string };
    assert.deepEqual(reg.permissions, ["evm", "deploy"]);
    const rules = (msgs[0]!.value as { rules: { allowedEvmCalls: string[] }[] }).rules;
    assert.deepEqual(rules[0]!.allowedEvmCalls, []);
    const un = buildUnlinkMessage(acc.cosmos, KEY);
    assert.match(un.typeUrl, /MsgRevokeAuthenticator$/);
    assert.equal(Buffer.from((un.value as { pubkey: Uint8Array }).pubkey).toString("hex"), privateKeyToAccount(KEY).address.slice(2).toLowerCase());
  });
});
