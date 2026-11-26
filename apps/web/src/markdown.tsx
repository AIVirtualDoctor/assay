/**
 * A small Markdown renderer for the repository's own docs. It builds React elements (never HTML strings),
 * so nothing in a document can inject markup. Supported: headings, paragraphs, fenced code, lists,
 * tables, block quotes, links, images, inline code, bold and italics. Raw HTML lines are skipped.
 */
import type { ReactNode } from "react";

export interface Heading { level: number; text: string; id: string }

export interface LinkResolver {
  /** Turns a link target into an href, or null to render the text without a link. */
  href(target: string): string | null;
  /** Turns an image source into a URL, or null to drop the image. */
  image(src: string): string | null;
}

export const slugify = (text: string) =>
  text.toLowerCase().replace(/`/g, "").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-");

const plain = (text: string) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, "");

type Block =
  | { kind: "h"; level: number; text: string }
  | { kind: "p"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "list"; ordered: boolean; items: { text: string; depth: number }[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "quote"; text: string };

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    const fence = /^```\s*(\w*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      blocks.push({ kind: "code", lang: fence[1] ?? "", text: body.join("\n") });
      continue;
    }
    if (/^\s*</.test(line)) { i++; continue; } // raw HTML is not rendered
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { blocks.push({ kind: "h", level: h[1]!.length, text: h[2]!.trim() }); i++; continue; }
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1]!)) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\|/.test(lines[i]!)) rows.push(cells(lines[i++]!));
      blocks.push({ kind: "table", head, rows });
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) body.push(lines[i++]!.replace(/^>\s?/, ""));
      blocks.push({ kind: "quote", text: body.join(" ") });
      continue;
    }
    const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]!);
      const items: { text: string; depth: number }[] = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]!);
        if (m) { items.push({ text: m[3]!, depth: m[1]!.length >= 2 ? 1 : 0 }); i++; continue; }
        if (lines[i]!.trim() && /^\s{2,}/.test(lines[i]!) && items.length) { items[items.length - 1]!.text += ` ${lines[i]!.trim()}`; i++; continue; }
        break;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|\||>|\s*([-*]|\d+\.)\s|\s*<)/.test(lines[i]!)) para.push(lines[i++]!.trim());
    if (para.length) blocks.push({ kind: "p", text: para.join(" ") });
    else i++;
  }
  return blocks;
}

export function headings(source: string): Heading[] {
  return parseBlocks(source).flatMap((b) => (b.kind === "h" ? [{ level: b.level, text: plain(b.text), id: slugify(plain(b.text)) }] : []));
}

function inline(text: string, links: LinkResolver, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  // Order matters: escapes, code, a linked image (README badges), images, links, bare https URLs, bold, italics.
  const re = /(\\[\\`*_[\]()#|!<>-])|(`[^`]+`)|(\[!\[[^\]]*\]\([^)\s]+\)\]\([^)\s]+\))|(!\[[^\]]*\]\([^)\s]+\))|(\[(?:[^\]]|\][^(])*\]\([^)\s]+\))|(https:\/\/[^\s<>()]*[^\s<>().,;:'"])|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  const external = (href: string) => (/^https?:/.test(href) ? { target: "_blank", rel: "noreferrer noopener" } : {});
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${n++}`;
    if (m[1]) out.push(t.slice(1));
    else if (m[2]) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (m[3]) {
      const lm = /^\[!\[([^\]]*)\]\(([^)\s]+)\)\]\(([^)\s]+)\)$/.exec(t)!;
      const src = links.image(lm[2]!);
      const href = links.href(lm[3]!);
      const img = src ? <img src={src} alt={lm[1]} loading="lazy" /> : lm[1];
      out.push(href ? <a key={k} href={href} {...external(href)}>{img}</a> : <span key={k}>{img}</span>);
    } else if (m[4]) {
      const im = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(t)!;
      const src = links.image(im[2]!);
      if (src) out.push(<img key={k} src={src} alt={im[1]} loading="lazy" />);
    } else if (m[5]) {
      const lm = /^\[([\s\S]*)\]\(([^)\s]+)\)$/.exec(t)!;
      const href = links.href(lm[2]!);
      const body = inline(lm[1]!, links, k);
      out.push(href ? <a key={k} href={href} {...external(href)}>{body}</a> : <span key={k}>{body}</span>);
    } else if (m[6]) {
      const href = links.href(t);
      out.push(href ? <a key={k} href={href} {...external(href)}>{t}</a> : t);
    } else if (m[7]) out.push(<strong key={k}>{inline(t.slice(2, -2), links, k)}</strong>);
    else out.push(<em key={k}>{inline(t.slice(1, -1), links, k)}</em>);
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function renderMarkdown(source: string, links: LinkResolver): ReactNode {
  return parseBlocks(source).map((b, i) => {
    const k = `b${i}`;
    switch (b.kind) {
      case "h": {
        const id = slugify(plain(b.text));
        const body = inline(b.text, links, k);
        return b.level === 1 ? <h1 key={k} id={id}>{body}</h1> : b.level === 2 ? <h2 key={k} id={id}>{body}</h2> : <h3 key={k} id={id}>{body}</h3>;
      }
      case "p": return <p key={k}>{inline(b.text, links, k)}</p>;
      case "code": return <pre key={k} tabIndex={0}><code>{b.text}</code></pre>;
      case "quote": return <blockquote key={k}>{inline(b.text, links, k)}</blockquote>;
      case "table":
        return (
          <table key={k}>
            <thead><tr>{b.head.map((c, j) => <th key={j} scope="col">{inline(c, links, `${k}h${j}`)}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, links, `${k}r${ri}c${j}`)}</td>)}</tr>)}</tbody>
          </table>
        );
      case "list": {
        const items = b.items.map((it, j) => <li key={j} style={it.depth ? { marginLeft: 18, listStyle: "circle" } : undefined}>{inline(it.text, links, `${k}l${j}`)}</li>);
        return b.ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>;
      }
    }
  });
}
