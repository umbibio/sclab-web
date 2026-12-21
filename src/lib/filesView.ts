// The Files model (designer's grouping spec 2026-12-17; the page's grouping and filters are in pages.ts): the files of
// every location merged into items (a browser file and a server file with the same fingerprint are one item with both
// locations, their genome tags, the steps that take them, the runs that used them), plus what it's for (PURPOSE) and
// the shared words. Pure: no Svelte, no backend (scripts/test-files-view.mjs).
import { detectKind, type FileKind, type LibraryFile } from './files';
import { effectiveTags, type Guess } from './organisms';
import { tagIds, type Registry } from './genomes';

export type Location = 'browser' | 'server';

/** A file or .zarr store on the server (server_files.list). */
export interface ServerFile {
  path: string;
  name: string;
  size: number | null;
  modified: string;
  sha256: string | null;
  /** a .zarr store (a folder the app treats as one dataset) */
  store: boolean;
}

export interface ServerFolder {
  path: string;
  name: string;
  modified: string;
}

/** A step whose File params take these kinds (steps.list, fileParamField). */
export interface StepUse {
  name: string;
  label: string;
  kinds: FileKind[];
}

/** A run that used a file: the dataset and the step as History shows it. */
export interface UseRecord {
  dataset: string;
  label: string;
}

export interface FileItem {
  /** `sha:<sha256>` when the fingerprint is known, else `srv:<path>` */
  key: string;
  name: string;
  kind: FileKind;
  size: number | null;
  sha256: string | null;
  locations: Location[];
  browser: LibraryFile | null;
  server: ServerFile | null;
  /** the server file's folder ('' the root); null: not on the server */
  folder: string | null;
  /** the genome tags shown: confirmed (browser first, then server), else the guess's genomes */
  tags: string[];
  /** the tags shown are this suggestion */
  guess: Guess;
  /** the steps whose params take its kind */
  steps: StepUse[];
  /** runs that used it (the library's Used by, the open dataset's History), oldest first */
  used: UseRecord[];
  /** used in the open dataset */
  usedHere: boolean;
}

export interface MergeInput {
  browser: readonly LibraryFile[];
  /** null: no server connected */
  server: readonly ServerFile[] | null;
  /** server tags by path */
  srvTags?: Record<string, string[]>;
  /** a guess by key (`sha:<sha256>`, or a server file's srvGuessKey) */
  guessOf?: (key: string) => Guess;
  steps?: readonly StepUse[];
  /** the open dataset's name, and the files its History names (fingerprint, step label) */
  dataset?: string | null;
  history?: readonly { sha256: string; label: string }[];
  /** the genome registry: tags become its ids (a built-in genome's name: its id), guesses too */
  reg?: Registry;
}

/** A server file's guess key: its path, size and time (a changed file is read again). */
export const srvGuessKey = (f: { path: string; size: number | null; modified: string }) => `srv:${f.path}|${f.size ?? ''}|${f.modified}`;

export const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** The items: each browser file, then each server file (merged into a browser item of the same fingerprint). */
export function mergeItems(m: MergeInput): FileItem[] {
  const guessOf = m.guessOf ?? (() => null);
  const steps = m.steps ?? [];
  const hist = m.history ?? [];
  const items: FileItem[] = [];
  const bySha = new Map<string, FileItem>();
  for (const f of m.browser) {
    const it: FileItem = { key: `sha:${f.sha256}`, name: f.name, kind: f.kind, size: f.size, sha256: f.sha256, locations: ['browser'], browser: f, server: null, folder: null, tags: [], guess: null, steps: [], used: [], usedHere: false };
    items.push(it);
    bySha.set(f.sha256, it);
  }
  for (const s of m.server ?? []) {
    const same = s.sha256 ? bySha.get(s.sha256) : undefined;
    if (same && !same.server && same.browser) {
      same.server = s;
      same.folder = folderOf(s.path);
      same.locations = ['browser', 'server'];
      continue;
    }
    const kind: FileKind = s.store ? 'reference' : detectKind(s.name);
    const it: FileItem = { key: s.sha256 && !same ? `sha:${s.sha256}` : `srv:${s.path}`, name: s.name, kind, size: s.size, sha256: s.sha256, locations: ['server'], browser: null, server: s, folder: folderOf(s.path), tags: [], guess: null, steps: [], used: [], usedHere: false };
    items.push(it);
    if (s.sha256 && !same) bySha.set(s.sha256, it);
  }
  for (const it of items) {
    const bTags = it.browser?.organisms;
    const conf = Array.isArray(bTags) ? bTags : it.server ? (m.srvTags?.[it.server.path] ?? null) : null;
    const guess = (it.sha256 ? guessOf(`sha:${it.sha256}`) : null) ?? (it.server ? guessOf(srvGuessKey(it.server)) : null);
    it.tags = m.reg ? tagIds(effectiveTags(conf, guess), m.reg) : effectiveTags(conf, guess);
    it.guess = conf || !it.tags.length ? null : guess;
    it.steps = steps.filter((s) => s.kinds.includes(it.kind));
    const used: UseRecord[] = (it.browser?.used_by ?? []).map((u) => ({ dataset: u.dataset, label: u.label || u.step }));
    for (const h of hist) if (it.sha256 && h.sha256 === it.sha256 && m.dataset) used.push({ dataset: m.dataset, label: h.label });
    it.used = used.filter((u, i) => used.findIndex((x) => x.dataset === u.dataset && x.label === u.label) === i);
    it.usedHere = !!m.dataset && it.used.some((u) => u.dataset === m.dataset);
  }
  return items;
}

/** The words the Files page shares with the model (designer's spec 2026-12-17; "invented" where it gave none). */
export const VIEW_TEXT = {
  purpose: { cells: 'Cell metadata', sets: 'Gene sets and markers', reference: 'Reference datasets', models: 'Models', geneinfo: 'Gene info', other: 'Other' },
  browser: 'This browser',
  server: 'Server',
  noStep: 'No step', // invented (Step: files no step takes)
  onBrowser: 'In this browser', // invented (the laptop icon's tooltip)
  onServer: 'On the server', // invented (the server icon's tooltip)
};

/** What it's for: each kind in exactly one group, in this order. */
export const PURPOSE: [string, string, FileKind[]][] = [
  ['cells', VIEW_TEXT.purpose.cells, ['table']],
  ['sets', VIEW_TEXT.purpose.sets, ['gene_sets', 'markers']],
  ['reference', VIEW_TEXT.purpose.reference, ['reference']],
  ['models', VIEW_TEXT.purpose.models, ['model']],
  ['geneinfo', VIEW_TEXT.purpose.geneinfo, ['gene_table']],
  ['other', VIEW_TEXT.purpose.other, ['other']],
];

export const purposeOf = (kind: FileKind): string => PURPOSE.find(([, , ks]) => ks.includes(kind))?.[0] ?? 'other';
