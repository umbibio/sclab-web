// Sessions, phase 1 (docs/contracts/sessions.md; Mockups layouts/specs/sessions.md): the datasets open together, the one
// in front and their UI state, resumed from the start page or `?session=<id>`. Pure: the words (SESSION_TEXT, §11
// verbatim), the timings, the open questions' choices, the ids, the record (read, write, versions), naming, the start
// page's lists, the delete plan, the storage hint, the replay offer's text and what can't be replayed. The store is
// storage/sessionStore.ts, the lock storage/sessionLock.ts, the state state/sessions.svelte.ts.
//
// Sync-ready: an id made in the browser (`s-` + 20 base32), a versioned record with a revision, its time and the
// device that wrote it, `sync` reserved (null), everything that works on one computer only in `local`. Never in a
// record: a token, a signed URL, a key, a path, a handle (scrubbed on write; findSecrets says what would leak).
import type { HistoryEntry } from './backend';
import { fmtInt } from './state/clock.svelte';
import { fmtAgo, fmtCount, fmtSize, sizePair } from './nb';
import { DS_TEXT } from './pages';
import { dayText, scrub } from './storage/records';
import { genesIn, plotIn, type LinkGenes } from './state/viewLink';
import type { PlotControls } from './state/plots.svelte';
import type { FilterCard } from './plot/select';
import { STARTED_OVER } from './state/startOver';
import { OUTSIDE_STEP } from './state/labStrings';

// ---------------------------------------------------------------- timings and choices

/** The record's version: a reader refuses a higher one (view links' rule). */
export const SESSION_V = 1;

/** When things are written (spec §2 "What is saved when": the times are the dev's). */
export const SESSION_TIMING = {
  /** the record: after a short pause on every change */
  RECORD_DEBOUNCE_MS: 1_000,
  /** a dataset's copy: when the app was idle (no job, no input) this long */
  COPY_IDLE_MS: 20_000,
  /** a dataset's copy: at most one per dataset this often */
  COPY_GAP_MS: 180_000,
  /** a write that lasts longer shows "Saving session…" */
  SAVING_SHOW_MS: 2_000,
} as const;

/** Filters on Resume (the user's answer): restored filter cards come back switched off (nothing ticked, no bounds)
 *  until touched, so nothing is selected. true: they would select their cells again. */
export const RESTORED_FILTERS_SELECT = false;

/** Delete a session (the user's answer): "Delete its stored copies too" starts off. */
export const DELETE_COPIES_DEFAULT = false;

/** "Unsaved changes" beside "Session saved" (the user's answer: not shown). false: the dataset switcher and the
 *  Datasets page leave it out while the session is saved; it shows when not saved and with no session. The warnings
 *  before data is lost keep their words. */
export const UNSAVED_BESIDE_SAVED = false;

/** Storage hint thresholds (spec §9): low under 2 GB left, or under twice the open datasets' stored size; full under
 *  1.1 × the next save. */
export const STORAGE_LOW_BYTES = 2e9;
export const STORAGE_LOW_FACTOR = 2;
export const STORAGE_FULL_FACTOR = 1.1;

/** The start page's card: at most this many rows (STORED_MAX). */
export const SESSIONS_MAX = 5;

/** A session's name: at most this many characters. */
export const SESSION_NAME_MAX = 80;

// ---------------------------------------------------------------- words (§11, verbatim)

/** "9.1 GB": decimal GB with one decimal (the hints' and the dialogs' sizes), a no-break space before the unit. */
export const gbText = (bytes: number): string => `${(Math.max(0, bytes) / 1e9).toFixed(1)}\u00a0GB`;

const firstAnd = (first: string, more: number) => (more > 0 ? `${first} and ${more} more` : first);

