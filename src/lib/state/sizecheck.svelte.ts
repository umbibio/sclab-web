// Size check after QC (HANDOFF "Size check after QC", approved 2026-12-02): after a QC run, sclab estimates the peak
// memory of the rest of the active workflow (`estimate.pipeline`); at >= 75% of the 4 GB browser limit an inline
// notice shows on the QC panel and the next step's panel (SizeNotice). Its actions: Subsample to 20k (sclab's
// "Subsample Cells" step: History entry, off-row chip; clears the notice), Continue anyway (dismisses; Run on long
// steps then carries a warning icon), Use a kernel (a toast for now).
//
// The limit is RAM, never a cell count. Not a modal, never blocks Run.
import { runtime } from './runtime.svelte';
import { WASM_LIMIT } from '../sizing';
import type { HistoryEntry } from '../backend';

/** sclab's step names */
export const QC_STEP = 'qc';
export const SUBSAMPLE_STEP = 'subsample_cells';
/** Cells "Subsample to 20k" keeps (sclab's default for the step). */
export const SUBSAMPLE_N = 20_000;
/** Warn from this share of the limit (as the size check and the per-step line). */
const WARN = 0.75;

/** '' nothing to say · notice: near the limit, shown · continued: dismissed with Continue anyway · subsampled */
export type SizeState = '' | 'notice' | 'continued' | 'subsampled';

const isStep = (h: HistoryEntry | undefined, description: string) => !!h && h.step === description && (!h.status || h.status === 'success');

class SizeCheck {
  state = $state<SizeState>('');
  /** estimated peak of the remaining pipeline (bytes), from the check after the latest QC run */
  peak = $state<number | null>(null);
  /** the item (chip) whose QC run the check followed: the notice shows on its panel and the next row slot's */
  qcKey = $state('');
  /** history index of that QC entry, and of the Subsample entry that cleared the notice */
  private qcAt = -1;
  private subAt = -1;
  private qcStep = 'QC';
  private subStep = 'Subsample Cells';
  private seq = 0;

  /** "Peak about 3.4 / 4 GB · may run out of memory" while the notice is up, else '' */
  get notice(): string {
    if (this.state !== 'notice' || this.peak == null) return '';
    return `Peak about ${(this.peak / 2 ** 30).toFixed(1)} / ${Math.round(WASM_LIMIT / 2 ** 30)} GB · may run out of memory`;
  }

  /** After Continue anyway: Run on long steps carries a warning icon with this tooltip. */
  get runWarn(): string {
    return this.state === 'continued' ? 'May run out of memory' : '';
  }

  /** A step ran here (not a replay). `step`: sclab's name; `key`: the item; `history`: the history after the run. */
  async ran(step: string, key: string, history: HistoryEntry[]) {
    if (step === SUBSAMPLE_STEP) {
      if (this.state === 'notice' || this.state === 'continued') {
        this.state = 'subsampled';
        this.subAt = history.length - 1;
        this.subStep = history[this.subAt]?.step ?? this.subStep;
      }
      return;
    }
    if (step !== QC_STEP) return;
    const n = ++this.seq;
    this.state = '';
    this.peak = null;
    this.qcKey = key;
    this.qcAt = history.length - 1;
    this.qcStep = history[this.qcAt]?.step ?? this.qcStep;
    this.subAt = -1;
    try {
      const r = await runtime.backend.call('estimate.pipeline', { after: QC_STEP });
      if (n !== this.seq || r.peak_bytes == null) return;
      this.peak = r.peak_bytes;
      this.state = r.peak_bytes >= WARN * WASM_LIMIT ? 'notice' : '';
    } catch {
      // no estimate (older sclab, no dataset): no notice
    }
  }

  continue() {
    if (this.state === 'notice') this.state = 'continued';
  }

  /** After a restore or reopen: drop the notice if its QC run is gone; bring it back if the Subsample run that cleared
   *  it is gone. */
  sync(history: HistoryEntry[]) {
    if (!this.state && this.qcAt < 0) return;
    if (!isStep(history[this.qcAt], this.qcStep)) {
      this.reset();
      return;
    }
    if (this.state === 'subsampled' && !isStep(history[this.subAt], this.subStep)) {
      this.state = this.peak != null && this.peak >= WARN * WASM_LIMIT ? 'notice' : '';
      this.subAt = -1;
    }
  }

  reset() {
    this.seq++;
    this.state = '';
    this.peak = null;
    this.qcKey = '';
    this.qcAt = -1;
    this.subAt = -1;
  }
}

export const sizeCheck = new SizeCheck();
