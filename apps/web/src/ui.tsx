import { useState } from "react";

export const short = (a: string) => `${a.slice(0, 10)}…${a.slice(-6)}`;

const LABELS = {
  exact_match: ["Exact match", "good", "Code and metadata hash are identical to the compiler output."],
  match: ["Code match", "warn", "The executable code is identical. The metadata hash differs, so comments or file names may not be the originals."],
  mismatch: ["No match", "bad", "This source does not compile to the code on chain."],
} as const;

export function MatchBadge({ status }: { status: keyof typeof LABELS }) {
  const [label, tone, title] = LABELS[status];
  return <span className={`badge ${tone}`} title={title}>{label}</span>;
}

export function Copy({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ghost small"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

export function Field({ name, value, mono = true }: { name: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="field">
      <dt>{name}</dt>
      <dd className={mono ? "mono" : undefined}>{value}</dd>
    </div>
  );
}
