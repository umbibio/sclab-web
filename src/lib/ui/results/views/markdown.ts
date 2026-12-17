// A small, safe markdown renderer for result views (docs/contracts/sclab-dev76-ui.md §3: no raw HTML, links open in a
// new tab). The text is never passed through as HTML: raw tags are stripped (script and style with their content),
// everything else is escaped, and only the tags made here come out. Supported: ATX headings, paragraphs, line breaks,
// bullet and numbered lists (one level), block quotes, fenced and indented code, rules, `code`, **bold**, *italic*,
// [links](http…) and <http…> autolinks. A link goes only to http(s) or mailto; any other target is shown as its text.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Raw HTML out: comments, script / style / iframe … with what they hold, then any other tag (its text stays). */
export function stripHtml(s: string): string {
  return s
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<(script|style|iframe|object|embed|template|noscript|textarea|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '');
}

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

/** A link's target when it is safe (http, https, mailto), else null. */
export function safeUrl(url: string): string | null {
  const u = url.trim();
  // control characters and spaces are how "java\nscript:" slips past a check
  if (!SAFE_URL.test(u) || /[\u0000- \u007f]/.test(u)) return null;
  return u;
}

const link = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;

/** Inline markdown of one block's text (raw HTML already out, not yet escaped). */
function inline(src: string): string {
  // code spans first: their text is literal
  const parts = src.split(/(`+)([\s\S]*?[^`])\1(?!`)/);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) out += spans(parts[i]);
    else if (i % 3 === 2) out += `<code>${esc(parts[i].trim())}</code>`;
  }
  return out;
}

/** Links, emphasis and line breaks of text outside code spans. */
function spans(s: string): string {
  const keep: string[] = [];
  const hold = (html: string) => `\u0000${keep.push(html) - 1}\u0000`;
  let t = s
    // <https://…> autolinks
    .replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, (_, u: string) => {
      const href = safeUrl(u);
      return href ? hold(link(href, esc(u))) : u;
    });
  t = stripHtml(t);
  // [text](url "title"): the text keeps its emphasis
  t = t.replace(/\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/g, (_, text: string, u: string) => {
    const href = safeUrl(u);
    return href ? hold(link(href, emph(esc(text)))) : text;
  });
  return emph(esc(t))
    .replace(/ {2,}\n|\\\n/g, '<br>')
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => keep[Number(i)]);
}

const emph = (s: string) =>
  s
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>')
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>');

/** The markdown as HTML: only the tags made here, raw HTML stripped, links to a new tab with rel=noopener. */
export function renderMarkdown(text: string): string {
  // script, style … and comments go first, wherever they are (a blank line inside one would split it across blocks)
  const clean = text
    .replace(/\u0000/g, '')
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<(script|style|iframe|object|embed|template|noscript|textarea|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, '');
  const lines = clean.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  const isBlank = (l: string) => !l.trim();
  const fence = /^ {0,3}(```+|~~~+)/;
  const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const rule = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
  const bullet = /^ {0,3}[-*+]\s+(.*)$/;
  const ordered = /^ {0,3}(\d{1,9})[.)]\s+(.*)$/;
  const quote = /^ {0,3}>\s?(.*)$/;
  const starts = (l: string) => fence.test(l) || heading.test(l) || rule.test(l) || bullet.test(l) || ordered.test(l) || quote.test(l);

  while (i < lines.length) {
    const l = lines[i];
    if (isBlank(l)) {
      i++;
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = l.match(fence))) {
      const close = m[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith(close)) body.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
    } else if (/^( {4}|\t)/.test(l)) {
      const body: string[] = [];
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || (isBlank(lines[i]) && /^( {4}|\t)/.test(lines[i + 1] ?? '')))) body.push(lines[i++].replace(/^( {4}|\t)/, ''));
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
    } else if ((m = l.match(heading))) {
      const n = m[1].length;
      out.push(`<h${n}>${inline(m[2])}</h${n}>`);
      i++;
    } else if (rule.test(l)) {
      out.push('<hr>');
      i++;
    } else if (bullet.test(l) || ordered.test(l)) {
      const ol = !bullet.test(l);
      const re = ol ? ordered : bullet;
      const items: string[] = [];
      const first = ol ? Number(l.match(ordered)![1]) : 1;
      while (i < lines.length && (m = lines[i].match(re))) {
        const item = [ol ? m[2] : m[1]];
        i++;
        // continuation lines (indented, or lazy) up to a blank line or a new block
        while (i < lines.length && !isBlank(lines[i]) && !re.test(lines[i]) && !starts(lines[i].trimStart())) item.push(lines[i++].trim());
        items.push(`<li>${inline(item.join('\n'))}</li>`);
        if (i < lines.length && isBlank(lines[i]) && re.test(lines[i + 1] ?? '')) i++;
      }
      out.push(ol ? `<ol${first !== 1 ? ` start="${first}"` : ''}>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
    } else if (quote.test(l)) {
      const body: string[] = [];
      while (i < lines.length && (m = lines[i].match(quote))) {
        body.push(m[1]);
        i++;
      }
      out.push(`<blockquote>${renderMarkdown(body.join('\n'))}</blockquote>`);
    } else {
      const para: string[] = [];
      while (i < lines.length && !isBlank(lines[i]) && (para.length === 0 || !starts(lines[i]))) para.push(lines[i++]);
      const html = inline(para.join('\n').trim());
      if (html.trim()) out.push(`<p>${html}</p>`);
    }
  }
  return out.join('\n');
}
