// Deploys AssayRegistry, the control registry or a compiled artifact. Without --broadcast and
// ASSAY_ALLOW_BROADCAST=yes it only prints the plan.
//   tsx --env-file=../../.env scripts/deploy.ts plan
//   ASSAY_ALLOW_BROADCAST=yes tsx --env-file=../../.env scripts/deploy.ts all --broadcast
// A native (44'/118') project account deploys through MsgExecuteEVM with the linked deployer key
// (ASSAY_DEPLOY_KEY, `relayer keygen --deployer` and `relayer link --deployer`); msg.sender and the
// contract's deployer are the account's own EVM address. A unified (44'/60') account deploys through an
// unscoped EVM window.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchAuthenticators, fetchEvmWindow, fetchPqcStatus } from "@qorechain/sdk";
import { encodeDeployData, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { NET, assertTestnet, loadAccount, publicClient, walletClient } from "./lib/account.ts";
import { assertBroadcastAllowed, broadcastAllowed } from "./lib/gate.ts";
import { deployViaSmartAccount } from "./lib/relay.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const deploymentsFile = path.resolve(here, "../../../deployments.testnet.json");

function artifact(rel: string): { abi: Abi; bytecode: Hex } {
  return JSON.parse(fs.readFileSync(path.resolve(here, "../artifacts/contracts", rel), "utf8"));
}

function readDeployments(): Record<string, unknown> {
  return fs.existsSync(deploymentsFile) ? JSON.parse(fs.readFileSync(deploymentsFile, "utf8")) : { network: NET.chainId, evmChainId: NET.evmChainId };
}

function record(name: string, entry: unknown): void {
  fs.writeFileSync(deploymentsFile, `${JSON.stringify({ ...readDeployments(), [name]: entry }, null, 2)}\n`);
}

function deployKey(): Hex {
  const k = process.env.ASSAY_DEPLOY_KEY?.trim();
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error("ASSAY_DEPLOY_KEY is not set: run `relayer keygen --deployer` and `relayer link --deployer`");
  return k as Hex;
}

async function deploy(name: string, art: { abi: Abi; bytecode: Hex }, args: unknown[]): Promise<Address> {
  assertBroadcastAllowed(`deploy ${name}`);
  const acc = await loadAccount();
  const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args });
  let address: Address;
  let tx: string;
  let blockNumber: string | null = null;
  if (acc.derivation === "native") {
    const r = await deployViaSmartAccount(acc, deployKey(), data);
    address = r.address;
    tx = r.txHash;
  } else {
    const client = publicClient();
    const wallet = walletClient(acc.unified!);
    const gas = ((await client.estimateGas({ account: wallet.account, data })) * 12n) / 10n;
    const hash = await wallet.sendTransaction({ data, gas });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`${name} deployment failed in ${hash}`);
    address = receipt.contractAddress;
    tx = hash;
    blockNumber = receipt.blockNumber.toString();
  }
  record(name, { address, deployTx: tx, ...(blockNumber ? { blockNumber } : {}), deployer: acc.evm, deployerAccount: acc.cosmos, via: acc.derivation === "native" ? "MsgExecuteEVM" : "evm-window", args: args.map(String) });
  console.log(`${name}: ${address} (tx ${tx})`);
  return address;
}

async function preflight(): Promise<void> {
  await assertTestnet();
  const acc = await loadAccount();
  const pqc = await fetchPqcStatus({ rest: NET.rest, address: acc.cosmos });
  console.log(`deployer:  ${acc.evm} (${acc.cosmos}, ${acc.derivation})`);
  console.log(`PQC key:   ${pqc.registered ? "registered" : "NOT registered"}`);
  if (acc.derivation === "native") {
    const linked = JSON.stringify(await fetchAuthenticators({ rest: NET.rest, address: acc.cosmos }), (_k, x) => (typeof x === "bigint" ? x.toString() : x)).toLowerCase();
    const key = process.env.ASSAY_DEPLOY_KEY?.trim();
    const ok = key ? linked.includes(privateKeyToAccount(key as Hex).address.slice(2).toLowerCase()) : false;
    console.log(`deployer key: ${ok ? "linked" : "not linked"}`);
    if (broadcastAllowed() && (!pqc.registered || !ok)) throw new Error("register the key and link the deployer key first");
    return;
  }
  const w = await fetchEvmWindow({ rest: NET.rest, address: acc.cosmos });
  console.log(`window:    ${w.found && w.live ? "live" : "none"}`);
  if (broadcastAllowed() && (!pqc.registered || !w.found || !w.live)) throw new Error("register the key and open an unscoped window first");
}

async function plan(): Promise<void> {
  await preflight();
  const art = artifact("AssayRegistry.sol/AssayRegistry.json");
  console.log(`AssayRegistry creation code: ${(art.bytecode.length - 2) / 2} bytes`);
  console.log(`existing deployments: ${fs.existsSync(deploymentsFile) ? "deployments.testnet.json" : "none"}`);
  console.log("Nothing was sent.");
}

async function all(): Promise<void> {
  await preflight();
  const acc = await loadAccount();
  const verifier = (process.env.ASSAY_FIRST_VERIFIER?.trim() || acc.evm) as Address;
  await deploy("AssayRegistry", artifact("AssayRegistry.sol/AssayRegistry.json"), [acc.evm, verifier]);
}

async function demo(): Promise<void> {
  await preflight();
  await deploy("NaiveRegistry", artifact("demo/NaiveRegistry.sol/NaiveRegistry.json"), []);
}

/** Deploys a contract from a compiled artifact file, e.g. the Asset Kit guard. */
async function fromArtifact(): Promise<void> {
  await preflight();
  const [, , , file, name, ...args] = process.argv.filter((a) => a !== "--broadcast");
  if (!file || !name) throw new Error("usage: deploy.ts artifact <file.json> <name> [constructor args...] --broadcast");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const bytecode = (typeof raw.bytecode === "string" ? raw.bytecode : raw.bytecode.object) as Hex;
  await deploy(name, { abi: raw.abi, bytecode }, args);
}

/** Prints the build-info file and source unit that reproduce the deployed registry. Read-only. */
async function input(): Promise<void> {
  const art = JSON.parse(fs.readFileSync(path.resolve(here, "../artifacts/contracts/AssayRegistry.sol/AssayRegistry.json"), "utf8")) as { buildInfoId: string; inputSourceName: string };
  console.log(`--input ${path.resolve(here, "../artifacts/build-info", `${art.buildInfoId}.json`)}`);
  console.log(`--file ${art.inputSourceName} --contract AssayRegistry`);
}

const commands: Record<string, () => Promise<void>> = { plan, all, demo, input, artifact: fromArtifact };
const run = commands[process.argv[2] ?? "plan"];
if (!run) {
  console.error("Use: plan | all | demo | input | artifact");
  process.exit(1);
}
run().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
