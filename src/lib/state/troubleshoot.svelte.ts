// Settings › Troubleshoot (docs/contracts/troubleshoot.md): the three actions' state and confirms. What is deleted and
// kept is lib/troubleshoot.ts. Nothing here waits on Python: it works when the engine never started. The same section is
// reached without a dataset from the start page and Startup details (`panel`: the dialog over them).
import type { Backend } from '../backend';
import { browserEnv, measureStored, resetState, TROUBLE_TEXT, wipeData, type Stored, type TroubleEnv } from '../troubleshoot';
import { datasets } from './datasets.svelte';
import { KERNELS_TEXT } from './kernelsText';
import { runtime } from './runtime.svelte';
import { runtimeStore } from './runtimeStore.svelte';
import { steps } from './steps.svelte';

class Troubleshoot {
  /** the browser's APIs (tests swap in fakes) */
  env: () => TroubleEnv = browserEnv;
  /** the dialog over the start page */
  panel = $state(false);
  /** the confirm open */
  confirm = $state<'state' | 'data' | null>(null);
  /** what Reset app data would delete; null while it is read */
  stored = $state.raw<Stored | null>(null);
  /** a reset is under way (the page reloads after it) */
  busy = $state(false);
  /** Reset app data left something behind: Retry or Reload (Python is stopped by then) */
  failed = $state(false);
  private seq = 0;

  get stepRunning(): boolean {
    return steps.busy || !!steps.queueHold;
  }

  /** why Reset app data is off ('' = it isn't) */
  get dataBlock(): string {
    return this.stepRunning ? TROUBLE_TEXT.busy : '';
  }

  /** Datasets a reload closes: the browser's (a Jupyter kernel keeps its own). */
  get held(): number {
    return runtime.isKernel ? 0 : datasets.list.length;
  }

  /** "pbmc-12k has unsaved changes · they're lost" ('' = none) */
  get unsavedLine(): string {
    if (runtime.isKernel) return '';
    const names = datasets.list.filter((r) => datasets.editOf(r) === 'Modified').map((r) => r.name);
    return names.length ? KERNELS_TEXT.shutUnsaved(names) : '';
  }

  /** Reset app state's extra lines: what the reload itself ends. */
  get stateWarnings(): string[] {
    if (runtime.isKernel) return [];
    return [this.stepRunning ? TROUBLE_TEXT.stepStops : '', this.unsavedLine || (this.held ? TROUBLE_TEXT.datasetsClose : '')].filter(Boolean);
  }

  /** Clear engine cache: Settings › Storage's Clear (it toasts). */
  async clearEngine() {
    await runtimeStore.clear();
  }

  askState() {
    this.confirm = 'state';
  }

  async askData() {
    if (this.dataBlock) return;
    this.confirm = 'data';
    this.failed = false;
    this.stored = null;
    const seq = ++this.seq;
    const stored = await measureStored(this.env());
    if (seq === this.seq) this.stored = stored;
  }

  cancel() {
    if (this.busy) return;
    // after a failed wipe Python is gone: leaving the confirm reloads
    if (this.failed) return this.env().reload();
    this.seq++;
    this.confirm = null;
  }

  async resetState() {
    if (this.busy) return;
    this.busy = true;
    await resetState(this.env());
  }

  async resetData() {
    if (this.busy || this.dataBlock) return;
    this.busy = true;
    this.failed = false;
    await this.stopPython();
    const failed = await wipeData(this.env());
    if (failed.length) {
      this.failed = true;
      this.busy = false;
    }
  }

  /** The browser's Python stops (it holds OPFS files); a Jupyter kernel is only disconnected: it keeps running, with its
   *  data, and nothing on the server changes. */
  private async stopPython() {
    const b = runtime.backend as Backend & { detach?: () => void };
    try {
      if (b.kind === 'kernel') b.detach?.();
      else await b.dispose?.();
    } catch {
      /* already gone */
    }
  }
}

export const troubleshoot = new Troubleshoot();
