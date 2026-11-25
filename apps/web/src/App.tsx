import { useEffect, useState, type FormEvent } from "react";
import { validateAddress } from "@assay/core/browser";
import { SNAPSHOT, api, type Config } from "./api.ts";
import { ContractView } from "./ContractView.tsx";
import { Home } from "./Home.tsx";
import { Submit } from "./Submit.tsx";

function useHashRoute(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#/, "") || "/";
}

function Search() {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const go = (e: FormEvent) => {
    e.preventDefault();
    const check = validateAddress(value.trim());
    if (!check.valid) {
      setError("Enter a 0x or qor1 address.");
      return;
    }
    setError(null);
    setValue("");
    window.location.hash = `/contract/${check.hex}`;
  };
  return (
    <form className="search" onSubmit={go} role="search">
      <label className="sr" htmlFor="search">Contract address</label>
      <input id="search" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Look up a contract: 0x… or qor1…" spellCheck={false} aria-invalid={error ? true : undefined} aria-describedby={error ? "search-error" : undefined} />
      <button type="submit">Look up</button>
      {error && <span id="search-error" className="search-error" role="alert">{error}</span>}
    </form>
  );
}

export function App() {
  const route = useHashRoute();
  const [config, setConfig] = useState<Config | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    api.config().then(setConfig).catch(() => setOffline(true));
  }, []);

  const contract = /^\/contract\/(.+)$/.exec(route)?.[1];
  return (
    <>
      <header className="top">
        <div className="wrap top-inner">
          <a className="brand" href="#/" aria-label="Assay home">
            <img src="./logo-mark.svg" alt="" width="30" height="30" />
            <span>ASSAY</span>
          </a>
          <Search />
          <nav>
            <a href="#/">Contracts</a>
            <a href="#/submit" className="nav-cta">Verify a contract</a>
          </nav>
        </div>
      </header>
      {offline && <div className="banner bad" role="alert"><div className="wrap">{SNAPSHOT ? "The snapshot data cannot be loaded." : <>The Assay API cannot be reached. Start it with <code>pnpm api</code>.</>}</div></div>}
      {SNAPSHOT && config?.snapshot && (
        <div className="banner"><div className="wrap"><strong>Read-only snapshot</strong> of {config.snapshot.contracts} verified contracts, taken {config.snapshot.takenAt.slice(0, 10)}. Live code, proxy slots and attestations are read from the chain on every load. Verifying and signing need a local install.</div></div>
      )}
      {config && !config.registryDeployed && (
        <div className="banner"><div className="wrap"><strong>Registry not deployed yet.</strong> Verification works today. On-chain attestations start once AssayRegistry is on testnet.</div></div>
      )}
      <main className="wrap">
        {contract ? <ContractView key={contract} address={contract} config={config} /> : route === "/submit" ? <Submit /> : <Home />}
      </main>
      <footer className="wrap foot">
        <span>A match proves the source compiles to the deployed code. It does not prove the code is safe.</span>
        <span>QoreChain testnet (qorechain-diana, EVM 9800)</span>
      </footer>
    </>
  );
}
