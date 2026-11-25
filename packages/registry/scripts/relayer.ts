// Links locked-down keys to the project account and submits signed registry calls.
//   status                                  read-only
//   keygen [--deployer] [--new]             create ASSAY_RELAYER_KEY (or ASSAY_DEPLOY_KEY) in .env, never printed
//   link [--deployer] --broadcast           link the key; a deployer key may also create contracts
//   unlink [--deployer] --broadcast         unlink the key at once
//   fund <uqor> --broadcast                 send QOR to the same phrase's EVM-lane account (44'/60')
//   submit <file> --window|--smart-account --broadcast
// <file> is the JSON written by `assay sign` (attest), `assay revoke` (revoke) or `assay set-verifier`.
// --smart-account sends from the project account through the relayer key (MsgExecuteEVM).
// --window sends from the EVM-lane account through its scoped EVM window; it must be a verifier.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchAuthenticators, fetchSpendingRules } from "@qorechain/sdk";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { NET, assertTestnet, loadAccount, loadEvmLaneAccount } from "./lib/account.ts";
import { assertBroadcastAllowed } from "./lib/gate.ts";
import {
  assertRelayerRuleAllows,
  buildLinkMessages,
  buildUnlinkMessage,
  parseSignedCall,
  relayerSpendingRule,
  sendNative,
  simulateCall,
  submitViaSmartAccount,
  submitViaWindow,
  type RegistryCall,
} from "./lib/relay.ts";

const deployerFlag = () => process.argv.includes("--deployer");
const keyVar = () => (deployerFlag() ? "ASSAY_DEPLOY_KEY" : "ASSAY_RELAYER_KEY");

function registryAddress(): Address {
  const a = process.env.ASSAY_REGISTRY_ADDRESS?.trim();
  if (!a) throw new Error("ASSAY_REGISTRY_ADDRESS is not set: the registry is not deployed yet");
  return a as Address;
}

function linkedKey(name = keyVar()): Hex {
  const k = process.env[name]?.trim();
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error(`${name} must be 0x followed by 64 hex characters`);
  return k as Hex;
}

/** JSON for display: the SDK returns bigint fields, which JSON.stringify refuses. */
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

async function status(): Promise<void> {
  await assertTestnet();
  const acc = await loadAccount();
  console.log(`account: ${acc.cosmos} (EVM ${acc.evm}, ${acc.derivation})`);
  console.log("authenticators:", show(await fetchAuthenticators({ rest: NET.rest, address: acc.cosmos })));
  console.log("spending rules:", show(await fetchSpendingRules({ rest: NET.rest, address: acc.cosmos })));
  if (process.env.ASSAY_REGISTRY_ADDRESS) console.log("intended rule:", show(relayerSpendingRule(registryAddress())));
}

async function link(): Promise<void> {
  assertBroadcastAllowed("link key");
  await assertTestnet();
  const acc = await loadAccount();
  const deployer = deployerFlag();
  const days = BigInt(process.env.ASSAY_RELAYER_DAYS ?? (deployer ? "1" : "14"));
  const expiry = BigInt(Math.floor(Date.now() / 1000)) + days * 86_400n;
  // The rule is the account's: before the registry exists it allows no contract call, only deploys.
  const registry = process.env.ASSAY_REGISTRY_ADDRESS?.trim() ? registryAddress() : null;
  const msgs = buildLinkMessages(acc.cosmos, registry, linkedKey(), expiry, deployer ? "deployer" : "relayer");
  console.log(`linked ${deployer ? "deployer" : "relayer"} key ${privateKeyToAccount(linkedKey()).address}: ${await sendNative(acc, msgs, "link key")}`);
}

async function unlink(): Promise<void> {
  assertBroadcastAllowed("unlink key");
  await assertTestnet();
  const acc = await loadAccount();
  console.log(`unlinked ${privateKeyToAccount(linkedKey()).address}: ${await sendNative(acc, [buildUnlinkMessage(acc.cosmos, linkedKey())], "unlink key")}`);
}

