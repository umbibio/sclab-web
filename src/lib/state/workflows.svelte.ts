// Workflows (sclab.workflows, LayoutB.dc.html workflow picker): the active one, the built-ins, and the custom ones
// (imported, saved, or made on the Workflows page). Workflows live in the app, never in the dataset: the custom list
// and the choice are kept here (and in localStorage, one key per workflow, so they outlive the tab), and every dataset open, reopen and
// restore passes the choice explicitly (`ref`; Standard by default), so a workflow stored in a file never wins.
// Python's list is a copy: a restart (Stop) or a page reload loses it, and load() sends the app's list back.
// Switching keeps the values the user changed ("Standard · 2 changed values kept").
// The Workflows page (editor.svelte.ts) saves, adds and deletes custom workflows through here.
import { fmtCount } from '../nb';
import type { WorkflowInfo } from '../backend';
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
/** A dataset opened, restored or activated with a workflow chosen elsewhere that isn't installed here (a plugin's, picked
 *  on a kernel that has the plugin): Python used `fallback` in its place (rpc `_host_workflow`, workflow.list `missing`). */
export const wfMissingText = (key: string, fallback: string) => `Workflow ${key} not installed here · opened with ${fallback}`;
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

interface Stored {
  ref: string;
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
  const out: Stored = { ref: DEFAULT_REF, custom: [] };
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
      const v = JSON.parse(old) as Partial<Stored>;
      for (const w of Array.isArray(v.custom) ? v.custom : []) if (valid(w) && !byName.has(w.name)) byName.set(w.name, w);
      if (typeof v.ref === 'string' && v.ref && !store.getItem(REF)) store.setItem(REF, v.ref);
      sessionStorage.removeItem(OLD_STORE);
    }
    const order = JSON.parse(store.getItem(ORDER) ?? '[]') as unknown;
    const names = Array.isArray(order) ? order.filter((n): n is string => typeof n === 'string' && byName.has(n)) : [];
    for (const n of byName.keys()) if (!names.includes(n)) names.push(n);
    out.custom = names.map((n) => byName.get(n)!);
    out.ref = store.getItem(REF) || DEFAULT_REF;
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
  /** The choice: a built-in's key, else the custom workflow's TOML. */
  #ref = $state(this.#stored.ref);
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
    if (w) this.#ref = w.key ?? w.toml;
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

  /** The workflow chosen in the app, for dataset.open, reopen and restore: a built-in's key, else its TOML. */
  get ref(): string {
    return this.#ref;
  }

  private persist() {
    const store = this.#storage.store;
    if (!this.#storage.lasting && !this.#warned && this.#custom.length) {
      this.#warned = true;
      toasts.push('warning', 'Workflows not saved · browser storage unavailable · export .toml to keep them');
    }
    if (!store) return;
    try {
      store.setItem(REF, this.#ref);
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
    const r = await runtime.backend.call('workflow.list', {});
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
    // the choice names a workflow not installed here: Python opened with Standard; said once, and the choice follows
    // (stored), so later opens don't ask for it again
    const missing = r.missing && r.missing === this.#ref ? r.missing : null;
    this.active = r.active;
    if (missing) toasts.push('warning', wfMissingText(missing, r.active?.name ?? 'Standard'), null, `wf-missing:${missing}`);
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

  /** The workflow in use in Analyze (before a dataset is open: the one chosen for it). */
  isActive(w: WorkflowInfo): boolean {
    const a = this.#active;
    if (!a) return w.key ? this.#ref === w.key : this.#ref === w.toml;
    return w.key ? a.key === w.key : !a.key && a.name === w.name && a.toml === w.toml;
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
      const r = await steps.setWorkflow(w.key ? { key: w.key } : { toml: w.toml });
      this.active = r.workflow;
      plots.applyWorkflowPlot(r.workflow?.plot, true);
      if (r.kept) toasts.push('info', `${w.name} · ${plural(r.kept, 'changed value', 'changed values')} kept`);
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
      const open = inUse && !!this.#active;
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
      else if (inUse) this.#ref = info.toml; // chosen for the next dataset open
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
