// Entry for scripts/test-kernel-ui.mjs: the kernel connection's app state (runtime.switchBackend, the kernel store, the
// locks, the v1 limits' gating) with the backends it builds on, bundled for node by Vite.
export { backendFactories, BackendError } from '../src/lib/backend';
export { MockBackend } from '../src/lib/backend/mock';
export { KernelBackend } from '../src/lib/backend/kernel/client';
export { KERNEL_FILES } from '../src/lib/backend/kernel/sources';
export { MIN_SCLAB } from '../src/lib/backend/kernel/version';
export { runtime } from '../src/lib/state/runtime.svelte';
export { backendSwitch } from '../src/lib/state/backendSwitch.svelte';
export { kernelUi, installCommand, failureOf, readRemembered, REMEMBER_KEY, KC_NA } from '../src/lib/state/kernel.svelte';
export { hostLock, backendButton, KERNEL_DISCONNECTED, REOPEN_FIRST } from '../src/lib/state/kernelLock.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets, CLOSE_TEXT } from '../src/lib/state/datasets.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { selectRun } from '../src/lib/state/selectRun.svelte';
export { packages, refusalText, targetLine, manifestLine } from '../src/lib/state/packages.svelte';
export { kernelRestart, kernelReopenable, DATA_LOST } from '../src/lib/state/kernelRestart.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { log } from '../src/lib/state/log.svelte';
export { openPending } from '../src/lib/state/session';
export { bugReport } from '../src/lib/ui/history/bugReport';
export { verdict } from '../src/lib/ui/sizecheck/verdict';
export { headline, kernelCauses, stripModel } from '../src/lib/ui/boot/bootModel';
