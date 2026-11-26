import type { Config } from "./api.ts";
import { ACCOUNTS, AUDIT, CONTRACTS, EVIDENCE, NETWORK, REGISTRY, REPO, blob, explorerAddress, explorerTx } from "./facts.ts";
import { Icon } from "./icons.tsx";
import { Copy, SectionHead, short } from "./ui.tsx";

const ext = { target: "_blank", rel: "noreferrer noopener" } as const;

const FIT: { req: string; evidence: React.ReactNode }[] = [
  { req: "pqcVerify checks a post-quantum signature on chain", evidence: <>AssayRegistry <code>_requireSignature</code> calls <code>pqcVerify</code> (0x…0a01) for attest, revoke and setVerifier. <a href={blob("packages/registry/contracts/AssayRegistry.sol")} {...ext}>Source</a></> },
  { req: "pqcKeyStatus: only a registered ML-DSA-87 key with proof of possession", evidence: <>Read before every signature check (0x…0a02); the contract fails closed if a precompile returns empty data.</> },
  { req: "Scoped EVM window", evidence: <>Limited to AssayRegistry; opened in <code>9342A8CF…ECE7</code>. The first attestation went through it and an out-of-scope call was refused.</> },
  { req: "Two-stage QCAI audit", evidence: <>Stage 1 (85/100) and stage 2 on the deployed source (82/100); every finding answered. <a href="#/docs/audit">Audit</a></> },
  { req: "Tests", evidence: <>Hardhat unit, fuzz, invariant and end-to-end tests, plus the engine, API, CLI, MCP and web tests, all run by CI on Linux.</> },
];

const FAQ: { q: string; a: string }[] = [
  { q: "Does a match mean the contract is safe?", a: "No. A match proves that the source compiles to the deployed code, so you can read what will run. Whether that code is safe is a separate question, for an audit." },
  { q: "Why ML-DSA-87?", a: "It is the NIST post-quantum signature standard (FIPS 204) at its highest security category, and QoreChain checks it natively with the pqcVerify precompile. A classical ECDSA key, the kind a quantum computer could break, is not enough to attest, revoke or change verifiers." },
  { q: "Why a scoped EVM window?", a: "The verifier submits through a window that lists only AssayRegistry as an allowed target. Even if that account is misused, it cannot call any other contract through the window; an out-of-scope call was refused on testnet." },
  { q: "What if a publisher's key leaks?", a: "The publisher can revoke an attestation with a new ML-DSA-87 signature, as shown on testnet with the Asset Kit guard. Pages show when a key was rotated after signing. A stolen classical key alone can do nothing." },
  { q: "What if the code changes after it was verified?", a: "Every contract page re-reads the live code hash, and so does every badge served by the Assay API. If it no longer matches, the page says so and the attestation shows as code changed." },
  { q: "Can I check all of this myself?", a: "Yes. Clone the repository and run pnpm judge: it recompiles both attested contracts and compares them with the live code and the on-chain attestations, with no key, API or wallet." },
];

