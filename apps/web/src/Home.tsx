import { useEffect, useMemo, useState } from "react";
import { SNAPSHOT, api, type Config, type ContractSummary } from "./api.ts";
import { GUARD, NETWORK, REGISTRY } from "./facts.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Copy, Counter, MatchBadge, SectionHead, Seal, Skeleton, short } from "./ui.tsx";

interface FestChecks {
  checkedAt: string;
  matched: number;
  exact: number;
  mismatched: number;
  noPublicSource: number;
  notReproduced?: number;
  pqcCheckedAt?: string;
  contracts: { name: string; address: string; status: string; compiler?: string; team?: string; repo?: string; pqc?: { pqcVerify: boolean; pqcKeyStatus: boolean } }[];
}

/** Only for contracts whose source matched; anything else has nothing verified to describe. */
function pqcCell(p: FestChecks["contracts"][number]["pqc"]): string {
  if (!p) return "";
  const used = [p.pqcVerify && "verify", p.pqcKeyStatus && "keyStatus"].filter(Boolean);
  return used.length ? used.join(" + ") : "none found";
}

const STEPS: { title: string; body: string }[] = [
  { title: "Compile", body: "Submit the exact compiler input. Assay recompiles it with an official, checksum-verified solc." },
  { title: "Compare", body: "The output is compared with the code on chain: exact match (metadata too) or code match. Immutables and libraries are handled." },
  { title: "Sign", body: "The publisher signs the result with the ML-DSA-87 key registered to their account, from the CLI. A QoreX path is built in for wallets that can sign messages." },
  { title: "Record", body: "AssayRegistry reads the key with pqcKeyStatus and checks the signature with pqcVerify before it records anything." },
];

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  { icon: "terminal", title: "assay check", body: "Anyone re-runs a verification from a bundle against the live code and the on-chain record. No API, no key. Exit 0 or 3." },
  { icon: "shield", title: "Post-quantum attestations", body: "attest, revoke and setVerifier need an ML-DSA-87 signature. A stolen classical key alone cannot forge any of them." },
  { icon: "lock", title: "Scoped EVM window", body: "The verifier's window lists only AssayRegistry as an allowed target; an out-of-scope call through it was refused." },
  { icon: "layers", title: "Proxy detection", body: "EIP-1967 (implementation and beacon), EIP-1822 and EIP-1167, so an attestation never hides upgradeable logic." },
  { icon: "cpu", title: "Crypto inventory", body: "A CycloneDX CBOM of the verified source (QoreScan), plus which PQC precompiles the live code references." },
  { icon: "bot", title: "MCP tools for agents", body: "Two read-only tools added to QoreChain's MCP server: get_verification and list_attestations." },
  { icon: "badge", title: "README badges", body: "An SVG badge per contract that re-reads the live code and the registry on every request." },
  { icon: "eye", title: "Public contract pages", body: "Source, ABI, settings and who signed, with the live code hash re-checked on every load." },
];

const AUDIENCE: { icon: IconName; title: string; body: string }[] = [
  { icon: "users", title: "Users", body: "See the source before you sign a transaction, and who stands behind it." },
  { icon: "search", title: "Auditors", body: "Know the code you reviewed is the code that runs, and be told when it changes." },
  { icon: "file", title: "dApp builders", body: "Publish once, sign with your post-quantum key, show a live badge." },
  { icon: "bot", title: "AI agents", body: "Look up a contract's verification and signers over MCP before acting on it." },
];

type Filter = "all" | "exact_match" | "match" | "other";

