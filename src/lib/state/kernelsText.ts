// The words of Running kernels (Settings → Backend), Attach / Take over / Shut down, "Attach to a running kernel?" on
// start, and the states of a tab whose kernel moved to another tab or was shut down (design spec 2026-12-15). Decimal
// units with a no-break space. Kept here, in one place.
import { cullText } from '../backend/kernel/running';
import { gb } from '../sizing';
import { fmtInt } from './clock.svelte';

const NB = ' ';

/** "12 min", "3 h", "2 d" (no-break space) */
export function agoText(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 60) return `${min}${NB}min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}${NB}h`;
  return `${Math.floor(h / 24)}${NB}d`;
}

/** "a and b", "a, b and c" */
function andList(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export const KERNELS_TEXT = {
  title: 'Running kernels',
  /** the header line: "3 running", with culling " · idle kernels shut down after 2 h" */
  count: (n: number, cullSeconds: number | null) => `${n} running${cullSeconds ? ` · idle kernels shut down after ${cullText(cullSeconds)}` : ''}`,
  loading: 'Checking kernels…',
  failed: (msg: string) => `Can't list kernels · ${msg}`,
  refresh: 'Refresh',
  tag: { this: 'This tab', other: 'In another tab', free: 'Free' } as const,
  noDatasets: 'No datasets',
  more: (n: number) => `+${n}`,
  /** one line of the datasets' tooltip */
  dsLine: (name: string, nObs: number, nVars: number) => `${name} · ${fmtInt(nObs)} × ${fmtInt(nVars)}`,
  idle: (ms: number | null, bytes: number | null) => [ms != null ? `Idle ${agoText(ms)}` : 'Idle', bytes ? gb(bytes) : ''].filter(Boolean).join(' · '),
  busy: (label: string) => (label ? `Busy · ${label}` : 'Busy'),
  /** amber, within CULL_WARN_MS of the server's culling */
  cullSoon: (ms: number) => `Shuts down in ${Math.max(1, Math.ceil(ms / 60_000))}${NB}min`,
  attach: 'Attach',
  takeOver: 'Take over',
  menu: 'Kernel actions',
  shutDown: 'Shut down',
  copyId: 'Copy kernel ID',
  copied: 'Kernel ID copied',
  others: (n: number) => `${n} other kernel${n === 1 ? '' : 's'} on this server`,
  cancel: 'Cancel',
  export: 'Export…',

  attachTitle: 'Attach to this kernel?',
  attachLine: "This tab's kernel keeps running · it stays in this list",
  attached: (names: string[]) => (names.length ? `Attached · ${names.join(', ')}` : 'Attached'),
  /** another tab attached the same free kernel first (the kernel refused this one) */
  attachRefused: "Can't attach · another tab attached first",
  attachFailed: (msg: string) => `Can't attach · ${msg}`,

  takeTitle: 'Take over this kernel?',
  takeLine: 'The other tab disconnects · the work stays in the kernel',

  shutTitle: 'Shut down this kernel?',
  /** every dataset saved: "pbmc-12k and Bladder close · both are saved" */
  shutSaved: (names: string[]) =>
    names.length === 1 ? `${names[0]} closes · it's saved` : names.length === 2 ? `${andList(names)} close · both are saved` : `${names.length} datasets close · all are saved`,
  shutUnsaved: (names: string[]) => (names.length === 1 ? `${names[0]} has unsaved changes · they're lost` : `${names.length} datasets have unsaved changes · they're lost`),
  shutDone: 'Kernel shut down',
  shutFailed: (msg: string) => `Can't shut down · ${msg}`,

  /** on start, a tab without a kernel while free sclab kernels run */
  offerTitle: 'Attach to a running kernel?',
  offerCount: (n: number) => `${n} running kernel${n === 1 ? '' : 's'} · Attach or start new`,
  startNew: 'Start new kernel',

  /** this tab lost its kernel */
  moved: 'This kernel moved to another tab',
  movedStatus: 'Moved to another tab',
  takeBack: 'Take it back',
  goneElsewhere: 'Kernel shut down from another tab',
  goneCulled: (seconds: number) => `Kernel shut down after ${cullText(seconds)} idle`,
  goneStatus: 'shut down',
  goneLine: 'Kernel data lost · Reopen the dataset',
};

/** How close to culling a Free kernel's row turns amber. */
export const CULL_WARN_MS = 15 * 60_000;