export const SESSION_TEXT = {
  recent: 'Recent sessions',
  sessions: 'Sessions',
  datasets: 'Datasets',
  resume: 'Resume',
  delete: 'Delete…',
  rename: 'Rename',
  all: (n: number) => `All ${fmtInt(n)} sessions →`,
  allLink: 'Sessions →',
  /** an automatic name of several datasets; a row's data of several */
  andMore: firstAnd,
  nDatasets: (n: number) => fmtCount(n, 'dataset'),
  noSteps: DS_TEXT.noHistory,
  needsBrowser: 'Needs Python in this browser',
  inOtherTab: 'In another tab',
  openTag: 'Open',
  openHere: 'Open in this tab',
  actionsFor: (name: string) => `Actions for ${name}`,
  // delete
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteLine: 'Its plot tabs, filters and panel values are deleted',
  deleteCopies: (n: number, size: string) => `Delete its stored copies too · ${fmtCount(n, 'dataset')} · ${size}`,
  sharedCopy: (name: string) => `${name} is in another session · its copy stays`,
  unsavedLost: (name: string) => `${name} has unsaved changes · they're lost`,
  deleteTitleN: (n: number) => `Delete ${fmtInt(n)} sessions?`,
  deleteCopiesN: (n: number, size: string) => `Delete their stored copies too · ${fmtCount(n, 'dataset')} · ${size}`,
  deleted: (name: string) => `Deleted ${name}`,
  deletedFreed: (name: string, size: string) => `Deleted ${name} · ${size} freed`,
  deletedN: (n: number, size: string | null) => (size ? `Deleted ${fmtInt(n)} sessions · ${size} freed` : `Deleted ${fmtInt(n)} sessions`),
  cancel: 'Cancel',
  deleteBtn: 'Delete',
  undo: 'Undo',
  // resume
  bootLoading: (name: string, done: number | null, total: number | null) => (total ? `Loading ${name} · ${done == null ? fmtSize(total) : sizePair(done, total)}` : `Loading ${name}`),
  stepsSince: (labels: string[]) => {
    const shown = labels.slice(0, 3).join(', ');
    return `${fmtCount(labels.length, 'step')} since the last save · ${firstAnd(shown, labels.length - 3)}`;
  },
  fromSource: (n: number) => `Opened from the source · ${fmtCount(n, 'step')} to replay`,
  sclabChanged: (was: string, now: string) => `Recorded with sclab ${was} · now ${now} · results can differ`,
  replay: 'Replay',
  discard: 'Discard',
  replaying: 'Replaying steps',
  replayLine: (i: number, n: number, label: string) => `Replaying ${i}/${n} · ${label}`,
  replayed: (n: number) => `Replayed ${fmtCount(n, 'step')}`,
  discarded: (n: number) => `Discarded ${fmtCount(n, 'step')}`,
  replayStopped: (label: string, prev: string) => `Replay stopped at ${label} · data as of ${prev}`,
  openLog: 'Open log',
  busyStep: 'Unavailable while a step runs',
  viewOnly: 'Not available in view only',
  notInDataset: (names: string[]) => `Not in this dataset: ${names.join(', ')}`,
  // failures
  folderRefused: (name: string, folder: string) => `Can't load ${name} · ${folder} isn't allowed`,
  newer: 'Saved by a newer sclab-web · reload to update',
  unreadable: "Can't read this session",
  withoutIt: 'Resume without it',
  /** invented (no spec string): a Resume whose load didn't start, a write another tab got ahead of */
  notReady: 'Python not ready',
  notLoaded: 'not loaded',
  noDatasets: 'its datasets were removed',
  unnamed: 'Unnamed session',
  notReplayed: (why: string) => `Steps not replayed · ${why}`,
  otherData: 'recorded on other data',
  newerData: 'the data has steps since',
  cantReplay: (label: string) => `can't replay ${label}`,
  noCopy: 'no stored copy',
  otherTabSaved: 'another tab saved this session since',
  reload: 'Reload',
  retry: 'Retry',
  // ?session=
  notFound: 'Session not found · deleted, or made in another browser',
  onKernel: "Can't resume on a Jupyter kernel · use Python in this browser",
  dismiss: 'Dismiss',
  // a second tab
  heldBanner: (when: string) => `This session is open in another tab · view only here · as saved ${when}`,
  otherClosed: 'The other tab closed',
  openCopy: 'Open a copy',
  resumeHere: 'Resume here',
  openedCopy: (name: string) => `Opened a copy · ${name}`,
  // the save state
  savedAgo: (ms: number) => `Session saved ${agoText(ms)}`,
  saving: 'Saving session…',
  savedLeft: (ms: number, left: string) => `Session saved ${agoText(ms)} · ${left} left`,
  notSaved: 'Session not saved',
  queuedAfterSave: 'Queued · after the save',
  // the popover
  savedAt: (when: string, where: string) => `Saved ${when} · ${where}`,
  inBrowser: 'in this browser',
  inFolder: (folder: string) => `in ${folder}`,
  pending: (n: number) => `${fmtCount(n, 'step')} since the last save · recorded for replay`,
  storageLine: (used: string, quota: string, left: string) => `${used} of ${quota} used · ${left} left`,
  manage: 'Manage storage',
  allSessions: 'All sessions →',
  // save errors
  diskFull: 'Not saved · the disk is full',
  notSavedWhy: (reason: string) => `Not saved · ${reason}`,
  // storage hints
  low: (used: string, left: string) => `Browser storage low · ${used} used · ${left} left · delete old sessions or copies`,
  full: (used: string, left: string) => `Browser storage full · ${used} used · ${left} left · delete old sessions or copies`,
  usageLeft: (left: string) => `· ${left} left`,
  usageAdvice: '· delete old sessions or copies',
  // Datasets › Sessions
  filter: 'Filter sessions',
  empty: 'No sessions yet',
  noMatch: 'No sessions match',
  clearFilter: 'Clear filter',
  colName: 'Name',
  colDatasets: 'Datasets',
  colStep: 'Last step',
  colOpened: 'Last opened',
  colSize: 'Size',
  outside: (n: number, size: string) => `${fmtCount(n, 'stored copy', 'stored copies')} outside sessions · ${size}`,
  show: 'Show',
  selected: (n: number) => `${fmtInt(n)} selected`,
  clearSelection: 'Clear selection',
  selectAll: 'Select all',
  selectName: (name: string) => `Select ${name}`,
  // local-only items
  thisComputer: 'This computer',
  thisComputerTip: 'Works on this computer only',
  nameEmpty: "Name can't be empty",
  // the browser tab's title
  title: (name: string | null) => (name ? `${name} · sclab` : 'sclab'),
  /** Settings › Troubleshoot's count */
  count: (n: number) => fmtCount(n, 'session'),
};

