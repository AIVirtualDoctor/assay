import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { headings, renderMarkdown, slugify, type LinkResolver } from "../src/markdown.tsx";

const links: LinkResolver = {
  href: (t) => (t.startsWith("https://") ? t : t.startsWith("#") ? `#/docs/x~${t.slice(1)}` : null),
  image: (s) => (s.startsWith("https://") ? s : null),
};
const html = (md: string) => renderToStaticMarkup(<>{renderMarkdown(md, links)}</>);

describe("Markdown renderer for the docs pages", () => {
  it("renders headings with ids, paragraphs, emphasis and inline code", () => {
    const out = html("## Check it in 60 seconds\n\nRun **`pnpm judge`** and _wait_.");
    expect(out).toContain('<h2 id="check-it-in-60-seconds">Check it in 60 seconds</h2>');
    expect(out).toContain("<strong><code>pnpm judge</code></strong>");
    expect(out).toContain("<em>wait</em>");
  });

  it("renders fenced code, lists, tables and quotes", () => {
    const out = html("```sh\npnpm install\n```\n\n1. one\n2. two\n\n| A | B |\n|---|---|\n| x \\| y | z |\n\n> quoted");
    expect(out).toContain("<pre tabindex=\"0\"><code>pnpm install</code></pre>");
    expect(out).toContain("<ol><li>one</li><li>two</li></ol>");
    expect(out).toContain("<th scope=\"col\">A</th>");
    expect(out).toContain("<td>x | y</td>");
    expect(out).toContain("<blockquote>quoted</blockquote>");
  });

  it("never renders raw HTML, and escapes markup in text", () => {
    const out = html('<p align="center"><img src="x" onerror="alert(1)"></p>\n\nText with <script>alert(1)</script>');
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("onerror");
    expect(out).toContain("&lt;script&gt;");
  });

  it("only links targets the resolver accepts", () => {
    const out = html("[safe](https://example.org) [anchor](#status) [bad](javascript:alert(1)) ![img](http://x/y.png)");
    expect(out).toContain('<a href="https://example.org" target="_blank" rel="noreferrer noopener">safe</a>');
    expect(out).toContain('<a href="#/docs/x~status">anchor</a>');
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("<img");
  });

  it("renders a linked badge, backslash escapes and bare https URLs", () => {
    const out = html("[![CI](https://x.org/b.svg)](https://x.org/ci) a \\* star and see https://example.org/page.");
    expect(out).toContain('<a href="https://x.org/ci" target="_blank" rel="noreferrer noopener"><img src="https://x.org/b.svg" alt="CI" loading="lazy"/></a>');
    expect(out).toContain("a * star");
    expect(out).toContain('<a href="https://example.org/page" target="_blank" rel="noreferrer noopener">https://example.org/page</a>.');
  });

  it("lists headings for the table of contents", () => {
    expect(headings("# Title\n\n## What it does\n\ntext\n\n### Details")).toEqual([
      { level: 1, text: "Title", id: "title" },
      { level: 2, text: "What it does", id: "what-it-does" },
      { level: 3, text: "Details", id: "details" },
    ]);
    expect(slugify("On-chain `evidence`!")).toBe("on-chain-evidence");
  });
});