export function Project({ config }: { config: Config | null }) {
  return (
    <>
      <SectionHead eyebrow="Project" icon="layers" title="Everything about Assay, in one place" lead="Deployments, accounts, on-chain evidence, the audit and how Assay fits the Post-Quantum dApp category. Addresses come from deployments.testnet.json in the repository." >
        <a className="button" href={REPO} {...ext}><Icon name="github" />GitHub repository</a>
      </SectionHead>

      <div className="grid-3">
        <div className="card lift feature"><span className="ficon"><Icon name="cpu" /></span><h3>Network</h3><p><code>{config?.chainId ?? NETWORK.chainId}</code>, EVM chain id <code>{config?.evmChainId ?? NETWORK.evmChainId}</code></p></div>
        <div className="card lift feature"><span className="ficon"><Icon name="badge" /></span><h3>Category</h3><p>Post-Quantum dApp: Build Before Q-Day, the QoreChain Developer Fest</p></div>
        <div className="card lift feature"><span className="ficon"><Icon name="book" /></span><h3>Licence</h3><p>MIT. Third-party notices are in the repository. <a href="#/docs/ai-usage">AI usage</a> is documented.</p></div>
      </div>

      <section className="card ring scroll-in">
        <h2><Icon name="check" /> Category fit</h2>
        <ul className="checklist">
          {FIT.map((f) => <li key={f.req}><span className="tick"><Icon name="check" /></span><div><strong>{f.req}</strong><p className="muted small" style={{ margin: "2px 0 0" }}>{f.evidence}</p></div></li>)}
        </ul>
      </section>

      <section className="card scroll-in">
        <h2><Icon name="file" /> Deployed contracts</h2>
        <div className="table-scroll">
          <table>
            <thead><tr><th scope="col">Contract</th><th scope="col">Address</th><th scope="col">Deploy tx</th><th scope="col">Role</th></tr></thead>
            <tbody>
              {CONTRACTS.map((c) => (
                <tr key={c.address}>
                  <td><a href={`#/contract/${c.address}`}><strong>{c.name}</strong></a></td>
                  <td><span className="row"><a className="mono" href={explorerAddress(c.address)} {...ext}>{short(c.address)}</a><Copy value={c.address} what={`${c.name} address`} /></span></td>
                  <td><a className="mono" href={explorerTx(c.deployTx)} {...ext}>{c.deployTx.slice(0, 8)}…{c.deployTx.slice(-4)}</a></td>
                  <td className="muted small">{c.role}. Created through <code>{c.via}</code>.</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card scroll-in">
        <h2><Icon name="key" /> Accounts</h2>
        <div className="table-scroll">
          <table>
            <thead><tr><th scope="col">Role</th><th scope="col">QoreChain</th><th scope="col">EVM</th></tr></thead>
            <tbody>
              {ACCOUNTS.map((a) => (
                <tr key={a.evm}>
                  <td className="small">{a.role}</td>
                  <td className="mono small">{a.qor ? <a href={explorerAddress(a.qor)} {...ext}>{short(a.qor)}</a> : "–"}</td>
                  <td><span className="row"><span className="mono small">{short(a.evm)}</span><Copy value={a.evm} what="EVM address" /></span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card scroll-in">
        <h2><Icon name="shield" /> On-chain evidence</h2>
        <div className="table-scroll">
          <table>
            <thead><tr><th scope="col">What</th><th scope="col">Transaction</th><th scope="col">Result</th></tr></thead>
            <tbody>
              {EVIDENCE.map((e) => (
                <tr key={e.tx}>
                  <td>{e.what}</td>
                  <td>{e.cosmos ? <a className="mono small" href={explorerTx(e.tx)} {...ext}>{e.tx.slice(0, 8)}…{e.tx.slice(-4)}</a> : <span className="row"><span className="mono small" title={e.tx}>{short(e.tx)}</span><Copy value={e.tx} what="transaction hash" /></span>}</td>
                  <td className="muted small">{e.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">The full table, with the key links and the window, is in the <a href="#/docs/readme~on-chain-evidence">README</a>.</p>
      </section>

      <div className="grid">
        <section className="card scroll-in">
          <h2><Icon name="badge" /> QCAI audit</h2>
          <div className="stack">
            {AUDIT.map((a) => (
              <div className="row" key={a.stage} style={{ justifyContent: "space-between" }}>
                <span><strong>Stage {a.stage}</strong> <span className="muted">{a.date}</span></span>
                <span className="row"><span className="chip gold">{a.score}/100</span><span className="chip">{a.findings} findings, all answered</span><a href={blob(a.pdf)} {...ext}>PDF <Icon name="external" /></a></span>
              </div>
            ))}
          </div>
          <p className="muted small">Same source in both stages, as deployed: no contract change was needed. The one "high" finding points at the owner's ML-DSA-87 signature check itself. <a href="#/docs/audit">Read every answer</a>.</p>
        </section>
        <section className="card scroll-in">
          <h2><Icon name="lock" /> Security</h2>
          <p className="muted">Three registry actions need an ML-DSA-87 signature from a registered key with proof of possession: <code>attest</code>, <code>revoke</code> and <code>setVerifier</code>. Signatures bind the chain id, registry, target, code hash, source hash, match type, publisher, nonce and deadline.</p>
          <div className="row"><a className="button ghost small" href="#/docs/threat-model"><Icon name="lock" />Threat model</a><a className="button ghost small" href="#/examples"><Icon name="terminal" />Leaked-key demo</a></div>
        </section>
      </div>

      <section className="section faq">
        <SectionHead eyebrow="FAQ" icon="book" title="Questions people ask" />
        {FAQ.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
      </section>

      <p className="muted small">Registry: <a className="mono" href={`#/contract/${REGISTRY}`}>{REGISTRY}</a></p>
    </>
  );
}
