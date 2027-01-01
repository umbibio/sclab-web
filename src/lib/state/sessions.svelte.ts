// Sessions, phase 1 (docs/contracts/sessions.md; Mockups layouts/specs/sessions.md): this tab's session (the datasets
// open together, the one in front, their plot tabs, filter cards, panels and step values), saved by itself, listed on
// the start page and Datasets › Sessions, resumed from there or `?session=<id>`. Python in this browser only: on a
// Jupyter kernel, in the viewer or without browser storage no session is made.
//
// What is saved when: the record after a 1 s pause on every change and at once when the page hides (the store,
// storage/sessionStore.ts); a step's History entry into its dataset entry's `pendingSteps` as it succeeds; the
// current dataset's stored copy after 20 s idle, at most every 3 min (SESSION_TIMING), and at once after a step a copy
// can't be followed by a replay of (Start over, Keep / Drop / Label on a cell mask, Changed outside the app). One tab
// per session (storage/sessionLock.ts): a second tab opens it view only.
import { untrack } from 'svelte';
import type { HistoryEntry } from '../backend';
import { FILES_TEXT, replayRefusal } from '../files';
import { copyName } from '../pages';
import {
  autoName,
  byRecent,
  DELETE_COPIES_DEFAULT,
  deletePlan,
  gbText,
  heldEntries,
  hintText,
  isSessionId,
  newDeviceId,
  isDeviceId,
  newSessionId,
  nonReplayable,
  pendingFrom,
  RESULT_TAB_KINDS,
  SESSION_NAME_MAX,
  SESSION_TEXT as T,
  SESSION_TIMING,
  SESSION_V,
  writeSession,
  offerText,
  saveText,
  storageHint,
  succeeded,
  type DeletePlan,
  type PendingSteps,
  type RefShown,
  type SaveState,
  type SessionRecord,
  type SessionTab,
  type SessionUi,
  type StorageHint,
} from '../sessions';
import { BACKING_TEXT } from '../storage/backing';
import { START_TEXT } from '../startPage';
import { DSP_TEXT, reloadSource, whenText, type DatasetEntry } from '../storage/records';
import { browserLockEnv, SessionLock } from '../storage/sessionLock';
import { defaultSessionStore, LocalSessionStore, memoryStorage, SESSION_KEY_PREFIX, type BadSession, type SessionStore } from '../storage/sessionStore';
import { viewerMode } from '../viewer/mode';
import { browserCopies } from './browserCopies.svelte';
import { dataset } from './dataset.svelte';
import { datasets, type DsRecord } from './datasets.svelte';
import { datasetsPage, type DsRow } from './datasetsPage.svelte';
import { checkEntryFiles } from './files.svelte';
import { log } from './log.svelte';
import { freshControls, MAIN, plots, type NewTab, type PlotTab } from './plots.svelte';
import { queue } from './queue.svelte';
import { records } from './records.svelte';
import { results } from './results.svelte';
import { isUsesR, R_TEXT } from './rMethods.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { PLACE_TEXT, storagePlace } from './storagePlace.svelte';
import { localFolders } from './localFolders.svelte';
import { toasts } from './toasts.svelte';
import { offerDownload, REPLAY_DL_TEXT, replayDownloadFor, type ReplayDownload } from './replayDownload';
import { ITABS, ui, type ITab } from './ui.svelte';
import { plotDiff } from './viewLink';
import { viewLinks } from './viewLinks.svelte';
import { views } from './views.svelte';
import { workflows } from './workflows.svelte';

const DEVICE_KEY = 'sclab.device';

/** This browser's id in the records it writes (kept by Reset app state, troubleshoot.ts KEPT_KEYS). */
function deviceId(): string {
  try {
    const had = globalThis.localStorage?.getItem(DEVICE_KEY);
    if (isDeviceId(had)) return had;
    const id = newDeviceId();
    globalThis.localStorage?.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return newDeviceId();
  }
}

/** Steps since the last save, offered for replay on the dataset in view (the banner). */
export interface Offer {
  entry: string;
  steps: HistoryEntry[];
  sclab: string;
  from: 'copy' | 'source';
}

/** An action on a failure or an error (a row's, the boot screen's, the popover's). */
export interface SessionAct {
  label: string;
  run: () => void;
  kind: 'primary' | 'secondary';
}

/** A Resume that failed: its text in place of line 2 (a start row) or under the boot phases, its actions. */
export interface ResumeFailure {
  id: string;
  text: string;
  actions: SessionAct[];
}

/** A save that failed: the reason and its action (the popover's row 4 and the one toast). */
export interface SaveError {
  text: string;
  action: { label: string; run: () => void };
  room: boolean;
}

/** Its source can be read again without asking: a URL, a server file, S3, or a source this page still holds. */
function canReopen(e: DatasetEntry, row: DsRow | null): boolean {
  return !!row?.r?.source || !!reloadSource(e.source) || e.source?.kind === 's3' || !!datasetsPage.localRef(e);
}

/** A failed Resume's way to the data of an entry that can't load: Open source again only where the source really
 *  reopens; a picked file (not in this page any more): Locate file… (the chooser; same name and size, else asked);
 *  else Open… (the chooser). Each one acts at once or says why. `missing`: the source itself isn't there. */
function sourceWay(e: DatasetEntry, row: DsRow, missing = false): SessionAct {
  if (!missing && canReopen(e, row)) return { label: BACKING_TEXT.openSource, run: () => void datasetsPage.openSourceAgain(row), kind: 'primary' };
  if (e.source?.kind === 'file') return { label: BACKING_TEXT.locate, run: () => void datasetsPage.locate(row), kind: 'primary' };
  return { label: BACKING_TEXT.open, run: () => void datasetsPage.chooseFile(row, false), kind: 'primary' };
}

/** The folder's name in a save error; none known (the folder never read in this page): "the folder" (invented). */
const folderName = () => storagePlace.name || 'the folder';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
const appVersion = () => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '');

class Sessions {
  /** every session in this browser, as last read (bad ones apart) */
  list = $state.raw<SessionRecord[]>([]);
  bad = $state.raw<BadSession[]>([]);
  /** the sessions other tabs hold */
  others = $state.raw<Set<string>>(new Set());
  /** this tab's session (null: none open) */
  active = $state<SessionRecord | null>(null);
  /** a session another tab holds, open here view only (`closed`: that tab closed; Resume here) */
  held = $state<{ id: string; name: string; saved: string; closed: boolean } | null>(null);
  /** steps since the last save of the dataset in view, offered for replay */
  offer = $state<Offer | null>(null);
  /** a replay running (the banner hides) */
  replaying = $state(false);
  /** the last save of the session's copy (ms) */
  savedAt = $state<number | null>(null);
  /** a copy being written; `long`: for over 2 s ("Saving session…") */
  writing = $state(false);
  writingLong = $state(false);
  saveError = $state<SaveError | null>(null);
  /** a Resume under way (its id) and one that failed */
  resuming = $state<string | null>(null);
  failure = $state<ResumeFailure | null>(null);
  /** `?session=`: the boot screen shows the session's name while it resumes */
  boot = $state<{ id: string; name: string } | null>(null);
  /** the start page's band from the address ("Session not found", "Can't resume on a Jupyter kernel") */
  band = $state<'notfound' | 'kernel' | null>(null);
  /** the delete dialog: the sessions, the checkbox */
  deleting = $state<{ ids: string[]; copies: boolean } | null>(null);
  /** a rename in place: where it shows ('start', 'table', 'pop') */
  renaming = $state<{ id: string; text: string; error: string; at: 'start' | 'table' | 'pop' } | null>(null);
  /** the Datasets page's view and the Sessions table's state */
  page = $state<'datasets' | 'sessions'>('datasets');
  filter = $state('');
  sort = $state<{ by: 'opened' | 'size'; desc: boolean }>({ by: 'opened', desc: true });
  picked = $state<string[]>([]);
  menu = $state<string | null>(null);
  /** the top bar's popover */
  popover = $state(false);
  /** tests: the clock */
  clock = () => Date.now();

  private storeMade: SessionStore | null | undefined;
  lock = new SessionLock(browserLockEnv());
  private device = deviceId();
  /** UI state to apply when its dataset is next current (a Resume), by entry */
  private pendingUi = new Map<string, SessionUi>();
  /** held while steps wait for a replay: applied after Replay, dropped on Discard */
  private heldUi: { entry: string; ui: SessionUi; tabs: string[] } | null = null;
  /** History length seen per session dataset (a step succeeding is one more) */
  private seen = new Map<string, number>();
  /** the last copy per session dataset (ms), the datasets whose copy is due at once */
  private lastCopy = new Map<string, number>();
  private urgent = new Set<string>();
  private lastFail = 0;
  private lastInput = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastSig = '';
  private ticker: ReturnType<typeof setInterval> | null = null;
  private started = false;
  /** entries the user removed while this session was open (not kept from the record) */
  private dropped = new Set<string>();
  private failedRoom = false;
  /** why the front dataset's Load didn't start ('' it did) */
  private loadBlock = '';
  /** a Resume's front dataset while it loads (its UI state applied once the load is over) */
  private resumeFront: string | null = null;
  /** a session resumed whose front dataset didn't load: not saved, kept while its failure shows (its actions open the
   *  data into it: `unloadedFront`), dropped without a write otherwise */
  private unloaded: string | null = null;
  private unloadedFront: string | null = null;
  /** datasets opened in this session with no copy yet: their first copy is written at once (a reload then resumes) */
  private firstCopy = new Set<string>();
  /** entries whose recorded steps couldn't be offered: left as they are while their data is open */
  private kept = new Set<string>();
  /** the mock's `held=`: the session another tab holds (closed: that tab closes as soon as this one opens it) */
  private mockHeld: { id: string; closed: boolean } | null = null;
  /** the mock's store (raw writes for `sessionfail=newer|unreadable`) and its `sessionfail=permission|source` */
  private mockMem = memoryStorage();
  private mockFail: { id: string; kind: 'permission' | 'source' } | null = null;

