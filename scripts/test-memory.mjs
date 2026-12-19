// Unit checks of Settings › Memory and the Packages list (docs/contracts/packages-memory.md): the sizes and the bar's
// text (src/lib/memory.ts), the 80 % threshold, the rows from a memory.report (Other as the remainder, unknown sizes),
// the confirm's text; the Open dialog's limit line; the Packages rows (src/lib/packagesView.ts): notes from server
// setup, Installed / Available, the bundle's features. Pure.
//
//   node scripts/test-memory.mjs
import assert from 'node:assert/strict';
import { dropConfirm, limitLine, MEM_TEXT, memRows, nearLimit, otherBytes, sizeText, usageShare, usageText } from '../src/lib/memory.ts';
import { bundleFeatures, featureGroups, featureNote, ownPackage } from '../src/lib/packagesView.ts';

let checks = 0;
const ok = (name, fn) => {
  fn();
  checks++;
  console.log(`ok ${name}`);
};
const GB = 1e9;
const nb = (s) => s.replace(/\u00a0/g, ' ');

ok('sizes: GB with one decimal, MB under 0.1 GB, unknown "—"', () => {
  assert.equal(nb(sizeText(1.4 * GB)), '1.4 GB');
  assert.equal(nb(sizeText(0.3 * GB)), '0.3 GB');
  assert.equal(nb(sizeText(0.1 * GB)), '0.1 GB');
  assert.equal(nb(sizeText(12e6)), '12 MB');
  assert.equal(nb(sizeText(0)), '0 MB');
  assert.equal(nb(sizeText(128 * GB)), '128 GB');
  assert.equal(sizeText(null), '—');
  assert.equal(sizeText(undefined), '—');
  assert.equal(MEM_TEXT.unknownTip, 'Size unknown');
});

ok('the bar: "2.1 of 4.0 GB"; no limit; nothing measured', () => {
  assert.equal(nb(usageText(2.1 * GB, 4 * GB)), '2.1 of 4.0 GB');
  assert.equal(nb(usageText(5 * GB, 64 * GB)), '5.0 of 64 GB');
  assert.equal(nb(usageText(2.1 * GB, 4 * 2 ** 30)), '2.1 of 4.3 GB'); // WebAssembly's 4 GiB, in GB as the top bar
  assert.equal(nb(usageText(5 * GB, 128 * GB)), '5.0 of 128 GB');
  assert.equal(nb(usageText(2.1 * GB, null)), '2.1 GB');
  assert.equal(usageText(null, 4 * GB), '—');
});

ok('threshold: amber over 80 % of the limit, not at it', () => {
  assert.equal(nearLimit(3.2 * GB, 4 * GB), false); // exactly 80 %
  assert.equal(nearLimit(3.21 * GB, 4 * GB), true);
  assert.equal(nearLimit(2.1 * GB, 4 * GB), false);
  assert.equal(nearLimit(5 * GB, null), false);
  assert.equal(nearLimit(null, 4 * GB), false);
  assert.equal(usageShare(5 * GB, 4 * GB), 1); // capped
  assert.equal(usageShare(1 * GB, 4 * GB), 0.25);
  assert.equal(MEM_TEXT.close, 'Close to the limit · free memory below');
});

ok('labels and words', () => {
  assert.equal(MEM_TEXT.browser, 'Browser memory');
  assert.equal(MEM_TEXT.kernel, 'Kernel memory');
  assert.equal(MEM_TEXT.estimate, '· estimate');
  assert.equal(nb(MEM_TEXT.freed(0.3 * GB)), 'Freed 0.3 GB');
});

ok('the Open dialog line: "Memory limit · 4.0 GB", "Kernel limit · 64 GB", "—" until connected', () => {
  assert.equal(nb(limitLine(false, 4 * GB)), 'Memory limit · 4.0 GB');
  assert.equal(nb(limitLine(true, 64 * GB)), 'Kernel limit · 64 GB');
  assert.equal(nb(limitLine(true, 8 * GB)), 'Kernel limit · 8.0 GB');
  assert.equal(nb(limitLine(true, 128 * GB)), 'Kernel limit · 128 GB');
  assert.equal(limitLine(true, null), 'Kernel limit · —');
});

const report = (over = {}) => ({
  used: 2.6 * GB,
  limit: 4 * GB,
  source: null,
  estimate: false,
  environment: 'kernel',
  datasets: [
    { id: 'k-2', name: 'bladder.h5ad', bytes: 0.5 * GB, active: false, lazy: false },
    { id: 'k-1', name: 'pbmc-12k.h5ad', bytes: 1.4 * GB, active: true, lazy: false },
  ],
  restore: { count: 6, bytes: 0.3 * GB, storage: 0.3 * GB, items: [] },
  caches: { bytes: 0.1 * GB },
  ...over,
});

