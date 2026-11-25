// Reads the SPDX licence identifiers that source files declare. Used to decide whether a bundle may be
// republished (for example in a static snapshot). A file without an identifier is never republished.

/** Licences under which Assay republishes third-party source text. */
export const REPUBLISHABLE_LICENSES = new Set(["MIT", "Apache-2.0"]);

export interface SourceLicense {
  /** Identifier expression per file; null when the file declares none. */
  files: Record<string, string | null>;
  /** Distinct expressions found. */
  licenses: string[];
  /** Every file allows republishing under MIT or Apache-2.0. */
  republishable: boolean;
}

const SPDX = /SPDX-License-Identifier:\s*([A-Za-z0-9.+\-() ]+?)\s*(?:\*\/|$)/m;

/** True when an expression can be satisfied with MIT and Apache-2.0 alone. */
export function expressionAllows(expression: string, allowed: Set<string> = REPUBLISHABLE_LICENSES): boolean {
  const e = expression.replace(/[()]/g, " ").trim();
  if (!e) return false;
  return e.split(/\s+OR\s+/).some((alt) => alt.split(/\s+AND\s+/).every((id) => allowed.has(id.trim())));
}

export function sourceLicense(sources: Record<string, { content: string }>): SourceLicense {
  const files: SourceLicense["files"] = {};
  for (const [name, s] of Object.entries(sources)) files[name] = SPDX.exec(s.content)?.[1]?.trim() ?? null;
  const values = Object.values(files);
  return {
    files,
    licenses: [...new Set(values.filter((v): v is string => v !== null))].sort(),
    republishable: values.length > 0 && values.every((v) => v !== null && expressionAllows(v)),
  };
}

/** A licence notice that covers a group of republished files: full text, copyright line and origin. */
export interface LicenseNotice {
  /** What the files are, for display: the project or library name. */
  name: string;
  /** SPDX identifier of the licence. */
  spdx: string;
  /** The copyright line found in the licence, notice or file. Republishing needs one. */
  copyright: string | null;
  /** Full licence text, and the NOTICE file where there is one. */
  text: string;
  /** Where the files come from: repository URL. */
  origin: string;
  /** Commit (or release tag) of the files. */
  commit: string;
  /** Path prefixes of the compiler input this notice covers. */
  prefixes: string[];
}

/** Where a contract's source comes from, with the notices of every part of it. */
export interface Provenance {
  repo: string;
  commit: string;
  notices: LicenseNotice[];
}

// A line that starts with "Copyright" and names someone; licence templates ("[yyyy]", "<year>") do not count.
// Case-sensitive on purpose: licence texts use "copyright notice", "copyright owner" in running prose.
const COPYRIGHT = /^[ \t]*(?:\/\/+|\/?\*+|#)?[ \t]*(?:Copyright|COPYRIGHT)[ \t]+(?![[<])(?!(?:notice|owner|holders?|license|and|statement)\b)(?:\([cC]\)[ \t]*|©[ \t]*)?(?![[<])[A-Za-z0-9][^\n]*/m;

/** The first real copyright line of a text, or null. Licence templates do not count. */
export function copyrightLine(text: string): string | null {
  const m = COPYRIGHT.exec(text);
  return m ? m[0].replace(/^[ \t]*(?:\/\/+|\/?\*+|#)?[ \t]*/, "").trim() : null;
}

export interface Attribution {
  /** Index into the notices per file, or null when no notice with a copyright line covers the file. */
  files: Record<string, number | null>;
  /** Files that cannot be republished. */
  missing: string[];
  /** Every file has an SPDX identifier that allows MIT or Apache-2.0, and a notice with a copyright line. */
  republishable: boolean;
}

/**
 * Maps every file of a compiler input to the licence notice that covers it (longest matching path prefix).
 * A file is covered only when the notice has a copyright line, or the file itself carries one.
 */
export function attributeSources(sources: Record<string, { content: string }>, provenance: Provenance | null | undefined): Attribution {
  const spdx = sourceLicense(sources);
  const files: Attribution["files"] = {};
  const missing: string[] = [];
  for (const [name, s] of Object.entries(sources)) {
    let best: number | null = null;
    let len = -1;
    provenance?.notices.forEach((n, i) => {
      for (const p of n.prefixes) if (name.startsWith(p) && p.length > len) [best, len] = [i, p.length];
    });
    const notice = best === null ? null : provenance!.notices[best]!;
    const covered = notice !== null && (notice.copyright !== null || copyrightLine(s.content) !== null);
    const allowed = spdx.files[name] !== null && expressionAllows(spdx.files[name]!);
    files[name] = covered ? best : null;
    if (!covered || !allowed) missing.push(name);
  }
  return { files, missing, republishable: spdx.republishable && missing.length === 0 && Object.keys(sources).length > 0 };
}
