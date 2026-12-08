// Toasts and the bell's message list (HANDOFF "Messages: toasts and the bell", src/lib/state/toasts.svelte.ts): at most 3
// toasts with a 4th moving the oldest timed one (else the oldest) into the list only, 4 s for info and success with the
// timers paused while the stack is held, warnings and errors staying; the list (newest first), unread count and badge
// level (error, warning, else info), opening the panel marks all read and a message arriving meanwhile counts as read, ×
// marks one read, a timed-out toast stays unread, an action runs once and closes its toast and the panel, Clear empties
// the list and the toasts; the relative time text. Fake timers and clock; no DOM.
//
//   node scripts/test-messages.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'messages-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/messages.entry.ts'), formats: ['es'], fileName: 'state' } },
});

// fake clock: setTimeout and Date.now move only with advance()
let clockNow = 1_000_000;
let timerSeq = 0;
const pending = new Map();
globalThis.setTimeout = (fn, ms) => {
  const id = ++timerSeq;
  pending.set(id, { at: clockNow + ms, fn });
  return id;
};
globalThis.clearTimeout = (id) => void pending.delete(id);
Date.now = () => clockNow;
const advance = (ms) => {
  const end = clockNow + ms;
  for (;;) {
    const next = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    pending.delete(next[0]);
    clockNow = next[1].at;
    next[1].fn();
  }
  clockNow = end;
};

const { toasts, fmtAgo, nb } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const texts = () => toasts.items.map((t) => t.text);
const reset = () => {
  toasts.setPanel(false);
  toasts.clear();
};

// ---------- the list: newest first, unread, badge level ----------
eq([toasts.unread, toasts.unreadKind, toasts.list.length, toasts.panel], [0, 'info', 0, false], 'starts empty');
toasts.push('success', 'QC done · 3.1 s');
toasts.push('info', 'Pinned UMAP');
eq(toasts.list.map((m) => m.text), ['Pinned UMAP', 'QC done · 3.1 s'], 'newest first');
eq([toasts.unread, toasts.unreadKind], [2, 'info'], 'two unread, badge ink');
toasts.push('warning', 'Restored to before UMAP');
eq([toasts.unread, toasts.unreadKind], [3, 'warning'], 'an unread warning: amber');
toasts.push('error', 'PCA failed · data unchanged');
eq([toasts.unread, toasts.unreadKind], [4, 'error'], 'an unread error: red');
toasts.push('warning', 'Another warning');
eq(toasts.unreadKind, 'error', 'error wins over a later warning');
reset();

// ---------- unread rules ----------
{
  const a = toasts.push('warning', 'w');
  const e = toasts.push('error', 'e');
  toasts.close(e, true); // × marks that one read
  eq([toasts.unread, toasts.unreadKind], [1, 'warning'], '× marks one read: badge drops to the warning');
  toasts.close(a, true);
  eq([toasts.unread, toasts.unreadKind], [0, 'info'], 'all read: no count');
  reset();

  toasts.push('success', 'Saved');
  advance(4000);
  eq([texts(), toasts.unread, toasts.list.map((m) => m.read)], [[], 1, [false]], 'a timed-out toast leaves the stack but stays unread');
  reset();

  toasts.push('info', 'a');
  toasts.push('error', 'b');
  toasts.setPanel(true);
  eq([toasts.unread, toasts.unreadKind, toasts.panel], [0, 'info', true], 'opening the panel marks all read');
  toasts.push('error', 'while open');
  eq([toasts.unread, toasts.list[0].read], [0, true], 'a message arriving while the panel is open counts as read');
  toasts.setPanel(false);
  toasts.push('info', 'after close');
  eq(toasts.unread, 1, 'closing the panel: new messages count again');
  reset();
}

