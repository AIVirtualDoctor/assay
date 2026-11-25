// What a stolen classical key can do: forge an attestation, or withdraw a genuine one.
// Sends no transaction on any public network.
//   local:  hardhat run scripts/leaked-key-demo.ts   (simulated chain, mock precompiles)
//   live:   ASSAY_DEMO_LIVE=1 ASSAY_REGISTRY_ADDRESS=0x.. ASSAY_NAIVE_ADDRESS=0x.. ASSAY_DEMO_TARGET=0x.. \
//           ASSAY_DEMO_PUBLISHER=0x.. ASSAY_DEMO_VERIFIER=0x.. tsx scripts/leaked-key-demo.ts
//           Uses eth_call against the real precompiles: the forged calls are simulated, not sent.
//           ASSAY_DEMO_TARGET should hold a genuine attestation by ASSAY_DEMO_PUBLISHER, so the forged
//           revoke has something to withdraw.
import { BaseError, ContractFunctionRevertedError, bytesToHex, createPublicClient, http, keccak256, toHex, type Address, type Hex } from "viem";
import { attestationSignBytes } from "@assay/core";
import { assayRegistryAbi } from "../abi.ts";

const FORGED_SOURCE = keccak256(toHex("source the publisher never signed"));
const JUNK_SIGNATURE = `0x${"42".repeat(4627)}` as Hex;

const naiveAbi = [
  { type: "function", name: "attest", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "bytes32" }, { type: "uint8" }], outputs: [] },
  { type: "function", name: "revoke", stateMutability: "nonpayable", inputs: [{ type: "address" }], outputs: [] },
] as const;
const STATE = ["none", "active", "revoked", "code changed"];

function reason(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.signature ?? r.shortMessage;
    return e.shortMessage;
  }
  return String(e);
}

async function live(): Promise<void> {
  const v = (n: string) => {
    const x = process.env[n]?.trim();
    if (!x) throw new Error(`${n} is required`);
    return x as Address;
  };
  const client = createPublicClient({ transport: http("https://evm-testnet.qore.host") });
  if ((await client.getChainId()) !== 9800) throw new Error("not the QoreChain testnet");
  const [registry, naive, target, publisher, verifier] = ["ASSAY_REGISTRY_ADDRESS", "ASSAY_NAIVE_ADDRESS", "ASSAY_DEMO_TARGET", "ASSAY_DEMO_PUBLISHER", "ASSAY_DEMO_VERIFIER"].map(v) as [Address, Address, Address, Address, Address];
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);

  await client.simulateContract({ address: naive, abi: naiveAbi, functionName: "attest", args: [target, FORGED_SOURCE, 2], account: publisher });
  console.log("control registry: forged attestation ACCEPTED (simulated)");

  for (const [label, from] of [["as the publisher", publisher], ["through a verifier", verifier]] as const) {
    try {
      await client.simulateContract({ address: registry, abi: assayRegistryAbi, functionName: "attest", args: [target, FORGED_SOURCE, 2, publisher, deadline, JUNK_SIGNATURE], account: from });
      throw new Error(`UNEXPECTED: forged attestation accepted ${label}`);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("UNEXPECTED")) throw e;
      console.log(`AssayRegistry ${label}: refused (${reason(e)})`);
    }
  }

  await client.simulateContract({ address: naive, abi: naiveAbi, functionName: "revoke", args: [target], account: publisher });
  console.log("control registry: forged revoke ACCEPTED (simulated)");
  const before = Number(await client.readContract({ address: registry, abi: assayRegistryAbi, functionName: "statusOf", args: [target, publisher] }));
  try {
    await client.simulateContract({ address: registry, abi: assayRegistryAbi, functionName: "revoke", args: [target, publisher, deadline, JUNK_SIGNATURE], account: publisher });
    throw new Error("UNEXPECTED: forged revoke accepted");
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("UNEXPECTED")) throw e;
    console.log(`AssayRegistry forged revoke: refused (${reason(e)}); the attestation stays ${STATE[before] ?? before}`);
  }
}

