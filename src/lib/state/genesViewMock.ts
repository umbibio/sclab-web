// Mock switches for the Genomes genes view (specs genomes-gene-table.md §12; shots and UI tests), after ?backend=mock:
// `genes=set|rule|term|component` opens Genomes on a synthetic reference and the view named (`Bradyzoite markers`,
// the human `Mitochondrial` rule set, `GO · biological process`'s terms, ME49's Genes); `unknown=0|3` entries not in
// the gene table; `aliases=0|1` an alias table (4 renamed, 1 ambiguous); `table=ok|reading|missing|error` the gene
// table's state. Every value is generated (a seeded random), nothing real.
// `genes=mixed-skip|symbols-skip` (mockGeneSwitch) only seeds gene sets for the Gene sets step's skip lines.
import { mixedHumanId, MIXED_HUMAN } from '../backend/mockGeneSwitch';
import { files } from './files.svelte';
import { geneAliases } from './genesView.svelte';
import { genomeStore } from './genomes.svelte';
import { genomesPage } from './genomesPage.svelte';
import { library } from './references.svelte';
import { runtime } from './runtime.svelte';
import { ui } from './ui.svelte';
import type { GeneSet, GeneSetCollection } from '../references';

export interface GenesSeed {
  genes: 'set' | 'rule' | 'term' | 'component';
  unknown: number;
  aliases: boolean;
  table: 'ok' | 'reading' | 'missing' | 'error';
}

/** a small seeded random (mulberry32) */
function rand(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FAMILIES = ['SAG', 'SRS', 'BAG', 'MIC', 'ROP', 'GRA', 'AMA', 'LDH', 'ENO', 'CDPK'];
const WORDS = ['surface antigen', 'microneme protein', 'rhoptry protein', 'dense granule protein', 'bradyzoite antigen', 'kinase', 'hypothetical protein', 'transporter', 'ribosomal protein', 'chaperone', 'dehydrogenase', 'zinc finger protein'];

/** ME49's synthetic gene table: 8,322 genes, a third named, most described (one long description) */
export function toxoTable(n = 8322): string {
  const r = rand(49);
  const lines = ['gene_id\tgene_name\tdescription'];
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const id = `TGME49_${String(200010 + i * 10).padStart(6, '0')}`;
    let name = '';
    if (r() < 0.33) {
      const f = FAMILIES[Math.floor(r() * FAMILIES.length)];
      const k = (seen.get(f) ?? 0) + 1;
      seen.set(f, k);
      name = `${f}${k}`;
    }
    const w = WORDS[Math.floor(r() * WORDS.length)];
    const desc = i === 7 ? `${w} with a long synthetic description that runs past the column so that it is cut with an ellipsis and shown whole in its tooltip` : r() < 0.85 ? (name ? `${w} ${name}` : w) : '';
    lines.push(`${id}\t${name}\t${desc}`);
  }
  return lines.join('\n') + '\n';
}

/** GRCh38's synthetic table: 13 MT- genes among 1,987 others */
export function humanTable(): string {
  const mt = ['MT-ND1', 'MT-ND2', 'MT-CO1', 'MT-CO2', 'MT-ATP8', 'MT-ATP6', 'MT-CO3', 'MT-ND3', 'MT-ND4L', 'MT-ND4', 'MT-ND5', 'MT-ND6', 'MT-CYB'];
  const lines = ['gene_id\tgene_name\tdescription'];
  let k = 1;
  const id = () => `ENSG${String(k++).padStart(11, '0')}`;
  for (const m of mt) lines.push(`${id()}\t${m}\tmitochondrially encoded synthetic subunit ${m.slice(3)}`);
  for (let i = 0; i < 1987; i++) lines.push(`${id()}\tSYN${i + 1}\tsynthetic gene ${i + 1}`);
  return lines.join('\n') + '\n';
}

const ids = (text: string) =>
  text
    .split('\n')
    .slice(1)
    .filter(Boolean)
    .map((l) => l.split('\t'));

async function addTable(text: string, name: string): Promise<string> {
  return (await files.call('files.add', { file: new File([text], name), name, kind: 'gene_table' })).file.path;
}

