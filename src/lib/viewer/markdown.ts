// The viewer's markdown (a dataset's description_md): a small, safe subset. Every character of the source is escaped
// first, so raw HTML shows as text and never renders; then paragraphs (blank lines), "- " or "* " lists, **bold**,
// *italic* or _italic_, `code` and [text](address) links. A link's address must be http(s) or mailto (anything else
// stays text); links open in a new tab with rel="noopener noreferrer".

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

/** A link target the viewer accepts (escaped text in, an escaped attribute out); null: not a link. */
function href(escaped: string): string | null {
  const raw = escaped.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:' && u.protocol !== 'mailto:') return null;
    return escapeHtml(u.href);
  } catch {
    return null;
  }
}

/** One line's inline marks, on already escaped text. Code spans first (nothing inside them is marked). */
function inline(text: string): string {
  const parts = text.split(/(`[^`]+`)/);
  return parts
    .map((p, i) => {
      if (i % 2 === 1) return `<code>${p.slice(1, -1)}</code>`;
      // links stand aside as \u0000<n>\u0000 while the marks apply, so an address is never marked
      const links: string[] = [];
      const marked = marks(
        p.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label: string, url: string) => {
          const h = href(url);
          if (!h) return m;
          links.push(`<a href="${h}" target="_blank" rel="noopener noreferrer">${marks(label)}</a>`);
          return `\u0000${links.length - 1}\u0000`;
        }),
      );
      return marked.replace(/\u0000(\d+)\u0000/g, (_, k: string) => links[Number(k)]);
    })
    .join('');
}

const marks = (t: string) =>
  t
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');

/** The source as HTML: escaped, with the subset above. */
export function renderMarkdown(src: string): string {
  const blocks = escapeHtml(src.replace(/\r\n?/g, '\n').replace(/\u0000/g, '')).split(/\n\s*\n/);
  const out: string[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim());
    if (!lines.length) continue;
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      out.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, '').trim())}</li>`).join('')}</ul>`);
    } else {
      out.push(`<p>${lines.map((l) => inline(l.trim())).join('<br>')}</p>`);
    }
  }
  return out.join('');
}