/** "just now", "2 min ago", "3 h ago" (fmtAgo's, lower case first). */
export function agoText(ms: number): string {
  const t = fmtAgo(ms);
  return t === 'Just now' ? 'just now' : t;
}

// ---------------------------------------------------------------- ids

/** Lower-case Crockford base32: no i, l, o, u. */
export const B32 = '0123456789abcdefghjkmnpqrstvwxyz';
const B32_RE = '[0-9abcdefghjkmnpqrstvwxyz]';

/** `n` random base32 characters (5 bits each: 20 → 100 bits). */
export function randomB32(n: number, fill: (a: Uint8Array<ArrayBuffer>) => Uint8Array = (a) => globalThis.crypto.getRandomValues(a)): string {
  const bytes = fill(new Uint8Array(n));
  let s = '';
  for (let i = 0; i < n; i++) s += B32[bytes[i] & 31];
  return s;
}

/** A new session id: `s-` + 20 characters. Made in the browser, unchanged by sync. */
export const newSessionId = (fill?: (a: Uint8Array<ArrayBuffer>) => Uint8Array) => `s-${randomB32(20, fill)}`;
export const isSessionId = (id: unknown): id is string => typeof id === 'string' && new RegExp(`^s-${B32_RE}{20}$`).test(id);

/** A new stored copy's id: `ds-` + 20 characters, unique across browsers (the old `ds-<page>-<n>` ids still read). */
export const newCopyId = (fill?: (a: Uint8Array<ArrayBuffer>) => Uint8Array) => `ds-${randomB32(20, fill)}`;
export const isNewCopyId = (id: string) => new RegExp(`^ds-${B32_RE}{20}$`).test(id);

/** This browser's id in a record (`device`): `dv-` + 20 characters. */
export const newDeviceId = (fill?: (a: Uint8Array<ArrayBuffer>) => Uint8Array) => `dv-${randomB32(20, fill)}`;
export const isDeviceId = (id: unknown): id is string => typeof id === 'string' && new RegExp(`^dv-${B32_RE}{20}$`).test(id);

