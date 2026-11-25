// README badge: what Assay knows about one address, as a small SVG. Every text is escaped.
import type { AttestationView } from "@assay/core";
import type { Hex } from "viem";

export interface Badge {
  label: string;
  message: string;
  color: string;
}

// Brand colours. Text on the coloured half is ink, except on slate.
const INK = "#0e1726";
const PAPER = "#f6f3ec";
const GREEN = "#2fbf71";
const AMBER = "#e8b339";
const RED = "#e5484d";
const GREY = "#5b6678";

/**
 * @param codeHash live code hash; null when the address has no code, undefined when the chain
 * could not be read.
 */
export function badgeFor(row: { status: "exact_match" | "match"; runtimeCodeHash: Hex } | null, codeHash: Hex | null | undefined, attestations: AttestationView[]): Badge {
  const label = "assay";
  if (!row) return { label, message: "not verified", color: GREY };
  if (codeHash === undefined) return { label, message: "chain unreachable", color: GREY };
  if (codeHash === null) return { label, message: "no code", color: RED };
  if (codeHash.toLowerCase() !== row.runtimeCodeHash.toLowerCase()) return { label, message: "code changed", color: RED };
  const match = row.status === "exact_match" ? "exact match" : "code match";
  const active = attestations.filter((a) => a.state === "active").length;
  if (active > 0) return { label, message: `${match} · attested`, color: row.status === "exact_match" ? GREEN : AMBER };
  if (attestations.some((a) => a.state === "revoked")) return { label, message: `${match} · revoked`, color: AMBER };
  return { label, message: `${match} · not attested`, color: row.status === "exact_match" ? GREEN : AMBER };
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Approximate width of 11px Verdana text. */
const width = (s: string) => Math.round([...s].reduce((w, c) => w + (/[ilj.,:·|]/.test(c) ? 3.6 : /[mwMW]/.test(c) ? 9.6 : 6.9), 0)) + 12;

export function renderBadge(b: Badge): string {
  const lw = width(b.label);
  const mw = width(b.message);
  const total = lw + mw;
  const label = escape(b.label);
  const message = escape(b.message);
  const color = /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : GREY;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${label}: ${message}">
<title>${label}: ${message}</title>
<clipPath id="r"><rect width="${total}" height="20" rx="3" fill="#fff"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="${INK}"/><rect x="${lw}" width="${mw}" height="20" fill="${color}"/></g>
<g text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
<text x="${lw / 2}" y="14" fill="${AMBER}">${label}</text><text x="${lw + mw / 2}" y="14" fill="${color === GREY ? PAPER : INK}">${message}</text>
</g>
</svg>
`;
}
