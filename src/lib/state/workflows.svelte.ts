// Workflows (sclab.workflows, LayoutB.dc.html workflow picker): the active one, the built-ins, and the custom ones
// (imported, saved, or made on the Workflows page). Workflows live in the app, never in the dataset: the custom list
// and the choice are kept here (and in localStorage, one key per workflow, so they outlive the tab), and every dataset open, reopen and
// restore passes the workflow explicitly (`ref`; Standard by default), so a workflow stored in a file never wins.
// The choice is kept across backends; what is sent is the effective workflow, per backend: the choice if that backend
// lists it (workflow.list), else Standard ("Droplet QC needs scbamqc · using Standard", once). The choice comes back
// where the plugin is installed again (HANDOFF "Workflows page: use a workflow without data").
// Python's list is a copy: a restart (Stop) or a page reload loses it, and load() sends the app's list back.
// Switching keeps the values the user changed ("Standard · 2 changed values kept").
// The Workflows page (editor.svelte.ts) saves, adds and deletes custom workflows through here.
import { fmtCount } from '../nb';
import type { Backend, WorkflowInfo } from '../backend';
import { dataset } from './dataset.svelte';
import { plots } from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

/** "Workflow 'x' has errors:\nslot 0, defaults.n: Must be ..." -> "slot 0, defaults.n: must be ..." joined with " · " */
function problems(message: string): string {
  const lines = message.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && /has errors:$/.test(lines[0])) lines.shift();
  return lines.join(' · ');
}

const plural = (n: number, one: string, many: string) => fmtCount(n, one, many);

/** The workflow lists' words (designer's spec 2026-12-16: plugin workflows in the picker). */
export const WF_TEXT = { builtin: 'Built-in', plugins: 'From plugins', custom: 'Custom' } as const;
const NBSP = '\u00a0';
/** a workflow name up to this long keeps together (no-break spaces) */
const NBSP_MAX = 20;
const nbsp = (s: string) => s.replace(/ /g, NBSP);
/** The workflow chosen isn't in this backend (a plugin's, picked where the plugin is installed): `fallback` (Standard) is
 *  used in its place, the choice kept. `name` and `plugin` as stored with the choice; only a key stored (a choice of an
 *  earlier build): the key, and no plugin. */
export const wfMissingText = (name: string, plugin: string | null | undefined, fallback = 'Standard') => {
  // no line break inside "using Standard", nor inside a short workflow name (Mockups 2026-12-30)
  const w = name.length <= NBSP_MAX ? nbsp(name) : name;
  const tail = `using${NBSP}${nbsp(fallback)}`;
  return plugin ? `${w} needs ${plugin} · ${tail}` : `${w} isn't installed here · ${tail}`;
};
/** The Workflows page's "Use this workflow" (HANDOFF 2026-12-30): the button, the in-use text, the off states' tooltips,
 *  the toasts. */
export const WF_USE_TEXT = {
  use: 'Use this workflow',
  inUse: 'In use',
  notInstalled: (plugin: string) => `${plugin} isn't installed in this backend`,
  saveFirst: 'Save changes first',
  fixFirst: (n: number) => `Fix ${n} ${n === 1 ? 'error' : 'errors'} first`,
  using: (name: string, dataset: string) => `Using ${name} · ${dataset}`,
  usingNext: (name: string) => `Using ${name} · for the next dataset`,
} as const;
/** New workflow (feedback-2026-12-17 1a): the Workflows page's primary action, the picker's first item, the empty page */
export const NEW_WF_TEXT = { button: 'New workflow', short: 'New', item: 'New workflow…', none: 'No workflows yet' } as const;

/** The picker's groups: sclab's built-ins, then the plugins' workflows (sclab dev75: `plugin` set), then the custom
 *  ones; empty groups left out. */
export function workflowGroups(builtin: WorkflowInfo[], custom: WorkflowInfo[]): { label: string; items: WorkflowInfo[] }[] {
  return [
    { label: WF_TEXT.builtin, items: builtin.filter((w) => !w.plugin) },
    { label: WF_TEXT.plugins, items: builtin.filter((w) => !!w.plugin) },
    { label: WF_TEXT.custom, items: custom },
  ].filter((g) => g.items.length);
}

