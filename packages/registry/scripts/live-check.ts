// Read-only: checks Assay's signing format against the live pqcVerify precompile with eth_call.
// Uses a throwaway key generated in memory. Sends nothing.
import { randomBytes } from "node:crypto";
import { attestDigest, attestationSignBytes, signDigest } from "@assay/core";
import { mldsa87 } from "@qorechain/pqc";
import { bytesToHex, createPublicClient, decodeFunctionResult, encodeFunctionData, http, parseAbi, type Hex } from "viem";

const abi = parseAbi(["function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)"]);
const PRECOMPILE = "0x0000000000000000000000000000000000000a01" as const;
const client = createPublicClient({ transport: http("https://evm-testnet.qore.host") });

async function verify(pubkey: Uint8Array, signature: Uint8Array, message: Uint8Array): Promise<boolean | "inactive"> {
  const data = encodeFunctionData({ abi, functionName: "pqcVerify", args: [bytesToHex(pubkey), bytesToHex(signature), bytesToHex(message)] });
  const { data: ret } = await client.call({ to: PRECOMPILE, data });
  if (!ret || ret === "0x") return "inactive";
  return decodeFunctionResult({ abi, functionName: "pqcVerify", data: ret });
}

const chainId = await client.getChainId();
if (chainId !== 9800) throw new Error(`expected chain 9800, got ${chainId}`);

const keys = mldsa87.keygen(randomBytes(32));
const other = mldsa87.keygen(randomBytes(32));
const address = "0x00000000000000000000000000000000000000a1" as const;
const digest = attestDigest({
  chainId: 9800n,
  registry: address,
  target: address,
  runtimeCodeHash: `0x${"11".repeat(32)}` as Hex,
  sourceHash: `0x${"22".repeat(32)}` as Hex,
  matchType: 2,
  publisher: address,
  nonce: 0n,
  deadline: 2_000_000_000n,
});
const message = attestationSignBytes(digest);
const signature = signDigest(keys.secretKey, digest);
const flipped = signature.slice();
flipped[100]! ^= 1;

const cases: [string, boolean | "inactive", boolean][] = [
  ["prefixed bytes, right key", await verify(keys.publicKey, signature, message), true],
  ["bare digest (prefix missing)", await verify(keys.publicKey, signature, message.slice(33)), false],
  ["wrong key", await verify(other.publicKey, signature, message), false],
  ["flipped signature bit", await verify(keys.publicKey, flipped, message), false],
];

let failed = false;
for (const [name, got, want] of cases) {
  const ok = got === want;
  failed ||= !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${got}`);
}
process.exitCode = failed ? 1 : 0;
