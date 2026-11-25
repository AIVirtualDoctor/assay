import { useEffect, useState } from "react";
import { api, type ContractSummary } from "./api.ts";
import { MatchBadge, short } from "./ui.tsx";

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

export function Home() {
  const [rows, setRows] = useState<ContractSummary[] | null>(null);
  const [stats, setStats] = useState<{ total: number; exact: number; partial: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fest, setFest] = useState<FestChecks | null>(null);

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
        <h1>See the source. Know who signed it.</h1>
        <p>Assay recompiles published Solidity and compares it with the bytecode on QoreChain. The publisher can then sign the result with their ML-DSA-87 key, checked on chain by <code>pqcVerify</code>.</p>
        <a className="button" href="#/submit">Verify a contract</a>
      </section>
      {stats && (
        <dl className="stats">
          <div><dt>Verified contracts</dt><dd>{stats.total}</dd></div>
          <div><dt>Exact matches</dt><dd>{stats.exact}</dd></div>
          <div><dt>Code matches</dt><dd>{stats.partial}</dd></div>
        </dl>
      )}
      {fest && (
        <section className="card">
          <h2>Fest contracts, re-checked against the chain</h2>
          <p className="muted">{fest.matched} matched ({fest.exact} exact), {fest.mismatched} mismatched{fest.notReproduced ? `, ${fest.notReproduced} not reproduced from their public repository` : ""}, {fest.noPublicSource} with no public source. Checked {fest.checkedAt}. Read-only, from each project's public repository.</p>
          <div className="table-scroll">
            <table>
              <thead><tr><th scope="col">Contract</th><th scope="col">Project</th><th scope="col">Address</th><th scope="col">Result</th><th scope="col"><abbr title="Heuristic: the precompile address appears as a constant in the live code">PQC precompiles*</abbr></th><th scope="col">Compiler</th></tr></thead>
              <tbody>
                {fest.contracts.map((c) => (
                  <tr key={c.address}>
                    <td>{c.name}</td>
                    <td>{c.repo && /^github\.com\/[\w.-]+\/[\w.-]+$/.test(c.repo) ? <a href={`https://${c.repo}`} rel="noreferrer noopener" target="_blank">{c.team ?? c.repo}</a> : c.team ?? ""}</td>
                    <td className="mono" title={c.address}>{short(c.address)}</td>
                    <td>{c.status === "exact_match" || c.status === "match" || c.status === "mismatch" ? <MatchBadge status={c.status} /> : <span className="badge warn">{c.status === "no_public_source" ? "No public source" : c.status === "not_reproduced" ? "Not reproduced" : "Error"}</span>}</td>
                    <td className="mono">{pqcCell(c.pqc)}</td>
                    <td className="mono">{c.compiler ?? "unknown"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            * Whether the verified contract's live code references <code>pqcVerify</code> (<code>0x…0a01</code>) or <code>pqcKeyStatus</code> (<code>0x…0a02</code>){fest.pqcCheckedAt ? `, read ${fest.pqcCheckedAt}` : ""}.
            A heuristic: the code is scanned for the precompile addresses pushed as constants. It does not prove the call is reached or its result checked, and an address computed at run time is missed.
            Reporting precompile use per contract is an idea from <a href="https://github.com/agvswira/hallmark" rel="noreferrer noopener" target="_blank">Hallmark</a>, which shows which functions call them.
          </p>
        </section>
      )}
      <section className="card">
        <h2>Recently verified</h2>
        {error && <p className="error" role="alert">{error}</p>}
        {!error && rows === null && <p className="muted">Loading…</p>}
        {rows?.length === 0 && <p className="muted">Nothing verified yet. <a href="#/submit">Verify the first contract.</a></p>}
        {rows && rows.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead><tr><th scope="col">Contract</th><th scope="col">Address</th><th scope="col">Result</th><th scope="col">Compiler</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.address}>
                    <td><a href={`#/contract/${r.address}`}>{r.contract}</a></td>
                    <td className="mono">{short(r.address)}</td>
                    <td><MatchBadge status={r.status} /></td>
                    <td className="mono">{r.compiler.split("+")[0]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
