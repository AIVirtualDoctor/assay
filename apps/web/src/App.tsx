import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { validateAddress } from "@assay/core/browser";
import { SNAPSHOT, api, type Config } from "./api.ts";
import { ContractView } from "./ContractView.tsx";
import { Demo } from "./Demo.tsx";
import { Docs } from "./Docs.tsx";
import { Examples } from "./Examples.tsx";
import { REGISTRY, REPO, blob } from "./facts.ts";
import { Home } from "./Home.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Project } from "./Project.tsx";
import { Submit } from "./Submit.tsx";
import { ToastProvider } from "./ui.tsx";

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => { ready: Promise<unknown>; finished: Promise<unknown>; updateCallbackDone?: Promise<unknown> } };

function useHashRoute(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => {
      const apply = () => {
        flushSync(() => setHash(window.location.hash));
        // In-page anchors keep their position; new pages start at the top.
        if (!window.location.hash.includes("~")) window.scrollTo(0, 0);
      };
      const doc = document as ViewTransitionDoc;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (doc.startViewTransition && !reduce) {
        // A transition can be skipped (another navigation, a resize); the page still updates.
        const vt = doc.startViewTransition(apply);
        vt.ready.catch(() => {});
        vt.finished.catch(() => {});
        vt.updateCallbackDone?.catch(() => {});
      }
      else apply();
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#/, "") || "/";
}

const NAV: { href: string; label: string; match: (r: string) => boolean }[] = [
  { href: "#/", label: "Contracts", match: (r) => r === "/" || r.startsWith("/contract/") },
  { href: "#/examples", label: "Examples", match: (r) => r === "/examples" },
  { href: "#/demo", label: "Demo", match: (r) => r === "/demo" },
  { href: "#/docs", label: "Docs", match: (r) => r.startsWith("/docs") },
  { href: "#/project", label: "Project", match: (r) => r === "/project" },
];

const JUMPS: { href: string; label: string; icon: IconName }[] = [
  { href: `#/contract/${REGISTRY}`, label: "AssayRegistry: the attested registry", icon: "shield" },
  { href: "#/submit", label: "Verify a contract", icon: "upload" },
  { href: "#/examples", label: "Worked examples", icon: "terminal" },
  { href: "#/demo", label: "Demo video and walkthrough", icon: "play" },
  { href: "#/project", label: "Project facts, deployments and audit", icon: "layers" },
  { href: "#/docs/threat-model", label: "Threat model", icon: "lock" },
  { href: "#/docs/audit", label: "QCAI audit results", icon: "badge" },
];

/** Ctrl/⌘+K: look up an address or jump to a page. */
function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setValue("");
      setError(null);
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open]);
  const q = value.trim().toLowerCase();
  const jumps = JUMPS.filter((j) => !q || j.label.toLowerCase().includes(q));
  const go = (e: FormEvent) => {
    e.preventDefault();
    const check = validateAddress(value.trim());
    if (check.valid) {
      onClose();
      window.location.hash = `/contract/${check.hex}`;
      return;
    }
    // Not an address: Enter opens the first matching page.
    const first = /^(0x|qor1)/i.test(value.trim()) ? undefined : jumps[0];
    if (first && q) {
      onClose();
      window.location.hash = first.href.slice(1);
      return;
    }
    setError("Enter a 0x or qor1 address, or the name of a page.");
  };
  return (
    <dialog ref={ref} className="palette" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label="Search">
      <div className="palette-box">
        <form onSubmit={go} role="search">
          <Icon name="search" />
          <label className="sr" htmlFor="palette-input">Contract address or page</label>
          <input id="palette-input" autoFocus value={value} onChange={(e) => { setValue(e.target.value); setError(null); }} placeholder="Paste a 0x… or qor1… address, or type a page" spellCheck={false} autoComplete="off" />
          <kbd>Esc</kbd>
        </form>
        {error && <p className="palette-error" role="alert">{error}</p>}
        <ul>
          {jumps.map((j) => (
            <li key={j.href}><a href={j.href} onClick={onClose}><Icon name={j.icon} />{j.label}</a></li>
          ))}
        </ul>
        <div className="hint-row"><span><kbd>Enter</kbd> look up the address</span><span><kbd>Ctrl</kbd> <kbd>K</kbd> open anywhere</span></div>
      </div>
    </dialog>
  );
}

