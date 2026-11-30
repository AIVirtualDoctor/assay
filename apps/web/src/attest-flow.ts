// Browser signing with QoreX. Any wallet output is checked locally before it is submitted.
import { hexToBytes, bytesToHex, type Address, type Hex } from "viem";
import { ML_DSA_87_SIGNATURE_BYTES, SIGNING_CHAIN_ID, readKeyStatus, requireEvmAddress, verifyDigestSignature, type ChainReader } from "@assay/core/browser";

export interface WalletLike {
  enable(chainId: string): Promise<unknown>;
  getKey(chainId: string): Promise<{ bech32Address: string }>;
  signArbitrary(chainId: string, signer: string, data: string | Uint8Array): Promise<unknown>;
}

export interface Prepared {
  digest: Hex;
  target: string;
  publisher: string;
  sourceHash: Hex;
  matchType: number;
  nonce: string;
  deadline: string;
  registry: string;
}

export type FlowErrorCode = "no_wallet" | "wallet_refused" | "no_pq_signature" | "key_not_usable" | "signature_mismatch" | "api_refused";

export class FlowError extends Error {
  constructor(readonly code: FlowErrorCode, message: string) {
    super(message);
    this.name = "FlowError";
  }
}

function base64ToBytes(value: string): Uint8Array {
  const bin = atob(value);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Reads the ML-DSA-87 signature out of a QoreSign message-signature object. */
export function extractPqSignature(out: unknown): Uint8Array {
  const pq = (out as { pq?: { signature?: unknown } } | null)?.pq;
  if (typeof pq?.signature !== "string") throw new FlowError("no_pq_signature", "The wallet returned no ML-DSA-87 signature.");
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(pq.signature);
  } catch {
    throw new FlowError("no_pq_signature", "The wallet's signature is not valid base64.");
  }
  if (bytes.length !== ML_DSA_87_SIGNATURE_BYTES) throw new FlowError("no_pq_signature", `Expected a ${ML_DSA_87_SIGNATURE_BYTES}-byte signature, got ${bytes.length}.`);
  return bytes;
}

export interface FlowDeps {
  wallet: WalletLike | undefined;
  chain: ChainReader;
  prepare(target: string, publisher: Address): Promise<Prepared>;
  submit(body: { target: string; publisher: string; sourceHash: Hex; matchType: number; deadline: string; signature: Hex }): Promise<{ state: string }>;
  onStep?: (step: string) => void;
}

export async function signAttestationInWallet(target: string, deps: FlowDeps): Promise<{ state: string; publisher: Address }> {
  const { wallet, chain } = deps;
  if (!wallet) throw new FlowError("no_wallet", "QoreX was not found in this browser.");
  deps.onStep?.("Connecting to QoreX");
  let signer: string;
  try {
    await wallet.enable(SIGNING_CHAIN_ID);
    signer = (await wallet.getKey(SIGNING_CHAIN_ID)).bech32Address;
  } catch (e) {
    throw new FlowError("wallet_refused", e instanceof Error ? e.message : "QoreX refused the connection.");
  }
  const publisher = requireEvmAddress(signer);

  deps.onStep?.("Checking your registered key");
  const key = await readKeyStatus(chain, publisher);
  if (!key.usable) throw new FlowError("key_not_usable", "This account has no registered ML-DSA-87 key with proof of possession.");

  deps.onStep?.("Preparing the attestation");
  const p = await deps.prepare(target, publisher);

  deps.onStep?.("Waiting for your signature in QoreX");
  let raw: unknown;
  try {
    raw = await wallet.signArbitrary(SIGNING_CHAIN_ID, signer, hexToBytes(p.digest));
  } catch (e) {
    throw new FlowError("wallet_refused", e instanceof Error ? e.message : "QoreX refused to sign.");
  }
  const signature = extractPqSignature(raw);

  deps.onStep?.("Checking the signature");
  if (!verifyDigestSignature(key.publicKey, p.digest, signature)) {
    throw new FlowError("signature_mismatch", "The wallet's signature does not verify over the attestation bytes, so it was not submitted.");
  }

  deps.onStep?.("Submitting");
  const res = await deps.submit({ target: p.target, publisher: p.publisher, sourceHash: p.sourceHash, matchType: p.matchType, deadline: p.deadline, signature: bytesToHex(signature) });
  return { state: res.state, publisher };
}

/**
 * The command a publisher can run when browser signing is unavailable. The source hash and match kind come from the
 * contract's verification; without one they stay as placeholders rather than a guessed value.
 */
export const cliFallback = (target: string, registry: string | null, verified: { sourceHash: string; status: "exact_match" | "match" } | null = null) =>
  `pnpm assay sign --target ${target} --source-hash ${verified?.sourceHash ?? "<hash>"} --match ${verified?.status ?? "<exact_match|match>"} --registry ${registry ?? "<registry>"}\npnpm assay publish --signed attestation.signed.json --api <api url>`;
