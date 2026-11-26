import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons.tsx";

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

/* ---------- Toast ---------- */
const ToastContext = createContext<(message: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const show = (m: string) => {
    setMessage(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 1800);
  };
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite">{message && <div className="toast" role="status"><Icon name="check" />{message}</div>}</div>
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);

export function Copy({ value, label = "Copy", what }: { value: string; label?: string; what?: string }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  return (
    <button
      type="button"
      className="ghost small"
      aria-label={what ? `${label} ${what}` : undefined}
      onClick={() => {
        const clip = navigator.clipboard;
        if (!clip) return toast("Copying is not available here");
        clip.writeText(value).then(
          () => {
            setDone(true);
            toast("Copied to clipboard");
            setTimeout(() => setDone(false), 1500);
          },
          () => toast("Could not copy: the browser refused"),
        );
      }}
    >
      <Icon name={done ? "check" : "copy"} />
      {done ? "Copied" : label}
    </button>
  );
}

export function Field({ name, value, mono = true }: { name: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="field">
      <dt>{name}</dt>
      <dd className={mono ? "mono" : undefined}>{value}</dd>
    </div>
  );
}

/* ---------- Seal: the Assay mark, drawn inline so it can animate ---------- */
export function Seal({ size = 96, mode = "draw" }: { size?: number; mode?: "draw" | "float" | "stamp" | "static" }) {
  const id = useRef(`s${Math.random().toString(36).slice(2, 8)}`).current;
  const cls = ["seal", mode === "float" ? "float" : "", mode === "stamp" ? "stamp" : ""].join(" ");
  return (
    <svg className={cls} width={size} height={size} viewBox="0 0 96 96" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="12" y1="6" x2="84" y2="90" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F8DC8C" /><stop offset="0.5" stopColor="#E8B339" /><stop offset="1" stopColor="#B07F22" />
        </linearGradient>
        <linearGradient id={`${id}c`} x1="20" y1="14" x2="76" y2="84" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#16233A" /><stop offset="1" stopColor="#0A1220" />
        </linearGradient>
      </defs>
      <polygon points="29,3 67,3 93,29 93,67 67,93 29,93 3,67 3,29" fill={`url(#${id}g)`} />
      <polygon points="31.5,9 64.5,9 87,31.5 87,64.5 64.5,87 31.5,87 9,64.5 9,31.5" fill={`url(#${id}c)`} />
      <path d="M20 34 L76 34 M16 48 L80 48 M20 62 L76 62 M34 18 L34 78 M48 14 L48 82 M62 18 L62 78" stroke="#E8B339" strokeOpacity="0.14" strokeWidth="1" />
      <polygon points="33,14.5 63,14.5 81.5,33 81.5,63 63,81.5 33,81.5 14.5,63 14.5,33" fill="none" stroke={`url(#${id}g)`} strokeOpacity="0.55" strokeWidth="1.5" />
      <path className={mode === "static" ? undefined : "seal-check"} d="M28.5 49.5 L42 63 L68.5 34.5" fill="none" stroke={`url(#${id}g)`} strokeWidth="8.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ---------- Counter: counts up once it scrolls into view ---------- */
export function Counter({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || typeof IntersectionObserver === "undefined") {
      setShown(value);
      return;
    }
    let frame = 0;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / 1100);
        setShown(Math.round(value * (1 - Math.pow(1 - t, 3))));
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [value]);
  return <span ref={ref}>{shown}</span>;
}

export function Skeleton({ h = 16, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} aria-hidden="true" />;
}

export function Loading({ lines = 4 }: { lines?: number }) {
  return (
    <div className="card stack" aria-busy="true" aria-label="Loading">
      <Skeleton h={26} w="45%" />
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} w={`${90 - i * 12}%`} />)}
    </div>
  );
}

export function SectionHead({ eyebrow, icon, title, lead, children }: { eyebrow: string; icon?: IconName; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="section-head scroll-in">
      <div>
        <span className="eyebrow">{icon && <Icon name={icon} />}{eyebrow}</span>
        <h2>{title}</h2>
        {lead && <p className="lead">{lead}</p>}
      </div>
      {children}
    </div>
  );
}

/** A terminal window showing real command output. Lines starting with "ok" or "FAIL" are coloured. */
export function Terminal({ title, command, output }: { title: string; command: string; output: string }) {
  const lines = output.split("\n");
  return (
    <div className="term">
      <div className="term-bar"><i /><i /><i /><span>{title}</span></div>
      <pre tabIndex={0}>
        <span className="ln-cmd">$ {command}</span>
        {"\n"}
        {lines.map((l, i) => (
          <span key={i} className={/^FAIL|mismatch|ACCEPTED|exit code 3/.test(l) ? "ln-bad" : /^(ok|exit code 0)|refused|agrees|active/.test(l) ? "ln-ok" : undefined}>
            {l}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}