/** A workflow's title in the header: its name, and a plugin's name after " · " (muted); "Droplet QC · scbamqc". */
export function workflowTitle(w: WorkflowInfo | null | undefined): { name: string; plugin: string; text: string } {
  const name = w?.name ?? '';
  const plugin = w?.plugin ?? '';
  return { name, plugin, text: plugin ? `${name} · ${plugin}` : name };
}

/** "My workflow" -> "my_workflow.toml" */
export const tomlFileName = (name: string) => `${name.trim().replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'workflow'}.toml`;

const OLD_STORE = 'sclab-web.workflows'; // sessionStorage blob of earlier builds, read once
const PREFIX = 'sclab-web.workflow:'; // one key per custom workflow, by name
const ORDER = 'sclab-web.workflows.order';
const REF = 'sclab-web.workflows.ref';
const DEFAULT_REF = 'standard';

/** The workflow chosen: a built-in's key, else a custom one's TOML (`ref`), with its name and plugin as listed when it
 *  was chosen (the toast names them where the backend lacks it). Stored as JSON, `{key, name, plugin}` (a plugin's:
 *  `toml` too, so the Workflows page shows it where the plugin is missing) or `{toml, name}`; earlier builds stored the
 *  bare key or TOML, rewritten as JSON when read. */
export interface WorkflowChoice {
  ref: string;
  name?: string;
  plugin?: string | null;
  /** a plugin workflow's TOML, as listed when chosen */
  toml?: string;
}

/** A built-in's key (not a workflow file's TOML text). */
const isKey = (ref: string) => !/[\n=]/.test(ref);

function choiceJson(c: WorkflowChoice): string {
  if (!isKey(c.ref)) return JSON.stringify({ toml: c.ref, ...(c.name ? { name: c.name } : {}) });
  return JSON.stringify({ key: c.ref, ...(c.name ? { name: c.name } : {}), ...(c.plugin ? { plugin: c.plugin, ...(c.toml ? { toml: c.toml } : {}) } : {}) });
}

/** The stored choice: JSON, or a bare key / TOML of an earlier build (`bare`: to be written back as JSON). */
function parseChoice(v: string | null): { choice: WorkflowChoice; bare: boolean } {
  if (!v) return { choice: { ref: DEFAULT_REF }, bare: false };
  try {
    const o = JSON.parse(v) as { key?: unknown; toml?: unknown; name?: unknown; plugin?: unknown };
    const ref = typeof o?.key === 'string' && o.key ? o.key : typeof o?.toml === 'string' && o.toml ? o.toml : null;
    if (ref) {
      const c: WorkflowChoice = { ref };
      if (typeof o.name === 'string' && o.name) c.name = o.name;
      if (typeof o.plugin === 'string' && o.plugin) c.plugin = o.plugin;
      if (typeof o.key === 'string' && typeof o.toml === 'string' && o.toml) c.toml = o.toml;
      return { choice: c, bare: false };
    }
  } catch {
    // not JSON: a bare key or TOML
  }
  return { choice: { ref: v }, bare: true };
}

/** The choice for workflow `w` (its name and plugin; a plugin's TOML). */
function choiceOf(w: WorkflowInfo): WorkflowChoice {
  if (!w.key) return { ref: w.toml, name: w.name };
  return { ref: w.key, name: w.name, plugin: w.plugin ?? null, ...(w.plugin && w.toml ? { toml: w.toml } : {}) };
}

interface Stored {
  choice: WorkflowChoice;
  custom: WorkflowInfo[];
}

/** localStorage when it works (workflows outlive the tab), else sessionStorage, else nothing. */
function pickStorage(): { store: Storage | null; lasting: boolean } {
  for (const [get, lasting] of [
    [() => localStorage, true],
    [() => sessionStorage, false],
  ] as const) {
    try {
      const s = get();
      const k = `${PREFIX}__probe`;
      s.setItem(k, '1');
      s.removeItem(k);
      return { store: s, lasting };
    } catch {
      // blocked or private mode: try the next
    }
  }
  return { store: null, lasting: false };
}

const valid = (w: unknown): w is WorkflowInfo =>
  !!w && typeof (w as WorkflowInfo).name === 'string' && typeof (w as WorkflowInfo).toml === 'string';

