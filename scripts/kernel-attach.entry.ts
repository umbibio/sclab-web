// Entry for scripts/test-kernel-attach.mjs: Running kernels (list, Attach, Take over, Shut down, the offer on start,
// moved / shut down) with the app's state in node, bundled by Vite.
export { backendFactories } from '../src/lib/backend';
export { MockBackend } from '../src/lib/backend/mock';
export { KernelBackend } from '../src/lib/backend/kernel/client';
export { kernelOffer, PROBE_USER } from '../src/lib/backend/kernel/running';
export { KERNEL_FILES } from '../src/lib/backend/kernel/sources';
export { runtime } from '../src/lib/state/runtime.svelte';
export { kernelUi } from '../src/lib/state/kernel.svelte';
export { kernels } from '../src/lib/state/kernels.svelte';
export { KERNELS_TEXT } from '../src/lib/state/kernelsText';
export { hostLock, backendButton } from '../src/lib/state/kernelLock.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
