// CLI commands. Signing happens here, on the publisher's machine. Nothing here sends a transaction.
import fs from "node:fs";
import { bytesToHex, hexToBytes, isHex, type Address, type Hex } from "viem";
import {
  MATCH_TYPE,
  ML_DSA_87_SIGNATURE_BYTES,
  buildAttestationRequest,
  buildRevokeRequest,
  buildSetVerifierRequest,
  deriveProjectAccount,
  parseDerivation,
  detectProxy,
  readState,
  readAttestations,
  readKeyStatus,
  readOwner,
  readHallmark,
  HALLMARK_REGISTRY,
  readVerifier,
  requireEvmAddress,
  signDigest,
  verifyContract,
  verifyDigestSignature,
  type ChainReader,
  type Compiler,
  type ProxyInfo,
} from "@assay/core";

export const ML_DSA_87_SECRET_KEY_BYTES = 4896;

export class CliError extends Error {
  constructor(message: string, readonly exitCode = 1) {
    super(message);
    this.name = "CliError";
  }
}

export interface Deps {
  chain: ChainReader;
  env: Record<string, string | undefined>;
  log: (line: string) => void;
  fetch: typeof fetch;
  compiler?: Compiler;
  now?: () => number;
}

export type Flags = Record<string, string | boolean | undefined>;

function need(flags: Flags, name: string): string {
  const v = flags[name];
  if (typeof v !== "string" || v === "") throw new CliError(`--${name} is required`, 2);
  return v;
}

function readJson(file: string): any {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new CliError(`could not read ${file}: ${e instanceof Error ? e.message : "unknown error"}`);
  }
}

function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function registryFrom(flags: Flags, deps: Deps): Address {
  const raw = (typeof flags.registry === "string" ? flags.registry : deps.env.ASSAY_REGISTRY_ADDRESS)?.trim();
  if (!raw) throw new CliError("the registry is not deployed yet: pass --registry or set ASSAY_REGISTRY_ADDRESS");
  return requireEvmAddress(raw);
}