function FestTable({ fest }: { fest: FestChecks }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return fest.contracts.filter((c) => {
      const kind = c.status === "exact_match" || c.status === "match" ? c.status : "other";
      if (filter !== "all" && kind !== filter) return false;
      return !needle || [c.name, c.team, c.address].some((v) => v?.toLowerCase().includes(needle));
    });
  }, [fest, q, filter]);
  const chips: [Filter, string][] = [["all", `All ${fest.contracts.length}`], ["exact_match", "Exact"], ["match", "Code match"], ["other", "Other"]];
  return (
    <section className="card ring scroll-in">
      <h2>Fest contracts, re-checked against the chain</h2>
      <p className="muted">{fest.matched} matched ({fest.exact} exact), {fest.mismatched} mismatched{fest.notReproduced ? `, ${fest.notReproduced} not reproduced from their public repository` : ""}, {fest.noPublicSource} with no public source. Compared with the live code on {fest.checkedAt}, read-only, from source taken from each project's public repository.</p>
      <div className="table-tools">
        <label className="sr" htmlFor="fest-filter">Filter fest contracts</label>
        <input id="fest-filter" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by contract, project or address" />
        {chips.map(([k, label]) => <button key={k} type="button" className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>)}
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th scope="col">Contract</th><th scope="col">Project</th><th scope="col">Address</th><th scope="col">Result</th><th scope="col"><abbr title="Heuristic: the precompile address appears as a constant in the live code">PQC precompiles*</abbr></th><th scope="col">Compiler</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.address}>
                <td><strong>{c.name}</strong></td>
                <td>{c.repo && /^github\.com\/[\w.-]+\/[\w.-]+$/.test(c.repo) ? <a href={`https://${c.repo}`} rel="noreferrer noopener" target="_blank">{c.team ?? c.repo}</a> : c.team ?? ""}</td>
                <td className="mono" title={c.address}>{short(c.address)}</td>
                <td>{c.status === "exact_match" || c.status === "match" || c.status === "mismatch" ? <MatchBadge status={c.status} /> : <span className="badge warn">{c.status === "no_public_source" ? "No public source" : c.status === "not_reproduced" ? "Not reproduced" : "Error"}</span>}</td>
                <td className="mono">{pqcCell(c.pqc)}</td>
                <td className="mono">{c.compiler ?? "unknown"}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="muted">No contract matches this filter.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        * Whether the verified contract's live code references <code>pqcVerify</code> (<code>0x…0a01</code>) or <code>pqcKeyStatus</code> (<code>0x…0a02</code>){fest.pqcCheckedAt ? `, read ${fest.pqcCheckedAt}` : ""}.
        A heuristic: the code is scanned for the precompile addresses pushed as constants. It does not prove the call is reached or its result checked, and an address computed at run time is missed.
        Reporting precompile use per contract is an idea from <a href="https://github.com/agvswira/hallmark" rel="noreferrer noopener" target="_blank">Hallmark</a>, which shows which functions call them.
      </p>
    </section>
  );
}