// ---------------------------------------------------------------- the record

/** A plot tab: a cell plot or a Genes tab as a view link holds it (v1 `k` and `s`); a result tab: its kind and its
 *  descriptor (the result's key and the view's own state). */
export type SessionTab =
  | { k: 'plot'; s: Partial<PlotControls> }
  | { k: 'genes'; s: LinkGenes }
  | { k: ResultTabKind; d: Record<string, unknown> };

export const RESULT_TAB_KINDS = ['volcano', 'dot', 'enrichment', 'profile', 'peaks', 'pca', 'variance', 'expr', 'fitpreview', 'start'] as const;
export type ResultTabKind = (typeof RESULT_TAB_KINDS)[number];

/** A Select tab filter card as kept (its open state too). */
export type SessionFilter = FilterCard;

/** One dataset's UI state. */
export interface SessionUi {
  tabs: SessionTab[];
  /** the tab in view: 'main', or a position in `tabs` */
  tab: 'main' | number;
  /** the main plot: `s` (its controls), and whether it follows the data and the color, and was edited by hand */
  main: { s: Partial<PlotControls>; followData: boolean; followColor: boolean; handEdited: boolean } | null;
  filters: SessionFilter[];
  /** the inspector tab, the step panel open, the workflow chosen (its name) */
  inspector: string;
  step: string;
  workflow: string;
  /** step panel values the user set (they differ from step.panel_state's), by step item */
  values: Record<string, Record<string, unknown>>;
}

/** What a session knows of a dataset besides its entry id: its name when last saved, a content fingerprint (sclab's
 *  content signature; null: not signed) and its source as a label (never a URL with a query, never a key). */
export interface SessionRef {
  name: string;
  fp: string | null;
  source: { kind: string; label: string } | null;
}

export interface SessionRecord {
  v: number;
  id: string;
  name: string;
  name_auto: boolean;
  /** ISO 8601 */
  created: string;
  updated: string;
  /** the record's revision: +1 at every write (sync compares it) */
  rev: number;
  /** the browser that wrote it last (newDeviceId) */
  device: string;
  /** versions at the last save */
  app: string;
  sclab: string;
  /** dataset entries (records' ids), in the switcher's order */
  datasets: string[];
  front: string | null;
  refs: Record<string, SessionRef>;
  last_step: { label: string; dataset: string; at: string } | null;
  ui: Record<string, SessionUi>;
  /** reserved for sync: null in phase 1 */
  sync: null;
  /** what works on this computer only: each copy's place, the folder's marker (its `created`); never synced */
  local: { places: Record<string, 'browser' | 'folder'>; folder: string | null };
}

export type ReadResult = { ok: true; record: SessionRecord } | { ok: false; why: 'newer' | 'unreadable' };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isIso = (v: unknown): v is string => isStr(v) && Number.isFinite(Date.parse(v));
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : []);

function tabIn(v: unknown): SessionTab | null {
  if (!isObj(v) || !isStr(v.k)) return null;
  if (v.k === 'plot') {
    const s = plotIn(v.s ?? {});
    return s ? { k: 'plot', s } : null;
  }
  if (v.k === 'genes') {
    const s = genesIn(v.s);
    return s ? { k: 'genes', s } : null;
  }
  if ((RESULT_TAB_KINDS as readonly string[]).includes(v.k) && isObj(v.d)) {
    try {
      return { k: v.k as ResultTabKind, d: JSON.parse(JSON.stringify(v.d)) as Obj };
    } catch {
      return null;
    }
  }
  return null;
}

function filterIn(v: unknown): SessionFilter | null {
  if (!isObj(v) || !isStr(v.column)) return null;
  const open = v.open === true;
  if (v.t === 'cat' || v.t === 'bool') return { column: v.column, t: v.t, values: strList(v.values), open };
  if (v.t === 'num') {
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const init = Array.isArray(v.init) && v.init.length === 2 ? ([n(v.init[0]), n(v.init[1])] as [number | null, number | null]) : undefined;
    return { column: v.column, t: 'num', lo: n(v.lo), hi: n(v.hi), open, ...(init ? { init } : {}) };
  }
  return null;
}

