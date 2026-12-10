// The session log (History & tables, Log tab): Python output, app events and errors. Memory only, capped.
// Output comes from `log` BackendEvents (per call and global), events from the step flow and every toast,
// errors from failed backend calls (with their tracebacks). Nothing is stored beyond the page's life. A presigned URL's
// query values (X-Amz-Signature, -Credential, -Security-Token …) are cut from every line as it comes in: a URL the
// browser signed for a kernel is a secret, and the session log goes into bug reports.
import type { BackendEvent } from '../backend';
import { redact } from '../storage/s3auth';
import type { ToastKind } from './toasts.svelte';

export const OUTPUT_MAX = 5000;
export const EVENTS_MAX = 2000;
export const ERRORS_MAX = 200;

export interface OutputLine {
  id: number;
  at: number;
  stream: 'stdout' | 'stderr';
  text: string;
  /** the call it came from ("step.run · QC"), '' for global events */
  call: string;
}

export interface EventLine {
  id: number;
  at: number;
  text: string;
  /** a step or restore event, or a toast message */
  src: 'step' | 'toast';
  level: ToastKind | null;
}

export interface ErrorEntry {
  id: number;
  at: number;
  /** the call it came from ("step.run · UMAP") */
  where: string;
  type: string;
  message: string;
  traceback?: string;
}

/** Drop the oldest entries once a list is 20% over its cap (amortized O(1) per add). */
function trim<T>(list: T[], max: number) {
  if (list.length > max * 1.2) list.splice(0, list.length - max);
}

class Log {
  /** bumped on every change; the lists are plain arrays (up to 5,000 lines), copied out by the getters so readers update */
  rev = $state(0);
  private _output: OutputLine[] = [];
  private _events: EventLine[] = [];
  private _errors: ErrorEntry[] = [];
  private seq = 0;

  get output(): OutputLine[] {
    void this.rev;
    return this._output.slice(-OUTPUT_MAX);
  }
  get events(): EventLine[] {
    void this.rev;
    return this._events.slice(-EVENTS_MAX);
  }
  get errors(): ErrorEntry[] {
    void this.rev;
    return this._errors.slice(-ERRORS_MAX);
  }
  get errorCount(): number {
    void this.rev;
    return this._errors.length;
  }

  /** A `log` event: one line per text line (tqdm's carriage returns keep only the last redraw). */
  backendEvent(e: BackendEvent, call = '') {
    if (e.type !== 'log') return;
    const at = Date.now();
    for (const raw of e.text.split('\n')) {
      const text = raw.split('\r').pop()!.trimEnd();
      if (text.trim()) this._output.push({ id: ++this.seq, at, stream: e.stream, text: redact(text), call });
    }
    trim(this._output, OUTPUT_MAX);
    this.rev++;
  }

  event(text: string, src: 'step' | 'toast' = 'step', level: ToastKind | null = null) {
    this._events.push({ id: ++this.seq, at: Date.now(), text: redact(text), src, level });
    trim(this._events, EVENTS_MAX);
    this.rev++;
  }

  error(where: string, e: { type: string; message: string; traceback?: string }) {
    this._errors.push({ id: ++this.seq, at: Date.now(), where, type: e.type, message: redact(e.message), traceback: e.traceback == null ? e.traceback : redact(e.traceback) });
    trim(this._errors, ERRORS_MAX);
    this.rev++;
  }
}

export const log = new Log();

/** "14:02:11" */
export function fmtClock(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
