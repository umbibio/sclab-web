// The lock while a Jupyter kernel can't run anything for the open dataset (HANDOFF "Jupyter kernel connection",
// LayoutB kernelLock): the connection is reconnecting or lost ("Kernel disconnected"), or the kernel restarted on its
// own and holds no data ("Reopen the dataset first"). Run, the step actions and Select's Keep/Drop/Label take it, the
// same way as a running job. Nothing is locked in Pyodide or without a dataset.
import { HUB_SIGNED_OUT, HUB_STOPPED } from '../backend/kernel/profile';
import { dataset } from './dataset.svelte';
import { runtime, type Connection } from './runtime.svelte';
import { LAB } from './labStrings';
import { KERNELS_TEXT } from './kernelsText';

/** The reason on what a kernel can't do in v1 (browser storage, package installs, Resume session). */
export const KC_NA = 'Not available with a Jupyter kernel yet';
export const KERNEL_DISCONNECTED = 'Kernel disconnected';
export const REOPEN_FIRST = 'Reopen the dataset first';

/** Why nothing can run now ('' = it can). */
export function hostLock(): string {
  if (runtime.backend.kind !== 'kernel' || !dataset.summary) return '';
  const c = runtime.conn.state;
  if (c === 'reconnecting' || c === 'disconnected') return KERNEL_DISCONNECTED;
  if (c === 'restarted') return REOPEN_FIRST;
  if (c === 'moved') return KERNELS_TEXT.movedStatus;
  if (c === 'gone') return KERNELS_TEXT.shutDone;
  return '';
}

/** The top bar's backend button (TopBar.dc.html): its icon, the state after the label, tooltip and accessible name. */
export interface BackendButton {
  icon: 'monitor' | 'check' | 'spinner' | 'x' | 'warning';
  /** "reconnecting · 2 of 5" (run tone), "disconnected" / "restarted · no data" (danger tone), or '' */
  extra: string;
  tone: '' | 'run' | 'danger';
  tip: string;
  aria: string;
}

export function backendButton(kernel: boolean, label: string, c: Connection, notebookBusy = false): BackendButton {
  if (!kernel) return { icon: 'monitor', extra: '', tone: '', tip: 'Backend settings', aria: `Backend: ${label}` };
  const tries = c.state === 'reconnecting' && c.attempt ? `${c.attempt} of ${c.of}` : '';
  switch (c.state) {
    case 'reconnecting':
      return { icon: 'spinner', extra: tries ? `reconnecting · ${tries}` : 'reconnecting…', tone: 'run', tip: 'Backend settings', aria: `Backend: ${label}, reconnecting${tries ? `, ${tries}` : ''}` };
    case 'disconnected':
      // a JupyterHub lapse: the tooltip says which (signed out, the server stopped)
      return { icon: 'x', extra: 'disconnected', tone: 'danger', tip: c.cause === 'signedOut' ? HUB_SIGNED_OUT : c.cause === 'stopped' ? HUB_STOPPED : 'Kernel connection lost', aria: `Backend: ${label}, disconnected` };
    case 'restarted':
      return { icon: 'warning', extra: 'restarted · no data', tone: 'danger', tip: 'Kernel restarted · no data', aria: `Backend: ${label}, restarted, no data` };
    case 'moved':
      return { icon: 'x', extra: KERNELS_TEXT.movedStatus, tone: 'danger', tip: KERNELS_TEXT.moved, aria: `Backend: ${label}, ${KERNELS_TEXT.movedStatus}` };
    case 'gone':
      return { icon: 'x', extra: KERNELS_TEXT.goneStatus, tone: 'danger', tip: c.message ?? KERNELS_TEXT.shutDone, aria: `Backend: ${label}, ${KERNELS_TEXT.goneStatus}` };
    default:
      // a notebook's code runs in the kernel (a notebook on this kernel)
      if (notebookBusy) return { icon: 'spinner', extra: LAB.busy, tone: 'run', tip: LAB.busy, aria: `Backend: ${label}, ${LAB.busy}` };
      return { icon: 'check', extra: '', tone: '', tip: 'Backend settings', aria: `Backend: ${label}, connected` };
  }
}
