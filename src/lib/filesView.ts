// The Files panel's model (designer's grouping spec 2026-12-17): the files of every location merged into items (a
// browser file and a server file with the same fingerprint are one item with both locations), then grouped and filtered
// into what the panel draws. Pure: no Svelte, no backend (scripts/test-files-view.mjs).
//
// Pluggable:
//   - GROUPINGS (`groupBy`): purpose (what it's for: each kind in exactly one group, PURPOSE), step (every step whose
//     File params take its kind; a file shows under each), organism (its genomes' organism labels; untagged last),
//     genome (each genome tag; untagged last), location (This browser; Server as its folder tree), none (flat, by
//     name). A grouping is a function from the items to groups.
//   - SHOW filters (`show`): location (This browser, Server) and "Only files used in this dataset" (usedHere), each a
//     predicate on FileItem (`shown`); `filtered` counts what they hide.
//   - the active genomes (orgVisible) inside each group: hidden rows counted ("3 hidden"), shown dimmed on demand.
//   - FileItem fields a grouping or filter can use: kind, locations, tags and guess, steps (who can use it), used
//     (History records: who did), usedHere, folder, size, sha256.
import { detectKind, type FileKind, type LibraryFile } from './files';
import { effectiveTags, ORGANISMS, ORG_TEXT, organismOf, orgVisible, PRESET_GENOMES, type Guess } from './organisms';

export type Location = 'browser' | 'server';
export type GroupBy = 'purpose' | 'step' | 'organism' | 'genome' | 'location' | 'none';
export const GROUP_BYS: GroupBy[] = ['purpose', 'step', 'organism', 'genome', 'location', 'none'];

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
    it.tags = effectiveTags(conf, guess);
    it.guess = conf || !it.tags.length ? null : guess;
    it.steps = steps.filter((s) => s.kinds.includes(it.kind));
    const used: UseRecord[] = (it.browser?.used_by ?? []).map((u) => ({ dataset: u.dataset, label: u.label || u.step }));
    for (const h of hist) if (it.sha256 && h.sha256 === it.sha256 && m.dataset) used.push({ dataset: m.dataset, label: h.label });
    it.used = used.filter((u, i) => used.findIndex((x) => x.dataset === u.dataset && x.label === u.label) === i);
    it.usedHere = !!m.dataset && it.used.some((u) => u.dataset === m.dataset);
  }
  return items;
}

/** "Used by Attach Metadata · Select" ('' when no step takes it). */
export const usedByText = (it: FileItem) => (it.steps.length ? `Used by ${it.steps.map((s) => s.label).join(' · ')}` : '');
/** "Last used in pbmc-12k · Attach Metadata" ('' when never used). */
export const lastUsedText = (it: FileItem) => {
  const u = it.used.at(-1);
  return u ? `Last used in ${u.dataset} · ${u.label}` : '';
};
/** A row's tooltip: who can use it, its last use. */
export const rowTip = (it: FileItem) => [usedByText(it), lastUsedText(it)].filter(Boolean).join('\n');

// ---------------------------------------------------------------- the view

export interface ShowOpts {
  browser: boolean;
  server: boolean;
  usedHere: boolean;
}

export const DEFAULT_SHOW: ShowOpts = { browser: true, server: true, usedHere: false };
export const DEFAULT_GROUP: GroupBy = 'purpose';

export interface ViewOpts {
  groupBy: GroupBy;
  show: ShowOpts;
  /** a server is connected (its Show checkbox applies; Location has a Server group) */
  server: boolean;
  /** the active genomes ([]: all) */
  active: readonly string[];
  /** free-text genomes' organisms (the Organism grouping) */
  organisms?: Readonly<Record<string, string>>;
  /** groups whose genome-hidden rows show (dimmed), by group id */
  showHidden?: Record<string, boolean>;
  /** the Step grouping's order */
  steps?: readonly StepUse[];
  /** Location: the server's folders and the ones open */
  folders?: readonly ServerFolder[];
  opened?: readonly string[];
}

export interface ViewRow {
  /** `<group id>|<item key>` (a file shows once per group), `server|dir:<path>` */
  id: string;
  item: FileItem | null;
  folder: ServerFolder | null;
  depth: number;
  /** a folder shown open */
  open: boolean;
  /** hidden by the active genomes, shown dimmed */
  hidden: boolean;
}

export interface ViewGroup {
  id: string;
  label: string;
  rows: ViewRow[];
  /** files in the group (organism-hidden ones too) */
  count: number;
  /** files the active genomes hide here */
  hiddenCount: number;
  showHidden: boolean;
  /** Location's groups */
  location?: Location;
}

export interface FilesView {
  groups: ViewGroup[];
  /** files the Show filters hide ("Filtered · 5 hidden · Reset") */
  filtered: number;
  /** None: one group, no header */
  flat: boolean;
}

