// The mock's gene layout from the URL (development and UX shots; specs gene-aliases.md §12), after ?backend=mock:
//   genes=symbols  the default: gene symbols, no genome known ("All genes")
//   genes=ids      ME49-like ids (TGME49_…): the genome guessed from them
//   genes=aliases  ids, with gene_id_current / gene_id_status / gene_id_targets as an alias table run leaves them
//   genes=mixed    made-up human ids (ENSG9…) then ME49-like ones, with the reference "Human + T. gondii (mock)" set
//   genes=mixed-skip    mixed's ids with a four-genome reference and gene sets whose Gene sets run skips a set, a genome
//                       and a "%" column (genesViewMock.seedSkipSets)
//   genes=symbols-skip  symbols with mixed's reference and sets: no gene table and no gene in a genome, so no "%" column
// `prefixes=` (below) takes over: gene IDs with genome prefixes.
// The ids match the fake gene info host's tables (scripts/gene-host-fixtures.mjs; npm run dev:gene-info).
import type { ReferenceEntry } from '../genomes';

export type MockGenes = 'symbols' | 'ids' | 'aliases' | 'mixed' | 'mixed-skip' | 'symbols-skip';
const LAYOUTS: readonly MockGenes[] = ['symbols', 'ids', 'aliases', 'mixed', 'mixed-skip', 'symbols-skip'];

/** `genes=` of a mock URL's query (null: not given, another backend, or not one of LAYOUTS) */
export function parseMockGenes(search: string): MockGenes | null {
  const q = new URLSearchParams(search);
  if (q.get('backend') !== 'mock') return null;
  const v = q.get('genes');
  return v && (LAYOUTS as readonly string[]).includes(v) ? (v as MockGenes) : null;
}

/** this page's `genes=` */
export const urlMockGenes = (): MockGenes | null => (typeof location === 'undefined' ? null : parseMockGenes(location.search ?? ''));

/** Split genomes' layouts (specs split-genomes.md §11; made-up IDs, mockSplitGenomes.prefixGenes): `prefixes=two` (human
 *  and Pf prefixes, two markers), `barnyard` (with a genome column, one value unknown), `one` ("Hs-" before every ID),
 *  `none`, `unassigned`, `same` (two prefixes, one genome), `repeat` (the same, IDs repeating), `reads` (sclab-reads:
 *  gene_id and gene_genome in the file, no prefixes), `ownid` (`two` with a gene_id column of the file's own);
 *  `split=1`: already split; `attached=1`: gene info attached. */
export type MockPrefixes = 'two' | 'barnyard' | 'one' | 'none' | 'unassigned' | 'same' | 'repeat' | 'reads' | 'ownid' | 'tenx';
const PREFIXES: readonly MockPrefixes[] = ['two', 'barnyard', 'one', 'none', 'unassigned', 'same', 'repeat', 'reads', 'ownid', 'tenx'];

export interface MockPrefixLayout {
  kind: MockPrefixes;
  split: boolean;
  attached: boolean;
}

/** `prefixes=` of a mock URL's query, with `split=` and `attached=` (null: not given, or not one of PREFIXES) */
export function parseMockPrefixes(search: string): MockPrefixLayout | null {
  const q = new URLSearchParams(search);
  const v = q.get('backend') === 'mock' ? q.get('prefixes') : null;
  return v && (PREFIXES as readonly string[]).includes(v) ? { kind: v as MockPrefixes, split: q.get('split') === '1', attached: q.get('attached') === '1' } : null;
}

export const urlMockPrefixes = (): MockPrefixLayout | null => (typeof location === 'undefined' ? null : parseMockPrefixes(location.search ?? ''));

/** genes=mixed: the first MIXED_HUMAN genes are human-like */
export const MIXED_HUMAN = 3000;
export const mixedHumanId = (i: number) => `ENSG9${String(i).padStart(10, '0')}`;

/** genes=mixed: the dataset's reference (put in the user's library, set in its info) */
export const MOCK_HOST_PARASITE: ReferenceEntry = {
  id: 'reference:mock-host-parasite',
  name: 'Human + T. gondii (mock)',
  components: [
    { genome: 'builtin:GRCh38', annotation: null },
    { genome: 'builtin:ME49', annotation: null },
  ],
  extras: [],
};

/** genes=mixed-skip: mixed's genomes and two with no gene in the data */
export const MOCK_SKIPS_REFERENCE: ReferenceEntry = {
  id: 'reference:mock-skips',
  name: 'Four genomes (mock)',
  components: ['GRCh38', 'ME49', '3D7', 'GRCm39'].map((g) => ({ genome: `builtin:${g}`, annotation: null })),
  extras: [],
};

/** The reference a layout's dataset has in its info (null: none) */
export const mockReference = (g: MockGenes | null): ReferenceEntry | null => (g === 'mixed' || g === 'symbols-skip' ? MOCK_HOST_PARASITE : g === 'mixed-skip' ? MOCK_SKIPS_REFERENCE : null);
