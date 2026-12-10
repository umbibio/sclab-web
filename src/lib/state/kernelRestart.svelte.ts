// Restart kernel (a package was installed while the kernel had an old version imported: Settings → Packages, the
// install card, the step's toast). A restart loses the kernel's data, so with a dataset open it asks first
// (RestartDialog): its source can be reopened → "Restart and replay" (restart, reopen the source, replay History: the
// job "Reopening <name>", as after a Stop) or "Restart only" (the data is gone: "Kernel data lost · Reopen the dataset"
// + Reopen, locked until reopened); no source to reopen → "Save…" (the dataset's Save dialog) or "Restart anyway".
// No dataset: Restart / Cancel.
import { fmtCount } from '../nb';
import { gb } from '../sizing';
import { dataset } from './dataset.svelte';
import { log } from './log.svelte';
import { packages } from './packages.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { s3conn } from './s3conn.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

export const DATA_LOST = 'Kernel data lost · Reopen the dataset';

export interface RestartButton {
  label: string;
  style: 'primary' | 'secondary' | 'danger';
  run: () => void;
}

export interface RestartView {
  title: string;
  body: string;
  buttons: RestartButton[];
}

/** Can the kernel read the open dataset's source again (a file on the server, a URL; S3 while this browser has the
 *  credentials)? A file or folder from this browser, a merge: no. */
export function kernelReopenable(): boolean {
  const src = dataset.source;
  if (!src) return false;
  if (src.kind === 'server') return true;
  const lost = !!(src.kind === 'url' || src.kind === 'mtx') && !!src.s3 && s3conn.isLost(src.s3);
  if (src.kind === 'url') return !lost;
  if (src.kind === 'mtx') return src.files.length > 0 && src.files.every((f) => f.url && !f.file) && !lost;
  return false;
}

/** History entries a replay runs again (as the restore's). */
const replaySteps = () => (dataset.summary?.history ?? []).filter((h) => !h.status || h.status === 'success').length;

/** The live datasets but the current one: set by datasets.svelte (imported here it would make an import cycle). */
let liveOthers: () => { name: string; bytes: number }[] = () => [];
export function setLiveOthers(f: typeof liveOthers) {
  liveOthers = f;
}

/** The current dataset's name in the switcher (set by datasets.svelte too); the summary's name until then. */
let currentName: () => string | undefined = () => undefined;
export function setCurrentName(f: typeof currentName) {
  currentName = f;
}
const nameNow = () => currentName() || dataset.summary?.name || 'The dataset';

/** The other datasets live in the kernel: a restart loses them too (they turn Not loaded); replay covers the current one.
 *  "Also lost: 3 other datasets · 3.3 GB", "Also lost: Bladder · 2.0 GB" */
export function othersLostLine(): string {
  const others = liveOthers();
  if (!others.length) return '';
  const bytes = others.reduce((a, d) => a + d.bytes, 0);
  return `Also lost: ${others.length === 1 ? others[0].name : `${others.length} other datasets`} · ${gb(bytes)}`;
}

const withOthers = (body: string) => [body, othersLostLine()].filter(Boolean).join('\n');

class KernelRestart {
  /** the confirm is open */
  open = $state(false);

  /** Why Restart kernel can't run now ('' = it can): a job or an install is running. */
  get block(): string {
    return steps.busy || packages.installing || runtime.status !== 'ready' ? 'Wait for the running job' : '';
  }

  get view(): RestartView | null {
    if (!this.open) return null;
    const cancel: RestartButton = { label: 'Cancel', style: 'secondary', run: () => this.cancel() };
    if (!dataset.summary) return { title: 'Restart the kernel?', body: withOthers(''), buttons: [cancel, { label: 'Restart', style: 'primary', run: () => void this.restart() }] };
    if (kernelReopenable()) {
      const n = replaySteps();
      return {
        title: 'Restart the kernel?',
        body: withOthers(
          n
            ? `Kernel data is lost · ${nameNow()} reopens from its source and replays ${fmtCount(n, 'step')}`
            : `Kernel data is lost · ${nameNow()} reopens from its source`,
        ),
        buttons: [
          cancel,
          { label: 'Restart only', style: 'secondary', run: () => void this.restart() },
          { label: 'Restart and replay', style: 'primary', run: () => this.replay() },
        ],
      };
    }
    return {
      title: 'Restart the kernel?',
      body: withOthers(`${nameNow()} has no source to reopen · save it first`),
      buttons: [
        cancel,
        { label: 'Restart anyway', style: 'danger', run: () => void this.restart() },
        { label: 'Save…', style: 'primary', run: () => this.save() },
      ],
    };
  }

  /** Restart kernel: the confirm. */
  ask() {
    if (runtime.backend.kind !== 'kernel' || this.block) return;
    this.open = true;
  }

  cancel() {
    this.open = false;
  }

  /** Save… : the dataset's Save dialog (no restart). */
  private save() {
    this.open = false;
    void import('./s3save.svelte').then(({ s3save }) => s3save.open());
  }

  /** Restart and replay: the restore job (restart, reopen, replay). */
  private replay() {
    this.open = false;
    log.event('Kernel · restart · reopen and replay');
    steps.restartAndReplay();
  }

  /** Restart (only, anyway): the kernel restarts; a dataset open has no data in it now. */
  async restart() {
    this.open = false;
    const had = !!dataset.summary;
    log.event(`Kernel · restart${had ? ' · data lost' : ''}`);
    try {
      await runtime.restart();
    } catch (e) {
      // the boot screen's strip says why
      log.event(`Kernel · restart failed · ${toErrorInfo(e).message.split('\n')[0]}`);
      return;
    }
    if (had && dataset.summary) {
      runtime.lostData();
      toasts.push('warning', DATA_LOST, { label: 'Reopen', run: () => steps.reopenAll() }, 'kernel:connection');
    } else toasts.push('success', 'Kernel restarted');
  }
}

export const kernelRestart = new KernelRestart();