function readStore(store: Storage | null): Stored {
  const out: Stored = { choice: { ref: DEFAULT_REF }, custom: [] };
  if (!store) return out;
  try {
    const byName = new Map<string, WorkflowInfo>();
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (!k?.startsWith(PREFIX) || k === `${PREFIX}__probe`) continue;
      const w = JSON.parse(store.getItem(k) ?? 'null');
      if (valid(w)) byName.set(w.name, w);
    }
    // earlier builds kept one blob in sessionStorage: carry its workflows over once
    const old = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(OLD_STORE);
    if (old) {
      const v = JSON.parse(old) as { ref?: unknown; custom?: unknown };
      for (const w of Array.isArray(v.custom) ? v.custom : []) if (valid(w) && !byName.has(w.name)) byName.set(w.name, w);
      if (typeof v.ref === 'string' && v.ref && !store.getItem(REF)) store.setItem(REF, v.ref);
      sessionStorage.removeItem(OLD_STORE);
    }
    const order = JSON.parse(store.getItem(ORDER) ?? '[]') as unknown;
    const names = Array.isArray(order) ? order.filter((n): n is string => typeof n === 'string' && byName.has(n)) : [];
    for (const n of byName.keys()) if (!names.includes(n)) names.push(n);
    out.custom = names.map((n) => byName.get(n)!);
    const { choice, bare } = parseChoice(store.getItem(REF));
    out.choice = choice;
    if (bare) store.setItem(REF, choiceJson(choice)); // an earlier build's bare key or TOML: JSON from now on
  } catch {
    // unreadable: start from the built-ins
  }
  return out;
}

class Workflows {
  #storage = pickStorage();
  #stored = readStore(this.#storage.store);
  /** names this tab wrote or read: only those are removed from storage (another tab's new ones stay) */
  #known = new Set(this.#stored.custom.map((w) => w.name));
  #warned = false;
  #active = $state.raw<WorkflowInfo | null>(null);
  #custom = $state.raw<WorkflowInfo[]>(this.#stored.custom);
  /** The choice: a built-in's key, else the custom workflow's TOML; its name and plugin. Kept across backends. */
  #choice = $state.raw<WorkflowChoice>(this.#stored.choice);
  /** Per backend: the built-ins' keys it lists (workflow.list), read in `gen` (runtime.gen: a switch, an attach or a new
   *  kernel reads again). `#rev` makes `ref` follow. */
  #lists = new WeakMap<Backend, { gen: number; keys: Set<string> }>();
  #rev = $state(0);
  /** plugin workflows a backend listed on this page (the Workflows page keeps those the backend in use lacks, off) */
  #seen = $state.raw<WorkflowInfo[]>([]);
  /** the "<workflow> needs <plugin>" toast was shown for this "gen:key" (once per backend switch or page load) */
  #said = '';
  builtin = $state.raw<WorkflowInfo[]>([]);
  /** a switch, import or save is on its way */
  switching = $state(false);
  /** the Save as workflow dialog is open */
  saveOpen = $state(false);

  /** The workflow active in Analyze (null before a dataset is open). */
  get active(): WorkflowInfo | null {
    return this.#active;
  }
  set active(w: WorkflowInfo | null) {
    this.#active = w;
    if (w) this.#choice = choiceOf(w);
    this.persist();
  }

  /** Custom workflows (imported, saved, made on the Workflows page): the app's list is the source of truth. */
  get custom(): WorkflowInfo[] {
    return this.#custom;
  }
  set custom(list: WorkflowInfo[]) {
    this.#custom = list;
    this.persist();
  }

  /** The workflow to send to the backend in use (dataset.open, reopen, restore, activation): the choice (a built-in's key,
   *  else its TOML), or Standard where that backend doesn't list it. Not read yet for this backend: the choice (rpc
   *  `_host_workflow` falls back on its own); `refFor` reads first. */
  get ref(): string {
    return this.effective(runtime.backend);
  }

  /** The choice as made (kept across backends): a built-in's key, else its TOML; its name and plugin when known. */
  get choice(): WorkflowChoice {
    return this.#choice;
  }

