// Workflows page (WorkflowEditor.dc.html, HANDOFF "Workflow editor"): the workflow list, the open workflow's draft, its
// validate() issues and TOML. Built-ins are read-only (Duplicate to edit). Drafts are kept per workflow until saved or
// discarded (a dot in the list). Every edit goes through sclab's Workflow API in Python (rpc workflow.edit); Python runs
// one call at a time, so while a step runs the page is locked. Saving a custom workflow in use in Analyze applies it
// there (changed values kept, as a switch); one not in use only changes the list. The active workflow is otherwise
// untouched.
import type { CheckedDraft, DraftOp, FormParam, StepSchema, WorkflowDraft, WorkflowInfo, WorkflowIssue } from '../backend';
import { saveText } from '../download';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { exportLockText, steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { tomlFileName, WF_USE_TEXT, workflows } from './workflows.svelte';
import { KeyReorder } from './keyReorder.svelte';

export interface EditorRow {
  id: string;
  info: WorkflowInfo;
  builtin: boolean;
  /** the draft's name while it has unsaved changes */
  name: string;
  nSteps: number;
  dirty: boolean;
  /** the one the step row shows, or the next dataset opens with (the list's "In use" tag) */
  inUse: boolean;
  /** a plugin's workflow the backend in use doesn't list (its plugin isn't installed here): listed, can't be used */
  missing: boolean;
}

export type EditorTab = 'edit' | 'toml';

const idOf = (w: WorkflowInfo) => (w.key ? `b:${w.key}` : `c:${w.name}`);
const slotCount = (toml: string) => (toml.match(/^\[\[steps\]\]\s*$/gm) ?? []).length;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];

/** A step that is not installed here: unknown, or the placeholder steps.list adds for the active workflow's slots. */
function installed(st: StepSchema | undefined): st is StepSchema {
  return !!st && !(st.unavailable === 'Not installed' && !st.params.length);
}

class Editor {
  editId = $state('');
  /** the selected slot (index) of the open workflow */
  sel = $state(0);
  /** the keyboard reorder of the slot strip (a chip focused: Space, ← →, Space or Enter; Esc cancels) */
  readonly kbd = new KeyReorder('x');
  tab = $state<EditorTab>('edit');
  /** the saved version of each workflow opened here, and the TOML it was read from */
  private base = $state.raw<Record<string, CheckedDraft>>({});
  private src: Record<string, string> = {};
  /** unsaved drafts */
  private drafts = $state.raw<Record<string, CheckedDraft>>({});
  /** defaults form extras per step (rpc workflow.form) */
  forms = $state.raw<Record<string, FormParam[]>>({});
  /** steps the page offers that steps.list leaves out (Keep / Drop outside a workflow with such a slot; rpc workflow.extra) */
  extra = $state.raw<StepSchema[]>([]);
  /** `extra` was read with no dataset open (every installed step) */
  private extraAll = false;
  /** reading the open workflow failed */
  failed = $state('');
  private chain: Promise<unknown> = Promise.resolve();

  get rows(): EditorRow[] {
    const row = (w: WorkflowInfo, builtin: boolean, missing = false): EditorRow => {
      const id = idOf(w);
      const d = this.drafts[id];
      return {
        id,
        info: w,
        builtin,
        name: d ? d.draft.name : w.name,
        nSteps: d ? d.draft.steps.length : slotCount(w.toml),
        dirty: !!d,
        inUse: !missing && workflows.isActive(w),
        missing,
      };
    };
    return [
      ...workflows.builtin.map((w) => row(w, true)),
      ...workflows.missingHere.map((w) => row(w, true, true)),
      ...workflows.custom.map((w) => row(w, false)),
    ];
  }

  get row(): EditorRow | undefined {
    return this.rows.find((r) => r.id === this.editId);
  }

  get readOnly(): boolean {
    return this.row?.builtin ?? true;
  }

  /** Python is busy with a step (edits would wait for it) or a workflow switch. */
  get locked(): boolean {
    return steps.busy || workflows.switching;
  }

  get lockText(): string {
    const job = steps.job;
    if (workflows.switching) return 'Locked while switching workflow';
    return job.export ? exportLockText(job.export) : job.step ? `Locked while ${steps.label(job.step)} runs` : 'Locked while running';
  }

  get current(): CheckedDraft | undefined {
    return this.drafts[this.editId] ?? this.base[this.editId];
  }

  get draft(): WorkflowDraft | undefined {
    return this.current?.draft;
  }

  get dirty(): boolean {
    return !!this.drafts[this.editId];
  }

