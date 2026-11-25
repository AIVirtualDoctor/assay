// Bytecode comparison. Hex strings here are lower-case and carry no 0x prefix.

export type MatchStatus = "exact_match" | "match" | "mismatch";

export interface ByteRange {
  start: number;
  length: number;
}

export type ImmutableReferences = Record<string, ByteRange[]>;
export type LinkReferences = Record<string, Record<string, ByteRange[]>>;

export interface RuntimeComparison {
  status: MatchStatus;
  onchainBytes: number;
  compiledBytes: number;
  immutableSlots: number;
  immutables: Record<string, string>;
  libraries: Record<string, string>;
  /** True when the deployed library call-protection address was masked. */
  callProtection: boolean;
  metadata: { onchain: string; compiled: string; identical: boolean };
  firstDiffByte?: number;
  differingBytes?: number;
}

export const strip0x = (hex: string): string => (hex.startsWith("0x") ? hex.slice(2) : hex).toLowerCase();

/**
 * Splits the CBOR metadata trailer from code. Solidity appends a CBOR map and
 * its two-byte big-endian length. Only a well-formed map with a known first key
 * counts, so ordinary trailing code is never treated as metadata.
 */
export function splitMetadata(hex: string): { code: string; meta: string } {
  if (hex.length < 4) return { code: hex, meta: "" };
  const len = parseInt(hex.slice(-4), 16) * 2;
  if (len === 0 || len + 4 > hex.length) return { code: hex, meta: "" };
  const meta = hex.slice(hex.length - 4 - len, hex.length - 4);
  if (!isSolidityCbor(meta)) return { code: hex, meta: "" };
  return { code: hex.slice(0, hex.length - 4 - len), meta: meta + hex.slice(-4) };
}

/** Accepts a definite-length CBOR map whose keys are the ones solc emits. */
export function isSolidityCbor(hex: string): boolean {
  const bytes = Buffer.from(hex, "hex");
  if (bytes.length < 2) return false;
  const head = bytes[0]!;
  if (head < 0xa1 || head > 0xa4) return false;
  const entries = head - 0xa0;
  const knownKeys = new Set(["ipfs", "bzzr0", "bzzr1", "solc", "experimental"]);
  let i = 1;
  for (let n = 0; n < entries; n++) {
    const keyHead = bytes[i++];
    if (keyHead === undefined || keyHead < 0x60 || keyHead > 0x77) return false;
    const keyLen = keyHead - 0x60;
    if (i + keyLen > bytes.length) return false;
    const key = bytes.subarray(i, i + keyLen).toString("utf8");
    if (!knownKeys.has(key)) return false;
    i += keyLen;
    const valueHead = bytes[i++];
    if (valueHead === undefined) return false;
    if (valueHead === 0xf4 || valueHead === 0xf5) continue; // booleans
    const major = valueHead >> 5;
    if (major !== 2 && major !== 3) return false;
    let valueLen = valueHead & 0x1f;
    if (valueLen === 24) {
      const ext = bytes[i++];
      if (ext === undefined) return false;
      valueLen = ext;
    } else if (valueLen > 24) {
      return false;
    }
    if (i + valueLen > bytes.length) return false;
    i += valueLen;
  }
  return i === bytes.length;
}

export function maskRanges(hex: string, ranges: readonly ByteRange[]): string {
  if (ranges.length === 0) return hex;
  const chars = hex.split("");
  for (const { start, length } of ranges) {
    for (let i = start * 2; i < (start + length) * 2 && i < chars.length; i++) chars[i] = "0";
  }
  return chars.join("");
}

export function firstDiff(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 2) {
    if (a.slice(i, i + 2) !== b.slice(i, i + 2)) return i / 2;
  }
  return a.length === b.length ? -1 : n / 2;
}

export function countDiffBytes(a: string, b: string): number {
  let d = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 2) if (a.slice(i, i + 2) !== b.slice(i, i + 2)) d++;
  return d + Math.abs(a.length - b.length) / 2;
}

/** Replaces unlinked library placeholders (__$...$__) with zero bytes. */
export function zeroPlaceholders(hex: string): string {
  return hex.replace(/__\$[0-9a-fA-F]{34}\$__/g, "0".repeat(40)).toLowerCase();
}

const CALL_PROTECTION = new RegExp(`^73${"0".repeat(40)}3014`);

export interface CompareOptions {
  immutableReferences?: ImmutableReferences;
  linkReferences?: LinkReferences;
}

/**
 * Compares deployed runtime code with compiler output.
 *
 * exact_match: identical after masking immutables, library addresses and
 * library call protection, including the metadata hash.
 * match: the executable code is identical but the metadata differs. The two
 * trailers must have the same length, so extra bytes cannot hide in one.
 */
export function compareRuntime(onchainRaw: string, compiledRaw: string, opts: CompareOptions = {}): RuntimeComparison {
  const onchain = strip0x(onchainRaw);
  const compiled = zeroPlaceholders(strip0x(compiledRaw));
  const immutableRanges = Object.values(opts.immutableReferences ?? {}).flat();
  const linkRanges = Object.values(opts.linkReferences ?? {}).flatMap((file) => Object.values(file).flat());
  const callProtection = CALL_PROTECTION.test(compiled) && onchain.length === compiled.length;
  const ranges = [...immutableRanges, ...linkRanges, ...(callProtection ? [{ start: 1, length: 20 }] : [])];

  const maskedOnchain = maskRanges(onchain, ranges);
  const maskedCompiled = maskRanges(compiled, ranges);
  const so = splitMetadata(maskedOnchain);
  const sc = splitMetadata(maskedCompiled);

  const base = {
    onchainBytes: onchain.length / 2,
    compiledBytes: compiled.length / 2,
    immutableSlots: immutableRanges.length,
    immutables: readRanges(onchain, opts.immutableReferences ?? {}),
    libraries: readLibraries(onchain, opts.linkReferences ?? {}),
    callProtection,
    metadata: { onchain: so.meta, compiled: sc.meta, identical: so.meta === sc.meta },
  };

  if (maskedOnchain === maskedCompiled) return { ...base, status: "exact_match" };
  if (so.code === sc.code && so.meta.length > 0 && so.meta.length === sc.meta.length) {
    return { ...base, status: "match" };
  }
  return {
    ...base,
    status: "mismatch",
    firstDiffByte: firstDiff(so.code, sc.code),
    differingBytes: countDiffBytes(so.code, sc.code),
  };
}

function readRanges(hex: string, refs: ImmutableReferences): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, ranges] of Object.entries(refs)) {
    const first = ranges[0];
    if (first) out[id] = "0x" + hex.slice(first.start * 2, (first.start + first.length) * 2);
  }
  return out;
}

function readLibraries(hex: string, refs: LinkReferences): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [file, libs] of Object.entries(refs)) {
    for (const [name, ranges] of Object.entries(libs)) {
      const first = ranges[0];
      if (first) out[`${file}:${name}`] = "0x" + hex.slice(first.start * 2, (first.start + first.length) * 2);
    }
  }
  return out;
}
