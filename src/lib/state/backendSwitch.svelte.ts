// Switching backend with a dataset open (docs/contracts/kernel-backends.md "Switching backend with a dataset open").
// STUB (track A): always 'switch'. Track B replaces this module with the real flow: the confirm ("Switch to Jupyter
// kernel?" · "<name> moves to the kernel · about X MB"), the move of the dataset as a temporary .h5ad, and the fallback
// (reopen from source and replay, or switch without it).
//
// Contract, called by runtime.switchBackend only while a dataset is open:
//   request(from, to)  from: the backend in use (still runtime.backend, still holds the dataset); to: the new backend,
//                      booted (env.info done) but not in use yet. Resolve 'switch' when the app may go on to `to` (the
//                      dataset moved into it, or was left by the user's choice), 'cancel' to stay on `from` (runtime
//                      then disposes `to`). A rejection is a failed switch: runtime disposes `to` and rethrows.
//   After 'switch', runtime makes `to` the backend (runtime.backend, gen + 1, env, memory, connection) and disposes
//   `from`. It shows no toast of its own then: the move's own ("pbmc-12k moved to the kernel") is this module's.
import type { Backend } from '../backend';

export const backendSwitch = {
  async request(from: Backend, to: Backend): Promise<'switch' | 'cancel'> {
    void from;
    void to;
    return 'switch';
  },
};
