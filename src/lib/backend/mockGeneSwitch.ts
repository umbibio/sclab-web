// The mock's gene layout from the URL (development and UX shots; specs gene-aliases.md §12), after ?backend=mock:
//   genes=symbols  the default: gene symbols, no genome known ("All genes")
//   genes=ids      ME49-like ids (TGME49_…): the genome guessed from them
//   genes=aliases  ids, with gene_id_current / gene_id_status / gene_id_targets as an alias table run leaves them
//   genes=mixed    made-up human ids (ENSG9…) then ME49-like ones, with the reference "Human + T. gondii (mock)" set
// The ids match the fake gene info host's tables (scripts/gene-host-fixtures.mjs; npm run dev:gene-info).
import type { ReferenceEntry } from '../genomes';

export type MockGenes = 'symbols' | 'ids' | 'aliases' | 'mixed';
const LAYOUTS: readonly MockGenes[] = ['symbols', 'ids', 'aliases', 'mixed'];

/** `genes=` of a mock URL's query (null: not given, another backend, or not one of LAYOUTS) */
export function parseMockGenes(search: string): MockGenes | null {
  const q = new URLSearchParams(search);
  if (q.get('backend') !== 'mock') return null;
  const v = q.get('genes');
  return v && (LAYOUTS as readonly string[]).includes(v) ? (v as MockGenes) : null;
}

/** this page's `genes=` */
export const urlMockGenes = (): MockGenes | null => (typeof location === 'undefined' ? null : parseMockGenes(location.search ?? ''));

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