function uiIn(v: unknown): SessionUi | null {
  if (!isObj(v)) return null;
  const tabs = (Array.isArray(v.tabs) ? v.tabs : []).map(tabIn).filter((t): t is SessionTab => !!t);
  const tab = v.tab === 'main' || !(typeof v.tab === 'number' && Number.isInteger(v.tab) && v.tab >= 0 && v.tab < tabs.length) ? 'main' : v.tab;
  let main: SessionUi['main'] = null;
  if (isObj(v.main)) {
    const s = plotIn(v.main.s ?? {});
    if (s) main = { s, followData: v.main.followData !== false, followColor: v.main.followColor !== false, handEdited: v.main.handEdited === true };
  }
  const values: SessionUi['values'] = {};
  if (isObj(v.values)) for (const [k, x] of Object.entries(v.values)) if (isObj(x)) values[k] = x;
  return {
    tabs,
    tab,
    main,
    filters: (Array.isArray(v.filters) ? v.filters : []).map(filterIn).filter((f): f is SessionFilter => !!f),
    inspector: isStr(v.inspector) ? v.inspector : 'step',
    step: isStr(v.step) ? v.step : '',
    workflow: isStr(v.workflow) ? v.workflow : '',
    values,
  };
}

function refIn(v: unknown): SessionRef | null {
  if (!isObj(v) || !isStr(v.name)) return null;
  const src = isObj(v.source) && isStr(v.source.kind) && isStr(v.source.label) ? { kind: v.source.kind, label: plainLabel(v.source.label) } : null;
  return { name: v.name, fp: isStr(v.fp) ? v.fp : null, source: src };
}

/** Read a record as stored: a higher `v` is refused (`newer`), anything unreadable is `unreadable`. An older `v` would
 *  be read and written back in the current form (none exists yet). Unknown fields are dropped. */
export function readSession(raw: unknown): ReadResult {
  let x = raw;
  if (typeof x === 'string') {
    try {
      x = JSON.parse(x);
    } catch {
      return { ok: false, why: 'unreadable' };
    }
  }
  if (!isObj(x)) return { ok: false, why: 'unreadable' };
  if (typeof x.v === 'number' && Number.isInteger(x.v) && x.v > SESSION_V) return { ok: false, why: 'newer' };
  if (x.v !== SESSION_V || !isSessionId(x.id) || !isStr(x.name) || !isIso(x.created) || !isIso(x.updated)) return { ok: false, why: 'unreadable' };
  const datasets = [...new Set(strList(x.datasets))];
  const ui: Record<string, SessionUi> = {};
  if (isObj(x.ui)) for (const [k, u] of Object.entries(x.ui)) {
    const r = uiIn(u);
    if (r && datasets.includes(k)) ui[k] = r;
  }
  const refs: Record<string, SessionRef> = {};
  if (isObj(x.refs)) for (const [k, r] of Object.entries(x.refs)) {
    const ref = refIn(r);
    if (ref && datasets.includes(k)) refs[k] = ref;
  }
  const ls = x.last_step;
  const local = isObj(x.local) ? x.local : {};
  const places: Record<string, 'browser' | 'folder'> = {};
  if (isObj(local.places)) for (const [k, p] of Object.entries(local.places)) if (p === 'browser' || p === 'folder') places[k] = p;
  return {
    ok: true,
    record: {
      v: SESSION_V,
      id: x.id,
      name: x.name.slice(0, SESSION_NAME_MAX),
      name_auto: x.name_auto !== false,
      created: x.created,
      updated: x.updated,
      rev: typeof x.rev === 'number' && Number.isInteger(x.rev) && x.rev >= 0 ? x.rev : 0,
      device: isDeviceId(x.device) ? x.device : '',
      app: isStr(x.app) ? x.app : '',
      sclab: isStr(x.sclab) ? x.sclab : '',
      datasets,
      front: isStr(x.front) && datasets.includes(x.front) ? x.front : (datasets[0] ?? null),
      refs,
      last_step: isObj(ls) && isStr(ls.label) && isStr(ls.dataset) && isIso(ls.at) ? { label: ls.label, dataset: ls.dataset, at: ls.at } : null,
      ui,
      sync: null,
      local: { places, folder: isStr(local.folder) ? local.folder : null },
    },
  };
}