/** Seed the library and open the view the switches name. */
export async function seedGenesView(o: GenesSeed): Promise<void> {
  await genomeStore.sync();
  const toxoText = toxoTable();
  const toxoRows = ids(toxoText);
  const toxoPath = o.table === 'missing' ? '' : await addTable(toxoText, 'ME49_genes.tsv');
  const humanPath = await addTable(humanTable(), 'GRCh38_genes.tsv');
  void files.load();
  await genomeStore.put('annotations', { id: 'annotation:mock-ToxoDB-68', genome: 'builtin:ME49', release: 'ToxoDB 68', ...(toxoPath ? { table: toxoPath } : {}) });
  await genomeStore.put('annotations', { id: 'annotation:mock-Ensembl-113', genome: 'builtin:GRCh38', release: 'Ensembl 113', table: humanPath });
  await library.putRef({ id: 'reference:mock-Toxoplasma-ME49', name: 'Toxoplasma ME49', components: [{ genome: 'builtin:ME49', annotation: 'annotation:mock-ToxoDB-68' }], extras: [] });
  await library.putRef({ id: 'reference:mock-GRCh38', name: 'GRCh38', components: [{ genome: 'builtin:GRCh38', annotation: 'annotation:mock-Ensembl-113' }], extras: [] });

  // Bradyzoite markers: 120 entries, `unknown` not in the table; with aliases 4 old IDs renamed and 1 ambiguous
  const r = rand(120);
  const named = toxoRows.filter((x) => x[1]);
  const pool = [...named, ...toxoRows.filter((x) => !x[1])];
  const extra = (o.aliases ? 5 : 0) + o.unknown;
  const picked = new Set<number>();
  while (picked.size < 120 - extra) picked.add(Math.floor(r() * (r() < 0.7 ? named.length : pool.length)));
  const genes = [...picked].map((i) => pool[i][0]);
  const old = ['TGME49_000110', 'TGME49_000120', 'TGME49_000130', 'TGME49_000140'];
  if (o.aliases) genes.push(...old, 'TGME49_000150');
  for (let i = 0; i < o.unknown; i++) genes.push(`TGME49_99999${i + 1}`);
  const markers: GeneSet = { id: 'gene_set:mock-Bradyzoite-markers', name: 'Bradyzoite markers', kind: 'enrichment', component: 'builtin:ME49', genes, source: { kind: 'custom' } };
  await library.putSet(markers, genes);
  const aliases = { release: 'ToxoDB 68', map: new Map<string, string[]>([...old.map((x, i) => [x, [toxoRows[100 + i][0]]] as [string, string[]]), ['TGME49_000150', [toxoRows[200][0], toxoRows[201][0]]]]) };
  geneAliases.of = (g) => (o.aliases && g === 'builtin:ME49' ? aliases : null);

  // Mitochondrial: the MT-* rule on GRCh38
  const mito: GeneSet = { id: 'gene_set:mock-Mitochondrial', name: 'Mitochondrial', kind: 'qc', component: 'builtin:GRCh38', genes: ids(humanTable()).slice(0, 13).map((x) => x[1]), source: { kind: 'custom' } };
  await library.putSet(mito, ['MT-*']);

  // GO · biological process: 1,204 terms of 3 to 60 genes
  const g = rand(1204);
  const verbs = ['regulation of', 'positive regulation of', 'negative regulation of', 'response to', ''];
  const nouns = ['protein transport', 'translation', 'invasion of host cell', 'gliding motility', 'DNA replication', 'lipid metabolic process', 'cell division', 'stress response', 'apoptotic process', 'vesicle fusion', 'ion transport', 'RNA processing'];
  const sets: GeneSet[] = [];
  for (let i = 0; i < 1204; i++) {
    const n = 3 + Math.floor(g() * 58);
    const gs = new Set<string>();
    while (gs.size < n) gs.add(toxoRows[Math.floor(g() * toxoRows.length)][0]);
    const name = `${verbs[i % verbs.length]} ${nouns[Math.floor(i / verbs.length) % nouns.length]}${i >= verbs.length * nouns.length ? ` ${Math.floor(i / (verbs.length * nouns.length)) + 1}` : ''}`.trim();
    const term = i === 0 ? 'GO:0006412' : i === 1 ? 'GO:0006915' : `GO:${String(10000 + i * 7).padStart(7, '0')}`;
    sets.push({ id: term, name: i === 0 ? 'translation' : i === 1 ? 'apoptotic process' : name, kind: 'enrichment', component: 'builtin:ME49', genes: [...gs], source: { kind: 'gaf', gaf: 'ToxoDB 68', go_release: '2026-11-01', namespace: 'BP', term } });
  }
  const bp: GeneSetCollection = { id: 'go:BP:mock.gaf', name: 'GO · biological process', component: 'builtin:ME49', source: { kind: 'gaf', gaf: 'ToxoDB 68', go_release: '2026-11-01', namespace: 'BP' }, sets };
  await library.putSet(bp);

  // the gene table's state
  if (toxoPath && (o.table === 'reading' || o.table === 'error')) {
    const b = runtime.backend;
    const call0 = b.call.bind(b);
    const sha = /files\/([0-9a-f]{64})\//.exec(toxoPath)?.[1];
    b.call = ((m: string, p: Record<string, unknown>, opts?: unknown) => {
      if (m === 'files.read' && p?.sha256 === sha) return o.table === 'reading' ? new Promise(() => {}) : Promise.reject(new Error('NotReadableError: synthetic read failure'));
      return (call0 as (m: string, p: unknown, o?: unknown) => Promise<unknown>)(m, p, opts);
    }) as typeof b.call;
  }

  ui.goto('genomes');
  const human = o.genes === 'rule';
  genomesPage.openRef(human ? 'reference:mock-GRCh38' : 'reference:mock-Toxoplasma-ME49');
  if (o.genes === 'set') genomesPage.openSet(markers.id);
  else if (o.genes === 'rule') genomesPage.openSet(mito.id);
  else if (o.genes === 'term') {
    genomesPage.tab = 'enrichment';
    genomesPage.openSet(bp.id);
  } else genomesPage.openComponent('builtin:ME49');
}

