// Entry for scripts/test-kernel.mjs: the kernel backend's modules, bundled for node by Vite.
export { KernelBackend, COMM_TARGET } from '../src/lib/backend/kernel/client';
export * as profile from '../src/lib/backend/kernel/profile';
export * as version from '../src/lib/backend/kernel/version';
export * as wire from '../src/lib/backend/kernel/wire';
export * as bootstrap from '../src/lib/backend/kernel/bootstrap';
export { KERNEL_FILES } from '../src/lib/backend/kernel/sources';
export * as sizing from '../src/lib/sizing';
export * as running from '../src/lib/backend/kernel/running';
