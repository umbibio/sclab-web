// Entry for scripts/test-server-setup-ui.mjs: "Set up a local server" (its store, the dialog, the Kernel connect form's
// button), bundled for node as a server (SSR) build, so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { serverSetup, SETUP_TEXT, EXTRA_NOTES, extraNote, detectOs, pasteInfo, SERVER_SETUP_KEY } from '../src/lib/state/serverSetup.svelte';
export { kernelUi } from '../src/lib/state/kernel.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { parseServerLine, EXTRAS, CONSTRAINTS_FILE, DEFAULT_DATA_DIR } from '../src/lib/serverSetup';
export { default as ServerSetupDialog } from '../src/lib/ui/settings/ServerSetupDialog.svelte';
export { default as KernelConnect } from '../src/lib/ui/settings/KernelConnect.svelte';