/** Gene sets of the skip layouts. mixed-skip: a matching set each for Human and T. gondii, a Human set and the P.
 *  falciparum one that match nothing, and a mouse set of the data's own ids (written, while mouse has no gene: no "%").
 *  symbols-skip: a matching set each and a Human one that matches nothing. */
export async function seedSkipSets(layout: 'mixed-skip' | 'symbols-skip'): Promise<void> {
  // sets an earlier mock page left in this browser would add lines of their own
  for (const s of library.sets.filter((x) => x.id.startsWith('gene_set:mock-'))) await library.removeSet(s.id);
  const human = (from: number, n: number) => Array.from({ length: n }, (_, i) => mixedHumanId(from + i));
  const toxo = (n: number) => Array.from({ length: n }, (_, i) => `TGME49_${200000 + (MIXED_HUMAN + i) * 7}`);
  const symbols = layout === 'symbols-skip';
  const sets: [name: string, genome: string, genes: string[]][] = [
    ['Mitochondrial', 'GRCh38', symbols ? ['CD14', 'PPBP'] : human(0, 13)],
    ['Hemoglobin', 'GRCh38', ['HBG1', 'HBG2']],
    ['Apicoplast', 'ME49', symbols ? ['CD3E', 'LYZ', 'NKG7'] : toxo(12)],
  ];
  if (!symbols) sets.push(['Food vacuole', '3D7', ['PF3D7_0000100', 'PF3D7_0000200', 'PF3D7_0000300']], ['Ortholog markers', 'GRCm39', human(20, 5)]);
  for (const [name, genome, genes] of sets) await library.putSet({ id: `gene_set:mock-${name.replace(/ /g, '-')}`, name, kind: 'qc', component: `builtin:${genome}`, genes, source: { kind: 'custom' } });
}

/** `?backend=mock&genes=…`: read once at start, once the runtime is up. */
export async function startGenesViewMock(search: string): Promise<void> {
  const q = new URLSearchParams(search);
  const genes = q.get('genes');
  const skips = genes === 'mixed-skip' || genes === 'symbols-skip' ? genes : null;
  if (runtime.backend.kind !== 'mock' || !genes || (!skips && !['set', 'rule', 'term', 'component'].includes(genes))) return;
  for (let i = 0; i < 600 && runtime.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 100));
  if (runtime.status !== 'ready') return;
  if (skips) return seedSkipSets(skips);
  const table = q.get('table');
  await seedGenesView({
    genes: genes as GenesSeed['genes'],
    unknown: q.get('unknown') === '0' ? 0 : 3,
    aliases: q.get('aliases') === '1',
    table: table === 'reading' || table === 'missing' || table === 'error' ? table : 'ok',
  });
}
