// Synthetic hosted gene info (specs gene-aliases.md; docs/contracts/gene-info.md "Hosted index"): index.json, per-stem
// meta.json and the .genes.tsv.gz / .aliases.tsv.gz tables, made-up ids and names only. Shared by
// test-gene-aliases-ui.mjs and the dev host (dev-gene-host.mjs). The ids match the mock backend's gene layouts
// (src/lib/backend/mock.ts): ME49-like TGME49_<200000 + 7i>, and with `human` made-up ENSG9<i, 10 digits>.
//
// T. gondii ME49 (ToxoDB): release 68 full (idOf(i) for i < SAME current; [SAME, SAME+REN) renamed; the next AMB split
// in two; the rest of the dataset unknown); 67 with an empty alias table (header only); 66 symbols only (no old IDs).
// A made-up Ensembl genome the registry lacks, and an entry without a stem (dropped by the parser). With `human`:
// Homo sapiens GRCh38 (Ensembl 116 and 115), HUMAN_SAME current, HUMAN_REN renamed.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const SAME = 6000;
export const REN = 100;
export const AMB = 5;
export const idOf = (i) => `TGME49_${200000 + i * 7}`;
export const newId = (i, k = 0) => `TGME49_9${String(i).padStart(5, '0')}${k}`;
export const S68 = 'ToxoDB-68_TgondiiME49';
export const S67 = 'ToxoDB-67_TgondiiME49';
export const S66 = 'ToxoDB-66_TgondiiME49';
export const SYN = 'Ensembl-116_Madeup_species.SYN1';
/** the mock's mixed layout (genes=mixed): genes 0..HUMAN_N-1 are human-like, the rest ME49-like */
export const HUMAN_N = 3000;
export const HUMAN_SAME = 2900;
export const HUMAN_REN = 40;
export const humanId = (i) => `ENSG9${String(i).padStart(10, '0')}`;
export const humanNew = (i) => `ENSG8${String(i).padStart(10, '0')}`;
export const H116 = 'Ensembl-116_Homo_sapiens.GRCh38';
export const H115 = 'Ensembl-115_Homo_sapiens.GRCh38';

export const tsv = (rows) => rows.map((r) => r.join('\t')).join('\n') + '\n';
export const sha = (b) => createHash('sha256').update(b).digest('hex');

function meGenes() {
  const rows = [['gene_id', 'name', 'description', 'biotype']];
  for (let i = 0; i < SAME; i++) rows.push([idOf(i), `syn${i}`, `made-up protein ${i}`, 'protein_coding']);
  for (let i = SAME; i < SAME + REN; i++) rows.push([newId(i), `ren${i}`, `renamed protein ${i}`, 'protein_coding']);
  for (let i = SAME + REN; i < SAME + REN + AMB; i++) rows.push([newId(i, 1), `a${i}`, 'split a', 'protein_coding'], [newId(i, 2), `b${i}`, 'split b', 'protein_coding']);
  return rows;
}

function meAliases() {
  const rows = [['alias', 'gene_id', 'kind', 'source']];
  for (let i = SAME; i < SAME + REN; i++) rows.push([idOf(i), newId(i), 'old_id', 'ToxoDB']);
  for (let i = SAME + REN; i < SAME + REN + AMB; i++) rows.push([idOf(i), newId(i, 1), 'old_id', 'ToxoDB'], [idOf(i), newId(i, 2), 'old_id', 'ToxoDB']);
  return rows;
}

