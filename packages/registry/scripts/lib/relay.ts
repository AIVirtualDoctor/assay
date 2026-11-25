// Submits signed registry calls. Both paths simulate first and pass the broadcast gate.
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  TxClient,
  buildMetaMaskExecuteEvm,
  directSignerFromPrivateKey,
  fetchAuthNonce,
  linkAuthenticatorMsgs,
  resolveEvmAuthDigestVersion,
  revokeAuthenticatorMsg,
  signAuthenticatorLinkEip191,
  type UnifiedAccount,
} from "@qorechain/sdk";
import type { ProjectAccount } from "@assay/core";
import { encodeFunctionData, getContractAddress, hexToBytes, toFunctionSelector, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { assayRegistryAbi } from "../../abi.ts";
import { NET, publicClient, walletClient } from "./account.ts";
import { assertBroadcastAllowed } from "./gate.ts";

export const ATTEST_SELECTOR = toFunctionSelector("attest(address,bytes32,uint8,address,uint256,bytes)");
export const REVOKE_SELECTOR = toFunctionSelector("revoke(address,address,uint256,bytes)");
export const SET_VERIFIER_SELECTOR = toFunctionSelector("setVerifier(address,bool,uint256,bytes)");

/** Failed transactions appear to pay about half their limit, so limits stay tight. */
export const MAX_RELAY_GAS = 900_000n;
const NATIVE_FEE = { amount: [{ denom: "uqor", amount: "250000" }], gas: "1500000" };

export interface AttestCall {
  target: Address;
  sourceHash: Hex;
  matchType: number;
  publisher: Address;
  deadline: bigint;
  signature: Hex;
}

export const encodeAttest = (c: AttestCall): Hex =>
  encodeFunctionData({ abi: assayRegistryAbi, functionName: "attest", args: [c.target, c.sourceHash, c.matchType, c.publisher, c.deadline, c.signature] });

export interface RevokeCall {
  target: Address;
  publisher: Address;
  deadline: bigint;
  signature: Hex;
}

export const encodeRevoke = (c: RevokeCall): Hex =>
  encodeFunctionData({ abi: assayRegistryAbi, functionName: "revoke", args: [c.target, c.publisher, c.deadline, c.signature] });

export interface SetVerifierCall {
  who: Address;
  allowed: boolean;
  deadline: bigint;
  signature: Hex;
}

export const encodeSetVerifier = (c: SetVerifierCall): Hex =>
  encodeFunctionData({ abi: assayRegistryAbi, functionName: "setVerifier", args: [c.who, c.allowed, c.deadline, c.signature] });

/** A signed registry call a relayer may submit: an attestation, a revocation or an owner's setVerifier. */
export type RegistryCall = ({ kind: "attest" } & AttestCall) | ({ kind: "revoke" } & RevokeCall) | ({ kind: "setVerifier" } & SetVerifierCall);

export const encodeCall = (c: RegistryCall): Hex => (c.kind === "revoke" ? encodeRevoke(c) : c.kind === "setVerifier" ? encodeSetVerifier(c) : encodeAttest(c));

/** Reads the JSON written by `assay sign` (an attestation) or `assay revoke` (kind "revoke"). */
export function parseSignedCall(j: Record<string, unknown>): RegistryCall {
  const s = (k: string) => {
    if (typeof j[k] !== "string") throw new Error(`the signed file has no ${k}`);
    return j[k] as string;
  };
  if (j.kind === "setVerifier") {
    if (typeof j.allowed !== "boolean") throw new Error("the signed file has no allowed flag");
    return { kind: "setVerifier", who: s("who") as Address, allowed: j.allowed, deadline: BigInt(s("deadline")), signature: s("signature") as Hex };
  }
  if (j.kind === "revoke") return { kind: "revoke", target: s("target") as Address, publisher: s("publisher") as Address, deadline: BigInt(s("deadline")), signature: s("signature") as Hex };
  if (j.kind !== undefined && j.kind !== "attest") throw new Error(`unknown kind ${String(j.kind)}`);
  return { kind: "attest", target: s("target") as Address, sourceHash: s("sourceHash") as Hex, matchType: Number(j.matchType), publisher: s("publisher") as Address, deadline: BigInt(s("deadline")), signature: s("signature") as Hex };
}

/**
 * The account's spending rule (one per account, shared by every linked key). With a registry, keys may call
 * only attest, revoke and setVerifier on it, with no value. Without one (before the registry exists), keys
 * may call no contract with data: only a key with the "deploy" permission can create contracts.
 */
export function relayerSpendingRule(registry: Address | null) {
  const r = registry?.toLowerCase();
  return {
    id: "assay-relayer",
    enabled: true,
    perTxLimit: "1",
    dailyLimit: "1",
    allowedDenoms: ["uqor"],
    allowedEvmCalls: r ? [`${r}/${ATTEST_SELECTOR}`, `${r}/${REVOKE_SELECTOR}`, `${r}/${SET_VERIFIER_SELECTOR}`] : [],
  };
}

export type KeyRole = "relayer" | "deployer";

/** Links a secp256k1 key to the owner account: a "relayer" may call the registry, a "deployer" may also create contracts. */
export function buildLinkMessages(owner: string, registry: Address | null, key: Hex, expiryUnix: bigint, role: KeyRole = "relayer") {
  const proof = signAuthenticatorLinkEip191({ chainId: NET.chainId, account: owner, privateKey: key });
  return linkAuthenticatorMsgs({
    owner,
    chainId: NET.chainId,
    scheme: proof.scheme,
    pubkey: proof.pubkey,
    possessionProof: proof.possessionProof,
    permissions: role === "deployer" ? ["evm", "deploy"] : ["evm"],
    expiryUnix,
    label: role === "deployer" ? "assay-deployer" : "assay-relayer",
    spendingRule: relayerSpendingRule(registry),
  });
}

/** Unlinks a key at once. */
export function buildUnlinkMessage(owner: string, key: Hex) {
  const proof = signAuthenticatorLinkEip191({ chainId: NET.chainId, account: owner, privateKey: key });
  return revokeAuthenticatorMsg({ owner, scheme: "secp256k1", pubkey: proof.pubkey });
}

/** An in-process EIP-1193 signer for the linked key. It answers personal_sign and nothing else. */
export function localPersonalSigner(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);
  return {
    address: account.address,
    provider: {
      request: async ({ method, params }: { method: string; params?: unknown }) => {
        if (method !== "personal_sign") throw new Error(`unsupported method ${method}`);
        const [raw] = params as [Hex, string];
        return account.signMessage({ message: { raw } });
      },
    },
  };
}

