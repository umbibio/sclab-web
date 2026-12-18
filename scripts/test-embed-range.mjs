// Unit checks of the range filters on embedding coordinates (src/lib/plot/embedRange.ts; docs/contracts/range-filters.md):
// the filter key's parts, the axis labels (UMAP / PC / t-SNE / other keys, counting from 1), the texts of a range, the
// precision (3 significant figures of the axis span), the out-of-range message, the missing-embedding lines, and
// the same labels where the selection code and the slot's lines write a filter. Synthetic values only.
//
//   node scripts/test-embed-range.mjs
import assert from 'node:assert/strict';
import {
  axisBase,
  axisLabel,
  columnLabel,
  embedColumn,
  embeddingGone,
  filterRangeText,
  fmtEmbed,
  needsEmbedding,
  outOfRange,
  parseEmbedColumn,
  rangeError,
  rangeText,
  roundedRange,
  spanDp,
  stepOf,
} from '../src/lib/plot/embedRange.ts';
import { boundsText, cardText, filterText } from '../src/lib/plot/select.ts';
import { filterLine } from '../src/lib/state/keepDrop.ts';

let n = 0;
const eq = (a, b, w) => (n++, assert.deepEqual(a, b, w));

// the key
eq(embedColumn('X_umap', 0), 'obsm:X_umap:0', 'key');
eq(parseEmbedColumn('obsm:X_umap:1'), { key: 'X_umap', dim: 1 }, 'parse');
eq(parseEmbedColumn('obsm:X_pca_harmony:12'), { key: 'X_pca_harmony', dim: 12 }, 'parse, a key with underscores');
eq(parseEmbedColumn('obsm:X_umap'), null, 'no dim');
eq(parseEmbedColumn('leiden'), null, 'an obs column');

// labels, counting from 1
eq(axisLabel('X_umap', 0), 'UMAP 1', 'umap 1');
eq(axisLabel('X_umap', 1), 'UMAP 2', 'umap 2');
eq(axisLabel('X_2Dumap', 0), 'UMAP 1', 'the app\'s 2D UMAP');
eq(axisLabel('X_3Dumap', 2), 'UMAP 3D 3', 'the app\'s 3D UMAP');
eq(axisLabel('X_pca', 0), 'PC 1', 'pc');
eq(axisLabel('X_pca', 9), 'PC 10', 'pc 10');
eq(axisLabel('X_tsne', 1), 't-SNE 2', 'tsne');
eq(axisLabel('X_diffmap', 0), 'diffmap 1', 'other: drop X_');
eq(axisLabel('X_spatial', 1), 'spatial 2', 'other');
eq(axisLabel('scvi', 0), 'scvi 1', 'no X_');
eq(axisBase('X_pca_harmony'), 'pca_harmony', 'other with underscores');
eq(columnLabel('obsm:X_umap:0'), 'UMAP 1', 'column label');
eq(columnLabel('total_counts'), 'total_counts', 'an obs column is as it is');
eq([stepOf('X_umap'), stepOf('X_2Dumap'), stepOf('X_pca'), stepOf('X_tsne'), stepOf('X_diffmap')], ['UMAP', 'UMAP', 'PCA', 't-SNE', 'X_diffmap'], 'step names');

// precision: 3 significant figures of the span
eq([spanDp(0.206), spanDp(2.06), spanDp(20.6), spanDp(206), spanDp(2060), spanDp(0), spanDp(NaN)], [3, 2, 1, 0, 0, 2, 2], 'decimals');
eq([fmtEmbed(2.1, 1), fmtEmbed(-1, 1), fmtEmbed(-0.04, 1), fmtEmbed(12.44, 1), fmtEmbed(-8.2, 1)], ['2.1', '−1.0', '0.0', '12.4', '−8.2'], 'format');