  /** A step's schema (null: not installed here). */
  stepOf(name: string): StepSchema | null {
    const st = steps.list.find((s) => s.name === name);
    if (installed(st)) return st;
    return this.extra.find((s) => s.name === name) ?? null;
  }

  /** Every step Add step offers: steps.list's, then the extras it leaves out. */
  get catalog(): StepSchema[] {
    const have = new Set(steps.list.map((s) => s.name));
    return [...steps.list, ...this.extra.filter((s) => !have.has(s.name))];
  }

  /** Read the extras once (again after a failure, and when a dataset opens or closes). No dataset open: every
   *  installed step (steps.list has none), so the strip and panel show labels and parameters. */
  async loadExtra() {
    const all = !dataset.summary;
    if (this.extra.length && this.extraAll === all) return;
    try {
      this.extra = await runtime.backend.call('workflow.extra', all ? { all } : {});
      this.extraAll = all;
    } catch {
      // the page offers steps.list's
    }
  }

  stepLabel(name: string): string {
    return this.stepOf(name)?.label ?? name;
  }

  slotLabel(i: number): string {
    const s = this.draft?.steps[i];
    return s ? s.label || this.stepLabel(s.step) : '';
  }

  /** validate()'s issues, plus the page's own: a name another workflow has, a label two slots share, no steps. Built-ins
   *  are read-only: none. */
  get issues(): WorkflowIssue[] {
    const c = this.current;
    if (!c || this.readOnly) return [];
    const out = c.issues.map((q) => (q.field === 'name' && q.slot === null ? { ...q, message: 'Required' } : q));
    const name = c.draft.name.trim().toLowerCase();
    if (name && this.rows.some((r) => r.id !== this.editId && r.info.name.trim().toLowerCase() === name))
      out.push({ slot: null, field: 'name', level: 'error', message: 'Name already used' });
    if (!c.draft.steps.length) out.push({ slot: null, field: 'steps', level: 'error', message: 'No steps' });
    const labels = c.draft.steps.map((_, i) => this.slotLabel(i).trim().toLowerCase());
    labels.forEach((l, i) => {
      if (labels.indexOf(l) !== labels.lastIndexOf(l)) out.push({ slot: i, field: 'label', level: 'error', message: 'Label already used' });
    });
    return out;
  }

  get errors(): number {
    return this.issues.filter((q) => q.level === 'error').length;
  }

  /** The workflow the page opens on: the one in use in Analyze, else the first (Standard). */
  defaultId(): string {
    const rows = this.rows;
    return (rows.find((r) => r.inUse) ?? rows[0])?.id ?? '';
  }

  /** "Edit workflows…" in the picker: the Workflows page on the active workflow. */
  open() {
    ui.closeCatalog();
    ui.section = 'workflows';
    void this.pick(this.defaultId());
  }

  /** "New workflow…" in the picker: the Workflows page on a new custom workflow. */
  async openNew() {
    if (this.locked) return;
    ui.closeCatalog();
    ui.section = 'workflows';
    await this.newWorkflow();
  }

  /** The page shows a workflow from the list (a rail click keeps the last one, if it still exists). The backend's
   *  workflows read first when no dataset has listed them (no data open yet). */
  async ensureOpen() {
    await workflows.ensureListed();
    if (!this.row) await this.pick(this.defaultId());
    else await this.load(this.editId);
  }

  async pick(id: string) {
    if (!id) return;
    if (id !== this.editId) {
      this.editId = id;
      this.sel = 0;
    }
    await this.load(id);
  }

  /** Read a workflow into an editor draft, again if its TOML changed since (e.g. imported again from the picker). */
  private async load(id: string) {
    void this.loadExtra();
    const r = this.rows.find((x) => x.id === id);
    if (!r || (this.base[id] && this.src[id] === r.info.toml)) return;
    try {
      // a plugin's workflow not installed here: from its TOML as last listed
      const c = await runtime.backend.call('workflow.draft', r.info.key && !(r.missing && r.info.toml) ? { key: r.info.key } : { toml: r.info.toml });
      this.src[id] = r.info.toml;
      this.base = { ...this.base, [id]: c };
      const d = this.drafts[id];
      if (d && same(d.draft, c.draft)) this.setDraft(id, null);
      if (this.editId === id) this.failed = '';
    } catch (e) {
      if (this.editId === id) this.failed = `Can't read ${r.info.name} · ${firstLine(e)}`;
    }
  }

  /** The defaults form's extras for a step, read once per step. */
  async form(step: string) {
    if (this.forms[step] || !this.stepOf(step)) return;
    try {
      const r = await runtime.backend.call('workflow.form', { step });
      this.forms = { ...this.forms, [step]: r.params };
    } catch {
      this.forms = { ...this.forms, [step]: [] };
    }
  }

