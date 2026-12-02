// Workflows (sclab.workflows, LayoutB.dc.html workflow picker): the active one, the built-ins, and the custom ones
// (imported, or the dataset's own). The custom list lives here too, not only in Python: a restart (Stop) loses
// Python's. Switching keeps the values the user changed ("Standard · 2 changed values kept").
// Not built: Save current as workflow (sclab has no way to build a workflow from the current state), the Workflows
// editor page (not approved).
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

class Workflows {
  active = $state.raw<WorkflowInfo | null>(null);
  builtin = $state.raw<WorkflowInfo[]>([]);
  custom = $state.raw<WorkflowInfo[]>([]);
  /** a switch or import is on its way */
  switching = $state(false);

  /** What dataset.open needs to keep the active workflow on a reopen: a built-in's key, else its TOML. */
  get ref(): string | null {
    const a = this.active;
    return a ? (a.key ?? a.toml) : null;
  }

  async load() {
    const r = await runtime.backend.call('workflow.list', {});
    this.active = r.active;
    this.builtin = r.builtin;
    this.addCustom(r.custom);
  }

  /** Remember custom workflows by name (a newer one with the same name replaces the older). */
  private addCustom(list: WorkflowInfo[]) {
    let out = [...this.custom];
    for (const w of list) {
      if (w.key) continue;
      const i = out.findIndex((x) => x.name === w.name);
      if (i >= 0) out[i] = w;
      else out = [...out, w];
    }
    this.custom = out;
  }

  isActive(w: WorkflowInfo): boolean {
    const a = this.active;
    return !!a && (w.key ? a.key === w.key : !a.key && a.name === w.name);
  }

  /** Picker: switch to a built-in or custom workflow. */
  async pick(w: WorkflowInfo) {
    if (this.isActive(w) || this.switching || steps.busy) return;
    this.switching = true;
    try {
      const r = await steps.setWorkflow(w.key ? { key: w.key } : { toml: w.toml });
      this.active = r.workflow;
      if (r.kept) toasts.push('info', `${w.name} · ${plural(r.kept, 'changed value', 'changed values')} kept`);
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type !== 'Stopped') toasts.push('error', `Can't switch to ${w.name} · ${problems(info.message)}`);
    } finally {
      this.switching = false;
    }
  }

  /** Import…: a .toml workflow file becomes a custom workflow and the active one. */
  async importFile(file: File) {
    if (this.switching || steps.busy) return;
    this.switching = true;
    try {
      const text = await file.text();
      const r = await steps.setWorkflow({ toml: text });
      this.active = r.workflow;
      if (r.workflow) this.addCustom([r.workflow]);
      const name = r.workflow?.name ?? file.name;
      const parts = [`${name} imported`, ...r.warnings];
      if (r.kept) parts.push(plural(r.kept, 'changed value kept', 'changed values kept'));
      toasts.push(r.warnings.length ? 'warning' : 'success', parts.join(' · '));
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type !== 'Stopped') toasts.push('error', `Can't import ${file.name} · ${problems(info.message)}`);
    } finally {
      this.switching = false;
    }
  }

  /** After a restore from a restore point (saved under the workflow active then): make the chosen one active again. */
  async reapply() {
    const a = this.active;
    if (!a) return;
    await runtime.backend.call('workflow.set', a.key ? { key: a.key } : { toml: a.toml });
  }
}

export const workflows = new Workflows();