function Footer() {
  return (
    <footer className="foot">
      <div className="wrap foot-inner">
        <div>
          <a className="brand" href="#/" aria-label="Assay home"><img src="./logo-mark.svg" alt="" width="28" height="28" /><span>ASSAY</span></a>
          <p className="muted small">See the source. Know who signed it. Source verification for QoreChain contracts, with ML-DSA-87 publisher signatures checked on chain.</p>
        </div>
        <div><h3>Product</h3><a href="#/">Contracts</a><a href="#/submit">Verify a contract</a><a href="#/examples">Examples</a><a href="#/demo">Demo</a></div>
        <div><h3>Docs</h3><a href="#/docs/readme">Overview</a><a href="#/docs/threat-model">Threat model</a><a href="#/docs/audit">Audit</a><a href="#/docs/operations">Operations</a></div>
        <div><h3>Project</h3><a href={REPO} target="_blank" rel="noreferrer noopener">GitHub</a><a href="#/project">Deployments</a><a href={blob("LICENSE")} target="_blank" rel="noreferrer noopener">MIT licence</a><a href="#/docs/ai-usage">AI usage</a></div>
      </div>
      <div className="wrap foot-base">
        <span>A match proves the source compiles to the deployed code. It does not prove the code is safe.</span>
        <span>QoreChain testnet (qorechain-diana, EVM 9800)</span>
      </div>
    </footer>
  );
}

export function App() {
  const route = useHashRoute();
  const [config, setConfig] = useState<Config | null>(null);
  const [offline, setOffline] = useState(false);
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    api.config().then(setConfig).catch(() => setOffline(true));
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette(true);
      } else if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => setMenu(false), [route]);

  const path = route.split("?")[0]!;
  const contract = /^\/contract\/(.+)$/.exec(path)?.[1];
  const doc = /^\/docs(?:\/([\w-]+))?(?:~([\w-]+))?$/.exec(path);
  let page;
  let title = "See the source. Know who signed it.";
  if (contract) { page = <ContractView key={contract} address={contract} config={config} configFailed={offline} />; title = `Contract ${contract.slice(0, 10)}…`; }
  else if (path === "/submit") { page = <Submit />; title = "Verify a contract"; }
  else if (path === "/examples") { page = <Examples />; title = "Worked examples"; }
  else if (path === "/demo") { page = <Demo />; title = "Demo"; }
  else if (path === "/project") { page = <Project config={config} />; title = "Project facts"; }
  else if (doc) { page = <Docs slug={doc[1] ?? "readme"} anchor={doc[2]} />; title = "Docs"; }
  else page = <Home config={config} />;

  // Each route sets the tab title and, after the first render, moves keyboard focus to the new page.
  const first = useRef(true);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = `Assay: ${title}`;
    if (first.current) { first.current = false; return; }
    if (!doc?.[2]) mainRef.current?.focus({ preventScroll: true });
  }, [route]);

  return (
    <ToastProvider>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <header className="top">
        <div className="wrap top-inner">
          <a className="brand" href="#/" aria-label="Assay home">
            <img src="./logo-mark.svg" alt="" width="32" height="32" />
            <span>ASSAY</span>
          </a>
          <button type="button" className="search-trigger" onClick={() => setPalette(true)} aria-label="Look up a contract">
            <Icon name="search" /><span>Look up a contract: 0x… or qor1…</span><kbd>Ctrl K</kbd>
          </button>
          <nav className={menu ? "nav open" : "nav"} aria-label="Main">
            {NAV.map((n) => <a key={n.href} href={n.href} className={n.match(path) ? "on" : undefined} aria-current={n.match(path) ? "page" : undefined}>{n.label}</a>)}
            <a href="#/submit" className="nav-cta">Verify a contract</a>
          </nav>
          <button type="button" className="icon-btn menu-btn" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name={menu ? "close" : "menu"} /></button>
        </div>
      </header>
      <Palette open={palette} onClose={() => setPalette(false)} />
      {offline && <div className="banner bad" role="alert"><div className="wrap"><Icon name="alert" />{SNAPSHOT ? "The snapshot data cannot be loaded." : <span>The Assay API cannot be reached. Start it with <code>pnpm api</code>.</span>}</div></div>}
      {SNAPSHOT && config?.snapshot && (
        <div className="banner"><div className="wrap"><span className="pulse-dot" aria-hidden="true" /><span><strong>Read-only snapshot</strong> of {config.snapshot.contracts} verified contracts, taken {config.snapshot.takenAt.slice(0, 10)}. Live code, proxy slots and attestations are read from the chain on every load. Verifying and signing need a local install.</span></div></div>
      )}
      {config && !config.registryDeployed && (
        <div className="banner"><div className="wrap"><span><strong>Registry not deployed yet.</strong> Verification works today. On-chain attestations start once AssayRegistry is on testnet.</span></div></div>
      )}
      <main className="wrap" id="main" ref={mainRef} tabIndex={-1}>{page}</main>
      <Footer />
    </ToastProvider>
  );
}
