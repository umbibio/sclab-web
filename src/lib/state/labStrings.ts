// Every string of JupyterLab next to the app and of a notebook on the app's kernel (state/lab.svelte.ts, the top bar's
// kernel menu, the Cancel confirm, History's "Changed outside the app" rows, the restart and replay toasts). From the
// designer's spec (2026-12-15) unless marked "invented". The History row's step name and the generated code's line come
// from the kernel (src/py/sclab_web/live.py OUTSIDE, CODE_LINE): keep them the same there.

export const LAB = {
  // the kernel status menu (top bar)
  menuSettings: 'Backend settings', // the backend button's tooltip before the menu (reused)
  openLab: 'Open in JupyterLab',
  openNotebook: 'Open a notebook on this kernel',
  noLab: "JupyterLab isn't installed on the server",
  noDataset: 'No dataset', // the notebook item without a dataset (reused from the top bar)
  opened: (name: string) => `Opened ${name} in JupyterLab`,
  openFailed: (why: string) => `Can't open a notebook · ${why}`, // invented
  // attached notebook
  attached: 'Notebook attached',
  attachedTip: (name: string) => `${name} shares this kernel`,
  busy: 'Kernel busy · notebook running',
  waiting: 'Waiting for the notebook',
  cancelTitle: (label: string) => `Cancel ${label}?`,
  cancelBody: "This also interrupts the notebook's running cell",
  keepRunning: 'Keep running',
  cancelBoth: 'Cancel both',
  restarted: 'The notebook restarted the kernel',
  restartedElsewhere: 'The kernel was restarted outside the app', // invented: no notebook attached that we know of
  // changed outside the app
  changed: (name: string) => `${name} changed in the notebook · refreshed`,
  outsideStep: 'Changed outside the app',
  notReproducible: "Not reproducible · the notebook's code isn't recorded",
  replayStops: "Replay stops at 'Changed outside the app'",
} as const;

/** The History step of a change made outside the app (sclab_web.live OUTSIDE). */
export const OUTSIDE_STEP = 'Changed outside the app';