export async function verify(flags: Flags, deps: Deps): Promise<number> {
  const address = requireEvmAddress(need(flags, "address"));
  const input = readJson(need(flags, "input"));
  const req = {
    address,
    input,
    file: need(flags, "file"),
    contract: need(flags, "contract"),
    compiler: typeof flags.compiler === "string" ? flags.compiler : undefined,
    deployTx: typeof flags["deploy-tx"] === "string" ? flags["deploy-tx"] : undefined,
    searchEvmVersions: flags["search-evm"] === true,
  };

  let summary: { status: string; sourceHash: Hex; runtimeCodeHash: Hex; compiler: string; evmVersion: string | null; creation?: { status: string } };
  if (typeof flags.api === "string") {
    const res = await deps.fetch(`${flags.api.replace(/\/$/, "")}/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req) });
    const body = (await res.json()) as typeof summary & { error?: string };
    if (!res.ok) throw new CliError(`API refused (${res.status}): ${body.error ?? "unknown error"}`);
    summary = body;
  } else {
    summary = await verifyContract(req, deps.chain, deps.compiler);
  }

  deps.log(`result:   ${summary.status}`);
  deps.log(`compiler: ${summary.compiler}${summary.evmVersion ? `, ${summary.evmVersion}` : ""}`);
  deps.log(`code:     ${summary.runtimeCodeHash}`);
  deps.log(`source:   ${summary.sourceHash}`);
  if (summary.creation) deps.log(`creation: ${summary.creation.status}`);
  if (typeof flags.out === "string") {
    writeJson(flags.out, { target: address, status: summary.status, sourceHash: summary.sourceHash, runtimeCodeHash: summary.runtimeCodeHash });
    deps.log(`wrote ${flags.out}`);
  }
  return summary.status === "mismatch" ? 3 : 0;
}

/** Loads the signing key. The value is never logged or written anywhere. */
async function loadSigner(flags: Flags, deps: Deps): Promise<{ publisher: Address; secretKey: Uint8Array }> {
  if (typeof flags["secret-key-file"] === "string") {
    const publisher = requireEvmAddress(need(flags, "publisher"));
    const text = fs.readFileSync(flags["secret-key-file"], "utf8").trim();
    const hex = (text.startsWith("0x") ? text : `0x${text}`) as Hex;
    if (!isHex(hex) || (hex.length - 2) / 2 !== ML_DSA_87_SECRET_KEY_BYTES) throw new CliError(`the key file must hold ${ML_DSA_87_SECRET_KEY_BYTES} bytes of hex`);
    return { publisher, secretKey: hexToBytes(hex) };
  }
  const mnemonic = deps.env.QORE_MNEMONIC?.trim();
  if (!mnemonic) throw new CliError("set QORE_MNEMONIC or pass --secret-key-file with --publisher");
  // The account QoreX shows for the phrase (44'/118') unless QORE_ACCOUNT_DERIVATION says otherwise.
  const account = await deriveProjectAccount(mnemonic, parseDerivation(deps.env.QORE_ACCOUNT_DERIVATION));
  return { publisher: account.evm, secretKey: account.pqc.secretKey };
}

export async function sign(flags: Flags, deps: Deps): Promise<number> {
  const registry = registryFrom(flags, deps);
  const result = typeof flags.result === "string" ? readJson(flags.result) : null;
  const target = requireEvmAddress(result?.target ?? need(flags, "target"));
  const sourceHash = (result?.sourceHash ?? need(flags, "source-hash")) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(sourceHash)) throw new CliError("source hash must be 32 bytes of hex");
  const status = (result?.status ?? need(flags, "match")) as string;
  if (status !== "exact_match" && status !== "match") throw new CliError(`cannot attest a result of "${status}"`);

  const { publisher, secretKey } = await loadSigner(flags, deps);
  const key = await readKeyStatus(deps.chain, publisher);
  if (!key.active) throw new CliError("pqcKeyStatus is not answering; try again later");
  if (!key.usable) throw new CliError(`${publisher} has no registered ML-DSA-87 key with proof of possession`);

  const hours = Number(flags["deadline-hours"] ?? 24);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 168) throw new CliError("--deadline-hours must be between 0 and 168");
  const deadline = BigInt(Math.floor((deps.now ?? Date.now)() / 1000 + hours * 3600));
  const { fields, digest } = await buildAttestationRequest(deps.chain, { registry, target, publisher, sourceHash, matchType: MATCH_TYPE[status], deadline });
  if (result?.runtimeCodeHash && result.runtimeCodeHash !== fields.runtimeCodeHash) throw new CliError("the code on chain changed since this verification");

  const signature = signDigest(secretKey, digest);
  if (!verifyDigestSignature(key.publicKey, digest, signature)) throw new CliError("this key is not the publisher's registered key");

  const signed = { registry, target, publisher, sourceHash, matchType: fields.matchType, runtimeCodeHash: fields.runtimeCodeHash, nonce: fields.nonce.toString(), deadline: deadline.toString(), digest, signature: bytesToHex(signature) };
  const out = typeof flags.out === "string" ? flags.out : "attestation.signed.json";
  writeJson(out, signed);
  deps.log(`signed for ${publisher}, nonce ${fields.nonce}, valid until ${new Date(Number(deadline) * 1000).toISOString()}`);
  deps.log(`wrote ${out} (it holds no secret)`);
  return 0;
}

/** Signs a revocation of the publisher's own attestation. Nothing is sent; a relayer submits the file. */
export async function revoke(flags: Flags, deps: Deps): Promise<number> {
  const registry = registryFrom(flags, deps);
  const target = requireEvmAddress(need(flags, "target"));
  const { publisher, secretKey } = await loadSigner(flags, deps);
  const state = await readState(deps.chain, registry, target, publisher);
  if (state === "none") throw new CliError(`${publisher} has no attestation for ${target}`);
  if (state === "revoked") throw new CliError(`the attestation by ${publisher} for ${target} is already revoked`);

  const key = await readKeyStatus(deps.chain, publisher);
  if (!key.active) throw new CliError("pqcKeyStatus is not answering; try again later");
  if (!key.usable) throw new CliError(`${publisher} has no registered ML-DSA-87 key with proof of possession`);

  const hours = Number(flags["deadline-hours"] ?? 24);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 168) throw new CliError("--deadline-hours must be between 0 and 168");
  const deadline = BigInt(Math.floor((deps.now ?? Date.now)() / 1000 + hours * 3600));
  const { fields, digest } = await buildRevokeRequest(deps.chain, { registry, target, publisher, deadline });

  const signature = signDigest(secretKey, digest);
  if (!verifyDigestSignature(key.publicKey, digest, signature)) throw new CliError("this key is not the publisher's registered key");

  const signed = { kind: "revoke", registry, target, publisher, nonce: fields.nonce.toString(), deadline: deadline.toString(), digest, signature: bytesToHex(signature) };
  const out = typeof flags.out === "string" ? flags.out : "revoke.signed.json";
  writeJson(out, signed);
  deps.log(`revocation signed for ${publisher} (attestation now ${state}), nonce ${fields.nonce}, valid until ${new Date(Number(deadline) * 1000).toISOString()}`);
  deps.log(`wrote ${out} (it holds no secret). Record it with: relayer submit ${out} --smart-account --broadcast`);
  return 0;
}

/**
 * Signs the owner's setVerifier call, which adds or removes an account allowed to submit
 * attestations. Only the registry owner's registered ML-DSA-87 key can produce it. Nothing is sent.
 */
export async function setVerifier(flags: Flags, deps: Deps): Promise<number> {
  const registry = registryFrom(flags, deps);
  const who = requireEvmAddress(need(flags, "who"));
  const raw = need(flags, "allowed");
  if (raw !== "true" && raw !== "false") throw new CliError("--allowed must be true or false", 2);
  const allowed = raw === "true";

  const { publisher, secretKey } = await loadSigner(flags, deps);
  const owner = await readOwner(deps.chain, registry);
  if (owner.toLowerCase() !== publisher.toLowerCase()) throw new CliError(`only the registry owner ${owner} can sign setVerifier; this key belongs to ${publisher}`);
  const key = await readKeyStatus(deps.chain, owner);
  if (!key.active) throw new CliError("pqcKeyStatus is not answering; try again later");
  if (!key.usable) throw new CliError(`${owner} has no registered ML-DSA-87 key with proof of possession`);

  const hours = Number(flags["deadline-hours"] ?? 24);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 168) throw new CliError("--deadline-hours must be between 0 and 168");
  const deadline = BigInt(Math.floor((deps.now ?? Date.now)() / 1000 + hours * 3600));
  const current = await readVerifier(deps.chain, registry, who);
  const { fields, digest } = await buildSetVerifierRequest(deps.chain, { registry, who, allowed, deadline });

  const signature = signDigest(secretKey, digest);
  if (!verifyDigestSignature(key.publicKey, digest, signature)) throw new CliError("this key is not the owner's registered key");

  const signed = { kind: "setVerifier", registry, who, allowed, owner, nonce: fields.nonce.toString(), deadline: deadline.toString(), digest, signature: bytesToHex(signature) };
  const out = typeof flags.out === "string" ? flags.out : "set-verifier.signed.json";
  writeJson(out, signed);
  deps.log(`setVerifier(${who}, ${allowed}) signed by the owner, nonce ${fields.nonce}, valid until ${new Date(Number(deadline) * 1000).toISOString()}`);
  deps.log(`${who} is ${current ? "" : "not "}a verifier now${current === allowed ? "; this call leaves that unchanged" : ""}`);
  deps.log(`wrote ${out} (it holds no secret). Record it with: relayer submit ${out} --smart-account --broadcast`);
  return 0;
}

export async function publish(flags: Flags, deps: Deps): Promise<number> {
  const s = readJson(need(flags, "signed"));
  if (typeof s.signature !== "string" || (s.signature.length - 2) / 2 !== ML_DSA_87_SIGNATURE_BYTES) throw new CliError("the file holds no valid signature");
  const api = need(flags, "api").replace(/\/$/, "");
  const res = await deps.fetch(`${api}/attestations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ target: s.target, publisher: s.publisher, sourceHash: s.sourceHash, matchType: s.matchType, deadline: s.deadline, signature: s.signature }),
  });
  const body = (await res.json()) as { state?: string; error?: string };
  if (!res.ok) throw new CliError(`API refused (${res.status}): ${body.error ?? "unknown error"}`);
  deps.log(`accepted: ${body.state}. The signature is checked; it is not on chain until a relayer submits it.`);
  return 0;
}

