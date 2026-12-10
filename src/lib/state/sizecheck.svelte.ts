// Size check after QC (HANDOFF "Size check after QC", approved 2026-12-02): after a QC run, sclab estimates the peak
// memory of the rest of the active workflow (`estimate.pipeline`); at >= 75% of the 4 GB browser limit an inline
// notice shows on the QC panel and the next step's panel (SizeNotice). Its actions: Subsample to 20k (sclab's
// "Subsample Cells" step: History entry, off-row chip), Keep only HVGs (Preprocess's subset_hvg on, estimated again
// with it), Continue anyway (dismisses until the next QC or Subsample run
// changes the data; Run on long steps then carries a warning icon), Use a kernel (a toast for now).
//
// A Subsample run (from the notice or the catalog) estimates again: still >= 75% of the limit brings the notice back
// with the new numbers. A cleared notice must never hide a real risk (design owner, 2026-12-02).
//
// The limit is RAM, never a cell count. Not a modal, never blocks Run.
import { runtime } from './runtime.svelte';
import { memoryLimit } from '../sizing';
import { GB } from '../nb';
import type { HistoryEntry } from '../backend';

/** sclab's step names */
export const QC_STEP = 'qc';
export const SUBSAMPLE_STEP = 'subsample_cells';
/** Cells "Subsample to 20k" keeps (sclab's default for the step). */
export const SUBSAMPLE_N = 20_000;
/** Warn from this share of the limit (as the size check and the per-step line). */
const WARN = 0.75;

/** '' nothing to say · notice: near the limit, shown · continued: dismissed with Continue anyway · subsampled: checked
 *  again after Subsample, fits */
export type SizeState = '' | 'notice' | 'continued' | 'subsampled';

const isStep = (h: HistoryEntry | undefined, description: string) => !!h && h.step === description && (!h.status || h.status === 'success');

class SizeCheck {
  state = $state<SizeState>('');
  /** estimated peak of the remaining pipeline (bytes), from the check after the latest QC or Subsample run */
  peak = $state<number | null>(null);
  /** the item (chip) whose QC run the check followed: the notice shows on its panel and the next row slot's */
  qcKey = $state('');
  /** history index of that QC entry, and of the latest Subsample entry checked (with the peak before it) */
  private qcAt = -1;
  private subAt = -1;
  private prevPeak: number | null = null;
  private qcStep = 'QC';
  private subStep = 'Subsample Cells';
  private seq = 0;
  /** After the notice's Keep only HVGs: the history length then (a Preprocess entry from there on ends the marker) and
   *  Preprocess's history name; -1 none. Reactive: the panel's marker line reads it. */
  private hvgAt = $state(-1);
  private hvgStep = 'Preprocess';

  /** "Peak about 3.4 / 4 GB · may run out of memory" while the notice is up, else '' */
  get notice(): string {
    if (this.state !== 'notice' || this.peak == null) return '';
    return `Peak about ${(this.peak / GB).toFixed(1)} / ${(memoryLimit() / GB).toFixed(1).replace(/\.0$/, '')}\u00a0GB · may run out of memory`;
  }

  /** After Continue anyway: Run on long steps carries a warning icon with this tooltip. */
  get runWarn(): string {
    return this.state === 'continued' ? 'May run out of memory' : '';
  }

  /** A step ran here (not a replay). `step`: sclab's name; `key`: the item; `history`: the history after the run. */
  async ran(step: string, key: string, history: HistoryEntry[]) {
    if (step === SUBSAMPLE_STEP) {
      // no QC check to follow (Subsample before any QC): nothing was shown, QC will estimate
      if (this.qcAt < 0) return;
      const n = ++this.seq;
      this.prevPeak = this.peak;
      this.subAt = history.length - 1;
      this.subStep = history[this.subAt]?.step ?? this.subStep;
      // the old state stays until the new estimate is in: a notice shows its old numbers, a dismissed one stays dismissed
      await this.estimate(n, 'subsampled');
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
    this.prevPeak = null;
    await this.estimate(n, '');
  }

  /** Estimate the rest of the pipeline; >= 75% of the limit shows the notice, else `fits`. Fails: no change. */
  private async estimate(n: number, fits: SizeState) {
    try {
      const r = await runtime.backend.call('estimate.pipeline', { after: QC_STEP });
      if (n !== this.seq || r.peak_bytes == null) return;
      this.peak = r.peak_bytes;
      this.state = r.peak_bytes >= WARN * memoryLimit() ? 'notice' : fits;
    } catch {
      // no estimate (older sclab, no dataset): QC leaves no notice, Subsample keeps what was shown
    }
  }

  /** Preprocess's "Keep only HVGs" was turned on: estimate again with its values, as after a Subsample run: still
   *  >= 75% of the limit keeps the notice up with the new numbers, else it goes. */
  async recheck() {
    if (this.qcAt < 0) return;
    await this.estimate(++this.seq, '');
  }

  /** Keep only HVGs was pressed in the notice (`at`: the history length now). The check estimates again; when the notice
   *  goes, a muted line stays where it was (`hvgMarked`) until Preprocess has run. */
  markHvg(at: number, step: string) {
    this.hvgAt = at;
    this.hvgStep = step;
  }

  /** The marker line shows: no notice, Keep only HVGs was pressed, and no Preprocess run since (`history`: the open
   *  dataset's). The panel adds that the option is still on. */
  hvgMarked(history: HistoryEntry[] | undefined): boolean {
    if (this.hvgAt < 0 || this.state === 'notice' || !history) return false;
    return !history.slice(this.hvgAt).some((h) => isStep(h, this.hvgStep));
  }

  continue() {
    if (this.state === 'notice') this.state = 'continued';
  }

  /** After a restore or reopen: drop the notice if its QC run is gone; go back to the state before the Subsample run if
   *  that run is gone. */
  sync(history: HistoryEntry[]) {
    if (!this.state && this.qcAt < 0) return;
    if (history.length < this.hvgAt) this.hvgAt = -1; // restored to before the press
    if (!isStep(history[this.qcAt], this.qcStep)) {
      this.reset();
      return;
    }
    if (this.subAt >= 0 && !isStep(history[this.subAt], this.subStep)) {
      this.peak = this.prevPeak;
      this.state = this.peak != null && this.peak >= WARN * memoryLimit() ? 'notice' : '';
      this.subAt = -1;
      this.prevPeak = null;
    }
  }

  reset() {
    this.seq++;
    this.state = '';
    this.peak = null;
    this.qcKey = '';
    this.qcAt = -1;
    this.subAt = -1;
    this.prevPeak = null;
    this.hvgAt = -1;
  }
}

export const sizeCheck = new SizeCheck();