/** The record as written: secrets and URL queries scrubbed from everything but `local`, the keys in a fixed order. */
export function writeSession(r: SessionRecord): string {
  const out = {
    v: SESSION_V,
    id: r.id,
    name: r.name.slice(0, SESSION_NAME_MAX),
    name_auto: r.name_auto,
    created: r.created,
    updated: r.updated,
    rev: r.rev,
    device: r.device,
    app: r.app,
    sclab: r.sclab,
    datasets: r.datasets,
    front: r.front,
    refs: Object.fromEntries(Object.entries(r.refs).map(([k, ref]) => [k, { ...ref, source: ref.source ? { kind: ref.source.kind, label: plainLabel(ref.source.label) } : null }])),
    last_step: r.last_step,
    ui: scrub(r.ui),
    sync: null,
    local: { places: r.local.places, folder: r.local.folder },
  };
  return JSON.stringify(out);
}

/** A source's label as a record keeps it: a URL without its user info, query or fragment. */
export function plainLabel(label: string): string {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(label)) return label;
  return label.replace(/\/\/[^/@]*@/, '//').split(/[?#]/)[0];
}

const SECRET_KEY = /(secret|token|password|passwd|credential|authorization|presigned|signed_?url|access_?key|api_?key|private_?key|signature)/i;
const URL_QUERY = /[a-z][a-z0-9+.-]*:\/\/[^\s"]*[?#]/i;
const SIGNED_PARAM = /[?&](x-amz-[a-z-]+|signature|awsaccesskeyid|sig|se|sp|sv|token|expires)=/i;

/** What in a record (as written) looks secret: a key named like a token or a key, a URL with a query or fragment, a
 *  signed URL's parameters. Their paths ("ui.e1.values.x.token"); [] when clean. `local` is skipped only for its
 *  places and folder marker (it names nothing secret either). */
export function findSecrets(x: unknown, path = ''): string[] {
  const out: string[] = [];
  if (Array.isArray(x)) x.forEach((v, i) => out.push(...findSecrets(v, `${path}[${i}]`)));
  else if (isObj(x)) {
    for (const [k, v] of Object.entries(x)) {
      const p = path ? `${path}.${k}` : k;
      if (SECRET_KEY.test(k)) out.push(p);
      out.push(...findSecrets(v, p));
    }
  } else if (typeof x === 'string' && (URL_QUERY.test(x) || SIGNED_PARAM.test(x))) out.push(path);
  return out;
}

// ---------------------------------------------------------------- naming

/** The automatic name: the first dataset's name, "pbmc-12k and 2 more" for several; " (2)", " (3)" when another session
 *  has it (`taken`, case-insensitive). */
export function autoName(names: readonly string[], taken: readonly string[] = []): string {
  const base = names.length ? firstAnd(names[0], names.length - 1) : 'Session';
  const used = (n: string) => taken.some((t) => t.toLowerCase() === n.toLowerCase());
  if (!used(base)) return base;
  for (let i = 2; ; i++) if (!used(`${base} (${i})`)) return `${base} (${i})`;
}

/** A rename: '' when fine, else the error ("Name can't be empty"). Any name allowed otherwise (two sessions may share
 *  one); cut at 80 characters. */
export function renameError(text: string): string {
  return text.trim() ? '' : SESSION_TEXT.nameEmpty;
}

// ---------------------------------------------------------------- what a row shows

/** What a session's dataset shows of itself (its entry's name and shape). */
export interface RefShown {
  name: string;
  shape: [number, number] | null;
}

/** Line 2's data part on the start page: an automatic name of one dataset shows its shape; several "3 datasets"
 *  (tooltip: their names); a renamed session names the first dataset ("pbmc-12k and 2 more"). */
export function dataText(rec: SessionRecord, of: (entry: string) => RefShown | undefined): { text: string; tip: string } {
  const shown = rec.datasets.map((id) => of(id) ?? (rec.refs[id] ? { name: rec.refs[id].name, shape: null } : undefined)).filter((x): x is RefShown => !!x);
  const names = shown.map((d) => d.name);
  if (!shown.length) return { text: SESSION_TEXT.nDatasets(0), tip: '' };
  if (rec.name_auto) {
    if (shown.length === 1) {
      const s = shown[0].shape;
      return { text: s ? `${fmtInt(s[0])} × ${fmtInt(s[1])}` : shown[0].name, tip: '' };
    }
    return { text: SESSION_TEXT.nDatasets(shown.length), tip: names.join(', ') };
  }
  return { text: firstAnd(names[0], names.length - 1), tip: names.length > 1 ? names.join(', ') : '' };
}

/** The Sessions table's Datasets cell: "pbmc-12k", "pbmc-12k and 2 more" (tooltip: all names). */
export function datasetsCell(rec: SessionRecord, of: (entry: string) => RefShown | undefined): { text: string; tip: string } {
  const names = rec.datasets.map((id) => of(id)?.name ?? rec.refs[id]?.name).filter((n): n is string => !!n);
  if (!names.length) return { text: '—', tip: '' };
  return { text: firstAnd(names[0], names.length - 1), tip: names.join(', ') };
}

/** The last step's label, or "No steps yet". */
export const stepText = (rec: SessionRecord) => rec.last_step?.label ?? SESSION_TEXT.noSteps;

/** The day a row shows (`updated`). */
export const sessionDay = (rec: SessionRecord) => dayText(rec.updated);

// ---------------------------------------------------------------- the start page's lists

/** Most recently used first, then by name. */
export function byRecent(list: readonly SessionRecord[]): SessionRecord[] {
  return [...list].sort((a, b) => b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name));
}

/** The card: the first `max` sessions by use, the footer's text (`All 12 sessions →` above `max`, else `Sessions →`). */
export function recentList(list: readonly SessionRecord[], max = SESSIONS_MAX): { rows: SessionRecord[]; total: number; footer: string } {
  const all = byRecent(list);
  return { rows: all.slice(0, max), total: all.length, footer: all.length > max ? SESSION_TEXT.all(all.length) : SESSION_TEXT.allLink };
}

/** The entries any session holds. */
export function heldEntries(list: readonly SessionRecord[]): Set<string> {
  return new Set(list.flatMap((s) => s.datasets));
}

/** Stored datasets without repeats: the rows whose entry no session holds (`entryOf`: a row's entry id). */
export function outsideSessions<T>(rows: readonly T[], sessions: readonly SessionRecord[], entryOf: (row: T) => string): T[] {
  const held = heldEntries(sessions);
  return rows.filter((r) => !held.has(entryOf(r)));
}

// ---------------------------------------------------------------- delete

/** A dataset's stored copy as the plan sees it: null when it has none to delete (view-only data, a lost copy). */
export interface CopyFacts {
  name: string;
  bytes: number;
  /** steps recorded since the copy (they are lost with it) */
  unsaved: boolean;
}

export interface DeletePlan {
  /** the copies the checkbox deletes (entries no other session holds) */
  copies: { entry: string; name: string; bytes: number }[];
  bytes: number;
  /** "Bladder is in another session · its copy stays" */
  shared: string[];
  /** "pbmc-12k has unsaved changes · they're lost" (shown with the checkbox on) */
  unsaved: string[];
}

/** What deleting `del` with its copies would delete: only copies that no other session holds. */
export function deletePlan(del: readonly SessionRecord[], all: readonly SessionRecord[], copyOf: (entry: string) => CopyFacts | null): DeletePlan {
  const ids = new Set(del.map((s) => s.id));
  const others = heldEntries(all.filter((s) => !ids.has(s.id)));
  const seen = new Set<string>();
  const plan: DeletePlan = { copies: [], bytes: 0, shared: [], unsaved: [] };
  for (const s of del) {
    for (const entry of s.datasets) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      const c = copyOf(entry);
      if (!c) continue;
      if (others.has(entry)) {
        plan.shared.push(c.name);
        continue;
      }
      plan.copies.push({ entry, name: c.name, bytes: c.bytes });
      plan.bytes += c.bytes;
      if (c.unsaved) plan.unsaved.push(c.name);
    }
  }
  return plan;
}