function logProxy(p: ProxyInfo, deps: Deps): void {
  if (p.kind === "none") {
    deps.log("proxy:    none detected (EIP-1967, EIP-1822, EIP-1167)");
    return;
  }
  deps.log(`proxy:    ${p.kind}, implementation ${p.implementation ?? "not set"}${p.beacon ? `, beacon ${p.beacon}` : ""}`);
  deps.log("          the logic runs from the implementation; check that address too");
}

export async function status(flags: Flags, deps: Deps): Promise<number> {
  const target = requireEvmAddress(need(flags, "address"));
  const registry = registryFrom(flags, deps);
  const list = await readAttestations(deps.chain, registry, target);
  if (list.length === 0) deps.log("no attestations on chain");
  for (const a of list) {
    deps.log(`${a.publisher}  ${a.state}  ${a.matchType}  source ${a.sourceHash}${a.keyRotated ? "  (key rotated since)" : ""}`);
  }
  logProxy(await detectProxy(deps.chain, target), deps);
  await logHallmark(target, deps);
  return 0;
}

/** Another project's record, read-only, shown for comparison. A failure to read it never fails the command. */
async function logHallmark(target: Address, deps: Deps): Promise<void> {
  try {
    const h = await readHallmark(deps.chain, target);
    if (!h) {
      deps.log(`hallmark: no record in Hallmark's registry (${HALLMARK_REGISTRY})`);
      return;
    }
    const pqc = [h.usesPqcVerify && "pqcVerify", h.usesPqcKeyStatus && "pqcKeyStatus"].filter(Boolean).join(", ") || "none";
    deps.log(`hallmark: also recorded in Hallmark: ${h.matchType} match, ${h.current ? "code unchanged" : "CODE CHANGED since"}, recorded ${new Date(h.verifiedAt * 1000).toISOString().slice(0, 10)}`);
    deps.log(`          compiler ${h.compiler}, source ${h.sourceHash}, PQC (Hallmark's flags) ${pqc}`);
    if (h.sourceUri) deps.log(`          ${h.sourceUri}`);
    if (h.claim) deps.log(`          claimed by ${h.claim.claimant}${h.claim.possessionProven ? " (ML-DSA-87 key with proof of possession)" : ""}${h.claim.repo ? `, repo ${h.claim.repo}` : ""}`);
  } catch {
    deps.log("hallmark: could not read Hallmark's registry");
  }
}

