// Dataset info's pure rules (src/lib/datasetInfo.ts; docs/contracts/dataset-info.md) in node: the checklist (15 items,
// counting, the per-sample rule), the per-sample maps (edits over the values read, Mixed and empty rows left out), Mixed
// detection (rows set or cleared by a save), Copy from column (1:1 or a map), TSV paste, the DOI and ontology ID checks,
// the History's bursts (consecutive saves within 5 min, broken by another step or idle time) and their text, the
// suggestion line, the About lines.
//
//   node scripts/test-dataset-info.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'dsinfo-'));
await build({ configFile: false, root, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/datasetInfo.ts'), formats: ['es'], fileName: 'dsinfo' } } });
const D = await import(pathToFileURL(join(out, 'dsinfo.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);

// ---------------------------------------------------------------- checks: DOI, ontology IDs
{
  ok(D.isDoi('10.1126/science.abl4896'), 'a DOI');
  ok(D.isDoi('https://doi.org/10.1038/s41586-020-2157-4') && D.isDoi('doi:10.1000/xyz'), 'a DOI link, doi: prefix');
  ok(!D.isDoi('science.abl4896') && !D.isDoi('10.12/x') && !D.isDoi('10.1126/'), 'not DOIs');
  eq(D.plainDoi(' https://doi.org/10.1000/xyz '), '10.1000/xyz', 'plain DOI');
  const tissue = { ontology: ['UBERON', 'CL', 'CVCL', 'ZFA', 'FBbt', 'WBbt'], special: [], multi: false };
  ok(D.isOntologyId('UBERON:0002048', tissue) && D.isOntologyId('CVCL_0030', tissue), 'UBERON, a Cellosaurus id');
  ok(!D.isOntologyId('lung', tissue) && !D.isOntologyId('MONDO:0005015', tissue) && !D.isOntologyId('UBERON:00a', tissue), 'a label, a wrong prefix, letters');
  ok(D.isOntologyId('', tissue), 'empty is not malformed');
  const sex = { ontology: ['PATO'], special: ['unknown', 'na'], multi: false };
  ok(D.isOntologyId('unknown', sex) && D.isOntologyId('na', sex), 'the special values');
  const disease = { ontology: ['MONDO', 'PATO'], special: [], multi: true };
  ok(D.isOntologyId('MONDO:0005015 || MONDO:0004992', disease), 'multi-term');
  ok(!D.isOntologyId('MONDO:0005015 || lung', disease), 'one bad term');
  ok(D.isOntologyId('XYZ:123') && !D.isOntologyId('xyz'), 'no prefixes: any PREFIX:digits');
  eq(D.joinTerms('MONDO:2 ||MONDO:1|| MONDO:2', true), 'MONDO:1 || MONDO:2', 'multi terms sorted, unique');
  eq(D.idPlaceholder('tissue'), 'e.g. UBERON:0002048', 'the spec placeholder');
}

// ---------------------------------------------------------------- the checklist
const present = (...names) => names.map((field) => ({ field, location: '', status: 'present', message: '' }));
const rows = [{ key: 's1', n: 2140 }, { key: 's2', n: 800 }];
{
  const empty = D.checklist({ info: {}, checklist: [] }, null);
  eq(empty.length, 15, '15 items (spec §5 lists 15)');
  eq(empty.map((i) => i.key), ['title', 'description', 'organism', 'assembly', 'annotation', 'pipeline', 'license', 'doi', 'contact', 'assay', 'tissue', 'disease', 'sex', 'donor_id', 'cell_type'], 'in the spec order');
  eq(D.doneCount(empty), 0, 'none done');
  eq(D.chipText(empty), 'Ready to publish · 0 of 15', 'the chip');
  eq(empty.filter((i) => i.tab === 'samples').map((i) => i.key), ['assay', 'tissue', 'disease', 'sex', 'donor_id', 'cell_type'], 'Samples items jump to the Samples tab');

  const info = { title: 'T', genome: [{ assembly: 'GRCh38' }], pipeline: { version: '9' } };
  let c = D.checklist({ info, checklist: present('title', 'genome', 'pipeline', 'accessions', 'organism') }, null);
  const done = (cl) => cl.filter((i) => i.done).map((i) => i.key);
  eq(done(c), ['title', 'organism', 'assembly', 'doi'], 'assembly without annotation; a pipeline without a name; an accession counts; the organism label counts');
  c = D.checklist({ info: { genome: [{ assembly: 'GRCh38', annotation: 'Ensembl 116' }, { assembly: 'GRCm39' }] }, checklist: present('genome') }, null);
  eq(done(c), ['assembly'], 'annotation release: every genome needs one');

  // per sample: every row filled, in the label or the term column; Mixed with empty cells is not filled
  const samples = { by: 'sample_id', rows, missing: 0, values: { tissue: ['lung', null], tissue_ontology_term_id: [null, 'UBERON:0002107'], assay: ['10x', null], sex: [{ mixed: 2, missing: 0 }, 'male'], donor_id: [{ mixed: 1, missing: 3 }, 'd2'] } };
  c = D.checklist({ info: {}, checklist: present('assay') }, samples);
  eq(done(c), ['tissue', 'sex'], 'tissue: label or ID per row; assay: one row empty (check() present is not enough with rows); sex: Mixed is filled; donor: empty cells');
  eq(D.everySample(null, 'tissue', null), null, 'no rows: unknown');
  c = D.checklist({ info: {}, checklist: present('assay', 'cell_type') }, null);
  eq(done(c), ['assay', 'cell_type'], 'no rows: check()');
  const all = D.checklist(
    { info: { genome: { assembly: 'GRCh38', annotation: 'Ensembl 116' }, pipeline: { name: 'Cell Ranger' } }, checklist: present('title', 'description', 'organism_ontology_term_id', 'genome', 'pipeline', 'license', 'publication_doi', 'contact', 'cell_type') },
    { by: 'sample_id', rows, missing: 0, values: { assay: ['a', 'a'], tissue: ['t', 't'], disease: ['d', 'd'], sex: ['s', 's'], donor_id: ['x', 'y'] } },
  );
  eq([D.doneCount(all), D.chipText(all)], [15, 'Ready to publish'], 'complete: "Ready to publish"');
  eq(D.countText(6, 14), 'Ready to publish · 6 of 14', 'the spec example');
  eq(D.INFO_TEXT.exportLine(6, 14), 'Dataset info · 6 of 14', 'the Export line');
}

// ---------------------------------------------------------------- per-sample maps, Mixed
{
  const s = { by: 'sample_id', rows: [...rows, { key: 's3', n: 50 }], missing: 0, values: { tissue: ['lung', { mixed: 2, missing: 0 }, null] } };
  eq(D.sampleMap(s, 'tissue', { s3: 'liver' }), { from: 'sample_id', map: { s1: 'lung', s3: 'liver' } }, 'the values read and the edit; Mixed left out');
  eq(D.sampleMap(s, 'tissue', { s1: null }), null, 'nothing left: removed');
  eq(D.sampleMap(s, 'tissue', { s2: 'lung' }), { from: 'sample_id', map: { s1: 'lung', s2: 'lung' } }, 'a Mixed row set');
  eq(D.sampleMap(s, 'donor_id', { s1: 'd1' }), { from: 'sample_id', map: { s1: 'd1' } }, 'a field not read yet');
  eq(D.mixedHit(s, 'tissue', { s2: 'lung' }), { set: ['s2'], cleared: [], cells: 800 }, 'editing a Mixed row: set, its cells');
  eq(D.mixedHit(s, 'tissue', { s3: 'liver' }), { set: [], cleared: ['s2'], cells: 0 }, 'another row: the Mixed one is cleared');
  eq(D.mixedHit(s, 'sex', { s1: 'x' }), { set: [], cleared: [], cells: 0 }, 'no Mixed');
  eq(D.INFO_TEXT.setConfirm('Tissue', 2140, ['s1']), 'Set Tissue for all 2,140 cells in s1?', 'the spec confirm');
  ok(D.isMixed({ mixed: 2, missing: 0 }) && !D.isMixed('x') && !D.isMixed(null), 'isMixed');
  eq(D.cellText({ mixed: 2, missing: 0 }), '', 'Mixed has no text');

  // Copy from column…: 1:1 copies the column; shared values map from the row column; varying within a row copies as is
  eq(D.copySpec(s, 'treatment', ['a', 'b', 'c']), { from: 'treatment' }, '1:1');
  eq(D.copySpec(s, 'treatment', ['ctrl', 'drug', 'drug']), { from: 'sample_id', map: { s1: 'ctrl', s2: 'drug', s3: 'drug' } }, 'shared values: a map');
  eq(D.copySpec(s, 'treatment', ['a', { mixed: 2, missing: 0 }, 'c']), { from: 'treatment' }, 'varies within a row: copied as is');
  eq(D.copySpec(s, 'treatment', ['a', null, 'a']), { from: 'sample_id', map: { s1: 'a', s3: 'a' } }, 'an empty row left out');

  eq(D.parseTsv('a\tb\r\nc\td\n'), [['a', 'b'], ['c', 'd']], 'TSV: CRLF, the trailing line');
  eq(D.parseTsv('x'), [['x']], 'one value');
}

// ---------------------------------------------------------------- History bursts
{
  const t = (min) => new Date(Date.UTC(2026, 11, 20, 10, min)).toISOString();
  const info = (fields, min) => ({ step: 'Edit Dataset Info', params: { info: fields }, status: 'success', time: t(min) });
  const qc = { step: 'QC', params: {}, status: 'success', time: t(3) };
  const h = [
    info({ title: 'A' }, 0),
    info({ license: 'CC-BY-4.0', tissue: { from: 'sample_id', map: {} }, tissue_ontology_term_id: { from: 'sample_id', map: {} } }, 1),
    info({ donor_id: { from: 'sample_id', map: {} }, sex: 'unknown' }, 2),
    qc,
    info({ title: 'B' }, 4),
    info({ description: 'x' }, 10), // 6 min idle: a new burst
    { ...info({ title: 'C' }, 11), status: 'failed' },
  ];
  eq(D.bursts(h), [[0, 1, 2], [3], [4], [5], [6]], 'consecutive within 5 min; another step and idle time break it; a failed run is its own');
  eq(D.burstText(h.slice(0, 3)), 'title, license, 3 sample fields', 'the spec text: a term with its label is one field');
  eq(D.burstText([info({ sex: 'unknown' }, 0)]), '1 sample field', 'one');
  eq(D.burstText([info({ organism: 'Homo sapiens', organism_ontology_term_id: 'NCBITaxon:9606', genome: [] }, 0)]), 'organism, genome', 'the organism and its ID: one');
  eq(D.entryFields({ info: { title: 'x', condition: { from: 'treatment' } } }), { dataset: ['title'], samples: ['condition'] }, 'entryFields');
  eq(D.bursts([info({}, 0), { ...info({}, 1), time: null }]), [[0, 1]], 'no time: kept together');
}

// ---------------------------------------------------------------- the suggestion, licenses, About
{
  eq(D.suggestText({ assembly: 'GRCh38', annotation: 'Ensembl 116', organism: 'Homo sapiens', evidence: 'ENSG prefix' }), 'GRCh38 · Ensembl 116 · from ENSG IDs', 'the spec line');
  eq(D.suggestText({ assembly: null, annotation: null, organism: 'Homo sapiens', evidence: 'ENSG prefix' }), 'Homo sapiens · from ENSG IDs', 'organism only');
  eq(D.suggestText({ assembly: 'GRCh38', annotation: null, organism: 'Homo sapiens', evidence: "var['genome']" }), "GRCh38 · from var['genome']", "var['genome']");
  eq(D.LICENSES.map((l) => l.label), ['CC BY 4.0', 'CC0 1.0', 'CC BY-NC 4.0'], 'the licenses');
  eq([D.licenseChoice('CC-BY-4.0'), D.licenseChoice('MIT'), D.licenseChoice('')], ['CC-BY-4.0', 'other', ''], 'license choice');
  eq(D.licenseText('CC0-1.0'), 'CC0 1.0', 'license text');
  eq(
    D.aboutLines({ organism: 'Homo sapiens', genome: [{ assembly: 'GRCh38', annotation: 'Ensembl 116' }], publication_doi: 'https://doi.org/10.1000/xyz', accessions: [{ db: 'GEO', id: 'GSE000001' }], license: 'CC-BY-4.0' }),
    { organism: 'Homo sapiens', genome: 'GRCh38 · Ensembl 116', doi: '10.1000/xyz', accessions: ['GEO GSE000001'], license: 'CC BY 4.0' },
    'About lines',
  );
  ok(D.isHuman({ organism_ontology_term_id: 'NCBITaxon:9606' }) && !D.isHuman({ organism_ontology_term_id: 'NCBITaxon:10090' }), 'human');
}

console.log(`test-dataset-info: ${n} checks passed`);
