import { useEffect, useMemo, useState } from "react";
import { getQorexNative } from "@qorechain/qorex-types";
import { TESTNET, createChainReader, readAttestations, type AttestationView } from "@assay/core/browser";
import { HALLMARK_REPO, safeHttpsUrl } from "@assay/core/browser";
import { READ_ONLY_MESSAGE, SNAPSHOT, api, badgeUrl, ApiError, type AbiFn, type CbomResponse, type Config, type ContractPage, type SourceResponse } from "./api.ts";
import { FlowError, cliFallback, signAttestationInWallet, type WalletLike } from "./attest-flow.ts";
import { Icon } from "./icons.tsx";
import { Copy, Field, Loading, MatchBadge, Seal, short } from "./ui.tsx";

const chain = createChainReader(TESTNET.evmRpc);
type Tab = "source" | "abi" | "read" | "cbom";

const STATE_LABEL: Record<AttestationView["state"], [string, string]> = {
  active: ["Attested", "good"],
  revoked: ["Revoked", "bad"],
  code_changed: ["Code changed since signing", "bad"],
  none: ["None", "warn"],
};

export function ContractView({ address, config, configFailed = false }: { address: string; config: Config | null; configFailed?: boolean }) {
  const [page, setPage] = useState<ContractPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [tab, setTab] = useState<Tab>("source");

  const load = () => {
    setError(null);
    setNotFound(false);
    api.contract(address).then(setPage).catch((e: ApiError) => {
      if (e.status === 404) setNotFound(true);
      else setError(e.message);
    });
  };
  useEffect(load, [address]);

  if (notFound) return <section className="card empty"><Icon name="search" /><h1>No contract here</h1><p className="muted">Assay has no verified source for <span className="mono">{address}</span>, and the chain did not report code there. If testnet is unreachable right now, try again in a moment.</p></section>;
  if (error) return <section className="card"><h1>Could not load this contract</h1><p className="error" role="alert">{error}</p></section>;
  if (!page) return <Loading lines={5} />;

  const v = page.verified;
  return (
    <>
      <section className="card ring head reveal">
        <div className="contract-head">
          <span className={v?.status === "exact_match" ? "seal-wrap ink" : "seal-wrap"}>
            <Seal size={92} mode={v ? "stamp" : "static"} />
          </span>
          <div>
            <div className="head-row">
              <h1>{v ? v.contract : "Unverified contract"}</h1>
              {v ? <MatchBadge status={v.status} /> : <span className="badge warn">Not verified</span>}
            </div>
            <p className="mono addr">{page.address} <Copy value={page.address} what="contract address" /></p>
            <p className="mono muted addr">{page.bech32}</p>
            {v && (
              <p className="row" style={{ marginTop: 10 }}>
                <span className="chip"><Icon name="cpu" />solc {v.compiler.split("+")[0]}</span>
                <span className="chip">{v.evmVersion ?? "default EVM"}</span>
                {page.live.codeMatchesVerified === true && <span className="chip green"><Icon name="check" />Live code re-checked</span>}
                {page.pqcUsage && (page.pqcUsage.pqcVerify || page.pqcUsage.pqcKeyStatus) && <span className="chip gold"><Icon name="shield" />References PQC precompiles (heuristic)</span>}
              </p>
            )}
          </div>
        </div>
        {v && page.live.codeMatchesVerified === false && <p className="notice bad" role="alert">The code at this address has changed since it was verified. The source below describes the old code.</p>}
        {v && page.live.codeMatchesVerified === null && <p className="notice">The chain could not be reached, so the live code was not re-checked.</p>}
        {!v && <p>{page.live.hasCode === null ? "The chain could not be reached to read this address. " : "This address holds code. "}Nobody has submitted matching source to Assay. <a href={`#/submit?address=${page.address}`}>Verify it</a>.</p>}
        <ProxyNotice proxy={page.proxy} />
        <PqcUsageLine usage={page.pqcUsage} />
      </section>
      <HallmarkCard page={page} />

      {v && (
        <>
          <div className="grid">
            <section className="card">
              <h2><Icon name="check" /> Verification</h2>
              <dl className="fields">
                <Field name="Compiler" value={v.compiler} />
                <Field name="EVM version" value={v.evmVersion ?? "compiler default"} />
                <Field name="Source unit" value={v.file} />
                <Field name="Input format" value={v.format} />
                <Field name="Runtime size" value={`${v.comparison.onchainBytes.toLocaleString()} bytes`} />
                <Field name="Immutable slots" value={v.comparison.immutableSlots} />
                <Field name="Creation tx" value={v.creation?.status ?? "not checked"} />
                <Field name="Code hash" value={<span title={v.runtimeCodeHash}>{short(v.runtimeCodeHash)}</span>} />
                <Field name="Source hash" value={<span title={v.sourceHash}>{short(v.sourceHash)}</span>} />
              </dl>
            </section>
            <Attestations page={page} config={config} configFailed={configFailed} onChange={load} />
          </div>
          <BadgeCard address={page.address} />

          <section className="card scroll-in">
            <div className="tabs" role="tablist" aria-label="Contract details">
              {(["source", "abi", "read", "cbom"] as Tab[]).map((t) => (
                <button key={t} type="button" role="tab" id={`tab-${t}`} aria-controls="tab-panel" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} className={tab === t ? "tab on" : "tab"} onClick={() => setTab(t)}
                  onKeyDown={(e) => {
                    const order: Tab[] = ["source", "abi", "read", "cbom"];
                    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                    if (!step) return;
                    const next = order[(order.indexOf(t) + step + order.length) % order.length]!;
                    setTab(next);
                    document.getElementById(`tab-${next}`)?.focus();
                  }}>
                  {{ source: "Source", abi: "ABI", read: "Read contract", cbom: "Crypto inventory" }[t]}
                </button>
              ))}
            </div>
            <div role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`}>
              {tab === "source" && <SourceTab address={page.address} entry={v.file} />}
              {tab === "abi" && <pre className="code"><code>{JSON.stringify(v.abi, null, 2)}</code></pre>}
              {tab === "read" && <ReadTab address={page.address} fns={page.readFunctions} />}
              {tab === "cbom" && <CbomTab address={page.address} available={v.hasCbom} />}
            </div>
          </section>
        </>
      )}
    </>
  );
}

/** A bytecode heuristic, labelled as one: a constant in the code is not proof that a call is made or checked. */
function PqcUsageLine({ usage }: { usage: ContractPage["pqcUsage"] }) {
  if (!usage) return null;
  const used = [usage.pqcVerify && "pqcVerify (0x…0a01)", usage.pqcKeyStatus && "pqcKeyStatus (0x…0a02)"].filter(Boolean);
  return (
    <p className="muted pqc-usage">
      PQC precompiles referenced in the live code: <strong>{used.length ? used.join(", ") : "none found"}</strong>.{" "}
      <span title="The runtime code is scanned for the precompile addresses pushed as constants. An address computed at run time or reached through another contract is missed, and an unrelated constant 2561 or 2562 counts as a hit.">Heuristic</span>: it shows the address appears in the code, not that the call is reached or its result checked.
    </p>
  );
}

/** Another project's record, shown read-only and kept apart from Assay's own result and attestations. */
function HallmarkCard({ page }: { page: ContractPage }) {
  const h = page.hallmark;
  if (!h) return page.hallmarkError ? <p className="muted pad small">{page.hallmarkError}.</p> : null;
  const link = safeHttpsUrl(h.sourceUri);
  const repo = h.claim ? safeHttpsUrl(h.claim.repo) : null;
  const pqc = [h.usesPqcVerify && "pqcVerify", h.usesPqcKeyStatus && "pqcKeyStatus"].filter(Boolean).join(", ") || "none";
  return (
    <section className="card hallmark">
      <h2><Icon name="layers" /> Also recorded in Hallmark</h2>
      <p className="muted small">
        <a href={HALLMARK_REPO} rel="noreferrer noopener" target="_blank">Hallmark</a> is a separate fest project with its own on-chain registry. This is its record, read from{" "}
        <span className="mono" title={h.registry}>{short(h.registry)}</span>; Assay did not check or sign it.
      </p>
      <dl className="fields">
        <Field name="Match (Hallmark's terms)" value={h.matchType === "full" ? "Full: bytecode and metadata" : "Partial: bytecode only"} />
        <Field name="Code since" value={h.current ? "Unchanged" : "Changed since Hallmark recorded it"} />
        <Field name="Recorded" value={new Date(h.verifiedAt * 1000).toISOString().slice(0, 10)} />
        <Field name="Compiler" value={h.compiler} />
        <Field name="Source hash (Hallmark)" value={h.sourceHash} />
        <Field name="PQC use (Hallmark's flags)" value={pqc} />
        {h.claim && <Field name="Claimed by" value={`${h.claim.claimant}${h.claim.possessionProven ? " (ML-DSA-87, possession proven)" : ""}`} />}
      </dl>
      {(link || repo) && (
        <p className="small">
          {link && <a href={link} rel="noreferrer noopener nofollow" target="_blank">Hallmark page</a>}
          {link && repo && " · "}
          {repo && <a href={repo} rel="noreferrer noopener nofollow" target="_blank">Claimed repository</a>}
        </p>
      )}
    </section>
  );
}

const PROXY_LABEL = { eip1167: "EIP-1167 minimal proxy", eip1967: "EIP-1967 proxy", "eip1967-beacon": "EIP-1967 beacon proxy", eip1822: "EIP-1822 (UUPS) proxy" } as const;

function ProxyNotice({ proxy }: { proxy: ContractPage["proxy"] }) {
  if (!proxy || proxy.kind === "none") return null;
  const impl = proxy.implementation;
  return (
    <div className="notice proxy" role="note">
      <strong>{PROXY_LABEL[proxy.kind]}.</strong> The logic runs from{" "}
      {impl ? <a className="mono" href={`#/contract/${impl}`} title={impl}>{short(impl)}</a> : "an implementation that is not set"}
      {impl && (proxy.implementationVerified ? ", which is verified." : ", which is not verified on Assay.")}{" "}
      A verification or attestation of this address covers the proxy code only, and the implementation can change without changing it.
      {proxy.beacon && <> Beacon: <span className="mono" title={proxy.beacon}>{short(proxy.beacon)}</span>.</>}
    </div>
  );
}

function Attestations({ page, config, configFailed, onChange }: { page: ContractPage; config: Config | null; configFailed: boolean; onChange: () => void }) {
  const [list, setList] = useState<AttestationView[] | null>(null);
  const [readError, setReadError] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<{ message: string; fallback: boolean } | null>(null);
  const [done, setDone] = useState(false);
  const registry = config?.registry ?? null;

  useEffect(() => {
    if (!registry) return;
    // Read from the chain, not the API, so the page does not have to trust the service.
    readAttestations(chain, registry, page.address).then(setList).catch(() => setReadError(true));
  }, [registry, page.address]);

  const sign = async () => {
    setFlowError(null);
    setDone(false);
    try {
      await signAttestationInWallet(page.address, {
        wallet: getQorexNative() as unknown as WalletLike | undefined,
        chain,
        prepare: api.prepare,
        submit: api.submitAttestation,
        onStep: setStep,
      });
      setDone(true);
      onChange();
    } catch (e) {
      const fallback = e instanceof FlowError && ["no_wallet", "wallet_refused", "no_pq_signature", "signature_mismatch"].includes(e.code);
      setFlowError({ message: e instanceof Error ? e.message : "Signing failed.", fallback });
    } finally {
      setStep(null);
    }
  };

  return (
    <section className="card">
      <h2><Icon name="shield" /> Publisher attestations</h2>
      {!config && !configFailed && <p className="muted" aria-busy="true">Reading the registry…</p>}
      {!config && configFailed && <p className="error" role="alert">Could not load the configuration, so the registry address is unknown. Reload the page to try again.</p>}
      {config && !registry && <p className="muted">AssayRegistry is not deployed yet, so nothing can be attested. This contract shows as <strong>verified, not attested</strong>.</p>}
      {registry && readError && <p className="error" role="alert">Could not read the registry from the chain.</p>}
      {registry && list?.length === 0 && page.pendingAttestations.length === 0 && <p className="muted">Verified, not attested. No publisher has signed for this contract.</p>}
      {registry && !list && !readError && <p className="muted" aria-busy="true">Reading attestations from the chain…</p>}
      {list?.map((a) => (
        <div className="attest" key={a.publisher}>
          <span className={`badge ${STATE_LABEL[a.state][1]}`}>{STATE_LABEL[a.state][0]}</span>
          <span className="mono" title={a.publisher}>{short(a.publisher)}</span>
          <span className="muted">{new Date(a.attestedAt * 1000).toISOString().slice(0, 10)}</span>
          {a.keyRotated && <span className="badge warn">Key rotated since</span>}
        </div>
      ))}
      {page.pendingAttestations.map((p) => (
        <div className="attest" key={`${p.publisher}${p.deadline}`}>
          <span className="badge warn">Signed, not yet recorded</span>
          <span className="mono" title={p.publisher}>{short(p.publisher)}</span>
        </div>
      ))}
      {registry && SNAPSHOT && (
        <div className="sign">
          <p className="muted small">{READ_ONLY_MESSAGE} From the command line:</p>
          <pre className="code small"><code>{cliFallback(page.address, registry, page.verified)}</code></pre>
        </div>
      )}
      {registry && !SNAPSHOT && (
        <div className="sign">
          <button type="button" onClick={() => void sign()} disabled={step !== null}>{step ?? "Sign attestation in QoreX"}</button>
          <p className="muted small" aria-live="polite">{done ? "Signature checked and saved. It is on chain once a relayer records it." : "Your ML-DSA-87 key signs in the wallet. The signature is checked before it is sent."}</p>
          {flowError && (
            <div role="alert">
              <p className="error">{flowError.message}</p>
              {flowError.fallback && (
                <>
                  <p className="muted small">You can sign from the command line instead:</p>
                  <pre className="code small"><code>{cliFallback(page.address, registry, page.verified)}</code></pre>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Only https links from stored notices become links; anything else is shown as text. */
function ExternalLink({ href }: { href: string }) {
  return /^https:\/\/[^\s"<>]+$/.test(href) ? <a href={href} rel="noreferrer noopener nofollow" target="_blank">{href}</a> : <span className="mono">{href}</span>;
}

function FileNotice({ notice }: { notice: NonNullable<SourceResponse["notices"]>[number] | undefined }) {
  if (!notice) return null;
  return (
    <p className="muted small file-notice">
      {notice.name}: {notice.spdx}. {notice.copyright ?? "Copyright is in the file header."} From <ExternalLink href={notice.origin} /> at <span className="mono">{notice.commit}</span>. Full text below.
    </p>
  );
}

function SourceTab({ address, entry }: { address: string; entry: string }) {
  const [sources, setSources] = useState<Record<string, { content: string }> | null>(null);
  const [legal, setLegal] = useState<Pick<SourceResponse, "repo" | "commit" | "notices" | "attribution"> | null>(null);
  const [file, setFile] = useState(entry);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .source(address)
      .then((s) => {
        setSources(s.input.sources);
        setLegal(s.notices ? { repo: s.repo, commit: s.commit, notices: s.notices, attribution: s.attribution } : null);
      })
      .catch((e: Error) => setError(e.message));
  }, [address]);
  const names = useMemo(() => Object.keys(sources ?? {}).sort((a, b) => (a === entry ? -1 : b === entry ? 1 : a.localeCompare(b))), [sources, entry]);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!sources) return <p className="muted" aria-busy="true">Loading the source…</p>;
  return (
    <>
      <div className="source-bar">
        <label htmlFor="file">File ({names.length})</label>
        <select id="file" value={file} onChange={(e) => setFile(e.target.value)}>
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <Copy value={sources[file]?.content ?? ""} label="Copy file" />
      </div>
      {legal?.notices && <FileNotice notice={legal.notices[legal.attribution?.[file] ?? -1]} />}
      {/* Stored source is untrusted: it is only ever rendered as text. */}
      <pre className="code tall" tabIndex={0}><code>{sources[file]?.content}</code></pre>
      {legal?.notices && (
        <details className="notices">
          <summary>Licences and copyright notices ({legal.notices.length})</summary>
          {legal.notices.map((n, i) => (
            <div key={i} className="notice-text">
              <p className="small"><strong>{n.name}</strong>, {n.spdx}. {n.copyright ?? "Copyright is in the file headers."} Source: <ExternalLink href={n.origin} /> at <span className="mono">{n.commit}</span>.</p>
              <pre className="code small" tabIndex={0}><code>{n.text}</code></pre>
            </div>
          ))}
        </details>
      )}
    </>
  );
}

function BadgeCard({ address }: { address: string }) {
  const url = new URL(badgeUrl(address), window.location.href).href;
  const markdown = `[![Assay](${url})](${window.location.href.split("#")[0]}#/contract/${address})`;
  return (
    <section className="card badge-card">
      <h2><Icon name="badge" /> README badge</h2>
      <p><img src={url} alt="Assay badge for this contract" height="20" /></p>
      <p className="muted small">{SNAPSHOT ? "In this snapshot the badge shows the state at export time." : "The badge re-reads the live code and the registry on every request."}</p>
      <div className="source-bar"><code className="mono small badge-md">{markdown}</code><Copy value={markdown} label="Copy Markdown" /></div>
    </section>
  );
}

function ReadTab({ address, fns }: { address: string; fns: AbiFn[] }) {
  if (SNAPSHOT) return <p className="muted">{READ_ONLY_MESSAGE} With a local API, this tab calls view functions through the qore CLI.</p>;
  if (fns.length === 0) return <p className="muted">This contract has no view or pure functions.</p>;
  return <div className="reads">{fns.map((f) => <ReadFn key={`${f.name}(${f.inputs.map((i) => i.type).join(",")})`} address={address} fn={f} />)}</div>;
}

function ReadFn({ address, fn }: { address: string; fn: AbiFn }) {
  const signature = `${fn.name}(${fn.inputs.map((i) => i.type).join(",")})`;
  const [args, setArgs] = useState<string[]>(() => fn.inputs.map(() => ""));
  const [out, setOut] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unsupported = fn.inputs.some((i) => i.type.startsWith("tuple"));
  const run = async () => {
    setBusy(true);
    setError(null);
    setOut(null);
    try {
      const parsed = args.map((a, i) => (fn.inputs[i]!.type.endsWith("]") ? (JSON.parse(a) as unknown) : a));
      const r = await api.read(address, signature, parsed);
      if (r.reverted) setError(`Reverted${r.reason ? `: ${r.reason}` : ""}`);
      else setOut(typeof r.value === "string" ? r.value : JSON.stringify(r.value));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Read failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="read" onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <code className="sig">{signature}</code>
      {fn.inputs.map((input, i) => (
        <input key={i} aria-label={`${input.name || `argument ${i + 1}`} (${input.type})`} placeholder={`${input.name || `arg${i}`} (${input.type})`} value={args[i]} spellCheck={false} onChange={(e) => setArgs(args.map((a, j) => (j === i ? e.target.value : a)))} />
      ))}
      <button type="submit" className="ghost small" disabled={busy || unsupported}>{unsupported ? "Struct input not supported" : busy ? "Reading…" : "Read"}</button>
      {out !== null && <output className="mono">{out}</output>}
      {error && <span className="error" role="alert">{error}</span>}
    </form>
  );
}

function CbomTab({ address, available }: { address: string; available: boolean }) {
  const [data, setData] = useState<CbomResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (available) api.cbom(address).then(setData).catch((e: Error) => setError(e.message));
  }, [address, available]);
  if (!available) return <p className="muted">No inventory was produced for this contract.</p>;
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const download = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(data.cbom, null, 2))}`;
  return (
    <>
      <p className="muted">Cryptography found in the verified source by QoreScan (CycloneDX 1.6). It lists what the source uses and is not a security review.</p>
      {data.summary.length === 0 ? <p>No cryptographic primitives were detected.</p> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th scope="col">Primitive</th><th scope="col">Classification</th><th scope="col">Occurrences</th></tr></thead>
            <tbody>{data.summary.map((c) => <tr key={c.name}><td className="mono">{c.name}</td><td>{c.classification ?? "unclassified"}</td><td>{c.occurrences}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p><a href={download} download={`${address}.cbom.json`}>Download CBOM</a></p>
    </>
  );
}
