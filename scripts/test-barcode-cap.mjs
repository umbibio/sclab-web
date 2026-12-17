// The size check's barcode cap math (src/lib/ui/sizecheck/barcodes.ts), in node (type stripping, no build, no DOM).
// Checks: the 1-2-5 stops with the file's total last, the log mapping both ways, snapping to the nearest stop, typed
// values exact and clamped to 1 – total, the keyboard's steps, the last stop as the total (the control's switch to All
// is in test-barcode-cap-ui.mjs).
//
//   node scripts/test-barcode-cap.mjs
import { capFromPos, capPos, capStops, clampCap, MIN_STOP, parseCap, snapCap, stepCap, TYPE_DEBOUNCE_MS } from '../src/lib/ui/sizecheck/barcodes.ts';

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const near = (got, want, what, tol = 1e-9) => {
  n++;
  if (!(Math.abs(got - want) <= tol)) throw new Error(`FAILED: ${what}\n  got  ${got}\n  want ${want}`);
};

// ---------------------------------------------------------------- stops
eq(MIN_STOP, 1000, 'the first stop is 1,000');
eq(TYPE_DEBOUNCE_MS, 300, 'the verdict waits 300 ms after typing');
eq(capStops(737_280), [1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 737_280], '1-2-5 stops, the total last');
eq(capStops(1_146_696).slice(-3), [500_000, 1_000_000, 1_146_696], 'a 1-2-5 stop below the total stays');
eq(capStops(1_000_000).slice(-3), [200_000, 500_000, 1_000_000], 'a total on a 1-2-5 value: not twice');
eq(capStops(5000), [1000, 2000, 5000], 'small file');
eq(capStops(1500), [1000, 1500], 'just over 1,000');
eq(capStops(800), [800], '1,000 barcodes or fewer: the total alone');
for (const t of [1234, 50_000, 737_280, 3_000_000]) {
  const s = capStops(t);
  eq(s.every((v, i) => i === 0 || v > s[i - 1]), true, `stops ascend (${t})`);
  eq(s[s.length - 1], t, `the last stop is the total (${t})`);
}

// ---------------------------------------------------------------- log mapping
const T = 737_280;
near(capPos(1000, T), 0, '1,000 at the left end');
near(capPos(T, T), 1, 'the total at the right end');
near(capPos(Math.sqrt(1000 * T), T), 0.5, 'the geometric mean in the middle');
near(capPos(10_000, T), Math.log(10) / Math.log(T / 1000), 'log scale');
eq(capPos(500, T), 0, 'below 1,000 (typed): the left end');
eq(capPos(2 * T, T), 1, 'above the total: the right end');
for (const v of [1000, 2000, 37_123, 500_000, T]) near(capFromPos(capPos(v, T), T), v, `round trip ${v}`, 1e-6 * v);
near(capFromPos(-1, T), 1000, 'positions clamp to 0');
near(capFromPos(2, T), T, 'positions clamp to 1');

// ---------------------------------------------------------------- snapping
const S = capStops(T);
eq(snapCap(1000, S), 1000, 'exact stop');
eq(snapCap(1400, S), 1000, '1,400 → 1,000 (nearer on the log scale)');
eq(snapCap(1500, S), 2000, '1,500 → 2,000 (log midpoint 1,414)');
eq(snapCap(3100, S), 2000, '3,100 → 2,000 (log midpoint 3,162)');
eq(snapCap(3200, S), 5000, '3,200 → 5,000');
eq(snapCap(16_000, S), 20_000, '16,000 → 20,000');
eq(snapCap(650_000, S), T, 'near the end: the total');
eq(snapCap(560_000, S), 500_000, '560,000 → 500,000');
for (let p = 0; p <= 1; p += 0.01) eq(S.includes(snapCap(capFromPos(p, T), S)), true, `every drag position snaps to a stop (${p.toFixed(2)})`);
eq(snapCap(capFromPos(1, T), S), T, 'dragged to the end: the last stop (the control then switches to All)');

// ---------------------------------------------------------------- typed values: exact, clamped
eq(clampCap(37_123, T), 37_123, 'typed values are exact (no snapping)');
eq(clampCap(37_123.6, T), 37_124, 'rounded to a whole barcode');
eq(clampCap(0, T), 1, 'at least 1');
eq(clampCap(-5, T), 1, 'negative: 1');
eq(clampCap(9_999_999, T), T, 'at most the total');
eq(parseCap('20,000'), 20_000, 'commas');
eq(parseCap(' 20 000 '), 20_000, 'spaces');
eq(parseCap('20000'), 20_000, 'plain');
eq(parseCap(''), null, 'empty: not a number');
eq(parseCap('2e4'), null, 'not digits');
eq(parseCap('abc'), null, 'letters');

// ---------------------------------------------------------------- keyboard steps
eq(stepCap(50_000, S, 'next'), 100_000, 'next stop');
eq(stepCap(50_000, S, 'prev'), 20_000, 'previous stop');
eq(stepCap(37_123, S, 'next'), 50_000, 'from a typed value: the next stop above');
eq(stepCap(37_123, S, 'prev'), 20_000, 'from a typed value: the stop below');
eq(stepCap(1000, S, 'prev'), 1000, 'stays at the first');
eq(stepCap(500_000, S, 'next'), T, 'the next after 500,000: the total (the last stop)');
eq(stepCap(T, S, 'next'), T, 'stays at the last');
eq(stepCap(50_000, S, 'first'), 1000, 'Home');
eq(stepCap(50_000, S, 'last'), T, 'End');

console.log(`ok barcode cap math · ${n} checks`);
