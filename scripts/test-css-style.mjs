// Style lint over the <style> blocks of src/**/*.svelte and over src/**/*.css (except the token definitions):
// colours, font sizes, radii and spacing come from --sc-* tokens, text is 12/14/16 px, and no style is unscoped
// (:global(.x) with nothing local before it; a one-word class like .field in a global CSS file). Exceptions are listed
// in css-style-allow.json, matched by file + selector + property + value (no line numbers). Entries that no longer
// match anything are reported, not failed. Docs: docs/contracts/css-style.md.
// Also, in every file (tokens.css included) and with no allowlist: no tabular figures on body, html, :root, * or the
// generic .field rule.
//
//   node scripts/test-css-style.mjs [--write-baseline]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseCss } from 'svelte/compiler';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOW = 'scripts/css-style-allow.json';
/** where the values are defined, so they are not linted (themes.ts is TypeScript: never read) */
const TOKEN_FILES = new Set(['src/styles/tokens.css']);
const BASELINE = 'baseline 2026-12-24 · to fix';

/** build output (the kernel's static bundle) is generated, never linted */
const SKIP_DIRS = new Set(['node_modules', 'static', 'dist']);
const walk = (d) =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? (SKIP_DIRS.has(f) ? [] : walk(join(d, f))) : [join(d, f)],
  );
const clean = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').trim();

// ---- values ----

/** Replace every name(...) call (balanced parentheses) by fn(name, inner); inner calls are visited first. */
function mapCalls(value, fn) {
  const stack = [''];
  const names = [];
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') {
      const name = /[\w-]*$/.exec(stack.at(-1))[0];
      stack[stack.length - 1] = stack.at(-1).slice(0, stack.at(-1).length - name.length);
      names.push(name);
      stack.push('');
    } else if (c === ')' && names.length) {
      const inner = stack.pop();
      stack[stack.length - 1] += fn(names.pop().toLowerCase(), inner);
    } else stack[stack.length - 1] += c;
  }
  return stack.join('(');
}
const call = (n, inner) => `${n}(${inner})`;
/** strings, url() and the fallbacks of --sc-* vars removed (the token is used; the fallback is not a value of ours) */
const bare = (v) =>
  mapCalls(v.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""').replace(/!\s*important/i, ''), (n, inner) => {
    if (n === 'url') return 'url()';
    if (n === 'var' && inner.trim().startsWith('--sc-')) return `var(${inner.split(',')[0].trim()})`;
    return call(n, inner);
  }).trim();