interface Bundle {
  input: unknown;
  file: string;
  contract: string;
  compiler?: string;
  /** The hash a service or file claims for this bundle; checked, never trusted. */
  claimedSourceHash?: Hex;
}

async function loadBundle(flags: Flags, deps: Deps, address: Address): Promise<Bundle> {
  if (typeof flags.bundle === "string") {
    const b = readJson(flags.bundle);
    if (typeof b?.file !== "string" || typeof b?.contract !== "string" || !b.input) throw new CliError("the bundle needs input, file and contract");
    return { input: b.input, file: b.file, contract: b.contract, compiler: typeof b.compiler === "string" ? b.compiler : undefined, claimedSourceHash: b.sourceHash };
  }
  if (typeof flags.input === "string") {
    return { input: readJson(flags.input), file: need(flags, "file"), contract: need(flags, "contract"), compiler: typeof flags.compiler === "string" ? flags.compiler : undefined };
  }
  if (typeof flags.api === "string") {
    const res = await deps.fetch(`${flags.api.replace(/\/$/, "")}/contracts/${address}/source`);
    const body = (await res.json()) as { input?: unknown; file?: string; contract?: string; compiler?: string; sourceHash?: Hex; error?: string };
    if (!res.ok || !body.input || !body.file || !body.contract) throw new CliError(`the API has no source bundle for ${address}: ${body.error ?? res.status}`);
    return { input: body.input, file: body.file, contract: body.contract, compiler: body.compiler, claimedSourceHash: body.sourceHash };
  }
  throw new CliError("pass --bundle FILE, --input FILE with --file and --contract, or --api URL", 2);
}

/**
 * Re-runs a verification locally and compares it with the chain: the recompiled code with the live
 * code, and the recomputed bundle hash with the source hash each publisher signed on chain.
 * Exit 0 when everything agrees, 3 when anything differs.
 */