async function local(): Promise<void> {
  const { network } = await import("hardhat");
  const { viem, networkHelpers } = await network.create();
  const pc = await viem.getPublicClient();
  const [, verifier, victim] = await viem.getWalletClients();
  const VERIFY = "0x0000000000000000000000000000000000000a01" as const;
  const STATUS = "0x0000000000000000000000000000000000000a02" as const;
  const v = await viem.deployContract("MockPqcVerify");
  const s = await viem.deployContract("MockPqcKeyStatus");
  await networkHelpers.setCode(VERIFY, (await pc.getCode({ address: v.address }))!);
  await networkHelpers.setCode(STATUS, (await pc.getCode({ address: s.address }))!);
  const status = await viem.getContractAt("MockPqcKeyStatus", STATUS);
  await status.write.setKey([victim!.account.address, true, 1, `0x${"ab".repeat(2592)}`, true]);

  const registry = await viem.deployContract("AssayRegistry", [verifier!.account.address, verifier!.account.address]);
  const naive = await viem.deployContract("NaiveRegistry");
  const target = await viem.deployContract("MockTarget");
  const deadline = (await pc.getBlock()).timestamp + 600n;

  console.log("The attacker holds the victim's classical key and signs as the victim.\n");
  await naive.write.attest([target.address, FORGED_SOURCE, 2], { account: victim!.account });
  const rec = (await naive.read.records([target.address, victim!.account.address])) as readonly [Hex, number, boolean, boolean];
  console.log(`control registry:  forged attestation ACCEPTED, recorded source ${rec[0].slice(0, 18)}...`);

  for (const [label, from] of [["sent as the victim", victim!], ["through a verifier", verifier!]] as const) {
    try {
      await registry.write.attest([target.address, FORGED_SOURCE, 2, victim!.account.address, deadline, JUNK_SIGNATURE], { account: from.account });
      throw new Error("UNEXPECTED");
    } catch (e) {
      if (e instanceof Error && e.message === "UNEXPECTED") throw new Error(`forged attestation accepted ${label}`);
      const name = /NotVerifier|InvalidSignature/.exec(String(e))?.[0] ?? reason(e);
      console.log(`AssayRegistry:     ${label}: REFUSED (${name})`);
    }
  }
  console.log(`AssayRegistry:     attestation state for the victim: ${await registry.read.statusOf([target.address, victim!.account.address])} (0 = none)`);

  // A genuine attestation, signed with the victim's ML-DSA-87 key (approved in the mock precompile).
  const pubkey = `0x${"ab".repeat(2592)}` as Hex;
  const genuine = `0x${"5a".repeat(4627)}` as Hex;
  const realSource = keccak256(toHex("source the publisher did sign"));
  const codeHash = keccak256((await pc.getCode({ address: target.address }))!);
  const nonce = await registry.read.nonces([victim!.account.address]);
  const digest = await registry.read.hashAttest([target.address, codeHash, realSource, 2, victim!.account.address, nonce, deadline]);
  const verify = await viem.getContractAt("MockPqcVerify", VERIFY);
  await verify.write.accept([pubkey, genuine, bytesToHex(attestationSignBytes(digest))]);
  await registry.write.attest([target.address, realSource, 2, victim!.account.address, deadline, genuine], { account: verifier!.account });
  await naive.write.attest([target.address, realSource, 2], { account: victim!.account });
  console.log("\nThe victim's genuine attestation is recorded. The attacker now tries to withdraw it.\n");

  await naive.write.revoke([target.address], { account: victim!.account });
  const after = (await naive.read.records([target.address, victim!.account.address])) as readonly [Hex, number, boolean, boolean];
  console.log(`control registry:  forged revoke ACCEPTED, revoked = ${after[2]}`);
  try {
    await registry.write.revoke([target.address, victim!.account.address, deadline, JUNK_SIGNATURE], { account: victim!.account });
    throw new Error("UNEXPECTED");
  } catch (e) {
    if (e instanceof Error && e.message === "UNEXPECTED") throw new Error("forged revoke accepted");
    console.log(`AssayRegistry:     forged revoke: REFUSED (${/InvalidSignature/.exec(String(e))?.[0] ?? reason(e)})`);
  }
  console.log(`AssayRegistry:     attestation state for the victim: ${await registry.read.statusOf([target.address, victim!.account.address])} (1 = active)`);
}

(process.env.ASSAY_DEMO_LIVE ? live() : local()).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
