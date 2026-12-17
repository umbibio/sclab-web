// Organism tags in the app (rules: src/lib/organisms.ts): the active organisms (the Files panel's header button,
// remembered per browser; they filter the Files panel and the file pickers), the guesses of files read so far (a file's
// first 64 KB, once per content or server file), and the open dataset's guessed organisms (its first genes: ids, then
// symbol case), shown in the left panel's Datasets section and compared with a table's tags in the step panel.
import type { LibraryFile } from '../files';
import { guessFile, guessGenes, guessGenomeColumn, type OrgGuess } from '../organisms';
import { dataset } from './dataset.svelte';
import { geneIdColumn } from './genes';
import { runtime } from './runtime.svelte';

const ACTIVE_KEY = 'sclab.organisms.active';

function readActive(): string[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(ACTIVE_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [];
  } catch {
    return [];
  }
}

/** The active organisms: none means all files show. */
class OrgFilter {
  active = $state<string[]>(readActive());
  /** the header button's menu */
  menuOpen = $state(false);

  private save() {
    try {
      globalThis.localStorage?.setItem(ACTIVE_KEY, JSON.stringify(this.active));
    } catch {
      /* no storage: for this page only */
    }
  }

  toggle(org: string) {
    this.active = this.active.includes(org) ? this.active.filter((x) => x !== org) : [...this.active, org];
    this.save();
  }

  /** "Show all": none checked */
  showAll() {
    this.active = [];
    this.save();
    this.menuOpen = false;
  }

  /** tests: read the remembered choice again */
  reload() {
    this.active = readActive();
  }
}

export const orgFilter = new OrgFilter();

/** A file whose name the rules read (tables, gene sets, GTF/GFF); others aren't read at all. */
export const guessable = (name: string) => /\.(csv|tsv|txt|gmt|gmx|gtf|gff3?)$/i.test(name);

/** What reads a file's first bytes. */
export type HeadReader = (bytes: number) => Promise<string>;

/** The guesses so far, by key: `sha:<sha256>` (a library file, any library: content-addressed) or `srv:<path>|<size>|
 *  <modified>` (a server file as listed). null: read, nothing found. */
class OrgGuesses {
  private map = $state.raw<Record<string, OrgGuess | null>>({});
  private reading = new Set<string>();

  get(key: string): OrgGuess | null {
    return this.map[key] ?? null;
  }

  has(key: string): boolean {
    return key in this.map;
  }

  /** Read and guess once per key (a failed read: nothing guessed). */
  async ensure(key: string, name: string, read: HeadReader): Promise<OrgGuess | null> {
    if (key in this.map) return this.map[key];
    if (!guessable(name)) {
      this.map = { ...this.map, [key]: null };
      return null;
    }
    if (this.reading.has(key)) return null;
    this.reading.add(key);
    let g: OrgGuess | null = null;
    try {
      g = guessFile(name, await read(64 * 1024));
    } catch {
      g = null;
    } finally {
      this.reading.delete(key);
    }
    this.map = { ...this.map, [key]: g };
    return g;
  }

  /** The guesses of a library's files (its files.head). */
  async ensureLibrary(store: { call: (m: 'files.head', p: { sha256: string; bytes?: number }) => Promise<{ text: string }> }, list: readonly LibraryFile[]) {
    for (const f of list) {
      if (`sha:${f.sha256}` in this.map) continue;
      await this.ensure(`sha:${f.sha256}`, f.name, (bytes) => store.call('files.head', { sha256: f.sha256, bytes }).then((r) => r.text));
    }
  }

  /** tests */
  clear() {
    this.map = {};
    this.reading.clear();
  }
}

export const orgGuesses = new OrgGuesses();

/** The open dataset's guessed organisms (its first genes through var.table: the gene id column, else the names). */
class DatasetOrganism {
  guess = $state.raw<OrgGuess | null>(null);
  private key = '';

  /** the organisms ([] unknown) */
  get organisms(): string[] {
    return this.guess?.organisms ?? [];
  }

  /** Guess again when the dataset changed (cheap: 400 genes, once per dataset). */
  async refresh() {
    const s = dataset.summary;
    const key = s ? `${s.name}|${s.n_vars}|${s.live_id ?? ''}|${s.var_columns.join(',')}` : '';
    if (key === this.key) return;
    this.key = key;
    this.guess = null;
    if (!s || !s.n_vars) return;
    try {
      const idCol = geneIdColumn(s);
      // 10x's var 'genome' column ("GRCh38", "mm10"): the genome, and the organism from it, first
      const genomeCol = s.var_columns.includes('genome') ? 'genome' : null;
      const cols = [idCol, genomeCol].filter((c): c is string => !!c);
      const page = await runtime.backend.call('var.table', { offset: 0, limit: 400, columns: cols });
      if (key !== this.key) return;
      const at = (c: string | null) => (c ? cols.indexOf(c) + 1 : -1);
      const names = page.rows.map((r) => String(r[0] ?? ''));
      const ids = idCol ? page.rows.map((r) => String(r[at(idCol)] ?? '')) : [];
      const genomes = genomeCol ? page.rows.map((r) => String(r[at(genomeCol)] ?? '')) : [];
      this.guess = (genomes.length ? guessGenomeColumn(genomes) : null) ?? (ids.length ? guessGenes(ids) : null) ?? guessGenes(names);
    } catch {
      if (key === this.key) this.guess = null;
    }
  }

  /** tests */
  reset() {
    this.key = '';
    this.guess = null;
  }
}

export const datasetOrg = new DatasetOrganism();