  private setDraft(id: string, c: CheckedDraft | null) {
    const next = { ...this.drafts };
    if (c && !(this.base[id] && same(c.draft, this.base[id].draft))) next[id] = c;
    else delete next[id];
    this.drafts = next;
  }

  /** Resolves once the edits asked for so far are applied. */
  idle(): Promise<unknown> {
    return this.chain;
  }

  /** Apply edits to the open draft (one after another, each on the result of the last); then select `sel`. */
  edit(ops: DraftOp[], sel?: number): Promise<unknown> {
    const id = this.editId;
    if (this.readOnly || this.locked) return Promise.resolve();
    this.chain = this.chain.then(async () => {
      const cur = this.drafts[id] ?? this.base[id];
      if (!cur) return;
      try {
        const r = await runtime.backend.call('workflow.edit', { draft: cur.draft, ops });
        this.setDraft(id, r);
        if (sel !== undefined && this.editId === id) this.sel = Math.max(0, Math.min(sel, r.draft.steps.length - 1));
      } catch (e) {
        toasts.push('error', `Can't edit · ${firstLine(e)}`);
      }
    });
    return this.chain;
  }

  /** Resolves when the queued edits are done. */
  settled(): Promise<unknown> {
    return this.chain;
  }

  setMeta(field: 'name' | 'description', value: string) {
    void this.edit([field === 'name' ? { op: 'meta', name: value } : { op: 'meta', description: value }]);
  }

  setSlot(i: number, fields: Partial<Record<'label' | 'when' | 'defaults' | 'plot', unknown>>) {
    void this.edit([{ op: 'set', slot: i, fields }]);
  }

  /** One default value of slot `i`; undefined removes the key (the step's own default, or Follow dataset). */
  setDefault(i: number, name: string, value: unknown) {
    const s = this.draft?.steps[i];
    if (!s) return;
    const d = { ...(s.defaults ?? {}) };
    if (value === undefined) delete d[name];
    else d[name] = value;
    this.setSlot(i, { defaults: Object.keys(d).length ? d : null });
  }

  setPlot(i: number, key: string, value: string) {
    const s = this.draft?.steps[i];
    if (!s) return;
    const p = { ...(s.plot ?? {}) };
    if (value.trim()) p[key] = value.trim();
    else delete p[key];
    this.setSlot(i, { plot: Object.keys(p).length ? p : null });
  }

  /** Add step: after the selected slot (at the start of an empty workflow). */
  add(step: string) {
    const n = this.draft?.steps.length ?? 0;
    const at = n ? Math.min(this.sel, n - 1) + 1 : 0;
    return this.edit([{ op: 'add', step, index: at }], at);
  }

  duplicate(i: number) {
    return this.edit([{ op: 'duplicate', slot: i }], i + 1);
  }

  remove(i: number) {
    return this.edit([{ op: 'remove', slot: i }], i);
  }

  /** Move slot `i` to position `j`; false if it can't move there. */
  async move(i: number, j: number): Promise<boolean> {
    const n = this.draft?.steps.length ?? 0;
    if (this.readOnly || this.locked || i === j || i < 0 || j < 0 || i >= n || j >= n) return false;
    await this.edit([{ op: 'move', slot: i, index: j }], j);
    return true;
  }

