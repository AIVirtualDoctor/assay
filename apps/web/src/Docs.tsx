import { useEffect, useMemo } from "react";
import readme from "../../../README.md?raw";
import aiUsage from "../../../AI_USAGE.md?raw";
import audit from "../../../docs/AUDIT.md?raw";
import operations from "../../../docs/OPERATIONS.md?raw";
import threatModel from "../../../docs/THREAT_MODEL.md?raw";
import { DOCS, REPO, blob } from "./facts.ts";
import { Icon } from "./icons.tsx";
import { headings, renderMarkdown, slugify, type LinkResolver } from "./markdown.tsx";

const SOURCES: Record<(typeof DOCS)[number]["slug"], string> = {
  readme,
  "threat-model": threatModel,
  audit,
  operations,
  "ai-usage": aiUsage,
};

/** Resolves links relative to a document's folder in the repository. */
function resolver(slug: string, path: string): LinkResolver {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  const repoPath = (target: string) => {
    const parts = `${dir}${target}`.split("/");
    const out: string[] = [];
    for (const p of parts) {
      if (p === "..") out.pop();
      else if (p && p !== ".") out.push(p);
    }
    return out.join("/");
  };
  return {
    href(target) {
      if (/^https:\/\//.test(target)) return target;
      if (/^http:/.test(target) || /^\w+:/.test(target)) return null;
      if (target.startsWith("#")) return `#/docs/${slug}~${slugify(target.slice(1))}`;
      const [file, frag] = target.split("#");
      const full = repoPath(file!);
      const doc = DOCS.find((d) => d.path === full);
      if (doc) return `#/docs/${doc.slug}${frag ? `~${slugify(frag)}` : ""}`;
      return `${REPO}/${full.includes(".") ? "blob" : "tree"}/master/${full}`;
    },
    image(src) {
      if (/^https:\/\//.test(src)) return src;
      if (/^\w+:/.test(src)) return null;
      return `${REPO}/raw/master/${repoPath(src)}`;
    },
  };
}

export function Docs({ slug, anchor }: { slug: string; anchor?: string }) {
  const doc = DOCS.find((d) => d.slug === slug) ?? DOCS[0];
  const source = SOURCES[doc.slug];
  const body = useMemo(() => renderMarkdown(source, resolver(doc.slug, doc.path)), [source, doc]);
  const toc = useMemo(() => headings(source).filter((h) => h.level === 2), [source]);

  useEffect(() => {
    if (!anchor) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(anchor)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [anchor, slug]);

  return (
    <div className="docs-layout">
      <nav className="docs-nav" aria-label="Documents">
        {DOCS.map((d) => <a key={d.slug} href={`#/docs/${d.slug}`} className={d.slug === doc.slug ? "on" : undefined} aria-current={d.slug === doc.slug ? "page" : undefined}>{d.title}</a>)}
        {toc.length > 0 && (
          <div className="toc">
            {toc.map((h) => <a key={h.id} href={`#/docs/${doc.slug}~${h.id}`}>{h.text}</a>)}
          </div>
        )}
      </nav>
      <article className="card md reveal">
        <p className="row small muted" style={{ marginTop: 0 }}>
          <Icon name="book" /><span className="mono">{doc.path}</span>
          <a href={blob(doc.path)} target="_blank" rel="noreferrer noopener" style={{ marginLeft: "auto" }}>View on GitHub <Icon name="external" /></a>
        </p>
        {body}
      </article>
    </div>
  );
}