// ---------- toasts: timing, hold, max 3, overflow ----------
{
  toasts.push('info', 'i1');
  advance(3999);
  eq(texts(), ['i1'], 'info still shown at 3.999 s');
  advance(1);
  eq(texts(), [], 'info closes at 4 s');

  toasts.push('success', 's1');
  advance(2000);
  toasts.hold(true);
  advance(10000);
  eq(texts(), ['s1'], 'hover or focus pauses the timer');
  toasts.hold(false);
  advance(1999);
  eq(texts(), ['s1'], 'resumes with the time left (2 s)');
  advance(1);
  eq(texts(), [], 'then closes');

  toasts.push('warning', 'w1');
  toasts.push('error', 'e1');
  advance(60000);
  eq(texts(), ['w1', 'e1'], 'warnings and errors stay');
  reset();

  // a stack that unmounts while held (the last toast closed under the pointer) must not leave the timers paused
  const x = toasts.push('warning', 'x');
  toasts.hold(true);
  toasts.close(x, true);
  toasts.push('info', 'later');
  advance(4000);
  eq(texts(), [], 'timers run again after the held stack emptied');
  reset();

  toasts.push('info', 'a');
  toasts.push('success', 'b');
  toasts.push('info', 'c');
  eq(texts(), ['a', 'b', 'c'], 'three toasts, newest at the bottom (last)');
  toasts.push('warning', 'd');
  eq(texts(), ['b', 'c', 'd'], 'a 4th moves the oldest info/success out of the stack');
  eq([toasts.list.length, toasts.list.map((m) => m.text)], [4, ['d', 'c', 'b', 'a']], 'the moved toast stays in the list');
  eq(toasts.unread, 4, 'and stays unread');
  advance(4000);
  eq(texts(), ['d'], 'the others time out, the warning stays');
  reset();

  toasts.push('error', 'e1');
  toasts.push('warning', 'w1');
  toasts.push('error', 'e2');
  toasts.push('error', 'e3');
  eq(texts(), ['w1', 'e2', 'e3'], 'no timed toast to drop: the oldest goes');
  toasts.push('info', 'i');
  eq(texts(), ['e2', 'e3', 'i'], 'a timed one arriving among stay-put toasts evicts the oldest');
  reset();

  toasts.push('error', 'e1');
  toasts.push('info', 'i1');
  toasts.push('error', 'e2');
  toasts.push('error', 'e3');
  eq(texts(), ['e1', 'e2', 'e3'], 'the oldest timed toast is dropped before an older error');
  reset();
}

// ---------- actions ----------
{
  let ran = 0;
  const id = toasts.push('error', 'Failed', { label: 'Open log', run: () => ran++ });
  toasts.push('info', 'other');
  toasts.setPanel(true);
  toasts.act(id);
  eq([ran, toasts.panel, texts()], [1, false, ['other']], 'an action runs, closes the panel and its toast');
  eq(toasts.list.find((m) => m.id === id).act, null, 'the action is spent');
  toasts.act(id);
  eq(ran, 1, 'and runs once');
  const id2 = toasts.push('warning', 'Needs attention', { label: 'Open', run: () => ran++ });
  toasts.act(id2);
  eq([ran, toasts.list.find((m) => m.id === id2).read], [2, true], 'an action marks its message read');
  reset();
}

// ---------- dedupe key ----------
{
  toasts.push('error', 'PCA failed', null, 'step:pca:error');
  toasts.push('error', 'PCA failed', null, 'step:pca:error');
  eq([texts(), toasts.list.length], [['PCA failed'], 1], 'the same key shows once, in the stack and the list');
  reset();
}

// ---------- Clear ----------
{
  toasts.push('info', 'a');
  toasts.push('error', 'b');
  toasts.clear();
  eq([toasts.list.length, texts(), toasts.unread, toasts.unreadKind], [0, [], 0, 'info'], 'Clear empties the list and the toasts');
  eq(pending.size, 0, 'and cancels their timers');
  toasts.push('info', 'after');
  eq([toasts.list.length, texts()], [1, ['after']], 'new messages work after Clear');
  reset();
}

// ---------- the list is capped ----------
{
  for (let i = 0; i < 60; i++) toasts.push('error', `m${i}`);
  eq([toasts.list.length, toasts.list[0].text, toasts.list[49].text], [50, 'm59', 'm10'], 'the list keeps the last 50');
  eq(texts(), ['m57', 'm58', 'm59'], 'the stack still shows the newest three');
  reset();
}

// ---------- relative time ----------
eq(
  [0, 59_999, 60_000, 2 * 60_000, 59 * 60_000 + 59_000, 60 * 60_000, 3 * 3_600_000 + 5, -5].map(fmtAgo),
  ['Just now', 'Just now', '1 min ago', '2 min ago', '59 min ago', '1 h ago', '3 h ago', 'Just now'],
  'fmtAgo',
);
eq(nb('QC done · 3.1 s'), 'QC done · 3.1 s', 'nb joins number and unit');

console.log(`${n} checks passed`);