  /** `ref` for backend `b` (default: the one in use), its list read first if this page hasn't yet (workflow.list works
   *  with no dataset open). A backend switch sends the dataset to the new one with this. */
  async refFor(b: Backend = runtime.backend): Promise<string> {
    if (isKey(this.#choice.ref) && this.#choice.ref !== DEFAULT_REF) await this.ensureListed(b);
    return this.effective(b);
  }

  /** Backend `b`'s workflows, read if this page hasn't since its last switch (the Workflows page with no data open). */
  async ensureListed(b: Backend = runtime.backend) {
    if (!this.listed(b)) await this.probe(b);
  }

  /** Read backend `b`'s workflows (no dataset needed); the one in use: its built-ins are the list. Failures: unknown. */
  async probe(b: Backend = runtime.backend) {
    try {
      const r = await b.call('workflow.list', {});
      this.learn(b, r.builtin);
      if (b === runtime.backend) this.builtin = r.builtin;
    } catch {
      // not ready, or an older Python that needs a dataset: the choice is sent, Python falls back
    }
  }

  /** The keys backend `b` lists, if read (for the one in use: since its last switch). */
  private listed(b: Backend): Set<string> | null {
    void this.#rev;
    const e = this.#lists.get(b);
    if (!e || (b === runtime.backend && e.gen !== runtime.gen)) return null;
    return e.keys;
  }

  private effective(b: Backend): string {
    const ref = this.#choice.ref;
    if (!isKey(ref) || ref === DEFAULT_REF) return ref;
    const keys = this.listed(b);
    return keys && !keys.has(ref) ? DEFAULT_REF : ref;
  }

  /** Backend `b` lists `builtin`: noted, plugin workflows remembered; the choice there again: said again if it goes. */
  private learn(b: Backend, builtin: WorkflowInfo[]) {
    const keys = new Set(builtin.flatMap((w) => (w.key ? [w.key] : [])));
    this.#lists.set(b, { gen: runtime.gen, keys });
    this.#rev++;
    const plug = builtin.filter((w) => w.key && w.plugin);
    if (plug.length) this.#seen = [...this.#seen.filter((s) => !plug.some((w) => w.key === s.key)), ...plug];
    const c = this.#choice;
    if (keys.has(c.ref) && this.#said.endsWith(`:${c.ref}`)) this.#said = '';
  }

  /** Plugin workflows the backend in use doesn't list (read), as last listed on this page or stored with the choice:
   *  the Workflows page lists them, "Use this workflow" off. */
  get missingHere(): WorkflowInfo[] {
    const keys = this.listed(runtime.backend);
    if (!keys) return [];
    const out = this.#seen.filter((w) => !keys.has(w.key!));
    const c = this.#choice;
    if (isKey(c.ref) && c.plugin && !keys.has(c.ref) && !out.some((w) => w.key === c.ref))
      out.push({ key: c.ref, plugin: c.plugin, name: c.name ?? c.ref, description: '', n_steps: 0, toml: c.toml ?? '' });
    return out;
  }

  /** The choice isn't in this backend: Standard stands in, said once per backend switch or page load. */
  private sayMissing() {
    const c = this.#choice;
    const said = `${runtime.gen}:${c.ref}`;
    if (this.#said === said) return;
    this.#said = said;
    const seen = this.#seen.find((w) => w.key === c.ref);
    const std = this.builtin.find((w) => w.key === DEFAULT_REF)?.name ?? 'Standard';
    toasts.push('warning', wfMissingText(c.name ?? seen?.name ?? c.ref, c.plugin ?? seen?.plugin, std), null, `wf-missing:${c.ref}`);
  }

  private persist() {
    const store = this.#storage.store;
    if (!this.#storage.lasting && !this.#warned && this.#custom.length) {
      this.#warned = true;
      toasts.push('warning', 'Workflows not saved · browser storage unavailable · export .toml to keep them');
    }
    if (!store) return;
    try {
      store.setItem(REF, choiceJson(this.#choice));
      const names = this.#custom.map((w) => w.name);
      for (const w of this.#custom) {
        const k = PREFIX + w.name;
        const v = JSON.stringify(w);
        if (store.getItem(k) !== v) store.setItem(k, v);
      }
      for (const n of this.#known) if (!names.includes(n)) store.removeItem(PREFIX + n);
      this.#known = new Set(names);
      store.setItem(ORDER, JSON.stringify(names));
    } catch {
      // storage full or blocked: kept in memory for this page
    }
  }

  /** After a dataset open or restore: the built-ins and the active workflow from Python. Python's custom list is sent
   *  the app's ones it lacks (a restart or reload lost them); their info (steps here) comes back fresh. */
  async load() {
    const b = runtime.backend;
    const r = await b.call('workflow.list', {});
    this.learn(b, r.builtin);
    this.builtin = r.builtin;
    const py = new Map(r.custom.map((w) => [w.name, w]));
    const list: WorkflowInfo[] = [];
    for (const w of this.#custom) {
      if (this.builtin.some((b) => b.name === w.name)) continue;
      try {
        list.push(py.get(w.name) ?? (await runtime.backend.call('workflow.keep', { toml: w.toml })));
      } catch {
        list.push(w); // unreadable here (e.g. after an sclab update): stays listed, the editor reports why
      }
    }
    // Python only holds what the app sent (the mock starts with an example): keep any the app lacks
    for (const w of r.custom) if (!list.some((x) => x.name === w.name) && !this.builtin.some((b) => b.name === w.name)) list.push(w);
    this.custom = list;
    // the choice is a workflow this backend lacks (a plugin's): Standard stood in (sent as such, or Python's fallback);
    // said once, the choice kept for a backend that has it. Otherwise the choice follows the active one (its name and
    // plugin as listed here).
    const c = this.#choice.ref;
    const lacking = isKey(c) && (r.missing === c || !r.builtin.some((w) => w.key === c));
    if (lacking) {
      this.#active = r.active;
      this.sayMissing();
    } else this.active = r.active;
  }

  /** Remember custom workflows by name; a newer one with the same name replaces the older (import, save). */
  private addCustom(list: WorkflowInfo[]) {
    let out = [...this.#custom];
    for (const w of list) {
      if (w.key || this.builtin.some((b) => b.name === w.name)) continue;
      const i = out.findIndex((x) => x.name === w.name);
      if (i < 0) out = [...out, w];
      else out[i] = w;
    }
    this.custom = out;
  }

  /** The workflow in use in Analyze (with no dataset open: the one the next dataset opens with here, `ref`). */
  isActive(w: WorkflowInfo): boolean {
    const a = dataset.summary ? this.#active : null;
    if (!a) {
      const ref = this.ref;
      return w.key ? ref === w.key : ref === w.toml;
    }
    return w.key ? a.key === w.key : !a.key && a.name === w.name && a.toml === w.toml;
  }

  /** The choice, with no dataset open (a session's workflow, chosen before its data opens). */
  choose(w: WorkflowInfo) {
    this.#choice = choiceOf(w);
    this.persist();
  }

  /** A name a new workflow can't take: a built-in's or a custom one's (any case). */
  nameTaken(name: string): boolean {
    const n = name.trim().toLowerCase();
    return [...this.builtin, ...this.#custom].some((w) => w.name.toLowerCase() === n);
  }

  private async busyWith(fail: string, run: () => Promise<void>) {
    if (this.switching || steps.busy) return;
    this.switching = true;
    try {
      await run();
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type !== 'Stopped') toasts.push('error', `${fail} · ${problems(info.message)}`);
    } finally {
      this.switching = false;
    }
  }

  /** Picker: switch to a built-in or custom workflow. */
  async pick(w: WorkflowInfo) {
    if (this.isActive(w)) return;
    await this.busyWith(`Can't switch to ${w.name}`, async () => {
      const kept = await this.switchTo(w);
      if (kept) toasts.push('info', `${w.name} · ${plural(kept, 'changed value', 'changed values')} kept`);
    });
  }

  /** The dataset in front switches to `w`, changed values kept; returns how many. */
  private async switchTo(w: WorkflowInfo): Promise<number> {
    const r = await steps.setWorkflow(w.key ? { key: w.key } : { toml: w.toml });
    this.active = r.workflow;
    plots.applyWorkflowPlot(r.workflow?.plot, true);
    return r.kept;
  }

  /** Workflows page "Use this workflow": with a dataset open, a switch as the picker's (changed values kept); with none,
   *  the choice for the next dataset. `shown`: the dataset's name as the top bar shows it (no file extension). */
  async use(w: WorkflowInfo, shown?: string) {
    if (this.isActive(w)) return;
    const s = dataset.summary;
    if (!s || !this.#active) {
      if (this.switching || steps.busy) return;
      this.choose(w);
      toasts.push('success', WF_USE_TEXT.usingNext(w.name));
      return;
    }
    await this.busyWith(`Can't switch to ${w.name}`, async () => {
      await this.switchTo(w);
      toasts.push('success', WF_USE_TEXT.using(w.name, shown || s.name.replace(/\.h5ad$/i, '')));
    });
  }

  /** Import…: a .toml workflow file becomes a custom workflow and the active one. */
  async importFile(file: File) {
    await this.busyWith(`Can't import ${file.name}`, async () => {
      const r = await steps.setWorkflow({ toml: await file.text() });
      if (r.workflow) this.addCustom([r.workflow]);
      this.active = r.workflow;
      plots.applyWorkflowPlot(r.workflow?.plot, true);
      const name = r.workflow?.name ?? file.name;
      const parts = [`${name} imported`, ...r.warnings];
      if (r.kept) parts.push(plural(r.kept, 'changed value kept', 'changed values kept'));
      toasts.push(r.warnings.length ? 'warning' : 'success', parts.join(' · '));
    });
  }

  /** Save as workflow preview: the active workflow named `name`, the values the user changed as its defaults. */
  async exportToml(name: string): Promise<string> {
    const r = await runtime.backend.call('workflow.export', { name, values: steps.changedBySlot() });
    return r.toml;
  }

  /** Save as workflow: the TOML joins the custom workflows and becomes the active one. */
  async save(name: string, toml: string): Promise<boolean> {
    let ok = false;
    await this.busyWith(`Can't save ${name}`, async () => {
      const r = await steps.setWorkflow({ toml });
      if (r.workflow) this.addCustom([r.workflow]);
      this.active = r.workflow;
      plots.applyWorkflowPlot(r.workflow?.plot, true);
      toasts.push('success', `${name} saved`);
      ok = true;
    });
    return ok;
  }

  /** Workflows page: a new custom workflow (Duplicate to edit, New, Import) joins the list; not made active. A custom one
   *  with the same name is replaced. */
  async keepCustom(toml: string): Promise<WorkflowInfo> {
    const info = await runtime.backend.call('workflow.keep', { toml });
    this.addCustom([info]);
    return info;
  }

  /** Workflows page Save: the custom workflow `oldName` becomes `toml` (maybe renamed), in place in the list. In use in
   *  Analyze: applied there too, keeping the values the user changed (as a switch). Null if it failed (toast). */
  async replaceCustom(oldName: string, toml: string, inUse: boolean): Promise<WorkflowInfo | null> {
    let out: WorkflowInfo | null = null;
    await this.busyWith(`Can't save ${oldName}`, async () => {
      let info: WorkflowInfo;
      let kept = 0;
      const open = inUse && !!this.#active && !!dataset.summary;
      if (open) {
        const r = await steps.setWorkflow({ toml });
        if (!r.workflow) return;
        info = r.workflow;
        kept = r.kept;
        if (info.name !== oldName) await runtime.backend.call('workflow.forget', { name: oldName });
      } else {
        info = await runtime.backend.call('workflow.keep', { toml, old_name: oldName });
      }
      const list = this.#custom.filter((c) => c.name !== info.name || c.name === oldName);
      const i = list.findIndex((c) => c.name === oldName);
      this.custom = i < 0 ? [...list, info] : list.map((c, k) => (k === i ? info : c));
      if (open) {
        this.active = info;
        plots.applyWorkflowPlot(info.plot, true);
      }
      else if (inUse) this.#choice = choiceOf(info); // chosen for the next dataset open
      this.persist();
      toasts.push(kept ? 'info' : 'success', kept ? `${info.name} · ${plural(kept, 'changed value', 'changed values')} kept` : `${info.name} saved`);
      out = info;
    });
    return out;
  }

  /** Workflows page Delete: a custom workflow not in use leaves the list. Returns where it was (Undo puts it back). */
  async deleteCustom(name: string): Promise<number> {
    const i = this.#custom.findIndex((c) => c.name === name);
    if (i < 0 || this.#custom.some((c) => c.name === name && this.isActive(c))) return -1;
    await runtime.backend.call('workflow.forget', { name });
    this.custom = this.#custom.filter((c) => c.name !== name);
    return i;
  }

  /** Undo of Delete: back in the list at `at`. */
  async restoreCustom(info: WorkflowInfo, at: number) {
    await runtime.backend.call('workflow.keep', { toml: info.toml });
    const rest = this.#custom.filter((c) => c.name !== info.name);
    this.custom = [...rest.slice(0, at), info, ...rest.slice(at)];
  }
}

export const workflows = new Workflows();