/** Funds the EVM-lane account of the same phrase, which submits through a scoped window. */
async function fund(): Promise<void> {
  const amount = process.argv[3];
  if (!amount || !/^\d+$/.test(amount)) throw new Error("usage: relayer.ts fund <uqor> --broadcast");
  if (BigInt(amount) > 2_000_000n) throw new Error("refusing to send more than 2 QOR");
  assertBroadcastAllowed("fund EVM-lane account");
  await assertTestnet();
  const acc = await loadAccount();
  const lane = await loadEvmLaneAccount();
  if (lane.cosmos === acc.cosmos) throw new Error("the project account is already the EVM-lane account");
  const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: acc.cosmos, toAddress: lane.cosmos, amount: [{ denom: "uqor", amount }] } };
  console.log(`sent ${amount} uqor to ${lane.cosmos} (EVM ${lane.evm}): ${await sendNative(acc, [msg], "fund EVM-lane account")}`);
}

const readCall = (file: string): RegistryCall => parseSignedCall(JSON.parse(fs.readFileSync(file, "utf8")));

async function submit(): Promise<void> {
  await assertTestnet();
  const file = process.argv[3];
  if (!file || file.startsWith("--")) throw new Error("usage: relayer.ts submit <signed.json> --window|--smart-account [--broadcast]");
  const registry = registryAddress();
  const call = readCall(file);
  if (process.argv.includes("--smart-account")) {
    assertRelayerRuleAllows(call);
    const acc = await loadAccount();
    console.log(`${call.kind}: simulation as ${acc.evm} passed, gas limit ${await simulateCall(registry, acc.evm, call)}`);
    console.log(`tx: ${await submitViaSmartAccount(acc, acc.cosmos, acc.evm, linkedKey("ASSAY_RELAYER_KEY"), registry, call)}`);
  } else if (process.argv.includes("--window")) {
    const lane = await loadEvmLaneAccount();
    console.log(`${call.kind}: simulation as ${lane.evm} passed, gas limit ${await simulateCall(registry, lane.evm as Address, call)}`);
    console.log(`tx: ${await submitViaWindow(lane, registry, call)}`);
  } else {
    throw new Error("choose --window or --smart-account");
  }
}

/** Read-only: saves a signature collected by the API (for example from QoreX) for `submit`. */
async function pending(): Promise<void> {
  const [, , , api, target, out] = process.argv;
  if (!api || !target || !out) throw new Error("usage: relayer.ts pending <api url> <target> <out.json>");
  const res = await fetch(`${api.replace(/\/$/, "")}/contracts/${target}`);
  if (!res.ok) throw new Error(`API answered ${res.status}`);
  const page = (await res.json()) as { pendingAttestations?: { target: string; publisher: string; sourceHash: string; matchType: number; nonce: string; deadline: string; signature: string }[] };
  const first = page.pendingAttestations?.[0];
  if (!first) {
    console.log("nothing is waiting to be recorded for this contract");
    return;
  }
  fs.writeFileSync(out, `${JSON.stringify(first, null, 2)}\n`);
  console.log(`wrote ${out} for publisher ${first.publisher}, nonce ${first.nonce}`);
}

/** Creates a key in the git-ignored .env. The key itself is never printed. --new replaces an existing one. */
async function keygen(): Promise<void> {
  const name = keyVar();
  const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env");
  const text = fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : "";
  const present = new RegExp(`^${name}="?0x[0-9a-fA-F]{64}"?\\s*$`, "m").test(text);
  if (present && !process.argv.includes("--new")) {
    console.log(`${name} is already set; nothing changed (--new replaces it).`);
    return;
  }
  const key = `0x${randomBytes(32).toString("hex")}` as Hex;
  const line = `${name}="${key}"`;
  const re = new RegExp(`^${name}=.*$`, "m");
  const next = re.test(text) ? text.replace(re, line) : `${text.replace(/\s*$/, "")}\n${line}\n`;
  fs.writeFileSync(envFile, next, { mode: 0o600 });
  console.log(`${name} created in .env; its address is ${privateKeyToAccount(key).address}`);
}

const commands: Record<string, () => Promise<void>> = { status, keygen, link, unlink, fund, pending, submit };
const run = commands[process.argv[2] ?? "status"];
if (!run) {
  console.error("Use: status | keygen | link | unlink | fund | pending | submit");
  process.exit(1);
}
run().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