ok('rows: the open dataset first, the others with Close, restore points, caches, Other', () => {
  const names = { 'k-1': 'pbmc-12k', 'k-2': 'Bladder' };
  const rows = memRows(report(), (id) => names[id] ?? null);
  assert.deepEqual(
    rows.map((r) => [r.name, nb(sizeText(r.bytes)), r.action, r.muted]),
    [
      ['pbmc-12k (open)', '1.4 GB', null, false],
      ['Bladder', '0.5 GB', 'close', false],
      ['Restore points · 6', '0.3 GB', 'keep-latest', false],
      ['Caches', '0.1 GB', 'clear', false],
      // 2.6 - 1.4 - 0.5 - 0.1 (restore points in browser storage aren't in memory)
      ['Other', '0.6 GB', null, true],
    ],
  );
  assert.equal(rows[1].id, 'k-2');
});

ok('rows: the report\'s name without a record; one restore point: nothing to drop; none: no row; empty caches: no Clear', () => {
  const rows = memRows(report({ restore: { count: 1, bytes: 0.05 * GB, storage: 0.05 * GB, items: [] }, caches: { bytes: 0 } }));
  assert.equal(rows[0].name, 'pbmc-12k.h5ad (open)');
  assert.equal(rows[1].name, 'bladder.h5ad');
  assert.equal(rows.find((r) => r.key === 'restore').action, null);
  assert.equal(rows.find((r) => r.key === 'caches').action, null);
  const none = memRows(report({ restore: { count: 0, bytes: 0, items: [] } }));
  assert.equal(none.some((r) => r.key === 'restore'), false);
});

ok('rows: unknown sizes "—", Other unknown then; restore points in memory count against Other', () => {
  const r = report({ datasets: [{ id: 'k-1', name: 'x', bytes: null, active: true, lazy: false }] });
  assert.equal(memRows(r)[0].bytes, null);
  assert.equal(otherBytes(r), null);
  assert.equal(otherBytes(report({ caches: { bytes: null } })), null);
  assert.equal(otherBytes(report({ used: null })), null);
  // unknown caches still offer Clear
  assert.equal(memRows(report({ caches: { bytes: null } })).find((x) => x.key === 'caches').action, 'clear');
  // 0.2 GB of restore points in MEMFS: in memory
  const mem = report({ restore: { count: 2, bytes: 0.3 * GB, storage: 0.1 * GB, items: [] } });
  assert.equal(Math.round(otherBytes(mem) / 1e6), 400);
  // never below 0
  assert.equal(otherBytes(report({ used: 1 * GB })), 0);
});

ok('the drop confirm: "Drop 5 restore points? · you can\'t go back past them"', () => {
  assert.equal(dropConfirm(6), "Drop 5 restore points? · you can't go back past them");
  assert.equal(dropConfirm(2), "Drop 1 restore point? · you can't go back past them");
});

ok('packages: the own package, server setup\'s notes, else the steps', () => {
  const scrublet = { feature: 'scrublet', packages: [{ name: 'scikit-image', version: '0.25' }, { name: 'scrublet', version: '0.2.3' }], used_by: [{ step: 'doublet_detection', title: 'Doublet detection' }], bytes: 1, installed: false };
  assert.equal(ownPackage(scrublet).name, 'scrublet');
  assert.equal(featureNote(scrublet), 'Doublet detection · scrublet');
  assert.equal(featureNote({ feature: 'pydeseq2', packages: [{ name: 'pydeseq2', version: null }], used_by: [] }), 'pseudobulk_deseq2 DE');
  assert.equal(featureNote({ feature: 'scDblFinder-py', packages: [{ name: 'pyscdblfinder', version: '0.3' }, { name: 'igraph', version: '0.11' }], used_by: [] }), "Doublet detection · scDblFinder without R (backend='python')");
  // no extra installs it: the steps that use it
  assert.equal(featureNote({ feature: 'openpyxl', packages: [{ name: 'openpyxl', version: '3.1' }], used_by: [{ step: 'a', title: 'Attach metadata' }, { step: 'b', title: 'Attach metadata' }] }), 'Attach metadata');
  assert.equal(featureNote({ feature: 'x', packages: [], used_by: [] }), '');
});

ok('packages: Installed (also waiting for a restart) and Available', () => {
  const fs = [
    { feature: 'a', installed: true, status: 'installed' },
    { feature: 'b', installed: false, status: 'not-installed' },
    { feature: 'c', installed: false, status: 'failed' },
    { feature: 'd', installed: true, status: 'restart' },
    { feature: 'e', installed: false, status: 'installing' },
  ];
  const g = featureGroups(fs);
  assert.deepEqual(g.installed.map((f) => f.feature), ['a', 'd']);
  assert.deepEqual(g.available.map((f) => f.feature), ['b', 'c', 'e']);
});

ok('packages: the bundle\'s features from its manifest and lock', () => {
  const fs = bundleFeatures({ scrublet: { packages: ['scikit-image', 'scrublet'], bytes: 12 } }, { scrublet: { version: '0.2.3' }, 'scikit-image': { version: '0.25.2' } });
  assert.deepEqual(fs, [
    { feature: 'scrublet', packages: [{ name: 'scikit-image', version: '0.25.2' }, { name: 'scrublet', version: '0.2.3' }], bytes: 12, installed: false, used_by: [] },
  ]);
  assert.equal(bundleFeatures({ x: { packages: ['nope'], bytes: 0 } }, {})[0].packages[0].version, null);
});

console.log(`\n${checks} checks passed`);