export async function check(flags: Flags, deps: Deps): Promise<number> {
  const address = requireEvmAddress(need(flags, "address"));
  const bundle = await loadBundle(flags, deps, address);
  const only = typeof flags.publisher === "string" ? requireEvmAddress(flags.publisher).toLowerCase() : null;
  const problems: string[] = [];

  const r = await verifyContract(
    { address, input: bundle.input, file: bundle.file, contract: bundle.contract, compiler: bundle.compiler, searchEvmVersions: flags["search-evm"] === true },
    deps.chain,
    deps.compiler,
  );
  deps.log(`bytecode: ${r.status} (${r.compiler}${r.evmVersion ? `, ${r.evmVersion}` : ""})`);
  deps.log(`code:     ${r.runtimeCodeHash}`);
  deps.log(`source:   ${r.sourceHash} (recomputed)`);
  if (r.status === "mismatch") problems.push("the source does not compile to the code on chain");
  if (bundle.claimedSourceHash && bundle.claimedSourceHash.toLowerCase() !== r.sourceHash.toLowerCase()) {
    problems.push(`the bundle claims source hash ${bundle.claimedSourceHash}, but it hashes to ${r.sourceHash}`);
  }

  const raw = (typeof flags.registry === "string" ? flags.registry : deps.env.ASSAY_REGISTRY_ADDRESS)?.trim();
  const registry = raw ? requireEvmAddress(raw) : null;
  if (!registry) {
    deps.log("registry: not set, so no attestation was checked");
    if (only || flags["require-attestation"] === true) problems.push("no registry to check the attestation against");
  } else {
    const list = (await readAttestations(deps.chain, registry, address)).filter((a) => !only || a.publisher.toLowerCase() === only);
    if (list.length === 0) {
      deps.log(only ? `registry: no attestation by ${only}` : "registry: no attestation on chain");
      if (only || flags["require-attestation"] === true) problems.push("no attestation to check");
    }
    let good = 0;
    for (const a of list) {
      const why: string[] = [];
      if (a.state !== "active") why.push(`state ${a.state}`);
      if (a.sourceHash.toLowerCase() !== r.sourceHash.toLowerCase()) why.push("signed a different source hash");
      if (a.runtimeCodeHash.toLowerCase() !== r.runtimeCodeHash.toLowerCase()) why.push("signed different code");
      if (r.status !== "mismatch" && a.matchType !== r.status) why.push(`signed as ${a.matchType}, recompiles as ${r.status}`);
      if (why.length === 0) good++;
      deps.log(`attested: ${a.publisher}  ${why.length === 0 ? "agrees" : why.join("; ")}${a.keyRotated ? "  (key rotated since)" : ""}`);
    }
    if (list.length > 0 && good === 0) problems.push("no active attestation agrees with this bundle and the live code");
  }

  logProxy(await detectProxy(deps.chain, address), deps);
  if (problems.length > 0) {
    for (const p of problems) deps.log(`FAIL:     ${p}`);
    return 3;
  }
  deps.log("ok:       the bundle, the live code and the on-chain record agree");
  return 0;
}

export const USAGE = `assay <command>

  verify  --address A --input FILE --file UNIT --contract NAME [--compiler V]
          [--deploy-tx HASH] [--search-evm] [--api URL] [--out result.json]
  sign    (--result result.json | --target A --source-hash H --match exact_match|match)
          [--registry R] [--deadline-hours N] [--secret-key-file F --publisher A] [--out F]
  publish --signed FILE --api URL
  status  --address A [--registry R]
  check   --address A (--bundle FILE | --input FILE --file UNIT --contract NAME [--compiler V] | --api URL)
          [--registry R] [--publisher P] [--require-attestation] [--search-evm]
  revoke  --target A [--registry R] [--deadline-hours N] [--secret-key-file F --publisher A] [--out F]
  set-verifier --who A --allowed true|false [--registry R] [--deadline-hours N]
          [--secret-key-file F --publisher A] [--out F]     (registry owner only)

The key comes from QORE_MNEMONIC (the account QoreX shows for it; QORE_ACCOUNT_DERIVATION=unified for
m/44'/60') or --secret-key-file, and never leaves this machine.
The registry defaults to ASSAY_REGISTRY_ADDRESS, then to deployments.testnet.json.
Exit codes: 0 ok, 1 error, 2 usage, 3 bytecode mismatch.`;
