import { DEMO_VIDEO_ID, REGISTRY, REPO } from "./facts.ts";
import { Icon } from "./icons.tsx";
import { Copy, SectionHead } from "./ui.tsx";

const QUICKSTART = `git clone ${REPO}.git && cd assay
pnpm install
pnpm judge`;

const WALK = [
  { title: "Open the attested registry", body: "AssayRegistry is verified by Assay itself: exact match, with the live code hash re-checked as the page loads.", href: `#/contract/${REGISTRY}`, cta: "Open AssayRegistry" },
  { title: "Check who signed it", body: "The Publisher attestations card reads AssayRegistry straight from the chain in your browser: Attested, with the publisher's address and date.", href: `#/contract/${REGISTRY}`, cta: "See the attestation" },
  { title: "Read the source and the inventory", body: "Source, ABI and the crypto inventory (CBOM) are one tab away. The README badge is ready to copy.", href: `#/contract/${REGISTRY}`, cta: "Browse the tabs" },
];

export function Demo() {
  return (
    <>
      <SectionHead eyebrow="Demo" icon="play" title="Assay in under three minutes" lead="The video walks through verifying, signing with ML-DSA-87, re-checking with assay check, revoking, proxy detection and the leaked-key demo." />
      <div className="video reveal" style={{ backgroundImage: "url(./og.png)" }}>
        {DEMO_VIDEO_ID ? (
          <iframe src={`https://www.youtube-nocookie.com/embed/${DEMO_VIDEO_ID}`} title="Assay demo video" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowFullScreen loading="lazy" />
        ) : (
          <div className="soon"><Icon name="play" /> The demo video is linked on the project page of the fest. Until then, try the walkthrough below on the live testnet.</div>
        )}
      </div>

      <section className="section">
        <SectionHead eyebrow="Try it now" icon="eye" title="A guided tour on live testnet data" />
        <div className="steps" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
          {WALK.map((w, i) => (
            <div className="card step lift scroll-in" key={w.title}>
              <span className="num">{i + 1}</span>
              <h3>{w.title}</h3>
              <p>{w.body}</p>
              <a className="button ghost small" href={w.href}>{w.cta}<Icon name="arrow" /></a>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <SectionHead eyebrow="Run it yourself" icon="terminal" title="Check everything in 60 seconds" lead="Node 22+ and pnpm 10. No .env, key, API or wallet needed. pnpm judge recompiles both attested contracts, compares them with the live code and checks their on-chain attestations." />
        <div className="term">
          <div className="term-bar"><i /><i /><i /><span>quick start</span><Copy value={QUICKSTART} /></div>
          <pre tabIndex={0}>{QUICKSTART}</pre>
        </div>
        <p className="muted small">It prints <code>ok: the bundle, the live code and the on-chain record agree</code> twice and exits 0. Any difference exits 3.</p>
      </section>
    </>
  );
}
