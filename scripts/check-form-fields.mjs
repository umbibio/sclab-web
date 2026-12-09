// Static check over src/**/*.svelte for the two Chrome DevTools "Issues" warnings:
//   1. "A form field element should have an id or name attribute"  -> every <input>/<select>/<textarea> needs id or name
//   2. "Incorrect use of <label for=FORM_ELEMENT>"                  -> every <label for=...> must resolve, in the same
//      component, to a labelable element (input/select/textarea/button/meter/output/progress) carrying that id
// Escape: put `<!-- form-fields-ok: reason -->` on the line right before the tag (or inside the tag's own lines).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const FIELDS = new Set(['input', 'select', 'textarea']);
const LABELABLE = new Set(['input', 'select', 'textarea', 'button', 'meter', 'output', 'progress']);

function* walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.svelte')) yield p;
  }
}

// Reads the tag starting at src[i] === '<', up to its closing '>' ('>' may sit inside quotes or {braces}).
function readTag(src, i) {
  let j = i + 1, depth = 0, q = null;
  for (; j < src.length; j++) {
    const c = src[j];
    if (depth > 0) { if (c === '{') depth++; else if (c === '}') depth--; continue; }
    if (c === '{') depth++;
    else if (q) { if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '>') break;
  }
  return src.slice(i, j + 1);
}

// attribute map: name -> raw value text ('' for bare attributes); '...' for spreads
function attrs(tag) {
  const out = new Map();
  const body = tag.replace(/^<[\w:.-]+/, '').replace(/\/?>$/, '');
  const closeBrace = (from) => { let d = 0, k = from; for (; k < body.length; k++) { if (body[k] === '{') d++; else if (body[k] === '}' && --d === 0) break; } return k; };
  let i = 0;
  while (i < body.length) {
    if (/\s/.test(body[i])) { i++; continue; }
    if (body[i] === '{') {
      const k = closeBrace(i);
      const inner = body.slice(i + 1, k).trim();
      out.set(inner.startsWith('...') ? '...' : inner, inner.startsWith('...') ? inner : `{${inner}}`);
      i = k + 1; continue;
    }
    const m = /^[^\s=>{}"']+/.exec(body.slice(i));
    if (!m) { i++; continue; }
    const name = m[0]; i += name.length;
    if (body[i] !== '=') { out.set(name, ''); continue; }
    i++;
    let val = '';
    if (body[i] === '"' || body[i] === "'") {
      const qc = body[i]; let k = i + 1, d = 0;
      for (; k < body.length; k++) { if (body[k] === '{') d++; else if (body[k] === '}') d--; else if (body[k] === qc && d === 0) break; }
      val = body.slice(i + 1, k); i = k + 1;
    } else if (body[i] === '{') {
      const k = closeBrace(i); val = body.slice(i, k + 1); i = k + 1;
    } else { const mm = /^[^\s>]+/.exec(body.slice(i)); val = mm ? mm[0] : ''; i += val.length; }
    out.set(name, val);
  }
  return out;
}

const norm = (v) => v.replace(/^\{([\s\S]*)\}$/, '$1').replace(/\s+/g, ' ').trim();
const lineOf = (src, i) => src.slice(0, i).split('\n').length;

const problems = [];
let fieldCount = 0, labelCount = 0;
for (const file of walk(join(root, 'src'))) {
  const src = readFileSync(file, 'utf8');
  const rel = relative(root, file);
  const lines = src.split('\n');
  // blank out comments (but keep the escape lookup on the original lines) and <script>/<style> bodies
  const stripped = src
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, (m) => m.replace(/[^\n]/g, ' '));
  const escaped = (startLine, endLine) => {
    for (let l = Math.max(1, startLine - 1); l <= endLine; l++) if (/form-fields-ok/.test(lines[l - 1] ?? '')) return true;
    return false;
  };
  const tags = [];
  const re = /<([A-Za-z][\w:.-]*)(?=[\s/>])/g;
  let m;
  while ((m = re.exec(stripped))) {
    const tag = readTag(stripped, m.index);
    tags.push({ name: m[1], tag, a: attrs(tag), startLine: lineOf(stripped, m.index) });
    re.lastIndex = m.index + m[1].length + 1;
  }
  const ids = new Map(); // normalized id expression -> tags
  for (const t of tags) {
    const id = t.a.get('id');
    if (id === undefined) continue;
    const k = norm(id);
    if (!ids.has(k)) ids.set(k, []);
    ids.get(k).push(t);
  }
  for (const t of tags) {
    const endLine = t.startLine + (t.tag.match(/\n/g)?.length ?? 0);
    if (FIELDS.has(t.name)) {
      fieldCount++;
      if ((t.a.get('type') ?? '').replace(/["']/g, '') === 'hidden') continue;
      if (!t.a.has('id') && !t.a.has('name') && !escaped(t.startLine, endLine))
        problems.push(`${rel}:${t.startLine}  <${t.name}> has no id or name`);
    } else if (t.name === 'label' && t.a.has('for')) {
      labelCount++;
      if (escaped(t.startLine, endLine)) continue;
      const raw = t.a.get('for');
      const targets = ids.get(norm(raw));
      if (!targets?.length) { problems.push(`${rel}:${t.startLine}  <label for=${raw}> target id not found in this component`); continue; }
      // a component receiving the id as a prop can't be checked statically
      if (targets.some((x) => /^[A-Z]/.test(x.name) || x.name.startsWith('svelte:'))) continue;
      if (!targets.some((x) => LABELABLE.has(x.name) && (x.a.get('type') ?? '').replace(/["']/g, '') !== 'hidden'))
        problems.push(`${rel}:${t.startLine}  <label for=${raw}> points at <${targets[0].name}> (not labelable; use aria-labelledby)`);
    }
  }
}

console.log(`form fields scanned: ${fieldCount}, label[for] scanned: ${labelCount}`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log('form-fields: ok');
