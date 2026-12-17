// Entry for scripts/check-kernel-files.mjs: the kernel backend and the Files panel's server store over it (the same
// code the app runs: kernelServer in state/filesPanel.svelte.ts), bundled for node.
export { KernelBackend } from '../src/lib/backend/kernel/client';
export { KERNEL_FILES } from '../src/lib/backend/kernel/sources';
export { kernelServer, rootLabel } from '../src/lib/state/filesPanel.svelte';