/** non-zero px / rem / em lengths left once var() and token-based calc()/min()/max()/clamp() are taken out */
function lengths(v) {
  const rest = mapCalls(v, (n, inner) => {
    if (/^(calc|min|max|clamp)$/.test(n) && /--sc-|§/.test(inner)) return '§';
    if (n === 'var') return inner.trim().startsWith('--sc-') ? '§' : inner.slice(inner.indexOf(',') + 1 || inner.length);
    return call(n, inner);
  });
  return [...rest.matchAll(/(?<![\w.#-])(-?\d*\.?\d+)(px|rem|em)\b/g)].filter((m) => Number(m[1]) !== 0).map((m) => ({ text: m[0], n: Math.abs(Number(m[1])), unit: m[2] }));
}

const NAMED = 'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' ');
const namedRe = new RegExp(`(?<![\\w#.-])(${NAMED.join('|')})(?![\\w(-])`, 'gi');
const COLOR_PROPS = /^(--.*|color|background.*|border.*|outline.*|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration.*|column-rule.*|scrollbar-color|filter|stop-color|flood-color|(-webkit-)?mask.*|-webkit-.*color)$/;
function colors(prop, v) {
  const found = [];
  const rest = mapCalls(v, (n, inner) => {
    if (/^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)$/.test(n)) {
      if (!inner.includes('var(--sc-')) found.push(call(n, inner));
      return '§';
    }
    return call(n, inner);
  });
  found.push(...(rest.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []));
  if (COLOR_PROPS.test(prop)) found.push(...(mapCalls(rest, (n, inner) => (n === 'var' ? inner.slice(inner.indexOf(',') + 1 || inner.length) : call(n, inner))).match(namedRe) ?? []));
  return found;
}

// ---- tokens, for the suggestions ----

const tokens = new Map();
for (const r of parseCss(readFileSync(join(root, 'src/styles/tokens.css'), 'utf8')).children) {
  if (r.type !== 'Rule' || r.prelude.children.length !== 1 || r.prelude.children[0].children[0].selectors[0].name !== 'root') continue;
  for (const d of r.block.children) if (d.type === 'Declaration') tokens.set(d.property, clean(d.value));
}
const resolveToken = (v, depth = 0) => {
  const m = /^var\((--[\w-]+)\)$/.exec(v ?? '');
  return m && depth < 8 ? resolveToken(tokens.get(m[1]), depth + 1) : v;
};
function rgba(c) {
  c = c.toLowerCase();
  if (c === 'white') c = '#fff';
  if (c === 'black') c = '#000';
  let m = /^#([0-9a-f]+)$/.exec(c);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((x) => x + x).join('');
    const p = h.match(/../g).map((x) => parseInt(x, 16));
    return [p[0], p[1], p[2], p.length > 3 ? +(p[3] / 255).toFixed(2) : 1].join();
  }
  m = /^rgba?\(([^)]*)\)$/.exec(c);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x)));
  return [p[0], p[1], p[2], +(p[3] ?? 1).toFixed(2)].join();
}
const colorTokens = new Map();
for (const [name, v] of tokens) {
  const k = rgba(resolveToken(v) ?? '');
  if (k) colorTokens.set(k, [...(colorTokens.get(k) ?? []), name]);
}
function colorHint(prop, c) {
  const names = colorTokens.get(rgba(c));
  if (!names) return 'use a --sc-* colour token';
  const want = /^background/.test(prop) ? /bg|surface|soft|canvas|scrim/ : /^(border|outline)/.test(prop) ? /line|field|focus/ : /ink|muted|faint|link|--sc-on-/;
  const rank = (n) => (/-(top|steprow|chip|insp|plottab|plottabs|rail|tab|mock)-/.test(n) ? 3 : /-\d+$/.test(n) ? 2 : want.test(n) ? 0 : 1);
  return `use ${[...names].sort((a, b) => rank(a) - rank(b)).slice(0, 2).join(' or ')}`;
}
/** px lengths -> the token of a family with that value, or the nearest one */
function sizeHint(found, family) {
  const scale = [...tokens].filter(([n]) => family.test(n)).map(([n, v]) => [n, parseFloat(v)]);
  const hints = found.map(({ text, n, unit }) => {
    if (unit === 'em') return `use a token for ${text}`;
    const px = unit === 'rem' ? n * 16 : n;
    const [name, at] = scale.reduce((best, t) => (Math.abs(t[1] - px) < Math.abs(best[1] - px) ? t : best));
    return at === px ? `use ${name} (${at}px)` : `no token for ${text}, nearest ${name} (${at}px)`;
  });
  return [...new Set(hints)].join('; ');
}

// ---- declarations ----

const SPACING = /^((margin|padding)(-(top|right|bottom|left|inline|block)(-(start|end))?)?|(grid-)?((row|column)-)?gap|inset(-(inline|block)(-(start|end))?)?)$/;
const RADIUS = /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/;
const FS_OK = /^(var\(--sc-fs-(sm|md|lg)\)|inherit|unset|initial|revert|0|1em|100%)$/;

/** [category, hint] for everything wrong with one declaration */
function check(prop, value) {
  const v = bare(value);
  const out = [];
  const found = colors(prop, v);
  if (found.length) {
    const shadow = /^(box|text)-shadow$/.test(prop) || v.includes('drop-shadow(');
    const same = shadow && [...tokens].find(([n, t]) => n.startsWith('--sc-shadow-') && t.replace(/\s/g, '') === v.replace(/\s/g, ''));
    out.push([shadow ? 'shadow' : 'color', same ? `use ${same[0]}` : [...new Set(found.map((c) => colorHint(prop, c)))].join(', ') + (shadow ? ' (or --sc-shadow-1/2/3)' : '')]);
  }
  if (prop === 'font-size' && !FS_OK.test(v)) {
    const px = lengths(v);
    out.push(['font-size', px.length && !v.includes('var(') ? sizeHint(px, /^--sc-fs-(sm|md|lg)$/) : 'use --sc-fs-sm, --sc-fs-md or --sc-fs-lg (12/14/16)']);
  }
  if (prop === 'font') {
    const size = v.replace(/\/\s*(var\([^)]*\)|[\w.%]+)/, '');
    const px = lengths(size);
    if (px.length || /--sc-fs-(?!(sm|md|lg)\))/.test(size)) out.push(['font-size', px.length ? sizeHint(px, /^--sc-fs-(sm|md|lg)$/) : 'use --sc-fs-sm, --sc-fs-md or --sc-fs-lg (12/14/16)']);
  }
  if (RADIUS.test(prop) && lengths(v).length) out.push(['radius', sizeHint(lengths(v), /^--sc-r-/)]);
  // 0 and ±1px are hairline offsets that line things up with borders: exempt (Mockups 2026-12-24)
  const spaced = lengths(v).filter((l) => !(l.unit === 'px' && l.n === 1));
  if (SPACING.test(prop) && spaced.length) out.push(['spacing', sizeHint(spaced, /^--sc-s-/)]);
  return out;
}

