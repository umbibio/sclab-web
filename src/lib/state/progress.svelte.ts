// Where jobs show (docs/contracts/progress-strip.md): the top-bar chip and its tray, and each step header's strip. This
// store holds what they share: the tray open or not ("see jobs" in a strip opens it), the last step failure the chip shows
// ("PCA failed", a danger dot) until the tray is opened, and the file uploads that belong to a step (Attach Metadata's
// table), which show in that step's strip.
import { QUEUE_TEXT } from './queueModel';
import { errorLine, type StripFile } from './progressStrip';
import { steps } from './steps.svelte';

export interface StepFailure {
  key: string;
  label: string;
  /** the error's first line */
  line: string;
}

export interface StepFile extends StripFile {
  /** Cancel's action (shown when `cancel`) */
  onCancel?: () => void;
}

class Progress {
  /** the job tray under the chip */
  tray = $state(false);
  /** the latest step failure (the tray's danger row until dismissed or the step runs again) */
  failed = $state<StepFailure | null>(null);
  /** the chip shows the failure until the tray is opened */
  failSeen = $state(true);
  /** file uploads by step key */
  files = $state<Record<string, StepFile>>({});

  constructor() {
    steps.endHooks.push((key, end) => {
      if (end === 'failed') {
        const r = steps.runs[key];
        this.failed = { key, label: steps.label(key), line: errorLine(r?.error, r?.install) };
        this.failSeen = this.tray; // seen at once when the tray is open
      } else if (end === 'ok' && this.failed?.key === key) this.dismissFailure();
    });
    steps.resetHooks.push(() => {
      this.dismissFailure();
      this.files = {};
    });
  }

  /** "PCA failed" until the tray is opened, and while it stays open ('' none) */
  get failText(): string {
    return this.failed && (!this.failSeen || this.tray) ? QUEUE_TEXT.failed(this.failed.label) : '';
  }

  openTray() {
    this.tray = true;
    this.failSeen = true;
  }

  closeTray() {
    this.tray = false;
  }

  toggleTray() {
    if (this.tray) this.closeTray();
    else this.openTray();
  }

  dismissFailure() {
    this.failed = null;
    this.failSeen = true;
  }

  /** A step's file upload under way (null: done). */
  setFile(key: string, f: StepFile | null) {
    if (f) this.files[key] = f;
    else if (key in this.files) delete this.files[key];
  }
}

export const progress = new Progress();
