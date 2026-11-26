import { GUARD, REGISTRY, blob } from "./facts.ts";
import { Icon } from "./icons.tsx";
import { SectionHead, Terminal } from "./ui.tsx";

/** Real output, captured from the commands shown, against qorechain-diana on 26 Nov 2026. */
const EXACT = `bytecode: exact_match (0.8.28+commit.7893614a, cancun)
code:     0x265fa5c774cf7caa9f32a865923543c1cfff8272f74b4b1b7f3daf48ec5759d5
source:   0x4dd38e05f45d0d1120d5a17b9cf0bc00be3e183b91156f941c71b65c18e4a1ac (recomputed)
attested: 0xF96398c21a48c00AB4aB36410ceddDde8b1942D0  agrees
proxy:    none detected (EIP-1967, EIP-1822, EIP-1167)
ok:       the bundle, the live code and the on-chain record agree
exit code 0`;

const MISMATCH = `bytecode: mismatch (0.8.28+commit.7893614a, cancun)
code:     0x265fa5c774cf7caa9f32a865923543c1cfff8272f74b4b1b7f3daf48ec5759d5
source:   0xc8b71aaf7df28c58df16154f5ec51bc182274fd7edbf417c8122da014f9f9303 (recomputed)
attested: 0xF96398c21a48c00AB4aB36410ceddDde8b1942D0  signed a different source hash
proxy:    none detected (EIP-1967, EIP-1822, EIP-1167)
FAIL:     the source does not compile to the code on chain
FAIL:     no active attestation agrees with this bundle and the live code
exit code 3`;

const GUARD_STATUS = `0xF96398c21a48c00AB4aB36410ceddDde8b1942D0  active  exact_match  source 0xc9b4e00428d70cb135bdba2b4c4db7910de37473254ebe5f4cf8381559c3f402
proxy:    none detected (EIP-1967, EIP-1822, EIP-1167)
hallmark: no record in Hallmark's registry (0xa901ee7138266abc456c8d717fa94b043078b8c4)
exit code 0`;

const LEAK = `control registry: forged attestation ACCEPTED (simulated)
AssayRegistry as the publisher: refused (InvalidSignature)
AssayRegistry through a verifier: refused (InvalidSignature)
control registry: forged revoke ACCEPTED (simulated)
AssayRegistry forged revoke: refused (InvalidSignature); the attestation stays active`;

const PROXY = `proxy detection on a simulated chain
  ✔ finds the implementation of an EIP-1967 proxy, and follows an upgrade
  ✔ follows an EIP-1967 beacon to its implementation
  ✔ reads an EIP-1167 clone's target from its code
  ✔ reports none for a plain contract`;

function Example({ n, title, children, term, actions }: { n: number; title: string; children: React.ReactNode; term: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="card ring example scroll-in" id={`example-${n}`}>
      <div className="stack">
        <span className="eyebrow">Example {n}</span>
        <h2 style={{ margin: 0 }}>{title}</h2>
        <div className="muted">{children}</div>
        {actions && <div className="row">{actions}</div>}
      </div>
      {term}
    </section>
  );
}