// ---- selectors ----

const LOCAL = new Set(['ClassSelector', 'TypeSelector', 'IdSelector', 'AttributeSelector']);
const isGlobal = (s) => s.type === 'PseudoClassSelector' && s.name === 'global';
/** One complex selector in a component: is anything of it local, and the first compound that is global. */
function scopeOf(complex, anchored, inGlobal) {
  let local = anchored;
  let first = null;
  for (const rel of complex.children) {
    let compound = inGlobal ? rel.selectors : null;
    for (const s of rel.selectors) {
      if (inGlobal) continue;
      if (isGlobal(s) && !s.args) {
        inGlobal = true;
        compound = rel.selectors.filter((x) => !isGlobal(x));
      } else if (isGlobal(s)) compound = s.args.children[0].children[0].selectors;
      else if (LOCAL.has(s.type)) local = true;
    }
    if (compound?.length) first ??= compound;
  }
  // an attribute or an id is a namespace of its own; a class, element or * alone reaches the whole app
  const leaks = !local && first !== null && !first.some((s) => s.type === 'AttributeSelector' || s.type === 'IdSelector' || (s.type === 'PseudoClassSelector' && s.name === 'root'));
  return { local, leaks, inGlobal };
}

// ---- files ----

const violations = [];
function lint(path) {
  const file = path.slice(root.length + 1);
  if (TOKEN_FILES.has(file)) return;
  const src = readFileSync(path, 'utf8');
  const svelte = file.endsWith('.svelte');
  const sheet = svelte ? parse(src, { modern: true, filename: file }).css : parseCss(src);
  if (!sheet) return;
  const lineAt = (i) => src.slice(0, i).split('\n').length;
  const text = (n) => clean(src.slice(n.start, n.end));
  const add = (node, selector, property, value, category, hint) =>
    violations.push({ file, line: lineAt(node.start), source: src.split('\n')[lineAt(node.start) - 1].trim(), selector, property, value, category, hint });

  const visit = (node, path, anchored, inGlobal) => {
    if (node.type === 'Declaration') {
      const value = clean(node.value);
      for (const [category, hint] of check(node.property.startsWith('--') ? node.property : node.property.toLowerCase(), value)) add(node, path.join(' '), node.property, value, category, hint);
    } else if (node.type === 'Atrule') {
      const at = clean(`@${node.name} ${node.prelude}`);
      // keyframe steps (from, 50%) are not selectors
      const frames = /keyframes$/.test(node.name);
      for (const c of node.block?.children ?? []) {
        if (frames && c.type === 'Rule') for (const d of c.block.children) visit(d, [...path, at, text(c.prelude)], anchored, inGlobal);
        else visit(c, [...path, at], anchored, inGlobal);
      }
    } else if (node.type === 'Rule') {
      let allLocal = true;
      let opensGlobal = inGlobal;
      for (const complex of node.prelude.children) {
        const selector = [...path, text(complex)].join(' ');
        if (svelte) {
          const s = scopeOf(complex, anchored, inGlobal);
          const onlyMarker = complex.children.length === 1 && complex.children[0].selectors.length === 1 && isGlobal(complex.children[0].selectors[0]) && !complex.children[0].selectors[0].args;
          allLocal &&= s.local;
          opensGlobal ||= onlyMarker;
          if (s.leaks) add(complex, selector, 'global', text(complex), 'global', 'put a local class before :global(), or scope the style');
        } else if (!path.some((p) => !p.startsWith('@'))) {
          for (const c of complex.children[0].selectors) if (c.type === 'ClassSelector' && !c.name.includes('-')) add(complex, selector, 'generic-class', `.${c.name}`, 'global', `rename with a prefix (.sc-${c.name}) or move it into its component`);
        }
      }
      for (const c of node.block.children) visit(c, [...path, text(node.prelude)], allLocal, opensGlobal);
    }
  };
  for (const n of sheet.children) visit(n, [], false, false);
}
const files = walk(join(root, 'src')).filter((f) => /\.(svelte|css)$/.test(f)).sort();
files.forEach(lint);

// ---- tabular figures: never app-wide (Inter's also widen the hyphen: "per - cell") ----