/** { genesRows, aliasRows, genesGz, aliasesGz, emptyAliasesGz, index, metas: {stem: meta}, files: Map<file name, Buffer> } */
export function buildFixtures({ human = false } = {}) {
  const genesRows = meGenes();
  const aliasRows = meAliases();
  const genesGz = gzipSync(Buffer.from(tsv(genesRows)));
  const aliasesGz = gzipSync(Buffer.from(tsv(aliasRows)));
  const emptyAliasesGz = gzipSync(Buffer.from('alias\tgene_id\tkind\tsource\n'));
  const metaOf = (stem, source, genome, release, nGenes, aliasCounts, genesBody, aliasesBody, licence = 'CC BY 4.0') => ({
    stem,
    source,
    release,
    genome,
    assembly: null,
    sources: [{ url: 'https://example.test/made-up.gff', bytes: 123, sha256: sha(Buffer.from('x')) }],
    counts: { genes: nGenes, aliases: aliasCounts, ambiguous_aliases: source === 'ToxoDB' ? AMB : 0, aliases_dropped_unknown_gene: 0 },
    licence,
    files: { [`${stem}.genes.tsv.gz`]: sha(genesBody), [`${stem}.aliases.tsv.gz`]: sha(aliasesBody) },
    built: '2026-12-30',
  });
  const nAli = aliasRows.length - 1;
  const metas = {
    [S68]: metaOf(S68, 'ToxoDB', 'TgondiiME49', 68, genesRows.length - 1, { total: nAli, symbol: 0, old_id: nAli, synonym: 0 }, genesGz, aliasesGz),
    // no GeneAliases upstream: an empty alias table (header only)
    [S67]: metaOf(S67, 'ToxoDB', 'TgondiiME49', 67, genesRows.length - 1, { total: 0, symbol: 0, old_id: 0, synonym: 0 }, genesGz, emptyAliasesGz),
    // symbols only: no old IDs
    [S66]: metaOf(S66, 'ToxoDB', 'TgondiiME49', 66, genesRows.length - 1, { total: 12, symbol: 12, old_id: 0, synonym: 0 }, genesGz, aliasesGz),
  };
  const files = new Map([
    [`${S68}.genes.tsv.gz`, genesGz],
    [`${S68}.aliases.tsv.gz`, aliasesGz],
    [`${S67}.genes.tsv.gz`, genesGz],
    [`${S67}.aliases.tsv.gz`, emptyAliasesGz],
    [`${S66}.genes.tsv.gz`, genesGz],
    [`${S66}.aliases.tsv.gz`, aliasesGz],
  ]);
  const index = {
    genomes: [
      { source: 'ToxoDB', genome: 'TgondiiME49', latest: 68, releases: [{ release: 66, stem: S66 }, { release: 68, stem: S68 }, { release: 67, stem: S67 }] },
      { source: 'Ensembl', genome: 'Madeup_species.SYN1', latest: 116, releases: [{ release: 116, stem: SYN }] },
      { source: 'ToxoDB', genome: 'TgondiiBROKEN', releases: [{ release: 68 }] },
    ],
  };
  // the made-up Ensembl genome: a few genes of its own
  const synGenes = gzipSync(Buffer.from(tsv([['gene_id', 'name', 'description', 'biotype'], ...Array.from({ length: 20 }, (_, k) => [`SYN1G${String(k).padStart(5, '0')}`, `syn1g${k}`, 'made-up', 'protein_coding'])])));
  metas[SYN] = metaOf(SYN, 'Ensembl', 'Madeup_species.SYN1', 116, 20, { total: 0, symbol: 0, old_id: 0, synonym: 0 }, synGenes, emptyAliasesGz);
  files.set(`${SYN}.genes.tsv.gz`, synGenes);
  files.set(`${SYN}.aliases.tsv.gz`, emptyAliasesGz);
  if (human) {
    const hg = [['gene_id', 'name', 'description', 'biotype']];
    for (let i = 0; i < HUMAN_SAME; i++) hg.push([humanId(i), `HSYN${i}`, `made-up human protein ${i}`, 'protein_coding']);
    for (let i = HUMAN_SAME; i < HUMAN_SAME + HUMAN_REN; i++) hg.push([humanNew(i), `HREN${i}`, `made-up renamed ${i}`, 'protein_coding']);
    const ha = [['alias', 'gene_id', 'kind', 'source'], ...Array.from({ length: HUMAN_REN }, (_, k) => [humanId(HUMAN_SAME + k), humanNew(HUMAN_SAME + k), 'old_id', 'Ensembl'])];
    const hgGz = gzipSync(Buffer.from(tsv(hg)));
    const haGz = gzipSync(Buffer.from(tsv(ha)));
    for (const [stem, release] of [[H116, 116], [H115, 115]]) {
      metas[stem] = metaOf(stem, 'Ensembl', 'Homo_sapiens.GRCh38', release, hg.length - 1, { total: HUMAN_REN, symbol: 0, old_id: HUMAN_REN, synonym: 0 }, hgGz, haGz, 'Ensembl terms (made-up)');
      files.set(`${stem}.genes.tsv.gz`, hgGz);
      files.set(`${stem}.aliases.tsv.gz`, haGz);
    }
    index.genomes.unshift({ source: 'Ensembl', genome: 'Homo_sapiens.GRCh38', latest: 116, releases: [{ release: 116, stem: H116 }, { release: 115, stem: H115 }] });
  }
  return { genesRows, aliasRows, genesGz, aliasesGz, emptyAliasesGz, index, metas, files };
}