export async function accountSequence(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${address}`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

type NativeMessages = Parameters<EthNativeSigner["sign"]>[0]["messages"];

/**
 * Sends native messages, hybrid-signed (classical + ML-DSA-87). A native (44'/118') account signs with its
 * cosmos secp256k1 key; a unified (44'/60') account with its eth_secp256k1 key.
 */
export async function sendNative(acc: ProjectAccount | UnifiedAccount, messages: NativeMessages, what: string): Promise<string> {
  assertBroadcastAllowed(what);
  if ("derivation" in acc && acc.derivation === "native") {
    const tx = await TxClient.connect({ rpcEndpoint: NET.rpc, signer: await directSignerFromPrivateKey(hexToBytes(acc.privateKey), "qor"), pqcKeypair: acc.pqc, rest: NET.rest });
    if (tx.senderAddress !== acc.cosmos) throw new Error("the signer does not match the project account");
    const res = await tx.signAndBroadcast(messages, "auto");
    if (res.code !== 0) throw new Error(`${what} refused, code ${res.code}: ${res.rawLog ?? ""}`);
    return res.transactionHash;
  }
  const unified = ("derivation" in acc ? acc.unified : acc) as UnifiedAccount | undefined;
  if (!unified) throw new Error("no eth_secp256k1 signer for this account");
  return sendUnified(unified, messages, what);
}

async function sendUnified(acc: UnifiedAccount, messages: NativeMessages, what: string): Promise<string> {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: "hybrid", rest: NET.rest });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const res = await signer.signAndBroadcast(transport, { chainId: NET.chainId, accountNumber, sequence, fee: NATIVE_FEE, messages });
    if (res.code !== 0) throw new Error(`${what} refused, code ${res.code}: ${res.rawLog ?? ""}`);
    return res.transactionHash;
  } finally {
    transport.disconnect();
  }
}

/** Simulates the call as `from`. A revert here costs nothing. */
export async function simulateCall(registry: Address, from: Address, call: RegistryCall): Promise<bigint> {
  const client = publicClient();
  if (call.kind === "setVerifier") {
    await client.simulateContract({ address: registry, abi: assayRegistryAbi, functionName: "setVerifier", args: [call.who, call.allowed, call.deadline, call.signature], account: from });
  } else if (call.kind === "revoke") {
    await client.simulateContract({ address: registry, abi: assayRegistryAbi, functionName: "revoke", args: [call.target, call.publisher, call.deadline, call.signature], account: from });
  } else {
    await client.simulateContract({
      address: registry,
      abi: assayRegistryAbi,
      functionName: "attest",
      args: [call.target, call.sourceHash, call.matchType, call.publisher, call.deadline, call.signature],
      account: from,
    });
  }
  const estimate = await client.estimateGas({ account: from, to: registry, data: encodeCall(call) });
  const limit = (estimate * 12n) / 10n;
  if (limit > MAX_RELAY_GAS) throw new Error(`gas estimate ${estimate} exceeds the relay limit`);
  return limit;
}

export const simulateAttest = (registry: Address, from: Address, call: AttestCall) => simulateCall(registry, from, { kind: "attest", ...call });
export const simulateRevoke = (registry: Address, from: Address, call: RevokeCall) => simulateCall(registry, from, { kind: "revoke", ...call });

/** Sends through the account's scoped EVM window. */
export async function submitViaWindow(acc: UnifiedAccount, registry: Address, call: RegistryCall): Promise<Hex> {
  const gas = await simulateCall(registry, acc.evm as Address, call);
  assertBroadcastAllowed(`${call.kind} via scoped window`);
  const hash = await walletClient(acc).sendTransaction({ to: registry, data: encodeCall(call), gas });
  const receipt = await publicClient().waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${call.kind} reverted in ${hash}`);
  return hash;
}

