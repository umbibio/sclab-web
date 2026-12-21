// Genome tags in the app (rules: src/lib/organisms.ts): the active genomes (the Files panel's header button, remembered
// per browser; they filter the Files panel and the file pickers), the organisms chosen for free-text genomes (remembered
// per browser: a genome has one organism, so a map, not a per-file field), the guesses of files read so far (a file's
// first 64 KB, once per content or server file), the open dataset's guessed genomes (its var 'genome' column, else its
// first genes: ids, then symbol case; the left panel's Datasets section), and the gene-overlap check of a step's
// gene-keyed file against the dataset's genes (the step panel's amber line).
import type { LibraryFile } from '../files';
import { datasetGeneSet, fileGenes, fromSclab, geneOverlap, guessFile, guessGenes, guessGenomeColumn, guessInput, guessTags, type Guess } from '../organisms';
import { dataset } from './dataset.svelte';
import { genomeStore } from './genomes.svelte';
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

/** The active genomes: none means all files show. */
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
    // a genome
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

const ORGS_KEY = 'sclab.genomes.organisms';

/** The organisms the user chose for free-text genomes in the Genomes… dialog (genome → organism). */
class GenomeOrganisms {
  map = $state<Record<string, string>>(this.read());

  private read(): Record<string, string> {
    try {
      const v = JSON.parse(globalThis.localStorage?.getItem(ORGS_KEY) ?? '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, o]) => typeof o === 'string' && o)) as Record<string, string> : {};
    } catch {
      return {};
    }
  }

  set(genome: string, organism: string | null) {
    const next = { ...this.map };
    if (organism) next[genome] = organism;
    else delete next[genome];
    this.map = next;
    try {
      globalThis.localStorage?.setItem(ORGS_KEY, JSON.stringify(next));
    } catch {
      /* for this page only */
    }
  }

  /** tests */
  reload() {
    this.map = this.read();
  }
}

export const genomeOrgs = new GenomeOrganisms();

/** A file whose name the rules read (tables, gene sets, GTF/GFF); others aren't read at all. */
export const guessable = (name: string) => /\.(csv|tsv|txt|gmt|gmx|gtf|gff3?)$/i.test(name);

/** What reads a file's first bytes. */
export type HeadReader = (bytes: number) => Promise<string>;

/** A file's genomes from its first bytes: sclab's guess_genomes with the user's registry (genomes.guess) where Python
 *  runs, the JS rules for what it doesn't guess (symbol case) and where it doesn't run. */
async function guessFileHead(name: string, head: string): Promise<Guess> {
  await genomeStore.detect();
  const input = genomeStore.python ? guessInput(name, head) : null;
  if (input?.ids.length) {
    const r = await runtime.backend.call('genomes.guess', { doc: genomeStore.forBackend, ids: input.ids, header: input.header }).catch(() => null);
    // a table's notes column with a few ids says nothing (under 5%: "low")
    const g = r ? fromSclab(r.guesses, genomeStore.reg, { dropLow: true, kind: input.kind }) : null;
    if (g) return g;
    if (r) return guessFile(name, head);
  }
  return guessFile(name, head, genomeStore.reg);
}

/** The guesses so far, by key: `sha:<sha256>` (a library file, any library: content-addressed) or `srv:<path>|<size>|
 *  <modified>` (a server file as listed). null: read, nothing found. */
class OrgGuesses {
  private map = $state.raw<Record<string, Guess>>({});
  private reading = new Set<string>();

  get(key: string): Guess {
    return this.map[key] ?? null;
  }

  has(key: string): boolean {
    return key in this.map;
  }

