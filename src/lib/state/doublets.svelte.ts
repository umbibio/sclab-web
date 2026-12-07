// Doublet Detection's "Combine calls" area (state/combine.ts for what it shows): sclab's hidden step combine_doublets,
// whose schema rides with Doublet Detection's (`StepSchema.sub`, from rpc steps.list). Its panel_state is fetched here
// (not in steps.panels: it is no item of the row) and again whenever the dataset changes (after a detection run,
// a Combine, a Drop doublets, a restore). Combine runs it as a job (and colors the plot by doublet_label: stepPlot); Drop doublets asks as Keep / Drop do (the confirm
// dialog, the job, the toast and the earlier steps' "Ran on N cells" marks: selectRun) on the cells of doublet_label.
import type { PanelState, StepSchema } from '../backend';
import { untrack } from 'svelte';
import { COMBINE_STEP, combineView, DETECTION_STEP, DOUBLET_LABEL, dropLine, METHODS, type CombineView } from './combine';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { colorColumns, embeddings, plots } from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { selectRun } from './selectRun.svelte';
import { steps } from './steps.svelte';
import { workflows } from './workflows.svelte';

class Doublets {
  /** combine_doublets' panel_state (null: not fetched yet, or no sclab that has the step) */
  panel = $state.raw<PanelState | null>(null);
  /** the form: sclab's values, with what the user changed on top */
  values = $state<{ rule?: string; methods?: string[] }>({});
  private touched = new Set<string>();
  private unsets = new Set<string>();
  private seq = 0;

  /** The hidden step's schema (null before steps.list, or for an sclab without it). */
  get schema(): StepSchema | null {
    return steps.list.find((s) => s.name === DETECTION_STEP)?.sub?.find((s) => s.name === COMBINE_STEP) ?? null;
  }

  /** Doublet Detection's item (the step row's chip, or a slot). */
  private get detection() {
    return steps.items.find((i) => i.step.name === DETECTION_STEP);
  }

  /** Every method: Doublet Detection's flavors (the Flavor select lists all of them), else sclab's. */
  get all(): string[] {
    const k = this.detection?.key;
    const flavors = (k ? steps.panels[k]?.params.flavor?.options : undefined)?.map(([, v]) => String(v));
    return flavors?.length ? flavors : METHODS;
  }

  /** The area as it is now; null while the step has no such area (so the panel shows none). */
  get view(): CombineView | null {
    const k = this.detection?.key;
    if (!this.schema || !k) return null;
    return combineView({
      locked: !steps.canRunBasic,
      stepOk: steps.status(k) === 'ok',
      panel: this.panel,
      values: this.values,
      all: this.all,
      dropShown: steps.actionShown('drop_doublets'),
    });
  }

  /** The values to send: what the user changed (sclab's own for the rest). */
  private sent(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of this.touched) out[k] = $state.snapshot(this.values[k as 'rule' | 'methods']);
    return out;
  }

  /** Ask sclab for the panel again (new calls, a new dataset, a changed value). */
  async refresh(): Promise<void> {
    if (!this.schema || runtime.status !== 'ready' || !dataset.summary) {
      this.panel = null;
      return;
    }
    const n = ++this.seq;
    const unset = [...this.unsets];
    this.unsets.clear();
    try {
      const st = await runtime.backend.call('step.panel_state', { step: COMBINE_STEP, params: this.sent(), ...(unset.length ? { unset } : {}) });
      if (n !== this.seq) return;
      this.panel = st;
      this.values = { rule: String(st.params.rule?.value ?? 'any'), methods: ((st.params.methods?.value as string[] | undefined) ?? []).map(String) };
    } catch (e) {
      if (n !== this.seq) return;
      if (toErrorInfo(e).type !== 'Stopped') this.panel = null;
    }
  }

  setRule(rule: string) {
    this.values = { ...this.values, rule };
    this.touched.add('rule');
    void this.refresh();
  }

  /** A method chip: its calls in or out of the combine. */
  toggleMethod(name: string, on: boolean) {
    const cur = this.values.methods ?? [];
    this.values = { ...this.values, methods: on ? [...cur.filter((m) => m !== name), name] : cur.filter((m) => m !== name) };
    this.touched.add('methods');
    void this.refresh();
  }

  /** Combine: the job "Combine calls"; then the plot is colored by the result. */
  async combine(): Promise<boolean> {
    const v = this.view;
    if (!v?.canCombine) return false;
    const params = { rule: v.rule, methods: v.methods.filter((m) => m.on).map((m) => m.name) };
    const keys = () => embeddings(dataset.summary).map((o) => o.key);
    const before = keys();
    const columnsBefore = colorColumns(dataset.summary);
    const ok = await steps.runBasic(COMBINE_STEP, params, 'Combine calls');
    // as after a step run (stepPlot): the main plot colored by doublet_label
    if (ok) {
      // a workflow slot of combine_doublets (hidden: not in the row) carries its own plot, as any step's slot does
      const slots = this.schema?.slots ?? [];
      const slot = slots.find((x) => x.active) ?? slots[0];
      plots.showStepPlot(before, COMBINE_STEP, params, { workflow: workflows.active?.plot, slot: slot?.plot, columnsBefore });
    }
    return ok;
  }

  /** Drop doublets: the confirm dialog of Drop selected ("Drop 312 cells?" · "Called doublet by any of scrublet · recorded in
   *  History", sclab's dry run first), then its job, toast and marks, on the cells of doublet_label. */
  async drop(): Promise<void> {
    const v = this.view;
    if (!v?.canDrop) return;
    const filters = { [DOUBLET_LABEL]: { isin: ['doublet'] } };
    await selectRun.openAskFor('drop', () => ({ filters }), dataset.summary?.n_obs ?? 0, `${DOUBLET_LABEL} = doublet`, {
      line: dropLine(this.panel?.combined),
      job: 'Drop doublets',
    });
  }

  /** A Doublet Detection run succeeded: sclab combined the methods run (the new one selected). */
  afterDetection() {
    this.touched.delete('methods');
    this.unsets.add('methods');
    void this.refresh();
  }

  /** another dataset: sclab's values again */
  reset() {
    this.touched.clear();
    this.unsets.clear();
    this.panel = null;
    this.values = {};
  }
}

export const doublets = new Doublets();

steps.ranHooks.push((key) => {
  if (steps.schema(key)?.name === DETECTION_STEP) doublets.afterDetection();
});

// another dataset: sclab's values again
$effect.root(() => {
  $effect(() => {
    void datasets.currentId;
    untrack(() => doublets.reset());
  });
});

// the data changed (a run, a Combine, a Drop, a restore) or the step list came: the area follows
$effect.root(() => {
  $effect(() => {
    void dataset.summary;
    void doublets.schema;
    void runtime.status;
    untrack(() => void doublets.refresh());
  });
});