// the texts of a range
eq(rangeText('UMAP 1', 2.1, 5.4, 1), 'UMAP 1 2.1–5.4', 'between');
eq(rangeText('UMAP 2', -1, 3.2, 1), 'UMAP 2 −1.0–3.2', 'between, a negative start');
eq(rangeText('UMAP 1', 2.1, null, 1), 'UMAP 1 ≥ 2.1', 'at least');
eq(rangeText('UMAP 2', null, 3.2, 1), 'UMAP 2 ≤ 3.2', 'at most');
eq(rangeText('UMAP 1', -8.2, -3.1, 1), 'UMAP 1 −8.2–−3.1', 'both negative');
eq(boundsText('obsm:X_umap:0', 2.1, 5.4, [-8.2, 12.4], 1), 'UMAP 1 2.1–5.4', 'a card, between');
eq(boundsText('obsm:X_umap:0', 2.1, 12.4, [-8.2, 12.4], 1), 'UMAP 1 ≥ 2.1', 'a card, at least');
eq(boundsText('obsm:X_umap:1', -8.2, 3.2, [-8.2, 12.4], 1), 'UMAP 2 ≤ 3.2', 'a card, at most');
eq(boundsText('total_counts', 500, 900, [0, 2000], 0), 'total_counts 500–900', 'an obs column is unchanged');
eq(cardText({ column: 'obsm:X_umap:0', t: 'num', lo: 2.1, hi: 5.4, open: true }, { kind: 'numeric', values: new Float32Array([0]), range: [-8.2, 12.4], n_nan: 0 }, 1), 'UMAP 1 2.1–5.4', 'cardText');
eq(filterRangeText('obsm:X_umap:0', { between: [2.1, 5.4] }), 'UMAP 1 2.1–5.4', 'recorded between');
eq(filterRangeText('obsm:X_umap:0', { between: [-1, 1.5] }), 'UMAP 1 −1.0–1.5', 'recorded, a negative start');
eq(filterRangeText('obsm:X_umap:1', { ge: 0 }), 'UMAP 2 ≥ 0', 'recorded ge');
eq(filterRangeText('obsm:X_umap:1', { le: 0.25 }), 'UMAP 2 ≤ 0.25', 'recorded le');
eq(filterText('obsm:X_umap:0', { between: [2.1, 5.4] }), 'UMAP 1 2.1–5.4', 'History text of an embedding filter');
eq(filterText('total_counts', { between: [500, 900] }), 'total_counts 500–900', 'History text of an obs filter');
eq(filterLine('obsm:X_umap:0', { between: [2.1, 5.4] }), 'UMAP 1 2.1–5.4', "the slot's line");
eq(filterLine('obsm:X_pca:0', { ge: 2 }), 'PC 1 ≥ 2', "the slot's line, ge");

// out of range
eq(outOfRange('UMAP 1', -8.2, 12.4), 'UMAP 1 runs from −8.2 to 12.4', 'the message');
eq(outOfRange('PC 1', -0.123, 0.456), 'PC 1 runs from −0.123 to 0.456', 'the message, a narrow axis');
eq(rangeError('UMAP 1', 13, -8.2, 12.4), 'UMAP 1 runs from −8.2 to 12.4', 'above');
eq(rangeError('UMAP 1', -9, -8.2, 12.4), 'UMAP 1 runs from −8.2 to 12.4', 'below');
eq(rangeError('UMAP 1', 12.4, -8.2, 12.4), '', 'the end is within');
eq(rangeError('UMAP 1', 5, null, null), '', 'no range known');
eq(rangeError('UMAP 1', NaN, -8.2, 12.4), '', 'not a number: no range error');

// missing
eq(needsEmbedding('X_umap'), 'Needs UMAP · run it first', 'slot line');
eq(needsEmbedding('X_pca'), 'Needs PCA · run it first', 'slot line, pca');
eq(embeddingGone('X_umap'), 'X_umap is gone · rerun UMAP or remove this filter', 'card line');

// a drawn range
eq(roundedRange(5.43, 2.07, [-8.2, 12.4]), [2.1, 5.4], 'rounded and in order');
eq(roundedRange(1, 1.01, [-8.2, 12.4]), null, 'flat after rounding');
eq(roundedRange(NaN, 1, null), null, 'not a number');
console.log(`ok · ${n} checks`);