  /** Read and guess once per key (a failed read: nothing guessed). */
  async ensure(key: string, name: string, read: HeadReader): Promise<Guess> {
    if (key in this.map) return this.map[key];
    if (!guessable(name)) {
      this.map = { ...this.map, [key]: null };
      return null;
    }
    if (this.reading.has(key)) return null;
    this.reading.add(key);
    let g: Guess = null;
    try {
      g = await guessFileHead(name, await read(64 * 1024));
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
  guess = $state.raw<Guess>(null);
  private key = '';

  /** the guessed genomes ([] unknown) */
  get genomes(): string[] {
    return guessTags(this.guess ?? undefined);
  }

  /** Guess again when the dataset changed (cheap: its genome column's categories, else 400 genes; once per dataset). */
  async refresh() {
    const s = dataset.summary;
    const key = s ? `${s.name}|${s.n_vars}|${s.live_id ?? ''}|${s.var_columns.join(',')}` : '';
    if (key === this.key) return;
    this.key = key;
    this.guess = null;
    if (!s || !s.n_vars) return;
    try {
      // sclab's guess_genomes on the dataset (var 'genome', gene ids), the user's registry first
      await genomeStore.detect();
      if (key !== this.key) return;
      if (genomeStore.python) {
        const r = await runtime.backend.call('genomes.guess', { doc: genomeStore.forBackend }).catch(() => null);
        if (key !== this.key) return;
        const g = r ? fromSclab(r.guesses, genomeStore.reg) : null;
        if (g) {
          this.guess = g;
          return;
        }
      }
      // 10x's var 'genome' column ("GRCh38", "mm10"): its values as they are, the most genes first
      if (s.var_columns.includes('genome')) {
        const cats = await runtime.backend.call('columns.categories', { axis: 'var', column: 'genome' }).catch(() => null);
        if (key !== this.key) return;
        const values = cats ? cats.categories.flatMap((c) => Array<string>(Math.min(c.n, 1000)).fill(c.name)) : [];
        const g = guessGenomeColumn(values, genomeStore.reg);
        if (g) {
          this.guess = g;
          return;
        }
      }
      const idCol = geneIdColumn(s);
      // a genome column that isn't categorical: its first values
      const genomeCol = s.var_columns.includes('genome') ? 'genome' : null;
      const cols = [idCol, genomeCol].filter((c): c is string => !!c);
      const page = await runtime.backend.call('var.table', { offset: 0, limit: 400, columns: cols });
      if (key !== this.key) return;
      const col = (c: string | null) => (c ? page.rows.map((r) => String(r[cols.indexOf(c) + 1] ?? '')) : []);
      const names = page.rows.map((r) => String(r[0] ?? ''));
      const ids = col(idCol);
      const reg = genomeStore.reg;
      this.guess = guessGenomeColumn(col(genomeCol), reg) ?? (ids.length ? guessGenes(ids, reg) : null) ?? guessGenes(names, reg);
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

// the user's patterns changed: guess again (files when next listed, the dataset now)
genomeStore.listeners.push(() => {
  orgGuesses.clear();
  datasetOrg.reset();
  void datasetOrg.refresh();
});

/** Up to this size a step's file is read whole for the overlap check; a bigger one: its first 64 KB. */
const OVERLAP_READ = 8 * 1024 * 1024;

/** The gene-overlap check of a step's gene-keyed file (gene tables, gene sets, markers; Attach Metadata's table when it
 *  attaches to genes): the dataset's genes (names and the gene ID column; read once per dataset) against the file's
 *  genes (its gene column or first column; once per file). Cheap and local: no step runs. */
class GeneOverlap {
  private dsKey = '';
  private ds: Promise<Set<string>> | null = null;
  private byFile = $state.raw<Record<string, { matched: number; total: number } | null>>({});
  private reading = new Set<string>();

  private datasetGenes(): Promise<Set<string>> {
    const s = dataset.summary;
    const key = s ? `${s.name}|${s.n_vars}|${s.live_id ?? ''}` : '';
    if (key !== this.dsKey || !this.ds) {
      this.dsKey = key;
      this.ds = (async () => {
        if (!s?.n_vars) return new Set<string>();
        const idCol = geneIdColumn(s);
        const page = await runtime.backend.call('var.table', { offset: 0, limit: s.n_vars, columns: idCol ? [idCol] : [] });
        return datasetGeneSet(
          page.rows.map((r) => String(r[0] ?? '')),
          idCol ? page.rows.map((r) => String(r[1] ?? '')) : [],
        );
      })().catch(() => new Set<string>());
    }
    return this.ds;
  }

  /** the overlap of a library file with the open dataset (null: nothing to check, not read yet) */
  get(f: LibraryFile): { matched: number; total: number } | null {
    return this.byFile[`${f.sha256}|${this.dsKey}`] ?? null;
  }

  /** Check a library file (its store's files.read / files.head) once per dataset. */
  async ensure(store: { call: (m: 'files.read' | 'files.head', p: { sha256: string; bytes?: number }) => Promise<unknown> }, f: LibraryFile) {
    const genes = await this.datasetGenes();
    const key = `${f.sha256}|${this.dsKey}`;
    if (key in this.byFile || this.reading.has(key)) return;
    this.reading.add(key);
    let out: { matched: number; total: number } | null = null;
    try {
      let text: string;
      if (f.size <= OVERLAP_READ) {
        const r = (await store.call('files.read', { sha256: f.sha256 })) as { bytes: Uint8Array };
        text = new TextDecoder().decode(r.bytes);
      } else {
        const r = (await store.call('files.head', { sha256: f.sha256, bytes: 64 * 1024 })) as { text: string };
        // the last line may be cut
        text = r.text.slice(0, r.text.lastIndexOf('\n') + 1);
      }
      const list = /\.(gz|bz2|zip|xz|zst)$/i.test(f.name) ? null : fileGenes(f.name, text);
      out = list && genes.size ? geneOverlap(list, genes) : null;
    } catch {
      out = null;
    } finally {
      this.reading.delete(key);
    }
    this.byFile = { ...this.byFile, [key]: out };
  }

  /** tests */
  reset() {
    this.dsKey = '';
    this.ds = null;
    this.byFile = {};
  }
}

export const geneOverlapCheck = new GeneOverlap();
