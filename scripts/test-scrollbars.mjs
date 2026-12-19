// Scrollbars: the global slim, quiet style (src/styles/base.css), and the gutter reserved on every vertical scroll
// container, so content (the step header's Previous / Next, inside the Inspector's scroller) doesn't shift sideways when a
// scrollbar appears. A static check over the stylesheets and the components.
//
//   node scripts/test-scrollbars.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const ok = (cond, what) => {
  n++;
  if (!cond) throw new Error(`FAILED: ${what}`);
};
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

const base = readFileSync(join(root, 'src/styles/base.css'), 'utf8');
ok(/\*\s*\{[^}]*scrollbar-width:\s*thin/.test(base) && /\*\s*\{[^}]*scrollbar-color:/.test(base), 'base.css: global thin scrollbar-width and scrollbar-color');
ok(/::-webkit-scrollbar-thumb/.test(base) && /::-webkit-scrollbar\s*\{/.test(base), 'base.css: ::-webkit-scrollbar equivalents');
ok(/\.scroll-stable\s*\{[^}]*scrollbar-gutter:\s*stable/.test(base), 'base.css: .scroll-stable utility');

// every rule in a component that scrolls vertically reserves the gutter (a horizontal-only scroller is exempt)
const bad = [];
for (const f of walk(join(root, 'src')).filter((f) => f.endsWith('.svelte'))) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\{([^{}]*)\}/g)) {
    const body = m[1];
    if (!/^\s*overflow(-y)?:\s*(auto|scroll)\s*;/m.test(body)) continue;
    if (!/scrollbar-gutter:\s*stable/.test(body)) bad.push(f.slice(root.length + 1));
  }
}
ok(bad.length === 0, `scroll containers without scrollbar-gutter: stable: ${bad.join(', ')}`);

// the step panel scrolls in the Inspector's body: that scroller reserves the gutter
const insp = readFileSync(join(root, 'src/lib/ui/workspace/Inspector.svelte'), 'utf8');
ok(/\.body\s*\{[^}]*overflow:\s*auto;[^}]*scrollbar-gutter:\s*stable/.test(insp), 'Inspector body (the step panel scroller) uses scrollbar-gutter: stable');
const panel = readFileSync(join(root, 'src/lib/ui/workspace/StepPanel.svelte'), 'utf8');
ok(!/overflow(-y)?:\s*(auto|scroll)/.test(panel), 'StepPanel has no scroller of its own (Prev / Next sit in the gutter-stable Inspector body)');

console.log(`${n} checks passed`);
