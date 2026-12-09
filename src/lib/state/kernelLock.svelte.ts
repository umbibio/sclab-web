// The lock while a Jupyter kernel can't run anything for the open dataset (HANDOFF "Jupyter kernel connection",
// LayoutB kernelLock): the connection is reconnecting or lost ("Kernel disconnected"), or the kernel restarted on its
// own and holds no data ("Reopen the dataset first"). Run, the step actions and Select's Keep/Drop/Label take it, the
// same way as a running job. Nothing is locked in Pyodide or without a dataset.
import { dataset } from './dataset.svelte';
import { runtime } from './runtime.svelte';

export const KERNEL_DISCONNECTED = 'Kernel disconnected';
export const REOPEN_FIRST = 'Reopen the dataset first';

/** Why nothing can run now ('' = it can). */
export function hostLock(): string {
  if (runtime.backend.kind !== 'kernel' || !dataset.summary) return '';
  const c = runtime.conn.state;
  if (c === 'reconnecting' || c === 'disconnected') return KERNEL_DISCONNECTED;
  if (c === 'restarted') return REOPEN_FIRST;
  return '';
}
