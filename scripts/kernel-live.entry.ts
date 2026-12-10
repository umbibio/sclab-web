// Entry for scripts/test-kernel-live.mjs: several datasets live in a Jupyter kernel (the switcher, Unload, the memory
// ask, the merge, the backend switch, a restart), bundled for node by Vite.
export { backendFactories } from '../src/lib/backend';
export { MockBackend } from '../src/lib/backend/mock';
export { KernelBackend } from '../src/lib/backend/kernel/client';
export { KERNEL_FILES } from '../src/lib/backend/kernel/sources';
export { runtime } from '../src/lib/state/runtime.svelte';
export { backendSwitch } from '../src/lib/state/backendSwitch.svelte';
export { kernelUi } from '../src/lib/state/kernel.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets, LIVE_TEXT } from '../src/lib/state/datasets.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { log } from '../src/lib/state/log.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { verdict, ROOM_HEAD } from '../src/lib/ui/sizecheck/verdict';
export { setMemoryLimit, memoryLimit } from '../src/lib/sizing';
export { kernelRestart } from '../src/lib/state/kernelRestart.svelte';