// ---------------------------------------------------------------- storage hints

export type HintLevel = 'low' | 'full';

export interface StorageFacts {
  usage: number | null;
  quota: number | null;
  /** the open datasets' stored size together */
  openStored: number;
  /** what the next save writes (the dataset in front's size) */
  nextSave: number;
  /** a save failed for want of room (until one works) */
  failedRoom: boolean;
}

export interface StorageHint {
  level: HintLevel;
  used: number;
  left: number;
  quota: number;
}

/** The hint's level (spec §9): none when the browser gives no quota. */
export function storageHint(f: StorageFacts): StorageHint | null {
  if (f.usage == null || f.quota == null || !(f.quota > 0)) return null;
  const left = Math.max(0, f.quota - f.usage);
  const base = { used: f.usage, left, quota: f.quota };
  if (f.failedRoom || left < STORAGE_FULL_FACTOR * Math.max(0, f.nextSave)) return { level: 'full', ...base };
  if (left < Math.max(STORAGE_LOW_BYTES, STORAGE_LOW_FACTOR * Math.max(0, f.openStored))) return { level: 'low', ...base };
  return null;
}

/** The hint's text: "Browser storage low · 9.1 GB used · 1.8 GB left · delete old sessions or copies". */
export function hintText(h: StorageHint): string {
  return h.level === 'full' ? SESSION_TEXT.full(gbText(h.used), gbText(h.left)) : SESSION_TEXT.low(gbText(h.used), gbText(h.left));
}