  // ---------------------------------------------------------------- where and whether

  /** The store: memory for the mock backend (its copies are in memory too), else OPFS or localStorage. */
  get store(): SessionStore | null {
    if (this.storeMade === undefined) this.storeMade = runtime.backend.kind === 'mock' ? new LocalSessionStore(this.mockMem, 'memory') : defaultSessionStore();
    return this.storeMade;
  }

  /** Tests: another store. */
  useStore(s: SessionStore | null) {
    this.storeMade = s;
  }

  /** Sessions work here: Python in this browser (or the mock), browser storage, the full app. */
  get enabled(): boolean {
    return !!this.store && !viewerMode.on && runtime.backend.kind !== 'kernel';
  }

  // ---------------------------------------------------------------- start

  /** The page started: `?session=` read, the list read, the hooks on. */
  async start(search = typeof location !== 'undefined' ? location.search : '') {
    if (this.started) return;
    this.started = true;
    datasets.sessionHooks = { leaving: (r) => this.leaving(r), entered: (r, how) => this.entered(r, how), saved: () => this.showsSaved };
    this.lock.listen(() => void this.refresh());
    if (typeof window !== 'undefined') {
      const input = () => (this.lastInput = this.clock());
      for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, input, { passive: true, capture: true });
      // the page hides: the record at once (the steps are in the entries already)
      window.addEventListener('pagehide', () => void this.saveRecord());
      document.addEventListener?.('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void this.saveRecord();
      });
    }
    this.ticker = setInterval(() => this.tick(), 1000);
    const q = new URLSearchParams(search);
    if (runtime.backend.kind === 'mock') await this.seedMock(q);
    const id = q.get('session');
    if (id !== null) await this.fromAddress(id);
    await this.refresh();
  }

  /** `?session=<id>`: resumed on the boot screen; unknown or on a kernel: the start page's band, the address cleaned. */
  private async fromAddress(id: string) {
    if (runtime.backend.kind === 'kernel' || viewerMode.on) {
      this.band = runtime.backend.kind === 'kernel' ? 'kernel' : null;
      this.setAddress(null);
      return;
    }
    const got = isSessionId(id) && this.store ? await this.store.get(id).catch(() => null) : null;
    if (!got) {
      this.band = 'notfound';
      this.setAddress(null);
      return;
    }
    this.boot = { id, name: got.ok ? got.record.name : '' };
    ui.bootReturn = 'picker';
    ui.screen = 'boot';
    void (async () => {
      while (runtime.status === 'booting') await sleep(100);
      if (runtime.status !== 'ready') return; // the boot failure as it is
      await this.resume(id);
    })();
  }

  /** Mock switches (shots, UI tests): `sessions=N` that many sessions over the `stored=` copies, `pending=N` steps
   *  since the first one's last save, `held=1|closed` the first one held by another tab (that tab closed). */
  private async seedMock(q: URLSearchParams) {
    const n = Math.min(Number(q.get('sessions')) || 0, 48);
    const held = q.get('held');
    if (!n || !this.store) return;
    for (let i = 0; i < 60 && !records.list.some((e) => e.copy); i++) {
      await datasetsPage.refresh();
      if (!records.list.some((e) => e.copy)) await sleep(50);
    }
    const stored = records.list.filter((e) => e.copy);
    const steps_ = ['UMAP', 'Cluster', 'Neighbors', 'PCA', 'QC', 'Differential expression'];
    const day = 86_400_000;
    const t0 = Date.now();
    for (let i = 0; i < n; i++) {
      const ids = stored.length ? [stored[i % stored.length].id, ...(i % 3 === 1 ? stored.slice(i + 1, i + 3).map((e) => e.id) : [])] : [];
      const rec = this.blank(newSessionId());
      const at = new Date(t0 - i * day - 3_600_000).toISOString();
      rec.created = at;
      rec.updated = at;
      rec.datasets = [...new Set(ids)];
      rec.front = rec.datasets[0] ?? null;
      const names = rec.datasets.map((id) => records.get(id)!.name);
      rec.name = i === 2 ? 'Tumor atlas QC' : autoName(names, []);
      rec.name_auto = i !== 2;
      rec.last_step = i === 4 ? null : { label: steps_[i % steps_.length], dataset: rec.front ?? '', at };
      for (const id of rec.datasets) {
        const e = records.get(id)!;
        rec.refs[id] = { name: e.name, fp: null, source: e.source ? { kind: e.source.kind, label: e.source.label } : null };
        rec.local.places[id] = 'browser';
      }
      await this.store.put(rec);
      if (i === 0 && held) this.mockHeld = { id: rec.id, closed: held === 'closed' };
    }
    const pend = Math.min(Number(q.get('pending')) || 0, 12);
    const first = byRecent((await this.store.list()).records)[0];
    // `sessionfail=`: the newest session fails to resume (shots of the failure states)
    const fail = q.get('sessionfail');
    if (first && (fail === 'newer' || fail === 'unreadable')) {
      this.mockMem.setItem(`${SESSION_KEY_PREFIX}${first.id}`, fail === 'newer' ? JSON.stringify({ ...JSON.parse(writeSession(first)), v: SESSION_V + 1 }) : '{"v":1,"id":');
    } else if (first && (fail === 'permission' || fail === 'source')) this.mockFail = { id: first.id, kind: fail };
    if (pend && first?.front) {
      const labels = ['PCA', 'Neighbors', 'UMAP', 'Leiden', 'Markers', 'Score genes', 'Cell cycle', 'Doublets', 'Annotate', 'Trajectory', 'Pseudotime', 'Enrichment'];
      const t = Date.now();
      const steps: HistoryEntry[] = labels.slice(0, pend).map((step, k) => ({ step, params: {}, status: 'success', time: new Date(t - (pend - k) * 60_000).toISOString() }));
      records.update(first.front, { pendingSteps: { steps, sclab: '0.5.0' } });
    }
  }

  /** A record that can't be used (its row on Start): the text and its action, Reload or Delete…. */
  badFailure(b: BadSession): ResumeFailure {
    return {
      id: b.id,
      text: b.why === 'newer' ? T.newer : T.unreadable,
      actions: b.why === 'newer' ? [{ label: T.reload, run: () => location.reload(), kind: 'primary' }] : [{ label: T.delete, run: () => this.askDelete([b.id]), kind: 'primary' }],
    };
  }

  /** The mock's `sessionfail=permission|source`: the front dataset's failure as a real one shows it. */
  private mockFailure(rec: SessionRecord) {
    const e = rec.front ? records.get(rec.front) : undefined;
    const name = e?.name ?? rec.name;
    const row = rec.front ? datasetsPage.row(rec.front) : null;
    const more = rec.datasets.length > 1 ? [{ label: T.withoutIt, run: () => void this.resume(rec.id, [rec.front!]), kind: 'secondary' as const }] : [];
    this.failure =
      this.mockFail?.kind === 'permission'
        ? { id: rec.id, text: T.folderRefused(name, 'pbmc-lab'), actions: [{ label: PLACE_TEXT.allow, run: () => (this.mockFail = null), kind: 'primary' }, ...more] }
        : { id: rec.id, text: BACKING_TEXT.loadSource(name), actions: [{ label: BACKING_TEXT.locate, run: () => row && void datasetsPage.locate(row), kind: 'primary' }, ...more] };
    if (this.boot?.id === rec.id) ui.screen = 'boot';
  }

  /** Read the store and which sessions other tabs hold. */
  async refresh() {
    const s = this.store;
    if (!s || !this.enabled) return;
    try {
      const l = await s.list();
      this.list = l.records;
      this.bad = l.bad;
    } catch {
      /* storage gone: as before */
    }
    const others = await this.lock.others();
    if (this.mockHeld && this.held?.id !== this.mockHeld.id) others.add(this.mockHeld.id);
    this.others = others;
  }

  /** The address: `?session=<id>` while a session is open (a reload or a bookmark returns to it), the rest kept. */
  setAddress(id: string | null) {
    if (typeof location === 'undefined' || typeof history === 'undefined') return;
    try {
      const u = new URL(location.href);
      if (id) u.searchParams.set('session', id);
      else u.searchParams.delete('session');
      if (u.href !== location.href) history.replaceState(history.state, '', `${u.pathname}${u.search}${u.hash}`);
    } catch {
      /* no address to change */
    }
  }

  // ---------------------------------------------------------------- the watch (Workspace's effect)

  /** Called in an effect: a session begins when a dataset is open in the workspace, closes when nothing is, and is
   *  written a second after any change of what it keeps. */
  watch() {
    if (!this.enabled || viewerMode.on) return;
    const cur = datasets.current;
    const s = dataset.summary;
    const screen = ui.screen;
    const none = datasets.none;
    const busy = !!steps.job.dataset || !!dataset.pending || !!dataset.opening;
    if (cur && s && !this.active && !this.held && screen !== 'picker' && !this.resuming) untrack(() => void this.begin());
    const waiting = !!this.unloaded && this.failure?.id === this.unloaded; // a failed Resume's actions still apply
    if (this.active && none && screen === 'picker' && !busy && !this.resuming && !waiting) untrack(() => void this.close());
    if (this.held && none && screen === 'picker' && !busy && !this.resuming) untrack(() => this.dropHeld());
    if (cur && s && this.active) {
      const hist = s.history;
      untrack(() => this.notePending(cur, hist));
    }
    if (this.active) {
      const sig = this.signature();
      untrack(() => this.schedule(sig));
    }
  }

  /** What a save would write that changes (not `updated`, not `rev`). */
  private signature(): string {
    const r = this.collect();
    return JSON.stringify([r.name, r.datasets, r.front, r.ui, r.last_step, r.refs, r.local]);
  }

  private schedule(sig: string) {
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.saveRecord();
    }, SESSION_TIMING.RECORD_DEBOUNCE_MS);
  }

  // ---------------------------------------------------------------- the record

  /** This tab's session as it is now (the current dataset's UI captured). */
  private collect(base: SessionRecord | null = this.active): SessionRecord {
    const prev = base ?? this.blank(newSessionId());
    const rows = datasets.list.filter((r) => r.entry && records.get(r.entry));
    const listed = rows.map((r) => r.entry!);
    const kept = prev.datasets.filter((e) => !listed.includes(e) && !this.dropped.has(e) && records.get(e));
    const ids = [...new Set([...listed, ...kept])];
    const cur = datasets.current;
    const front = cur?.entry && ids.includes(cur.entry) ? cur.entry : prev.front && ids.includes(prev.front) ? prev.front : (ids[0] ?? null);
    const ui_: Record<string, SessionUi> = {};
    for (const id of ids) if (prev.ui[id]) ui_[id] = prev.ui[id];
    if (cur?.entry && ids.includes(cur.entry) && dataset.summary) ui_[cur.entry] = this.captureUi();
    const refs: SessionRecord['refs'] = {};
    const places: SessionRecord['local']['places'] = {};
    const sources: NonNullable<SessionRecord['local']['sources']> = {};
    for (const id of ids) {
      const e = records.get(id)!;
      refs[id] = { name: e.name, fp: e.lineage?.content_signature ?? null, source: e.source ? { kind: e.source.kind, label: e.source.label } : null };
      if (e.copy && !e.copyLost) places[id] = e.copy.place === 'folder' ? 'folder' : 'browser';
      // a dataset from a folder added on This computer: its local reference (never synced)
      if (e.source?.local) sources[id] = e.source.local;
    }
    const names = ids.map((id) => records.get(id)!.name);
    const taken = this.list.filter((x) => x.id !== prev.id).map((x) => x.name);
    return {
      ...prev,
      name: prev.name_auto ? autoName(names, taken) : prev.name,
      datasets: ids,
      front,
      refs,
      ui: ui_,
      local: { places, folder: Object.values(places).includes('folder') ? storagePlace.key || null : null, ...(Object.keys(sources).length ? { sources } : {}) },
    };
  }

  private blank(id: string): SessionRecord {
    const t = now();
    return { v: SESSION_V, id, name: '', name_auto: true, created: t, updated: t, rev: 0, device: this.device, app: appVersion(), sclab: runtime.env?.sclab ?? '', datasets: [], front: null, refs: {}, last_step: null, ui: {}, sync: null, local: { places: {}, folder: null } };
  }

  /** The current dataset's UI state. */
  captureUi(): SessionUi {
    const tabs = plots.tabs.map(tabOut).filter((t): t is SessionTab => !!t);
    const at = plots.tabs.findIndex((t) => t.id === plots.current);
    const shownAt = at < 0 ? -1 : plots.tabs.slice(0, at + 1).filter((t) => !!tabOut(t)).length - 1;
    return {
      tabs,
      tab: plots.current === MAIN || shownAt < 0 ? 'main' : shownAt,
      main: { s: plotDiff(plots.main, freshControls()), followData: plots.followData, followColor: plots.followColor, handEdited: plots.handEdited },
      inspector: ui.itab,
      step: steps.sel,
      workflow: workflows.active?.name ?? '',
      values: steps.userValues(),
    };
  }

  /** Write this tab's session now. */
  saveRecord(): Promise<void> {
    // one at a time: each save reads the revision the last one wrote
    const next = this.saving.then(() => this.saveNow());
    this.saving = next.catch(() => {});
    return next;
  }

  private saving: Promise<void> = Promise.resolve();

  private async saveNow(): Promise<void> {
    if (this.unloaded && this.unloaded === this.active?.id) return; // a Resume not loaded: the record stays as it was
    const s = this.store;
    const a = this.active;
    if (!s || !a || this.held || !this.enabled) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const rec = { ...this.collect(a), updated: now(), rev: a.rev + 1, device: this.device, app: appVersion(), sclab: runtime.env?.sclab ?? a.sclab };
    if (!rec.datasets.length && !a.datasets.length) return; // nothing to point at yet (its entry comes)
    try {
      // the sync rule: a write based on an older revision than the stored one is refused (another tab wrote since)
      const stored = await s.get(a.id).catch(() => null);
      if (stored?.ok && stored.record.rev > a.rev) {
        this.conflict(stored.record.rev, a.rev);
        return;
      }
      await s.put(rec);
      if (this.active?.id !== rec.id) return;
      // changed while it was written (a rename): keep the change, take the new revision; the next save writes it
      this.active = this.active === a ? rec : { ...this.active, rev: rec.rev, updated: rec.updated };
      this.list = [...this.list.filter((x) => x.id !== rec.id), rec];
      this.lock.post({ t: 'saved', id: rec.id });
    } catch (e) {
      log.error('session save', toErrorInfo(e));
    }
  }

  /** A save refused for an older revision: "Not saved · another tab saved this session since", Reload. */
  private conflict(stored: number, base: number) {
    const text = T.notSavedWhy(T.otherTabSaved);
    if (this.saveError?.text !== text) toasts.push('warning', text, { label: T.reload, run: () => location.reload() });
    this.saveError = { text, action: { label: T.reload, run: () => location.reload() }, room: false };
    log.error('session save', { type: 'Conflict', message: `stored rev ${stored} is newer than this tab's ${base}` });
  }

  // ---------------------------------------------------------------- begin and close

  /** A dataset opened with no session: a new one (Open on the start page, a view link's dataset, ?open=). */
  private async begin() {
    if (this.active || this.held) return;
    const id = newSessionId();
    const rec = this.blank(id);
    this.active = rec;
    await this.lock.hold(id);
    this.savedAt = this.clock();
    this.saveError = null;
    this.dropped.clear();
    this.setAddress(id);
    log.event('Session started');
    await this.saveRecord();
  }

  /** Nothing open any more (the last dataset unloaded or closed): the session is saved and stays listed; the address
   *  drops `?session`; the switcher's rows go (a new open starts a new session). */
  private async close() {
    const a = this.active;
    if (!a) return;
    // a Resume that never loaded: the record stays as it was
    if (this.unloaded !== a.id) await this.saveRecord();
    if (this.active?.id !== a.id) return;
    this.endHere();
    if (datasets.none && !datasets.current) datasets.list = [];
  }

  /** A session open view only here closed (nothing open any more): the lock's queue left, the address cleaned. */
  private dropHeld() {
    const h = this.held;
    if (!h) return;
    this.lock.release(h.id);
    this.held = null;
    this.unfreeze();
    this.setAddress(null);
    if (datasets.none && !datasets.current) datasets.list = [];
  }

  /** View only here (another tab holds the session): nothing written, not a copy, not the records, not Views. */
  private freeze() {
    datasets.readOnly = true;
    records.frozen = true;
    views.locked = T.viewOnly;
  }

  /** Writing again: the records read again first (the other tab wrote them meanwhile; this tab's are older). */
  private unfreeze() {
    records.load();
    records.frozen = false;
    views.locked = '';
    datasets.readOnly = false;
  }

  /** Leave a session open view only here: its data leaves without a write, the records are read again. `keep`: the
   *  lock stays (this tab takes the session over). */
  private async leaveHeld(keep: boolean) {
    const h = this.held;
    if (!h) return;
    this.lock.stopWaiting(h.id);
    if (!keep) this.lock.release(h.id);
    if (!datasets.none) await datasets.toNone(true); // still read only: nothing written
    datasets.list = [];
    this.held = null;
    this.offer = null;
    this.heldUi = null;
    this.seen.clear();
    this.unfreeze();
  }

  /** This tab lets its session go (closed, deleted, replaced). */
  private endHere() {
    const a = this.active;
    if (a) this.lock.release(a.id);
    this.active = null;
    this.offer = null;
    this.heldUi = null;
    this.pendingUi.clear();
    this.seen.clear();
    this.urgent.clear();
    this.firstCopy.clear();
    this.kept.clear();
    this.unloaded = null;
    this.unloadedFront = null;
    this.lastSig = '';
    this.saveError = null;
    this.popover = false;
    this.setAddress(null);
  }

  // ---------------------------------------------------------------- datasets leaving and entering

  /** A dataset leaves (a switch, Unload): its UI state is kept in the session; an offer on it goes (its entry keeps the
   *  steps). */
  private leaving(r: DsRecord) {
    if (this.active && r.entry && dataset.summary) this.active.ui = { ...this.active.ui, [r.entry]: this.captureUi() };
    if (this.offer && this.offer.entry === r.entry) this.offer = null;
    if (this.heldUi?.entry === r.entry) this.heldUi = null;
    this.seen.delete(r.id);
  }

  /** A dataset is current (loaded, switched to, started over): a resumed session's UI state applies; steps its stored
   *  copy lacks are offered for replay. */
  private async entered(r: DsRecord, how: 'load' | 'startover' | 'open') {
    if (!this.enabled) return;
    if (this.held) {
      ui.setViewOnly(true);
      datasets.readOnly = true;
    }
    if (how === 'open') {
      // opened from a file, a URL, the loader: its entry is known once the records settle
      void this.afterOpen(r);
      return;
    }
    this.seen.set(r.id, dataset.summary?.history.length ?? 0);
    if (how !== 'load' || !r.entry) return;
    // read from its source (no copy any more): its first copy is due as on an open (once its offer is settled)
    if (r.copy == null && !dataset.lazy) this.firstCopy.add(r.id);
    this.makeOffer(r);
    // a Resume's front dataset: its UI state once the load is over (resume)
    if (this.resuming && this.resumeFront === r.entry) return;
    await this.applyPending(r.entry);
  }

  /** A dataset opened (not loaded from its copy): its steps noted from now on, its first copy at once; opened by a
   *  failed Resume's action (Open source again, Locate file…, Open…): that session goes on with it, the steps recorded
   *  on the source offered ("Opened from the source · 12 steps to replay"). */
  private async afterOpen(r: DsRecord) {
    await records.idle();
    if (datasets.current !== r) return;
    const into = !!this.unloaded && !!r.entry && r.entry === this.unloadedFront;
    if (this.unloaded && !into) {
      // something else opened: the failed Resume is let go (not saved), a new session begins
      this.endHere();
    }
    this.seen.set(r.id, dataset.summary?.history.length ?? 0);
    if (r.copy == null && !dataset.lazy) this.firstCopy.add(r.id);
    if (!into || !r.entry) return;
    this.unloaded = null;
    this.unloadedFront = null;
    this.failure = null;
    this.boot = null;
    if (ui.screen !== 'workspace') ui.screen = 'workspace';
    this.makeOffer(r);
    await this.applyPending(r.entry);
    void this.saveRecord();
  }

  /** The steps `r`'s entry keeps that its data lacks: offered (Replay, Discard). Recorded on the copy they replay on
   *  the copy, recorded on the source on the source (never across). */
  private makeOffer(r: DsRecord) {
    this.offer = null;
    if (!r.entry) return;
    const entry = r.entry;
    const e = records.get(entry);
    if (!e) return;
    const s = dataset.summary;
    const saved = e.pendingSteps;
    const inData = s ? this.pendingOf(r, s.history) : [];
    const from = r.copy != null ? 'copy' : 'source';
    // from the copy: the steps since it; from the source: since the source (no copy between them), else the copy's own
    // steps and those since it (the recipe from the source: a lost copy)
    let list: HistoryEntry[] = [];
    let why = '';
    if (from === 'copy') {
      if (saved?.steps.length && saved.from === 'source') why = T.otherData;
      else list = saved?.steps ?? [];
    } else list = saved?.from === 'source' ? saved.steps : [...(e.sourceSteps?.steps ?? []), ...(saved?.steps ?? [])];
    if (!list.length && !why) return;
    const bad = list.find(nonReplayable);
    if (!why && inData.length) why = T.newerData;
    if (!why && bad) why = T.cantReplay(steps.historyLabel(bad.step, bad.slot, bad.slot_label));
    if (why) {
      // never dropped without a word: the entry keeps them as they are, untouched while this data is open
      this.kept.add(entry);
      toasts.push('warning', T.notReplayed(why));
      log.event(T.notReplayed(why));
      return;
    }
    this.offer = { entry, steps: list, sclab: saved?.sclab || e.sourceSteps?.sclab || '', from };
  }

  /** The current dataset of `entry` has no copy: its first one is written at once (Python free; no idle wait, no gap). */
  private copyDue(entry: string) {
    const cur = datasets.current;
    if (cur?.entry === entry && cur.copy == null && !dataset.lazy) this.firstCopy.add(cur.id);
  }

  /** The UI state kept for an entry, on its data now current (with steps waiting: kept for after the replay too). */
  private async applyPending(entry: string) {
    const u = this.pendingUi.get(entry);
    if (!u || datasets.current?.entry !== entry) return;
    this.pendingUi.delete(entry);
    const offer = this.offer?.entry === entry;
    const held = offer ? { entry, ui: u, tabs: [] as string[] } : null;
    if (held) this.heldUi = held;
    // the tabs made now: replaced when the held UI applies again (else each Replay added them once more)
    const made = await this.applyUi(u, !offer);
    if (held) held.tabs = made;
  }

  /** The steps of `r`'s data that its stored copy lacks. */
  private pendingOf(r: DsRecord, history: HistoryEntry[]): HistoryEntry[] {
    if (r.copy != null && r.copyHist < 0) return [];
    const base = r.copy != null ? r.copyHist : history.slice(0, r.openHistLen).filter(succeeded).length;
    return pendingFrom(history, base);
  }

  /** The current dataset's History changed: a step that succeeded is the session's last step; its entry's steps since
   *  the copy follow; a step a copy can't be followed by a replay of asks for a copy at once; an offer goes once
   *  History moved on. */
  private notePending(r: DsRecord, history: HistoryEntry[]) {
    if (this.held || !r.entry) return;
    // steps that couldn't be offered stay as recorded (Steps not replayed · …)
    if (this.kept.has(r.entry)) return;
    const e = records.get(r.entry);
    if (!e) return;
    // not entered yet (the effect runs while the data loads): its entry's steps stay as saved until the offer is made
    if (!this.seen.has(r.id)) return;
    const was = this.seen.get(r.id)!;
    this.seen.set(r.id, history.length);
    if (history.length !== was) {
      const added = history.length > was ? history.slice(was) : [];
      if (history.length < was || added.some((x) => succeeded(x) && nonReplayable(x))) this.urgent.add(r.id);
      const last = [...added].reverse().find(succeeded);
      if (last && this.active) this.active.last_step = { label: steps.historyLabel(last.step, last.slot, last.slot_label), dataset: e.id, at: last.time ?? now() };
      if (!this.replaying && this.offer?.entry === e.id && added.some(succeeded)) {
        // History moved on: the offer is dropped, no message; data with no copy gets one at once
        this.offer = null;
        this.heldUi = null;
        this.copyDue(e.id);
      }
    }
    // a step a replay can't follow (its copy comes at once): nothing to offer from this copy
    const tail = this.pendingOf(r, history);
    const offered = this.offer?.entry === e.id ? this.offer.steps : [];
    const all = tail.some(nonReplayable) ? [] : [...offered, ...tail];
    const want: PendingSteps | undefined = all.length
      ? { steps: JSON.parse(JSON.stringify(all)) as HistoryEntry[], sclab: (offered.length ? this.offer!.sclab : '') || runtime.env?.sclab || '', from: r.copy != null ? 'copy' : 'source' }
      : undefined;
    if (JSON.stringify(want ?? null) !== JSON.stringify(e.pendingSteps ?? null)) records.update(e.id, { pendingSteps: want });
  }

  // ---------------------------------------------------------------- copies

  /** Every second: the current dataset's copy when it is due (idle long enough, not copied lately; at once after a step
   *  that can't be replayed). */
  tick() {
    const a = this.active;
    const r = datasets.current;
    if (!a || this.held || this.writing || !r || !this.enabled) return;
    if (runtime.status !== 'ready' || steps.busy || queue.keys.length || dataset.pending || dataset.opening || datasets.dialog || this.replaying) return;
    // view only until its layer roles: no copy (reopened from its source); its first one is due once they are set
    if (dataset.rolesPending) return;
    // its first copy: at once (no copy yet: a reload would have nothing to resume)
    // (not while steps are offered on it: the copy would claim them)
    const due = this.firstCopy.has(r.id) && r.copy == null;
    if (!due) this.firstCopy.delete(r.id);
    if (due && this.offer?.entry === r.entry) return; // waits for Replay / Discard (or a step that drops the offer)
    const first = due;
    if (!first && !datasets.copyDirty(r)) {
      this.urgent.delete(r.id);
      return;
    }
    const t = this.clock();
    if (t - this.lastFail < SESSION_TIMING.COPY_IDLE_MS) return;
    if (!first && !this.urgent.has(r.id)) {
      if (t - this.lastInput < SESSION_TIMING.COPY_IDLE_MS) return;
      if (t - (this.lastCopy.get(r.id) ?? 0) < SESSION_TIMING.COPY_GAP_MS) return;
    }
    void this.copy(r, first);
  }

  /** Write the current dataset's copy now (a step waits for it in Python's queue). */
  async copy(r: DsRecord, first = false): Promise<boolean> {
    if (this.writing) return false;
    // its steps noted first: the copy's recipe from the source takes them (records.copySaved)
    if (this.active && datasets.current === r && dataset.summary) this.notePending(r, dataset.summary.history);
    this.writing = true;
    const long = setTimeout(() => (this.writingLong = true), SESSION_TIMING.SAVING_SHOW_MS);
    try {
      await datasets.saveCopy(r, first);
      this.firstCopy.delete(r.id);
      this.lastCopy.set(r.id, this.clock());
      this.urgent.delete(r.id);
      this.savedAt = this.clock();
      this.saveError = null;
      this.failedRoom = false;
      return true;
    } catch (e) {
      this.lastFail = this.clock();
      this.failed(e, r);
      return false;
    } finally {
      clearTimeout(long);
      this.writing = false;
      this.writingLong = false;
      void this.saveRecord();
      void browserCopies.refresh();
    }
  }

  /** A save failed: the popover's reason and its action, one warning toast per failure (not per retry). */
  private failed(e: unknown, r: DsRecord) {
    const err = toErrorInfo(e);
    const msg = err.message ?? '';
    const d = browserCopies.data;
    const free = d?.quota_bytes != null && d.usage_bytes != null ? Math.max(0, d.quota_bytes - d.usage_bytes) : null;
    const manage = { label: T.manage, run: () => this.manage() };
    let se: SaveError;
    if (/QuotaExceeded|not enough browser storage|quota/i.test(`${err.type} ${msg}`)) {
      this.failedRoom = true;
      se = { text: PLACE_TEXT.noRoom(gbText(r.bytes || r.copy || 0), gbText(free ?? 0)), action: manage, room: true };
    } else if (err.type === 'NotSaved') {
      const gone = storagePlace.access === 'not-found';
      se = gone
        ? { text: PLACE_TEXT.notSavedGone(folderName()), action: { label: PLACE_TEXT.chooseFolder, run: () => void storagePlace.choose() }, room: false }
        : { text: PLACE_TEXT.notSaved(folderName()), action: { label: PLACE_TEXT.allow, run: () => void storagePlace.ensure('folder') }, room: false };
    } else if (/disk is full|NoModificationAllowed.*space|ENOSPC/i.test(msg)) {
      se = { text: T.diskFull, action: manage, room: false };
    } else {
      se = { text: T.notSavedWhy(msg.split('\n')[0] || err.type), action: { label: T.retry, run: () => void this.copyNow() }, room: false };
    }
    if (this.saveError?.text !== se.text) toasts.push('warning', se.text, se.action);
    this.saveError = se;
    log.error('session copy', err);
  }

  /** Retry: the current dataset's copy now. */
  async copyNow() {
    const r = datasets.current;
    if (r) {
      this.lastFail = 0;
      await this.copy(r);
    }
  }

  // ---------------------------------------------------------------- resume

  /** The other datasets' rows in the switcher, the front one loaded (its stored copy, else its source), its UI state
   *  applied, steps since the last save offered. Another tab holding it: view only here. */
  async resume(id: string, without: string[] = []): Promise<void> {
    if (!this.enabled || this.resuming) return;
    if (!datasets.none && datasets.block) return;
    const s = this.store!;
    const got = await s.get(id).catch(() => null);
    if (!got) {
      this.list = this.list.filter((x) => x.id !== id);
      if (this.boot?.id === id) {
        this.boot = null;
        ui.screen = 'picker';
        this.band = 'notfound';
        this.setAddress(null);
      }
      return;
    }
    if (!got.ok) {
      this.failure = {
        id,
        text: got.why === 'newer' ? T.newer : T.unreadable,
        actions: got.why === 'newer' ? [{ label: T.reload, run: () => location.reload(), kind: 'primary' }] : [{ label: T.delete, run: () => this.askDelete([id]), kind: 'primary' }],
      };
      return;
    }
    let rec = got.record;
    // open here already (Retry of one that didn't load goes on below)
    if (this.active?.id === id && this.unloaded !== id) {
      ui.screen = 'workspace';
      ui.section = 'analyze';
      return;
    }
    this.failure = null;
    this.band = null;
    if (this.mockFail?.id === id) {
      this.mockFailure(rec);
      return;
    }
    this.resuming = id;
    try {
      // this tab's session closes first: saved, its datasets leave (the current one written when it changed)
      if (this.active?.id === id) {
        // a Retry: the same session, its data not loaded
        if (!datasets.none) await datasets.toNone(true);
      } else if (this.active) {
        await datasets.beforeOpen();
        await this.saveRecord();
        this.endHere();
        await datasets.toNone(true);
        datasets.list = [];
      } else if (this.held) {
        await this.leaveHeld(this.held.id === id && this.lock.holds(id));
      }
      // the records as stored now (another tab may have written them since this page read them)
      await records.idle();
      records.load();
      const mock = this.mockHeld?.id === id ? this.mockHeld : null;
      const mine = !mock && (await this.lock.hold(id));
      // the session as stored now (read again after the lock: a tab that just closed wrote it last)
      const fresh = mine ? await s.get(id).catch(() => null) : null;
      if (fresh?.ok) rec = fresh.record;
      if (!mine) {
        this.held = { id, name: rec.name, saved: rec.updated, closed: !!mock?.closed };
        this.freeze();
        if (mock) this.mockHeld = mock.closed ? null : mock;
        else
          this.lock.wait(id, () => {
            if (this.held?.id === id) this.held = { ...this.held, closed: true };
          });
      }
      // the switcher's rows: every dataset with a stored copy (not read yet)
      for (const eid of rec.datasets) {
        const e = records.get(eid);
        if (e?.copy && !e.copyLost && !without.includes(eid)) datasetsPage.adopt(e);
      }
      this.pendingUi = new Map(Object.entries(rec.ui));
      if (mine) {
        this.active = { ...rec, updated: now() };
        this.unloaded = id; // until its front dataset is current
        this.dropped = new Set(without);
        this.savedAt = Date.parse(rec.updated) || this.clock();
      }
      this.setAddress(id);
      const order = [rec.front, ...rec.datasets.filter((x) => x !== rec.front)].filter((x): x is string => !!x && !without.includes(x) && !!records.get(x));
      const front = order[0];
      if (!front) {
        this.fail(id, rec, null, START_TEXT.cantLoad(rec.name, T.noDatasets));
        return;
      }
      this.unloadedFront = front;
      // the session's local references (datasets from folders added on This computer) back on entries kept without one
      for (const [eid, ref] of Object.entries(rec.local.sources ?? {})) {
        const e = records.get(eid);
        if (e?.source && !e.source.local && (e.source.kind === 'file' || e.source.kind === 'dir' || e.source.kind === 'mtx')) records.update(eid, { source: { ...e.source, local: ref } });
      }
      // no copy to load (a reload before its first copy, a copy lost): its source's ways (Open source again, Locate
      // file…, Open…), never a Retry that can't work; a view-only Zarr from an added folder (no copy by design) opens
      // from its folder again (a folder that needs permission: Allow access, then the Resume again)
      const fe = records.get(front)!;
      const noCopy = !fe.copy || fe.copyLost;
      const zarrRef = noCopy && fe.source?.kind === 'dir' ? datasetsPage.localRef(fe) : null;
      if (zarrRef) {
        const folder = localFolders.folderOf(zarrRef);
        if (folder && (folder.access === 'prompt' || folder.access === 'denied')) {
          const allow = () =>
            void localFolders.allow(folder.id).then((ok) => {
              if (ok) void this.resume(id, without);
            });
          this.failure = { id, text: PLACE_TEXT.needsPermission(localFolders.label(folder.id)), actions: [{ label: PLACE_TEXT.allow, run: allow, kind: 'primary' }] };
          return;
        }
      }
      if (noCopy && !zarrRef) {
        this.fail(id, rec, front, null);
        return;
      }
      // the workflow chosen in that session, before the data opens
      await this.useWorkflow(rec.ui[front]?.workflow);
      this.resumeFront = front;
      const ok = zarrRef ? await this.reopenFront(front) : await this.loadFront(front);
      if (!ok) {
        this.fail(id, rec, front, null);
        return;
      }
      if (this.unloaded === id) this.unloaded = null;
      this.unloadedFront = null;
      // its UI state on the data now loaded (never before: the load's own defaults come first)
      await this.applyPending(front);
      if (ui.screen !== 'workspace') ui.screen = 'workspace';
      ui.section = 'analyze';
      this.boot = null;
      log.event(`Session resumed · ${rec.name}`);
      if (mine) await this.saveRecord();
    } finally {
      this.resuming = null;
      this.resumeFront = null;
      void this.refresh();
    }
  }

  /** A view-only Zarr from an added folder as the front dataset: opened from its folder again (Open source again);
   *  true once it is current. */
  private async reopenFront(entry: string): Promise<boolean> {
    if (!(await this.untilFree())) {
      this.loadBlock = datasets.block || T.notReady;
      return false;
    }
    const row = datasetsPage.row(entry);
    if (!row) return false;
    records.quiet.add(entry);
    try {
      if (!(await datasetsPage.reopenLocal(row))) return false;
      for (let t = 0; t < 600 && (dataset.opening || dataset.pending) && datasets.current?.entry !== entry; t++) await sleep(50);
      return datasets.current?.entry === entry;
    } finally {
      void records.idle().then(() => records.quiet.delete(entry));
    }
  }

  /** Load the front dataset through the Datasets page's Load (its progress on the row); true once it is current. */
  private async loadFront(entry: string): Promise<boolean> {
    // Python ready and nothing in the way (a boot from ?session= gets here before the page settles): Load refuses
    // otherwise, and that is no failure of the data
    if (!(await this.untilFree())) {
      this.loadBlock = datasets.block || T.notReady;
      return false;
    }
    const row = datasetsPage.row(entry);
    if (!row) return false;
    records.quiet.add(entry); // no "Loaded <name>": a Resume shows no toast on success
    try {
      return await this.loadWait(row, entry);
    } finally {
      // its entry's matching ends after the data is current
      void records.idle().then(() => records.quiet.delete(entry));
    }
  }

  /** The Load followed through to its end (its copy's check, the read, the dataset current); not current then: it
   *  failed, and its error says why (the row's error, a lost copy, a missing source). */
  private async loadWait(row: NonNullable<ReturnType<typeof datasetsPage.row>>, entry: string): Promise<boolean> {
    await datasetsPage.load(row);
    return datasets.current?.entry === entry;
  }

  /** Python ready, no step or load in the way (60 s at most). */
  private async untilFree(ms = 60_000): Promise<boolean> {
    while (runtime.status === 'booting') await sleep(100); // Python starting: as long as it takes
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (runtime.status === 'failed') return false;
      if (runtime.status === 'ready' && !datasets.block && !datasets.rowLoad && !steps.job.dataset && !dataset.pending && !dataset.opening) return true;
      await sleep(50);
    }
    return false;
  }

  /** A Resume that failed: the text and its way out on the row (or the boot screen). */
  private fail(id: string, rec: SessionRecord, front: string | null, text: string | null) {
    const r = front ? datasets.list.find((d) => d.entry === front) : undefined;
    const e = front ? records.get(front) : undefined;
    const row = front ? datasetsPage.row(front) : null;
    const name = e?.name ?? rec.name;
    const acts: SessionAct[] = [];
    let msg = text ?? '';
    const err = r && datasets.rowError?.id === r.id ? datasets.rowError.text : '';
    const lost = e?.copyLost || r?.backing === 'copy-lost';
    if (!msg && lost && e) {
      msg = BACKING_TEXT.loadCopy(name);
      if (row) acts.push(sourceWay(e, row));
    } else if (!msg && e && !e.copy) {
      // no copy yet: its source again (a URL, a server file), else found again (a file: Locate file…), else Open…
      msg = canReopen(e, row) ? START_TEXT.cantLoad(name, T.noCopy) : BACKING_TEXT.loadSource(name);
      if (row) acts.push(sourceWay(e, row));
    } else if (!msg && e && (e.sourceMissing || r?.backing === 'source-missing')) {
      msg = BACKING_TEXT.loadSource(name);
      if (row) acts.push({ ...sourceWay(e, row, true) });
    } else if (!msg) {
      // any other error: its own text; only a copy really gone says "its stored copy is gone"
      msg = err || START_TEXT.cantLoad(name, this.loadBlock || T.notLoaded);
      acts.push({ label: T.retry, run: () => void this.resume(id), kind: 'primary' });
    }
    this.loadBlock = '';
    if (front && rec.datasets.filter((x) => x !== front && records.get(x)).length) acts.push({ label: T.withoutIt, run: () => void this.resume(id, [front]), kind: 'secondary' });
    this.failure = { id, text: msg, actions: acts };
    if (datasets.rowError) datasets.rowError = null;
  }

  /** The workflow a session used, chosen before its data opens (a built-in or a custom one of this browser; one this
   *  backend doesn't list, a plugin's: the choice stays as it is). */
  private async useWorkflow(name: string | undefined) {
    if (!name) return;
    await workflows.ensureListed(); // no dataset opened on this backend yet: its list
    const w = [...workflows.builtin, ...workflows.custom].find((x) => x.name === name);
    if (!w) return;
    if (!dataset.summary) {
      workflows.choose(w); // the choice: dataset.open sends it (workflows.refFor)
      return;
    }
    if (workflows.active?.name === name) return;
    await workflows.pick(w);
  }

  /** A resumed dataset's UI state on the open data: what it names that the data lacks falls back as a view link does
   *  and is named once ("Not in this dataset: …", not while steps wait for a replay). `replace`: the tabs its first
   *  application made (the held UI applied again after Replay or Discard). Returns the ids of the tabs made. */
  private async applyUi(u: SessionUi, note: boolean, replace: string[] = []): Promise<string[]> {
    const s = dataset.summary;
    if (!s) return [];
    const miss: string[] = [];
    const missing = (n: string) => {
      if (n && !miss.includes(n)) miss.push(n);
    };
    // step values (the panels refresh), the step open, the inspector tab
    for (const [key, vals] of Object.entries(u.values)) {
      if (!steps.item(key)) continue;
      for (const [k, v] of Object.entries(vals)) steps.setValue(key, k, v);
    }
    if (u.step && steps.item(u.step)) steps.sel = u.step;
    if (ITABS.some(([t]) => t === u.inspector) && !(ui.viewOnly && u.inspector === 'step')) ui.itab = u.inspector as ITab;
    // the main plot and the tabs
    if (u.main) {
      plots.main = await viewLinks.controlsHere(u.main.s, missing);
      plots.followData = u.main.followData;
      plots.followColor = u.main.followColor;
      plots.handEdited = u.main.handEdited;
    }
    const tabs: NewTab[] = [];
    let current: number | 'main' = 'main';
    for (let i = 0; i < u.tabs.length; i++) {
      const t = await this.tabHere(u.tabs[i], missing);
      if (!t) continue;
      if (u.tab === i) current = tabs.length;
      tabs.push(t);
    }
    const made = tabs.length || replace.length ? plots.restoreTabs(tabs, current, replace) : [];
    // a restore: what the data lacks falls back to the defaults quietly (the log says what)
    if (note && miss.length) log.event(T.notInDataset(miss));
    return made;
  }

  /** A kept tab on the open data; null when it can't show here (its result or step is gone: named). */
  private async tabHere(t: SessionTab, missing: (n: string) => void): Promise<NewTab | null> {
    if (t.k === 'plot') return { kind: 'color', controls: await viewLinks.controlsHere(t.s, missing), highlight: [] };
    if (t.k === 'genes') return await viewLinks.genesHere(t.s, missing);
    const d = t.d;
    const key = typeof d.key === 'string' ? d.key : null;
    if (key && ['volcano', 'dot', 'enrichment', 'profile', 'peaks'].includes(t.k) && !results.list.some((x) => x.key === key)) {
      missing(String(d.name ?? key));
      return null;
    }
    if ((t.k === 'fitpreview' || t.k === 'start') && !steps.item(String(d.step ?? ''))) return null;
    if (t.k === 'pca' && !results.list.some((x) => x.kind === 'pca')) return null;
    return { ...d, kind: t.k } as NewTab;
  }

  // ---------------------------------------------------------------- the replay offer

  get offerView(): { text: string; sclab: string; block: string } | null {
    const o = this.offer;
    const cur = datasets.current;
    if (!o || this.replaying || !cur || cur.entry !== o.entry || this.held || ui.screen !== 'workspace') return null;
    const labels = o.steps.map((e) => steps.historyLabel(e.step, e.slot, e.slot_label));
    const now_ = runtime.env?.sclab ?? '';
    return {
      text: offerText(labels, o.from === 'source'),
      sclab: o.sclab && now_ && o.sclab !== now_ ? T.sclabChanged(o.sclab, now_) : '',
      block: steps.busy ? T.busyStep : ui.viewOnly ? T.viewOnly : '',
    };
  }

  /** Replay: one job ("Replaying steps", "Replaying 2/3 · Neighbors", Cancel); each step lands in History. */
  async replay() {
    const o = this.offer;
    const v = this.offerView;
    if (!o || !v || v.block) return;
    this.offer = null;
    this.replaying = true;
    const b = runtime.backend;
    let canceled = false;
    const n = o.steps.length;
    const label = (e: HistoryEntry) => steps.historyLabel(e.step, e.slot, e.slot_label);
    const t = steps.beginDatasetJob(
      { kind: 'switch', title: T.replaying, chip: T.replaying, cancel: true, onCancel: () => ((canceled = true), b.cancel()) },
      T.replayLine(1, n, label(o.steps[0])),
    );
    let done = 0;
    let stop: { text: string; r: boolean; dl?: ReplayDownload } | null = null;
    for (let i = 0; i < n; i++) {
      const e = o.steps[i];
      if (steps.datasetJobIs(t)) {
        steps.job.lastLine = T.replayLine(i + 1, n, label(e));
        steps.job.progress = i / n;
      }
      try {
        const fc = await checkEntryFiles(b, e);
        if (fc.problem) {
          // a hosted file not in Files (gene info): Download fetches it, then Replay goes on with the steps left
          const dl = await replayDownloadFor(e, fc.problem);
          stop = dl ? { text: REPLAY_DL_TEXT.notInFiles(label(e), dl.what), r: false, dl } : { text: FILES_TEXT.replayStopped(label(e), fc.problem.name, fc.problem.status), r: false };
          break;
        }
        dataset.summary = await b.call('session.replay', { entries: [fc.entry] });
        done++;
      } catch (err) {
        const info = toErrorInfo(err);
        log.error(`session.replay · ${e.step}`, info);
        dataset.summary = (await b.call('dataset.summary', {}).catch(() => null)) ?? dataset.summary;
        const hist = dataset.summary?.history ?? [];
        const last = [...hist].reverse().find(succeeded);
        const prev = last ? label(last) : 'load';
        const why = replayRefusal(info.message);
        stop = { text: isUsesR(err) ? R_TEXT.replayNoR(label(e)) : why ? FILES_TEXT.replayRefused(label(e), why) : canceled ? T.replayStopped(label(e), prev) : T.replayStopped(label(e), prev), r: isUsesR(err) };
        break;
      }
    }
    if (steps.datasetJobIs(t)) steps.endDatasetJob();
    await steps.load();
    this.replaying = false;
    const cur = datasets.current;
    if (cur && dataset.summary) this.seen.set(cur.id, dataset.summary.history.length);
    if (stop) {
      if (stop.dl) offerDownload(label(o.steps[done]), stop.dl, () => this.replay());
      else toasts.push('warning', stop.text, { label: T.openLog, run: () => ui.openLog('errors') });
      const left = o.steps.slice(done);
      this.offer = left.length ? { ...o, steps: left } : null;
      return;
    }
    toasts.push('success', T.replayed(n));
    log.event(`Replayed ${n} steps`);
    const held = this.heldUi;
    this.heldUi = null;
    if (held && held.entry === o.entry) await this.applyUi(held.ui, true, held.tabs);
  }

  /** Discard: the data stays as saved; Undo brings the offer back. */
  discard() {
    const o = this.offer;
    if (!o) return;
    this.offer = null;
    const held = this.heldUi;
    this.heldUi = null;
    if (held) void this.applyUi(held.ui, true, held.tabs);
    // from the source: the data is the source now, its recipe is gone too
    const recipe = records.get(o.entry)?.sourceSteps;
    if (o.from === 'source') records.update(o.entry, { pendingSteps: undefined, sourceSteps: undefined });
    // the data as opened is the state now: its copy at once (it has none)
    this.copyDue(o.entry);
    toasts.push('info', T.discarded(o.steps.length), {
      label: T.undo,
      run: () => {
        if (datasets.current?.entry === o.entry && !this.offer) {
          this.offer = o;
          records.update(o.entry, { pendingSteps: { steps: o.steps, sclab: o.sclab, from: o.from }, ...(recipe ? { sourceSteps: recipe } : {}) });
          // focus back on the banner's Replay, once it shows
          if (typeof document !== 'undefined') setTimeout(() => document.querySelector<HTMLElement>('[data-session-act="replay"]')?.focus(), 0);
        }
      },
    });
  }

  // ---------------------------------------------------------------- a second tab

  get heldView(): { text: string; closed: boolean } | null {
    const h = this.held;
    if (!h || ui.screen !== 'workspace') return null;
    return { text: h.closed ? T.otherClosed : T.heldBanner(whenText(h.saved)), closed: h.closed };
  }

  /** Resume here: this tab takes the session, reading its last save again. */
  async resumeHere() {
    const h = this.held;
    if (!h?.closed) return;
    // this tab holds the lock now: resume keeps it, leaves the data read as saved without writing it, reads the records
    // and the session again (the other tab's last writes), then goes on as a Resume
    await this.resume(h.id);
  }

  /** Open a copy: a new session of duplicates of its datasets (Datasets › Duplicate's names), the data in memory kept. */
  async openCopy() {
    const h = this.held;
    if (!h || steps.busy) return;
    const rows = [...datasets.list];
    const need = rows.reduce((n, r) => n + (r.copy ?? r.bytes ?? 0), 0);
    const d = browserCopies.data;
    const free = d?.quota_bytes != null && d.usage_bytes != null ? d.quota_bytes - d.usage_bytes : null;
    if (free != null && need > free) {
      toasts.push('error', PLACE_TEXT.noRoom(gbText(need), gbText(free)), { label: T.manage, run: () => this.manage() });
      return;
    }
    // writing again, over the records as stored (never this page's older ones)
    await records.idle();
    this.unfreeze();
    const cur = datasets.current;
    const order = cur ? [cur, ...rows.filter((r) => r !== cur)] : rows;
    let front: DsRecord | null = null;
    for (const r of order) {
      if (r.lazy && r.copy == null) continue; // view-only data: reopened from its source
      const made = await datasets.duplicate(r.id, true);
      if (!made) {
        this.freeze();
        return;
      }
      if (!front) front = made;
      await datasets.takeCopy(r, made);
    }
    this.lock.stopWaiting(h.id);
    this.lock.release(h.id);
    this.held = null;
    const id = newSessionId();
    const rec = this.blank(id);
    rec.name = copyName(h.name, this.list.map((x) => x.name));
    rec.name_auto = false;
    this.active = rec;
    await this.lock.hold(id);
    this.savedAt = this.clock();
    this.setAddress(id);
    if (!dataset.lazy) ui.setViewOnly(false);
    if (front) this.seen.set(front.id, dataset.summary?.history.length ?? 0);
    await this.saveRecord();
    toasts.push('success', T.openedCopy(front?.name ?? rec.name));
  }

  // ---------------------------------------------------------------- rename and delete

  startRename(id: string, at: 'start' | 'table' | 'pop') {
    const s = this.get(id);
    if (!s || this.others.has(id)) return;
    this.menu = null;
    this.renaming = { id, text: s.name, error: '', at };
  }

  /** Enter: saved (plain text, 80 characters at most; empty: "Name can't be empty"); Esc cancels. */
  async commitRename() {
    const r = this.renaming;
    if (!r) return;
    const text = r.text.trim().slice(0, SESSION_NAME_MAX);
    if (!text) {
      this.renaming = { ...r, error: T.nameEmpty };
      return;
    }
    this.renaming = null;
    await this.rename(r.id, text);
  }

  async rename(id: string, name: string) {
    if (this.active?.id === id) {
      this.active = { ...this.active, name, name_auto: false };
      await this.saveRecord();
      return;
    }
    const got = await this.store?.get(id);
    if (!got?.ok) return;
    const rec = { ...got.record, name, name_auto: false, rev: got.record.rev + 1, device: this.device };
    await this.store!.put(rec);
    this.list = this.list.map((x) => (x.id === id ? rec : x));
    this.lock.post({ t: 'saved', id });
  }

  get(id: string): SessionRecord | undefined {
    return this.active?.id === id ? this.active : this.list.find((x) => x.id === id);
  }

  /** Open in this tab with its data (a Resume that failed to load is not: it can be deleted, resumed again). */
  openHere(id: string): boolean {
    return this.active?.id === id && this.unloaded !== id;
  }

  askDelete(ids: string[]) {
    this.menu = null;
    const ok = ids.filter((id) => !this.openHere(id) && !this.others.has(id));
    if (ok.length) this.deleting = { ids: ok, copies: DELETE_COPIES_DEFAULT };
  }

  /** What the dialog's checkbox deletes. */
  plan(ids: string[]): DeletePlan {
    const del = ids.map((id) => this.get(id)).filter((x): x is SessionRecord => !!x);
    const all = [...this.list, ...(this.active && !this.list.some((x) => x.id === this.active!.id) ? [this.active] : [])];
    return deletePlan(del, all, (entry) => {
      const e = records.get(entry);
      if (!e?.copy || e.copyLost || e.copy.adopted) return null;
      return { name: e.name, bytes: e.copy.bytes, unsaved: !!e.pendingSteps?.steps.length };
    });
  }

  get deleteView(): { title: string; line: string; box: string | null; notes: string[]; warn: string[]; copies: boolean } | null {
    const d = this.deleting;
    if (!d) return null;
    const p = this.plan(d.ids);
    const one = d.ids.length === 1;
    const name = one ? (this.get(d.ids[0])?.name ?? (this.bad.find((b) => b.id === d.ids[0])?.name || T.unnamed)) : '';
    const n = p.copies.length;
    return {
      title: one ? T.deleteTitle(name) : T.deleteTitleN(d.ids.length),
      line: T.deleteLine,
      box: n ? (one ? T.deleteCopies(n, gbText(p.bytes)) : T.deleteCopiesN(n, gbText(p.bytes))) : null,
      notes: p.shared.map(T.sharedCopy),
      warn: d.copies ? p.unsaved.map(T.unsavedLost) : [],
      copies: d.copies && n > 0,
    };
  }

  /** Delete: the records go; with the checkbox, the copies no other session holds go as Storage › Delete stored copy
   *  does (the entries stay). Copies kept: Undo. */
  async doDelete() {
    const d = this.deleting;
    const s = this.store;
    this.deleting = null;
    if (!d || !s) return;
    // a failed Resume of one of them: let go (nothing written), its failure goes
    if (this.unloaded && d.ids.includes(this.unloaded)) this.endHere();
    if (this.failure && d.ids.includes(this.failure.id)) this.failure = null;
    const recs = d.ids.map((id) => this.get(id)).filter((x): x is SessionRecord => !!x);
    const p = d.copies ? this.plan(d.ids) : null;
    for (const r of recs) {
      await s.remove(r.id).catch(() => {});
      this.lock.post({ t: 'deleted', id: r.id });
    }
    const badNames = this.bad.filter((b) => d.ids.includes(b.id)).map((b) => b.name);
    this.bad = this.bad.filter((b) => !d.ids.includes(b.id));
    for (const id of d.ids) if (!recs.some((r) => r.id === id)) await s.remove(id).catch(() => {});
    this.list = this.list.filter((x) => !d.ids.includes(x.id));
    this.picked = this.picked.filter((x) => !d.ids.includes(x));
    let freed = 0;
    if (p?.copies.length) {
      for (const c of p.copies) {
        const e = records.get(c.entry);
        if (!e?.copy) continue;
        try {
          await runtime.backend.call('snapshot.delete', { id: e.copy.id, dir: 'datasets', place: e.copy.place === 'folder' ? 'folder' : 'browser' });
          records.update(c.entry, { copy: null, copyLost: undefined, pendingSteps: undefined, sourceSteps: undefined });
          freed += c.bytes;
        } catch {
          /* kept */
        }
      }
      datasets.stored++;
    }
    const one = recs.length === 1;
    if (!recs.length) {
      // records that couldn't be read: gone, nothing to undo
      toasts.push('info', d.ids.length === 1 ? T.deleted(badNames[0] || T.unnamed) : T.deletedN(d.ids.length, null));
      return;
    }
    if (freed) toasts.push('info', one ? T.deletedFreed(recs[0].name, gbText(freed)) : T.deletedN(recs.length, gbText(freed)));
    else
      toasts.push('info', one ? T.deleted(recs[0]?.name ?? '') : T.deletedN(recs.length, null), {
        label: T.undo,
        run: () => void this.undelete(recs),
      });
    log.event(`Deleted ${recs.length === 1 ? recs[0].name : `${recs.length} sessions`}`);
  }

  private async undelete(recs: SessionRecord[]) {
    for (const r of recs) await this.store?.put(r);
    await this.refresh();
    // focus on the restored row's Resume (the toast's Undo is gone), once it shows
    if (typeof document === 'undefined' || !recs.length) return;
    const id = recs[0].id; // (ids are plain: s- and base32)
    setTimeout(() => document.querySelector<HTMLElement>(`[data-session-row="${id}"] [data-session-act="resume"]`)?.focus(), 0);
  }

  // ---------------------------------------------------------------- storage

  /** The open datasets' stored size, and what the next save writes. */
  private get sizes(): { open: number; next: number } {
    const open = datasets.list.reduce((n, r) => n + (r.copy ?? 0), 0);
    const cur = datasets.current;
    if (cur) return { open, next: cur.copy || cur.bytes || 0 };
    // nothing open (Start): the next save is the most recent session's front dataset, once resumed
    const last = byRecent(this.all)[0];
    const e = last?.front ? records.get(last.front) : undefined;
    return { open, next: e?.copy && !e.copyLost ? e.copy.bytes : 0 };
  }

  /** The storage hint (null: none; a folder as the place has no reading of free space). */
  get hint(): StorageHint | null {
    if (!this.enabled || storagePlace.active === 'folder') return null;
    const d = browserCopies.data;
    const sz = this.sizes;
    return storageHint({ usage: d?.usage_bytes ?? null, quota: d?.quota_bytes ?? null, openStored: sz.open, nextSave: sz.next, failedRoom: this.failedRoom });
  }

  get hintText(): string {
    const h = this.hint;
    return h ? hintText(h) : '';
  }

  /** Manage storage: Datasets › Sessions, by Size, largest first. */
  manage() {
    this.popover = false;
    this.page = 'sessions';
    this.sort = { by: 'size', desc: true };
    if (ui.screen === 'boot') ui.screen = 'picker';
    ui.goto('datasets');
  }

  /** Datasets › Sessions (the footer links, All sessions →). */
  openPage() {
    this.popover = false;
    this.page = 'sessions';
    ui.goto('datasets');
  }

  /** A session's stored copies together (none: 0). */
  sizeOf(rec: SessionRecord): number {
    return rec.datasets.reduce((n, id) => {
      const e = records.get(id);
      return n + (e?.copy && !e.copyLost ? e.copy.bytes : 0);
    }, 0);
  }

  // ---------------------------------------------------------------- the save state (top bar)

  get saveState(): SaveState {
    if (!this.active || this.held || !this.enabled) return 'hidden';
    if (this.writingLong) return 'saving';
    if (this.saveError) return 'unsaved';
    if (this.hint) return 'low';
    return 'saved';
  }

  /** The top bar says the session is saved, or is saving it with no failed save behind. */
  get showsSaved(): boolean {
    return this.saveState !== 'hidden' && !this.saveError;
  }

  saveLine(clockNow: number): string {
    const st = this.saveState;
    return saveText(st, clockNow - (this.savedAt ?? clockNow), this.hint?.left ?? 0);
  }

  /** The popover's lines. */
  get pop(): { name: string; saved: string; pending: string; storage: string; low: boolean } | null {
    const a = this.active;
    if (!a) return null;
    const where = storagePlace.active === 'folder' ? T.inFolder(storagePlace.name) : T.inBrowser;
    const e = records.get(datasets.current?.entry);
    const n = e?.pendingSteps?.steps.length ?? 0;
    const d = browserCopies.data;
    const h = this.hint;
    const storage = d?.usage_bytes != null && d.quota_bytes != null ? T.storageLine(gbText(d.usage_bytes), gbText(d.quota_bytes), gbText(Math.max(0, d.quota_bytes - d.usage_bytes))) : '';
    return { name: a.name, saved: T.savedAt(whenText(this.savedAt ?? Date.parse(a.updated)), where), pending: n ? T.pending(n) : '', storage, low: !!h };
  }

  /** The browser tab's title: "<session name> · sclab"; none open: "sclab". */
  get title(): string {
    return T.title(this.active?.name ?? this.held?.name ?? null);
  }

  /** The tag a session shows: "In another tab" (held by one), "Open" (this tab's). */
  tagOf(id: string): string {
    if (this.active?.id === id) return T.openTag;
    return this.others.has(id) ? T.inOtherTab : '';
  }

  // ---------------------------------------------------------------- rows (the start page's card, Datasets › Sessions)

  /** Every session to list: the store's, this tab's as it is now. */
  get all(): SessionRecord[] {
    const a = this.active;
    return a ? [a, ...this.list.filter((x) => x.id !== a.id)] : this.list;
  }

  /** A session dataset as a row shows it (its entry, else the record's name for it). */
  shown = (entry: string): RefShown | undefined => {
    const e = records.get(entry);
    return e ? { name: e.name, shape: e.shape } : undefined;
  };

  /** The amber tag of a row: the front dataset's (`Stored copy lost`, `Source file not found`, the folder's), else
   *  `In another tab`. */
  tagFor(rec: SessionRecord): string {
    if (this.others.has(rec.id)) return T.inOtherTab;
    const e = rec.front ? records.get(rec.front) : undefined;
    if (!e) return '';
    if (e.copyLost) return DSP_TEXT.copyLost;
    if (e.copy?.place === 'folder' && storagePlace.active === 'folder' && storagePlace.access !== 'granted') return storagePlace.access === 'not-found' ? PLACE_TEXT.folderNotFound : PLACE_TEXT.notConnected;
    if (!e.copy && e.sourceMissing) return DSP_TEXT.sourceMissing;
    return '';
  }

  /** Why Resume is off ('' on): a kernel, a load under way, this tab's open session. */
  resumeOff(rec: SessionRecord): string {
    if (runtime.backend.kind === 'kernel') return T.needsBrowser;
    if (this.resuming && this.resuming !== rec.id) return datasets.loadingNow || T.bootLoading(this.get(this.resuming)?.name ?? '', null, null);
    if (datasets.rowLoad || dataset.pending || dataset.opening) return datasets.loadingNow || '';
    return '';
  }

  /** Datasets › Sessions: the rows, filtered and sorted. */
  get tableRows(): SessionRecord[] {
    const q = this.filter.trim().toLowerCase();
    const rows = this.all.filter((r) => !q || r.name.toLowerCase().includes(q) || r.datasets.some((id) => (this.shown(id)?.name ?? r.refs[id]?.name ?? '').toLowerCase().includes(q)));
    const k = this.sort;
    const val = (r: SessionRecord) => (k.by === 'size' ? this.sizeOf(r) : Date.parse(r.updated) || 0);
    return rows.sort((a, b) => (k.desc ? val(b) - val(a) : val(a) - val(b)) || a.name.localeCompare(b.name));
  }

  /** "3 stored copies outside sessions · 1.4 GB" ('' none). */
  get outsideLine(): string {
    const held = heldEntries(this.all);
    const out = records.list.filter((e) => e.copy && !e.copyLost && !held.has(e.id));
    return out.length ? T.outside(out.length, gbText(out.reduce((n, e) => n + (e.copy?.bytes ?? 0), 0))) : '';
  }

  // ---------------------------------------------------------------- tests

  /** Tests: forget this page's state (the store stays). */
  reset() {
    this.endHere();
    this.held = null;
    this.list = [];
    this.bad = [];
    this.failure = null;
    this.resuming = null;
    this.boot = null;
    this.band = null;
    this.deleting = null;
    this.renaming = null;
    this.lastCopy.clear();
    this.lastFail = 0;
    this.failedRoom = false;
    this.savedAt = null;
    this.writing = false;
    this.writingLong = false;
    datasets.readOnly = false;
  }

  /** Tests: the last input as far as idle copies go. */
  input(at = this.clock()) {
    this.lastInput = at;
  }

  stopTicker() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }
}

/** A plot tab as a session keeps it: a cell plot or a Genes tab as a view link would; a result tab as its descriptor. */
function tabOut(t: PlotTab): SessionTab | null {
  if (t.kind === 'color') return { k: 'plot', s: plotDiff(t.controls, freshControls()) };
  if (t.kind === 'genes') return { k: 'genes', s: { gene: t.gene, layer: t.layer, x: t.x, split: t.split, cells: t.cells, o: JSON.parse(JSON.stringify(t.o)) } };
  if ((RESULT_TAB_KINDS as readonly string[]).includes(t.kind)) {
    const { id: _id, ...d } = JSON.parse(JSON.stringify(t)) as Record<string, unknown>;
    delete d.kind;
    return { k: t.kind as SessionTab['k'], d } as SessionTab;
  }
  return null;
}

export const sessions = new Sessions();
