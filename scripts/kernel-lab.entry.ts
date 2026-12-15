// Entry for scripts/test-kernel-lab.mjs: JupyterLab next to the app and a notebook on the app's kernel (state/lab, the
// kernel backend's other-client handling, History's outside rows), bundled for node by Vite.
export { backendFactories } from '../src/lib/backend';
export { MockBackend } from '../src/lib/backend/mock';
export { KernelBackend } from '../src/lib/backend/kernel/client';
export { KERNEL_FILES } from '../src/lib/backend/kernel/sources';
export { profileFromPage } from '../src/lib/backend/kernel/profile';
export { baseName, folderOf, labTreeUrl, liveNotebook, LIVE_CELL } from '../src/lib/backend/kernel/lab';
export { runtime } from '../src/lib/state/runtime.svelte';
export { kernelUi } from '../src/lib/state/kernel.svelte';
export { lab, labMenu } from '../src/lib/state/lab.svelte';
export { LAB, OUTSIDE_STEP } from '../src/lib/state/labStrings';
export { backendButton } from '../src/lib/state/kernelLock.svelte';
export { DATA_LOST } from '../src/lib/state/kernelRestart.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { historyRows, outsideText } from '../src/lib/ui/history/historyRows';
