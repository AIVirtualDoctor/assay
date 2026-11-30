import { useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { validateAddress } from "@assay/core/browser";
import { READ_ONLY_MESSAGE, SNAPSHOT, api, ApiError, type VerifyOutcome } from "./api.ts";
import { Icon } from "./icons.tsx";
import { MatchBadge, Seal } from "./ui.tsx";

interface Parsed {
  raw: unknown;
  sources: Record<string, { content?: string }>;
  compiler: string;
  kind: string;
}

/** `sources` must map at least one file name to its entry: a non-empty plain object, not an array, string or number. */
const isFileMap = (v: unknown): v is Record<string, { content?: string }> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length > 0;

/** Reads standard JSON, Hardhat build-info or Foundry build-info. */
export function parseCompilerInput(text: string): Parsed {
  let raw: Record<string, any>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  if (isFileMap(raw?.input?.sources)) {
    return { raw, sources: raw.input.sources, compiler: raw.solcLongVersion ?? raw.solcVersion ?? "", kind: "Build-info" };
  }
  if (isFileMap(raw?.sources)) return { raw, sources: raw.sources, compiler: "", kind: "Standard JSON" };
  throw new Error("No sources found. Use Solidity standard JSON or a Hardhat or Foundry build-info file.");
}

export const contractsIn = (source: string): string[] =>
  [...source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").matchAll(/^\s*(abstract\s+)?(contract|library)\s+([A-Za-z_$][\w$]*)/gm)]
    .filter((m) => m[1] === undefined)
    .map((m) => m[3]!);

export function Submit() {
  const initial = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("address") ?? "";
  const [address, setAddress] = useState(initial);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [fileName, setFileName] = useState("");
  const [file, setFile] = useState("");
  const [contract, setContract] = useState("");
  const [compiler, setCompiler] = useState("");
  const [deployTx, setDeployTx] = useState("");
  const [searchEvm, setSearchEvm] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string[] | undefined>();
  const [result, setResult] = useState<VerifyOutcome | null>(null);
  const [over, setOver] = useState(false);

  const units = useMemo(() => Object.keys(parsed?.sources ?? {}).sort(), [parsed]);
  const names = useMemo(() => contractsIn(parsed?.sources[file]?.content ?? ""), [parsed, file]);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setError(null);
    setResult(null);
    setParsed(null);
    if (!f) return;
    try {
      const p = parseCompilerInput(await f.text());
      setParsed(p);
      setFileName(f.name);
      setCompiler(p.compiler);
      // Default to the project's own contract: skip dependencies (npm/, node_modules/, lib/, @scope/, forge-std),
      // tests, mocks and scripts. The user can still pick any unit.
      const dependency = (u: string) => /(^|\/)(node_modules|lib|npm|@openzeppelin|forge-std[^/]*)\//.test(u) || u.startsWith("@");
      const auxiliary = (u: string) => /(^|\/)(tests?|mocks?|scripts?|demo)\//i.test(u) || /\.(t|s)\.sol$/.test(u);
      const all = Object.keys(p.sources);
      const list = [...all.filter((u) => !dependency(u) && !auxiliary(u)), ...all.filter((u) => !dependency(u))];
      const first = list[0] ?? Object.keys(p.sources)[0] ?? "";
      setFile(first);
      setContract(contractsIn(p.sources[first]?.content ?? "").at(-1) ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read this file.");
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDetail(undefined);
    setResult(null);
    const check = validateAddress(address.trim());
    if (!check.valid) return setError("Enter a valid 0x or qor1 contract address.");
    if (!parsed) return setError("Choose a compiler input file.");
    if (!compiler.trim()) return setError("Enter the compiler version, for example 0.8.28.");
    if (deployTx && !/^0x[0-9a-fA-F]{64}$/.test(deployTx.trim())) return setError("The deploy transaction must be a 32-byte hash.");
    setBusy(true);
    try {
      setResult(await api.verify({ address: check.hex, input: parsed.raw, file, contract, compiler: compiler.trim(), deployTx: deployTx.trim() || undefined, searchEvmVersions: searchEvm }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
      if (err instanceof ApiError) setDetail(err.detail);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card narrow ring reveal">
      <div className="row"><span className="ficon" style={{ width: 40, height: 40, borderRadius: 11, display: "grid", placeItems: "center", background: "rgba(232,179,57,.1)", color: "var(--gold-1)" }}><Icon name="upload" /></span><h1>Verify a contract</h1></div>
      <p className="muted">Upload the exact compiler input. Re-reading files from a working tree can change line endings and the metadata hash.</p>
      {SNAPSHOT && <p className="notice" role="note">{READ_ONLY_MESSAGE}</p>}
      <div className="progress" aria-hidden="true">
        <span className={address.trim() ? "done" : undefined}>1 Address</span>
        <span className={parsed ? "done" : undefined}>2 Compiler input</span>
        <span className={result ? "done" : undefined}>3 Result</span>
      </div>
      <form onSubmit={(e) => void submit(e)} className="form">
        <label>Contract address<input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x… or qor1…" spellCheck={false} required /></label>
        <label>Compiler input
          <span className={over ? "dropzone over" : "dropzone"} onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
            <span className="dz-icon"><Icon name="file" /></span>
            <span>Drop a JSON file here</span>
            <span className="dz-cta">Choose file</span>
            <input type="file" accept=".json,application/json" onChange={(e) => void onFile(e)} />
          </span>
          <span className="hint">{parsed ? `${parsed.kind}: ${fileName}, ${units.length} source files` : "Standard JSON, Hardhat build-info (artifacts/build-info) or Foundry build-info."}</span>
        </label>
        {parsed && (
          <>
            <label>Source file
              <select value={file} onChange={(e) => { setFile(e.target.value); setContract(contractsIn(parsed.sources[e.target.value]?.content ?? "").at(-1) ?? ""); }}>
                {units.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </label>
            <label>Contract
              {names.length > 0 ? (
                <select value={contract} onChange={(e) => setContract(e.target.value)}>{names.map((n) => <option key={n} value={n}>{n}</option>)}</select>
              ) : <input value={contract} onChange={(e) => setContract(e.target.value)} required />}
            </label>
            <label>Compiler version<input value={compiler} onChange={(e) => setCompiler(e.target.value)} placeholder="0.8.28" spellCheck={false} required /></label>
          </>
        )}
        <label>Deploy transaction (optional)
          <input value={deployTx} onChange={(e) => setDeployTx(e.target.value)} placeholder="0x…" spellCheck={false} />
          <span className="hint">Also checks the creation code and decodes constructor arguments.</span>
        </label>
        <label className="check"><input type="checkbox" checked={searchEvm} onChange={(e) => setSearchEvm(e.target.checked)} /> Try other EVM versions if the first does not match</label>
        <button type="submit" disabled={busy || SNAPSHOT} title={SNAPSHOT ? READ_ONLY_MESSAGE : undefined}>{busy ? <><span className="spinner" aria-hidden="true" />Compiling…</> : <><Icon name="check" />Verify</>}</button>
      </form>
      <div aria-live="polite">
        {error && <div className="notice bad" role="alert"><p>{error}</p>{detail?.map((d, i) => <pre className="code small" key={i}><code>{d}</code></pre>)}</div>}
        {result && (
          <div className={`notice ${result.status === "mismatch" ? "bad" : "good"}`}>
            <p className="row">{result.status !== "mismatch" && <Seal size={44} mode="stamp" />}<MatchBadge status={result.status} /> {result.compiler}{result.evmVersion ? `, ${result.evmVersion}` : ""}</p>
            {result.status === "mismatch"
              ? <p>The compiled code differs from the code on chain ({result.comparison.differingBytes?.toLocaleString()} bytes differ, first at byte {result.comparison.firstDiffByte}). Nothing was saved.</p>
              : <p><a href={`#/contract/${result.address}`}>Open the contract page</a></p>}
          </div>
        )}
      </div>
    </section>
  );
}