const setsTabular = (d) =>
  (/^font-variant(-numeric)?$/i.test(d.property) && /\btabular-nums\b/i.test(d.value)) || (/^font-feature-settings$/i.test(d.property) && /["']tnum["'](?!\s*(0|off)\b)/i.test(d.value));
/** the element a selector styles is all of the app, or every form field */
function isWide(complex) {
  let compound = complex.children.at(-1).selectors;
  const g = compound.find(isGlobal);
  if (g?.args) compound = g.args.children[0].children.at(-1).selectors;
  if (compound.some((s) => (s.type === 'TypeSelector' && /^(html|body|\*)$/.test(s.name)) || (s.type === 'PseudoClassSelector' && s.name === 'root') || (s.type === 'IdSelector' && s.name === 'app'))) return true;
  const names = compound.filter((s) => s.type === 'ClassSelector' || s.type === 'IdSelector').map((s) => s.name);
  return names.includes('field') && names.every((n) => n === 'field' || n === 'mono');
}
const wide = [];
for (const path of files) {
  const file = path.slice(root.length + 1);
  const src = readFileSync(path, 'utf8');
  const sheet = file.endsWith('.svelte') ? parse(src, { modern: true, filename: file }).css : parseCss(src);
  const visit = (node, selectors) => {
    if (node.type === 'Declaration') {
      if (selectors && setsTabular(node)) for (const c of selectors.filter(isWide)) wide.push(`${file}:${src.slice(0, node.start).split('\n').length} ${clean(src.slice(c.start, c.end))} { ${node.property}: ${clean(node.value)} }`);
    } else {
      const own = node.type === 'Rule' ? node.prelude.children : selectors;
      for (const c of node.block?.children ?? []) visit(c, own);
    }
  };
  for (const n of sheet?.children ?? []) visit(n, null);
}
for (const w of wide) console.error(`${w} · tabular figures only on what holds numbers: use the .sc-num class`);

// ---- allowlist ----

const keyOf = (e) => JSON.stringify([e.file, e.selector, e.property, e.value]);
const allow = JSON.parse(readFileSync(join(root, ALLOW), 'utf8'));
const badEntries = allow.filter((e) => !e.file || !(e.selector || e.pattern) || !e.property || !e.value || !e.reason?.trim());
for (const e of badEntries) console.error(`${ALLOW}: needs file, selector or pattern, property, value and reason: ${JSON.stringify(e)}`);
const used = new Set();
const exact = new Map(allow.filter((e) => e.selector).map((e) => [keyOf(e), e]));
const patterns = allow.filter((e) => !e.selector && e.pattern).map((e) => ({ e, re: new RegExp(e.pattern) }));
const fresh = violations.filter((v) => {
  const e = exact.get(keyOf(v)) ?? patterns.find((p) => p.e.file === v.file && p.e.property === v.property && p.e.value === v.value && p.re.test(v.source))?.e;
  if (e) used.add(e);
  return !e;
});

if (process.argv.includes('--write-baseline')) {
  const kept = allow.filter((e) => used.has(e));
  const added = new Map(fresh.map((v) => [keyOf(v), { file: v.file, selector: v.selector, property: v.property, value: v.value, reason: BASELINE }]));
  const all = [...kept, ...added.values()].sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(join(root, ALLOW), `[\n${all.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`);
  console.log(`${ALLOW}: ${all.length} entries (${kept.length} kept, ${added.size} added, ${allow.length - kept.length} stale dropped)`);
  process.exit(0);
}

const count = (list, key) => list.reduce((m, v) => m.set(v[key], (m.get(v[key]) ?? 0) + 1), new Map());
const newPerFile = count(fresh, 'file');
const summary = [
  `${violations.length} violations (${fresh.length} new) · ${[...count(violations, 'category')].map(([c, n]) => `${c} ${n}`).join(' · ')}`,
  ...[...count(violations, 'file')].sort((a, b) => b[1] - a[1]).map(([f, n]) => `${String(n).padStart(4)}  ${f}${newPerFile.has(f) ? ` (${newPerFile.get(f)} new)` : ''}`),
].join('\n');
const summaryFile = join(process.env.TMPDIR ?? tmpdir(), 'css-style-summary.txt');
writeFileSync(summaryFile, `${summary}\n`);

for (const v of fresh) console.error(`${v.file}:${v.line} ${v.selector} { ${v.property}: ${v.value} } · ${v.hint}`);
const stale = allow.filter((e) => !used.has(e) && !badEntries.includes(e));
if (stale.length) console.log(`${stale.length} allowlist entries match nothing now (fixed): node scripts/test-css-style.mjs --write-baseline drops them`);
if (fresh.length || badEntries.length || wide.length) {
  console.error(`\n${summary}\n\n${fresh.length} new style violations, ${wide.length} app-wide tabular figures (docs/contracts/css-style.md)`);
  process.exit(1);
}
console.log(`ok ${files.length - TOKEN_FILES.size} files · ${violations.length} known violations in ${ALLOW}, none new · ${summaryFile}`);