// ---------------------------------------------------------------- steps since the last save

/** Steps kept for replay in a dataset's entry: the History entries since its copy, the sclab that recorded them. */
export interface PendingSteps {
  steps: HistoryEntry[];
  sclab: string;
  /** what they follow: the stored copy, or the source (no copy yet); offered only on data read from the same */
  from?: 'copy' | 'source';
}

/** A History entry that changed the data (cancelled and failed runs changed nothing). */
export const succeeded = (e: HistoryEntry) => !e.status || e.status === 'success';

/** An entry a copy can't be followed by a replay of: Start over, Keep / Drop or Label on a cell mask (the mask isn't
 *  kept), a change made outside the app. Such a step is followed by a copy at once, so `pending` never holds one. */
export function nonReplayable(e: HistoryEntry): boolean {
  return e.step === STARTED_OVER || e.step === OUTSIDE_STEP || hasMask(e.params);
}

function hasMask(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(hasMask);
  if (isObj(v)) return Object.entries(v).some(([k, x]) => (k === 'mask' && x != null && x !== false) || hasMask(x));
  return false;
}

/** The steps a copy lacks: the successful entries of `history` after the first `base` successful ones. */
export function pendingFrom(history: readonly HistoryEntry[], base: number): HistoryEntry[] {
  const ok = history.filter(succeeded);
  return base < 0 ? ok : ok.slice(base);
}

/** The banner's text for `labels` (the History labels of the steps). */
export function offerText(labels: string[], fromSource: boolean): string {
  return fromSource ? SESSION_TEXT.fromSource(labels.length) : SESSION_TEXT.stepsSince(labels);
}

/** The second line when sclab changed since the steps were recorded ('' when the same, or either is unknown). */
export function sclabLine(was: string, now: string): string {
  return was && now && was !== now ? SESSION_TEXT.sclabChanged(was, now) : '';
}

// ---------------------------------------------------------------- the save state

export type SaveState = 'saved' | 'saving' | 'low' | 'unsaved' | 'hidden';

/** The top bar's text for a state. `ago`: ms since the last save; `left`: the storage left (low). */
export function saveText(state: SaveState, ago: number, left = 0): string {
  if (state === 'saving') return SESSION_TEXT.saving;
  if (state === 'unsaved') return SESSION_TEXT.notSaved;
  if (state === 'low') return SESSION_TEXT.savedLeft(ago, gbText(left));
  if (state === 'saved') return SESSION_TEXT.savedAgo(ago);
  return '';
}