export function Examples() {
  return (
    <>
      <SectionHead eyebrow="Worked examples" icon="terminal" title="See it work, with real output" lead="Every block below is real output from the command shown, run against qorechain-diana on 26 November 2026. Examples 1, 4 and 5 run as shown from a fresh clone. Example 2 uses a copy of the registry's build input with one line edited, and example 3 needs the contract addresses listed on the Project page." />

      <Example
        n={1}
        title="The registry verifies itself, and its signature agrees"
        term={<Terminal title="assay check: exact match" command={`pnpm assay check --address ${REGISTRY} --bundle examples/assay-registry.bundle.json --require-attestation`} output={EXACT} />}
        actions={<><a className="button" href={`#/contract/${REGISTRY}`}><Icon name="shield" />Open AssayRegistry</a><a className="button ghost" href={blob("examples/assay-registry.bundle.json")} target="_blank" rel="noreferrer noopener"><Icon name="file" />The bundle</a></>}
      >
        <ol>
          <li>The bundle in <code>examples/</code> is recompiled with the official solc 0.8.28.</li>
          <li>The result is byte-identical to the live code, metadata included: <strong>exact match</strong>.</li>
          <li>The ML-DSA-87 attestation on chain names the same code and source hash.</li>
        </ol>
        <p>No API, no key and no wallet are needed. <code>pnpm judge</code> runs this for both attested contracts.</p>
      </Example>

      <Example
        n={2}
        title="Change one character, and the check fails"
        term={<Terminal title="assay check: one constant edited" command={`pnpm assay check --address ${REGISTRY} --input AssayRegistry.edited.json --file project/contracts/AssayRegistry.sol --contract AssayRegistry`} output={MISMATCH} />}
      >
        <p>The same build input with one edit on line 12: the <code>pqcVerify</code> address constant changed from <code>…0a01</code> to <code>…0a03</code>.</p>
        <ul>
          <li>The recompiled code no longer matches the chain.</li>
          <li>The source hash differs from the one the publisher signed.</li>
          <li>Exit code 3, which fails a CI job. The daily live check relies on this.</li>
        </ul>
      </Example>

      <Example
        n={3}
        title="A stolen classical key cannot forge or withdraw an attestation"
        term={<Terminal title="leaked-key demo (eth_call against the deployed contracts)" command="cd packages/registry && ASSAY_DEMO_LIVE=1 ASSAY_REGISTRY_ADDRESS=0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5 ASSAY_NAIVE_ADDRESS=0x93A5d92AD47C6364eda623A6473A852BF6C63Ffc ASSAY_DEMO_TARGET=0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5 ASSAY_DEMO_PUBLISHER=0xF96398c21a48c00AB4aB36410ceddDde8b1942D0 ASSAY_DEMO_VERIFIER=0x3085b473fcf54B4BEFb569FeEF48EC018CdA1b05 pnpm exec tsx scripts/leaked-key-demo.ts" output={LEAK} />}
        actions={<a className="button ghost" href="#/docs/threat-model"><Icon name="lock" />Threat model</a>}
      >
        <p>The attacker holds the publisher's secp256k1 key. Against <code>NaiveRegistry</code>, a control that trusts <code>msg.sender</code>, the forged attestation and the forged revoke both go through.</p>
        <p><strong>AssayRegistry refuses both</strong> (<code>InvalidSignature</code>): each action needs the publisher's ML-DSA-87 signature, checked by <code>pqcKeyStatus</code> and <code>pqcVerify</code>. Nothing was sent; the calls are simulated with <code>eth_call</code> against the deployed contracts. <code>pnpm --filter @assay/registry demo:leaked-key</code> runs the same demo on a local chain.</p>
      </Example>

      <Example
        n={4}
        title="Revoke and re-attest, signed with ML-DSA-87"
        term={<Terminal title="assay status: Asset Kit guard" command={`pnpm assay status --address ${GUARD}`} output={GUARD_STATUS} />}
        actions={<><a className="button" href={`#/contract/${GUARD}`}><Icon name="shield" />Open the guard</a><a className="button ghost" href="#/project"><Icon name="layers" />On-chain evidence</a></>}
      >
        <p>The publisher revoked the attestation of the Asset Kit guard with a new ML-DSA-87 signature (<code>statusOf</code>: revoked), then attested it again with the next nonce. Today it reads <strong>active, exact match</strong>. Both transactions are on the Project page.</p>
      </Example>

      <Example
        n={5}
        title="A proxy is detected and followed"
        term={<Terminal title="Hardhat: proxy detection tests" command="cd packages/registry && pnpm exec hardhat test nodejs test/proxy.ts" output={PROXY} />}
        actions={<a className="button ghost" href={blob("packages/core/src/proxy.ts")} target="_blank" rel="noreferrer noopener"><Icon name="file" />proxy.ts</a>}
      >
        <p>Verifying a proxy only proves the proxy's code. Assay reads the EIP-1967 and EIP-1822 slots and EIP-1167 clone code, shows the implementation, and says whether that implementation is verified too. The same check runs on the contract page, the CLI, the API and MCP.</p>
      </Example>
    </>
  );
}