/** The view's strings (designer's spec 2026-12-17; "invented" where it gave none). */
export const VIEW_TEXT = {
  purpose: { cells: 'Cell metadata', sets: 'Gene sets and markers', reference: 'Reference datasets', models: 'Models', geneinfo: 'Gene info', other: 'Other' },
  groupBy: 'Group by',
  groupLabels: { purpose: "What it's for", step: 'Step', organism: ORG_TEXT.groupBy, genome: ORG_TEXT.groupByGenome, location: 'Location', none: 'None' } as Record<GroupBy, string>,
  show: 'Show',
  showBrowser: 'This browser',
  showServer: 'Server',
  showUsedHere: 'Only files used in this dataset',
  reset: 'Reset view',
  button: 'Group and filter',
  filtered: (n: number) => `Filtered · ${n} hidden`,
  resetLink: 'Reset',
  browser: 'This browser',
  server: 'Server',
  noStep: 'No step', // invented (Step: files no step takes)
  onBrowser: 'In this browser', // invented (the laptop icon's tooltip)
  onServer: 'On the server', // invented (the server icon's tooltip)
  addTo: (to: Location) => (to === 'server' ? 'Add to server' : 'Add to this browser'),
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

/** The view is the default one (else the View button's dot). */
export function isDefaultView(groupBy: GroupBy, show: ShowOpts, server: boolean): boolean {
  return groupBy === DEFAULT_GROUP && show.browser && (show.server || !server) && !show.usedHere;
}

/** The Show filters. */
export function shown(it: FileItem, show: ShowOpts, server: boolean): boolean {
  const where = (show.browser && it.locations.includes('browser')) || (server && show.server && it.locations.includes('server'));
  return where && (!show.usedHere || it.usedHere);
}

const byName = (a: FileItem, b: FileItem) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.key.localeCompare(b.key);

/** Group, filter and order the items. */
export function buildView(items: readonly FileItem[], o: ViewOpts): FilesView {
  const pass = items.filter((it) => shown(it, o.show, o.server));
  const filtered = items.length - pass.length;
  const sh = o.showHidden ?? {};
  const group = (id: string, label: string, list: FileItem[], extra: Partial<ViewGroup> = {}): ViewGroup => {
    const sorted = [...list].sort(byName);
    const vis = (it: FileItem) => orgVisible(it.tags, o.active);
    const show = !!sh[id];
    const rows = sorted.filter((it) => show || vis(it)).map((it) => ({ id: `${id}|${it.key}`, item: it, folder: null, depth: 0, open: false, hidden: !vis(it) }));
    return { id, label, rows, count: sorted.length, hiddenCount: sorted.filter((it) => !vis(it)).length, showHidden: show, ...extra };
  };
  const nonEmpty = (gs: ViewGroup[]) => gs.filter((g) => g.count > 0);
  let groups: ViewGroup[];
  switch (o.groupBy) {
    case 'purpose':
      groups = nonEmpty(PURPOSE.map(([id, label, kinds]) => group(id, label, pass.filter((it) => kinds.includes(it.kind)))));
      break;
    case 'step': {
      const order: StepUse[] = [...(o.steps ?? [])];
      for (const it of pass) for (const s of it.steps) if (!order.some((x) => x.name === s.name)) order.push(s);
      groups = nonEmpty([
        ...order.map((s) => group(`step:${s.name}`, s.label, pass.filter((it) => it.steps.some((x) => x.name === s.name)))),
        group('nostep', VIEW_TEXT.noStep, pass.filter((it) => !it.steps.length)),
      ]);
      break;
    }
    case 'organism': {
      // the genomes' organism labels; a genome of no known organism: "Other"
      const orgOf = (t: string) => organismOf(t, o.organisms) ?? ORG_TEXT.otherOrganism;
      const labels = [...new Set(pass.flatMap((it) => it.tags.map(orgOf)))];
      const rank = (l: string) => (l === ORG_TEXT.otherOrganism ? ORGANISMS.length + 1 : ORGANISMS.includes(l) ? ORGANISMS.indexOf(l) : ORGANISMS.length);
      labels.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      groups = nonEmpty([...labels.map((l) => group(`org:${l}`, l, pass.filter((it) => it.tags.some((t) => orgOf(t) === l)))), group('untagged', ORG_TEXT.untagged, pass.filter((it) => !it.tags.length))]);
      break;
    }
    case 'genome': {
      const tags = [...new Set(pass.flatMap((it) => it.tags))];
      const rank = (t: string) => (PRESET_GENOMES.includes(t) ? PRESET_GENOMES.indexOf(t) : PRESET_GENOMES.length);
      tags.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      groups = nonEmpty([...tags.map((t) => group(`genome:${t}`, t, pass.filter((it) => it.tags.includes(t)))), group('untagged', ORG_TEXT.untagged, pass.filter((it) => !it.tags.length))]);
      break;
    }
    case 'location': {
      const out = [group('browser', VIEW_TEXT.browser, pass.filter((it) => it.locations.includes('browser')), { location: 'browser' })];
      if (o.server) out.push(serverTree(pass.filter((it) => it.locations.includes('server')), o, !!sh.server));
      groups = out;
      break;
    }
    default:
      groups = [group('all', '', pass)];
  }
  return { groups, filtered, flat: o.groupBy === 'none' };
}

/** Location's Server group: folders (an open one lists what it holds) and files, as on disk. */
function serverTree(list: FileItem[], o: ViewOpts, show: boolean): ViewGroup {
  const folders = o.folders ?? [];
  const opened = new Set(o.opened ?? []);
  const rows: ViewRow[] = [];
  let hiddenCount = 0;
  for (const it of list) if (!orgVisible(it.tags, o.active)) hiddenCount++;
  const walk = (dir: string, depth: number) => {
    for (const f of folders.filter((x) => folderOf(x.path) === dir).sort((a, b) => a.name.localeCompare(b.name))) {
      const open = opened.has(f.path);
      rows.push({ id: `server|dir:${f.path}`, item: null, folder: f, depth, open, hidden: false });
      if (open) walk(f.path, depth + 1);
    }
    for (const it of list.filter((x) => x.folder === dir).sort(byName)) {
      const hidden = !orgVisible(it.tags, o.active);
      if (!hidden || show) rows.push({ id: `server|${it.key}`, item: it, folder: null, depth, open: false, hidden });
    }
  };
  walk('', 0);
  return { id: 'server', label: VIEW_TEXT.server, rows, count: list.length, hiddenCount, showHidden: show, location: 'server' };
}
