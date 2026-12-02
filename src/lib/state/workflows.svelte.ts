// Workflows (sclab.workflows, LayoutB.dc.html workflow picker): the active one, the built-ins, and the custom ones
// (imported, saved, or the dataset's own). The custom list lives here too, not only in Python: a restart (Stop) loses
// Python's. Switching keeps the values the user changed ("Standard · 2 changed values kept").
// "New <step>" and "Remove from workflow" edit the active workflow, which is stored with the dataset; a built-in or
// custom one stays as it is, and the picker reads "Standard · edited" until another is chosen. The edited TOML is
// what a reopen or restore sets again.
// Not built: the Workflows editor page (Edit workflows…, not approved).
import type { WorkflowInfo } from '../backend';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

/** "Workflow 'x' has errors:\nslot 0, defaults.n: Must be ..." -> "slot 0, defaults.n: must be ..." joined with " · " */
function problems(message: string): string {
  const lines = message.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && /has errors:$/.test(lines[0])) lines.shift();
  return lines.join(' · ');
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "My workflow" -> "my_workflow.toml" */
export const tomlFileName = (name: string) => `${name.trim().replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'workflow'}.toml`;

class Workflows {
  active = $state.raw<WorkflowInfo | null>(null);
  builtin = $state.raw<WorkflowInfo[]>([]);
  custom = $state.raw<WorkflowInfo[]>([]);
  /** a switch, import or edit is on its way */
  switching = $state(false);
  /** the Save as workflow dialog is open */
  saveOpen = $state(false);

  /** What dataset.open needs to keep the active workflow on a reopen: a built-in's key, else its TOML (edits included). */
  get ref(): string | null {
    const a = this.active;
    return a ? (a.key ?? a.toml) : null;
  }

  /** The active workflow is a built-in or custom one with slots added or removed here. */
  get edited(): boolean {
    const a = this.active;
    if (!a || a.key) return false;
    if (this.builtin.some((b) => b.name === a.name)) return true;
    const c = this.custom.find((x) => x.name === a.name);
    return !!c && c.toml !== a.toml;
  }

  /** The picker's label: "Standard", or "Standard · edited". */
  get label(): string {
    const a = this.active;
    return a ? (this.edited ? `${a.name} · edited` : a.name) : '';
  }

  async load() {
    const r = await runtime.backend.call('workflow.list', {});
    this.active = r.active;
    this.builtin = r.builtin;
    this.addCustom(r.custom, false);
  }

  /** Remember custom workflows by name. `replace`: a newer one with the same name replaces the older (import, save);
   *  otherwise known names stay (Python's list may hold an edited copy after a restore). */
  private addCustom(list: WorkflowInfo[], replace = true) {
    let out = [...this.custom];
    for (const w of list) {
      if (w.key || this.builtin.some((b) => b.name === w.name)) continue;
      const i = out.findIndex((x) => x.name === w.name);
      if (i < 0) out = [...out, w];
      else if (replace) out[i] = w;
    }
    this.custom = out;
  }

  isActive(w: WorkflowInfo): boolean {
    const a = this.active;
    return !!a && (w.key ? a.key === w.key : !a.key && a.name === w.name && a.toml === w.toml);
  }

  /** A name a new workflow can't take: a built-in's or a custom one's (any case). */
  nameTaken(name: string): boolean {
    const n = name.trim().toLowerCase();
    return [...this.builtin, ...this.custom].some((w) => w.name.toLowerCase() === n);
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

  /** Picker: switch to a built-in or custom workflow (from an edited copy: back to the original). */
  async pick(w: WorkflowInfo) {
    if (this.isActive(w)) return;
    await this.busyWith(`Can't switch to ${w.name}`, async () => {
      const r = await steps.setWorkflow(w.key ? { key: w.key } : { toml: w.toml });
      this.active = r.workflow;
      if (r.kept) toasts.push('info', `${w.name} · ${plural(r.kept, 'changed value', 'changed values')} kept`);
    });
  }

  /** Import…: a .toml workflow file becomes a custom workflow and the active one. */
  async importFile(file: File) {
    await this.busyWith(`Can't import ${file.name}`, async () => {
      const r = await steps.setWorkflow({ toml: await file.text() });
      this.active = r.workflow;
      if (r.workflow) this.addCustom([r.workflow]);
      const name = r.workflow?.name ?? file.name;
      const parts = [`${name} imported`, ...r.warnings];
      if (r.kept) parts.push(plural(r.kept, 'changed value kept', 'changed values kept'));
      toasts.push(r.warnings.length ? 'warning' : 'success', parts.join(' · '));
    });
  }

  /** "New <step>" in the catalog: another slot of the step, added to the workflow stored with this dataset. */
  async addSlot(step: string) {
    await this.busyWith(`Can't add ${steps.label(step)}`, async () => {
      const r = await steps.addSlot(step);
      this.active = r.workflow;
      toasts.push('success', `${r.label} added to workflow`);
    });
  }

  /** Chip menu "Remove from workflow": only a slot that has not run. */
  async removeSlot(key: string) {
    if (!steps.canRemove(key)) return;
    await this.busyWith(`Can't remove ${steps.label(key)}`, async () => {
      const r = await steps.removeSlot(key);
      if (!r) return;
      this.active = r.workflow;
      toasts.push('success', `${r.label} removed from workflow`);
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
      this.active = r.workflow;
      if (r.workflow) this.addCustom([r.workflow]);
      toasts.push('success', `${name} saved`);
      ok = true;
    });
    return ok;
  }

  /** After a restore from a restore point (saved under the workflow active then): make the chosen one active again. */
  async reapply() {
    const a = this.active;
    if (!a) return;
    await runtime.backend.call('workflow.set', a.key ? { key: a.key } : { toml: a.toml, keep: false });
  }
}

export const workflows = new Workflows();
