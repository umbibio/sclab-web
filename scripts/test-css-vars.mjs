// Every CSS custom property used in src/lib/ui (var(--x)) must be defined: in src/styles/tokens.css or base.css (the
// tokens), or be one of the few set inline by a component (INLINE). A var that isn't defined silently falls back
// (the Datasets page's --sc-accent-bg, --sc-hover and --sc-warn-bg did: the selection didn't show). KNOWN_UNDEFINED
// lists the ones that predate this test and still need a token; the list must only shrink.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** set by a component itself (a style attribute, style:--x, or its own CSS) */
const INLINE = new Set(['--grid-bg', '--arrow', '--tools-w', '--legend-inset', '--v-line', '--v-fill']);
/** used but not defined yet (file: what is needed); fix by defining the token or swapping to an existing one */
const KNOWN_UNDEFINED = new Set(['--sc-chip-ico-warn', '--sc-shadow-1', '--sc-shadow-3', '--sc-shadow-md', '--sc-dur-fast', '--sc-text']);

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const defined = new Set();
for (const f of ['src/styles/tokens.css', 'src/styles/base.css']) for (const m of readFileSync(join(root, f), 'utf8').matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);

const used = new Map();
for (const f of walk(join(root, 'src/lib/ui')).filter((x) => /\.(svelte|css|ts)$/.test(x))) {
  for (const m of readFileSync(f, 'utf8').matchAll(/var\(\s*(--[\w-]+)(?![\w$-])/g)) {
    let v = m[1];
    if (v.endsWith('-')) continue; // a built name: var(--sc-cat-${i}) (checked below)
    if (!used.has(v)) used.set(v, new Set());
    used.get(v).add(f.slice(root.length + 1));
  }
}
let bad = 0;
for (const [v, files] of used) {
  if (defined.has(v) || INLINE.has(v) || KNOWN_UNDEFINED.has(v)) continue;
  bad++;
  console.error(`undefined CSS var ${v} in ${[...files].join(', ')}`);
}
for (const v of KNOWN_UNDEFINED) if (defined.has(v) || !used.has(v)) { bad++; console.error(`${v} is in KNOWN_UNDEFINED but ${defined.has(v) ? 'is defined now' : 'is no longer used'}: remove it from the list`); }
for (let i = 1; i <= 20; i++) if (!defined.has(`--sc-cat-${i}`)) { bad++; console.error(`--sc-cat-${i} is not defined (built names var(--sc-cat-N))`); }
for (const v of ['--sc-accent-bg', '--sc-hover', '--sc-warn-bg']) if (used.has(v)) { bad++; console.error(`${v} is back`); }
if (bad) process.exit(1);
console.log(`ok ${used.size} CSS vars used in src/lib/ui, all defined (${INLINE.size} inline, ${KNOWN_UNDEFINED.size} known gaps)`);