  /** A key on slot chip `i` for the keyboard reorder: true if it was the pattern's (the caller prevents its default).
   *  The drop moves the slot (one edit). */
  reorderKey(i: number, e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; repeat?: boolean }): boolean {
    const n = this.draft?.steps.length ?? 0;
    if (this.readOnly || this.locked || i < 0 || i >= n) return false;
    return !!this.kbd.onKey(String(i), e, { index: i, count: n, label: this.slotLabel(i) }, (from, to) => {
      void this.move(from, to);
    });
  }

  discard() {
    this.setDraft(this.editId, null);
    this.sel = Math.min(this.sel, Math.max(0, (this.draft?.steps.length ?? 1) - 1));
  }

  async save() {
    const r = this.row;
    let c = this.current;
    if (!r || r.builtin || !c || !this.dirty || this.errors || this.locked) return;
    await this.chain;
    c = this.current!;
    const name = c.draft.name.trim();
    if (name !== c.draft.name) {
      try {
        c = await runtime.backend.call('workflow.edit', { draft: c.draft, ops: [{ op: 'meta', name }] });
      } catch (e) {
        toasts.push('error', `Can't save ${name} · ${firstLine(e)}`);
        return;
      }
    }
    const id = r.id;
    const info = await workflows.replaceCustom(r.info.name, c.toml, r.inUse);
    if (!info) return;
    const nid = idOf(info);
    const base = { ...this.base };
    const drafts = { ...this.drafts };
    delete base[id];
    delete drafts[id];
    base[nid] = c;
    this.src[nid] = info.toml;
    this.base = base;
    this.drafts = drafts;
    this.editId = nid;
  }

  /** A unique name from `base`: "x", else "x 2", "x 3", ... */
  private freeName(base: string) {
    let name = base;
    for (let k = 2; workflows.nameTaken(name); k++) name = `${base} ${k}`;
    return name;
  }

  /** A new custom workflow from a draft, joined to the list and opened (Duplicate to edit, New, Import). */
  private async create(draft: WorkflowDraft, name: string): Promise<WorkflowInfo | null> {
    try {
      const c = await runtime.backend.call('workflow.edit', { draft, ops: [{ op: 'meta', name }] });
      const info = await workflows.keepCustom(c.toml);
      const id = idOf(info);
      this.base = { ...this.base, [id]: c };
      this.src[id] = info.toml;
      this.setDraft(id, null);
      this.editId = id;
      this.sel = 0;
      return info;
    } catch (e) {
      toasts.push('error', `Can't create ${name} · ${firstLine(e)}`);
      return null;
    }
  }

  async duplicateWorkflow() {
    const d = this.draft;
    if (!d || this.locked) return;
    await this.chain;
    await this.create(this.draft!, this.freeName(`${d.name.trim() || 'Untitled'} copy`));
  }

  async newWorkflow() {
    if (this.locked) return;
    await this.create({ sclab_workflow: 1, name: '', steps: [] }, this.freeName('Untitled'));
  }

  /** Import… on the page: the file joins the list and opens here (its problems show in the editor); the active workflow
   *  stays. A custom workflow with the same name is replaced, a built-in's name gets a number. */
  async importFile(file: File) {
    if (this.locked) return;
    try {
      const c = await runtime.backend.call('workflow.draft', { toml: await file.text() });
      const n = c.draft.name.trim() || file.name.replace(/\.toml$/i, '');
      const name = workflows.builtin.some((b) => b.name.toLowerCase() === n.toLowerCase()) ? this.freeName(n) : n;
      const old = workflows.custom.find((w) => w.name === name);
      if (old) this.setDraft(idOf(old), null);
      if (await this.create(c.draft, name)) toasts.push('success', `${name} imported`);
    } catch (e) {
      toasts.push('error', `Can't import ${file.name} · ${firstLine(e)}`);
    }
  }

  exportToml() {
    const c = this.current;
    if (!c || this.errors) return;
    const file = tomlFileName(c.draft.name || 'workflow');
    saveText(file, c.toml, 'application/toml');
    toasts.push('info', `Download started · ${file}`);
  }

  /** Delete (custom, not in use in Analyze): Undo puts it back. */
  async deleteWorkflow() {
    const r = this.row;
    if (!r || r.builtin || r.inUse || this.locked) return;
    try {
      const at = await workflows.deleteCustom(r.info.name);
      if (at < 0) return;
      this.setDraft(r.id, null);
      await this.pick(this.defaultId());
      const info = r.info;
      toasts.push('info', `${info.name} deleted`, {
        label: 'Undo',
        run: () => {
          if (workflows.custom.some((w) => w.name === info.name)) return;
          void workflows.restoreCustom(info, at).then(() => this.pick(idOf(info)));
        },
      });
    } catch (e) {
      toasts.push('error', `Can't delete ${r.info.name} · ${firstLine(e)}`);
    }
  }

  /** "Use this workflow" off, and why (HANDOFF 2026-12-30): its plugin isn't here, errors, unsaved changes, a step runs;
   *  '' when it can be used. */
  get useTip(): string {
    const r = this.row;
    if (!r) return '';
    if (r.missing) return WF_USE_TEXT.notInstalled(r.info.plugin ?? r.name);
    if (this.errors) return WF_USE_TEXT.fixFirst(this.errors); // before Save: it can't be saved with errors
    if (this.dirty) return WF_USE_TEXT.saveFirst;
    if (this.locked) return this.lockText;
    return '';
  }

  /** "Use this workflow": the open one becomes the workflow in use (workflows.use). */
  async use() {
    const r = this.row;
    if (!r || r.inUse || this.useTip) return;
    await workflows.use(r.info, datasets.current?.name); // as the top bar names it
  }

  get deleteTip(): string {
    return this.row?.inUse ? 'In use in Analyze' : '';
  }
}

export const editor = new Editor();