/** MsgExecuteEVM reports a failed call inside a code-0 transaction, so the events are checked. */
export async function assertExecutionSucceeded(txHash: string, attempts = 20, delayMs = 1500): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(`${NET.rest}/cosmos/tx/v1beta1/txs/${txHash}`);
    if (res.ok) {
      const body = (await res.json()) as { tx_response?: { code: number; events?: { type: string }[] } };
      if (body.tx_response) {
        if (body.tx_response.code !== 0) throw new Error(`transaction failed with code ${body.tx_response.code}`);
        if (body.tx_response.events?.some((e) => e.type === "abstractaccount_execution_failed")) {
          throw new Error(`execution failed inside ${txHash}; the key's nonce was consumed`);
        }
        return;
      }
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error(`could not confirm ${txHash}`);
}

/** The relayer rule lists attest, revoke and setVerifier; any other call would fail inside a paid transaction. */
export function assertRelayerRuleAllows(call: RegistryCall): void {
  const kind = (call as { kind: string }).kind;
  if (kind !== "attest" && kind !== "revoke" && kind !== "setVerifier") throw new Error(`the relayer rule does not list ${kind}`);
}

/** Sends through the linked relayer key. No EVM window is involved. */
export async function submitViaSmartAccount(feePayer: ProjectAccount | UnifiedAccount, accountCosmos: string, accountEvm: Address, relayerKey: Hex, registry: Address, call: RegistryCall): Promise<string> {
  assertRelayerRuleAllows(call);
  const gasLimit = await simulateCall(registry, accountEvm, call);
  const what = `${call.kind} via smart account`;
  assertBroadcastAllowed(what);
  const signer = localPersonalSigner(relayerKey);
  const { nonce } = await fetchAuthNonce({ rest: NET.rest, address: accountCosmos, pubkey: signer.address });
  const digestVersion = await resolveEvmAuthDigestVersion({ rest: NET.rest });
  const msg = await buildMetaMaskExecuteEvm({
    provider: signer.provider,
    address: signer.address,
    relayer: feePayer.cosmos,
    chainId: NET.chainId,
    account: accountCosmos,
    to: registry,
    value: "0",
    data: hexToBytes(encodeCall(call)),
    gasLimit,
    nonce,
    digestVersion,
  });
  const hash = await sendNative(feePayer, [msg], what);
  await assertExecutionSucceeded(hash);
  return hash;
}

/** Upper bound for a contract creation through the smart account. */
export const MAX_DEPLOY_GAS = 3_000_000n;

/**
 * Creates a contract FROM the owner account's EVM address: MsgExecuteEVM with an empty `to`, signed by a
 * linked key with the "deploy" permission. The address follows from the account's EVM nonce (CREATE):
 * the native transaction's ante step advances the shared nonce first, so the creation uses nonce + 1.
 * The address is confirmed by reading the deployed code there afterwards.
 */
export async function deployViaSmartAccount(owner: ProjectAccount, deployKey: Hex, data: Hex): Promise<{ txHash: string; address: Address; nonce: bigint }> {
  const client = publicClient();
  const estimate = await client.estimateGas({ account: owner.evm, data });
  const gasLimit = (estimate * 12n) / 10n;
  if (gasLimit > MAX_DEPLOY_GAS) throw new Error(`gas estimate ${estimate} exceeds the deploy limit`);
  const nonce = BigInt(await client.getTransactionCount({ address: owner.evm }));
  // Observed on qorechain-diana: the account's nonce is advanced by the native transaction before the call runs.
  const expected = getContractAddress({ from: owner.evm, nonce: nonce + 1n });
  assertBroadcastAllowed("deploy via smart account");
  const signer = localPersonalSigner(deployKey);
  const auth = await fetchAuthNonce({ rest: NET.rest, address: owner.cosmos, pubkey: signer.address });
  const digestVersion = await resolveEvmAuthDigestVersion({ rest: NET.rest });
  const msg = await buildMetaMaskExecuteEvm({
    provider: signer.provider,
    address: signer.address,
    relayer: owner.cosmos,
    chainId: NET.chainId,
    account: owner.cosmos,
    to: "",
    value: "0",
    data: hexToBytes(data),
    gasLimit,
    nonce: auth.nonce,
    digestVersion,
  });
  const txHash = await sendNative(owner, [msg], "deploy via smart account");
  await assertExecutionSucceeded(txHash);
  const code = await client.getCode({ address: expected });
  if (!code || code === "0x") throw new Error(`no code at the expected address ${expected} after ${txHash}; check the transaction`);
  return { txHash, address: expected, nonce: nonce + 1n };
}