export function Home({ config }: { config: Config | null }) {
  const [rows, setRows] = useState<ContractSummary[] | null>(null);
  const [stats, setStats] = useState<{ total: number; exact: number; partial: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fest, setFest] = useState<FestChecks | null>(null);
  const [all, setAll] = useState(false);
  const registry = config?.registry ?? REGISTRY;
  // Shown only when the loaded list really holds both of Assay's own contracts.
  const ownListed = rows !== null && [REGISTRY, GUARD].every((a) => rows.some((r) => r.address.toLowerCase() === a.toLowerCase()));

  useEffect(() => {
    Promise.all([api.contracts(), api.stats()])
      .then(([c, s]) => {
        setRows(c.contracts);
        setStats(s);
      })
      .catch((e: Error) => setError(e.message));
    fetch("./fest-checks.json")
      .then((r) => (r.ok ? (r.json() as Promise<FestChecks>) : null))
      .then((j) => setFest(j?.contracts ? j : null))
      .catch(() => setFest(null));
  }, []);

  return (
    <>
      <section className="hero">
        <div>
          <span className="chip gold reveal"><Icon name="shield" />Post-Quantum dApp · QoreChain testnet</span>
          <h1 className="reveal d1">See the source.<br /><span className="grad-text">Know who signed it.</span></h1>
          <p className="lead reveal d2">Assay recompiles published Solidity and proves it matches the bytecode on QoreChain. The publisher then signs that result with an ML-DSA-87 key, and the chain itself checks the signature with <code>pqcVerify</code>.</p>
          <div className="hero-actions reveal d3">
            <a className="button" href="#/submit"><Icon name="upload" />Verify a contract</a>
            <a className="button ghost" href={`#/contract/${registry}`}><Icon name="shield" />See an attested contract</a>
            <a className="button ghost" href="#/demo"><Icon name="play" />Watch the demo</a>
          </div>
        </div>
        <div className="hero-art"><Seal size={250} mode="float" /></div>
      </section>

      <div className="live-strip reveal d4">
        <span className="pulse-dot" aria-hidden="true" />
        <span>Live on <strong>{config?.chainId ?? NETWORK.chainId}</strong></span>
        <span className="sep" />
        <span>EVM chain {config?.evmChainId ?? NETWORK.evmChainId}</span>
        <span className="sep" />
        <span>AssayRegistry <a className="mono" href={`#/contract/${registry}`}>{short(registry)}</a></span>
        <Copy value={registry} />
        <span className="sep" />
        <span>Attestations are read from the chain on every load</span>
      </div>

      {stats ? (
        <>
        <dl className="stats">
          <div className="scroll-in"><dt><Icon name="check" />Verified contracts</dt><dd><Counter value={stats.total} /></dd></div>
          <div className="scroll-in"><dt><Icon name="badge" />Exact matches</dt><dd><Counter value={stats.exact} /></dd></div>
          <div className="scroll-in"><dt><Icon name="layers" />Code matches</dt><dd><Counter value={stats.partial} /></dd></div>
          <div className="scroll-in" title="Other teams' contracts re-checked from their public repositories (see the table below)"><dt><Icon name="users" />Fest contracts checked</dt><dd>{fest ? <Counter value={fest.contracts.length} /> : "–"}</dd></div>
        </dl>
        {ownListed && <p className="muted small" style={{ margin: "-8px 0 0" }}>Verified contracts include Assay's own two (the registry and the Asset Kit guard){SNAPSHOT ? "; the rest are other teams' contracts, re-checked in the table below" : ""}.</p>}
        </>
      ) : !error && <div className="stats">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton h={14} w="60%" /><div style={{ height: 10 }} /><Skeleton h={30} w="40%" /></div>)}</div>}

      <section className="section">
        <SectionHead eyebrow="Why Assay" icon="alert" title="A contract address alone tells you nothing" />
        <div className="grid">
          <div className="card problem scroll-in">
            <h3>The problem</h3>
            <p className="muted">On the QoreChain explorer a contract is just an account holding bytecode: no source, no verification, and no Etherscan-compatible API. And a "verified by" flag set with a classical key is only as strong as that key, which is the kind a quantum attacker breaks first.</p>
          </div>
          <div className="card answer scroll-in">
            <h3>The answer</h3>
            <p className="muted">Assay proves the source compiles to the exact code on chain, then records <em>who</em> vouches for it with a post-quantum ML-DSA-87 signature. The registry checks that signature on chain, so stealing a classical key forges nothing.</p>
          </div>
        </div>
        <div className="grid-4">
          {AUDIENCE.map((a) => (
            <div className="card lift feature scroll-in" key={a.title}><span className="ficon"><Icon name={a.icon} /></span><h3>{a.title}</h3><p>{a.body}</p></div>
          ))}
        </div>
      </section>

      <section className="section" id="how">
        <SectionHead eyebrow="How it works" icon="bolt" title="From source to a signed, on-chain record" lead="Four steps. The first two prove the code; the last two prove who stands behind it." />
        <div className="steps">
          {STEPS.map((s, i) => (
            <div className="card step lift scroll-in" key={s.title}><span className="num">{i + 1}</span><h3>{s.title}</h3><p>{s.body}</p></div>
          ))}
        </div>
        <p className="muted small">A match proves that the source compiles to the deployed code. It does not prove the code is safe.</p>
      </section>

      <section className="section">
        <SectionHead eyebrow="What you get" icon="grid" title="Everything around a verification">
          <a className="button ghost" href="#/examples"><Icon name="terminal" />See worked examples</a>
        </SectionHead>
        <div className="grid-4">
          {FEATURES.map((f) => (
            <div className="card lift feature scroll-in" key={f.title}><span className="ficon"><Icon name={f.icon} /></span><h3>{f.title}</h3><p>{f.body}</p></div>
          ))}
        </div>
      </section>

      <section className="section">
        <SectionHead eyebrow="Verified on Assay" icon="check" title="Recently verified">
          {rows && rows.length > 8 && <button type="button" className="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}<Icon name="grid" /></button>}
        </SectionHead>
        {error && <p className="error" role="alert">{error}</p>}
        {!error && rows === null && <div className="cgrid">{[0, 1, 2].map((i) => <div className="card stack" key={i}><Skeleton h={18} w="70%" /><Skeleton w="50%" /></div>)}</div>}
        {rows?.length === 0 && <div className="card empty"><Icon name="file" /><p>Nothing verified yet. <a href="#/submit">Verify the first contract.</a></p></div>}
        {rows && rows.length > 0 && (
          <div className="cgrid">
            {(all ? rows : rows.slice(0, 8)).map((r) => (
              <a className="card lift ccard scroll-in" key={r.address} href={`#/contract/${r.address}`}>
                <span className="cname">{r.contract}<Icon name="arrow" /></span>
                <MatchBadge status={r.status} />
                <span className="cmeta"><span className="mono">{short(r.address)}</span><span>solc {r.compiler.split("+")[0]}</span></span>
              </a>
            ))}
          </div>
        )}
      </section>

      {fest && <FestTable fest={fest} />}
    </>
  );
}
