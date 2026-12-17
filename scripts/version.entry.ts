// Entry for scripts/test-version.mjs: the version logic (lib/version.ts), its store and the UI that shows it (the rail's
// label, the top bar's notice, About, the Reload confirm) with the mock backend, bundled for node as a server (SSR)
// build, so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export * as V from '../src/lib/version';
export { appVersion, VERSION_TEXT, DISMISS_KEY, versionLines } from '../src/lib/state/appVersion.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { default as Rail } from '../src/lib/ui/workspace/Rail.svelte';
export { default as TopBar } from '../src/lib/ui/workspace/TopBar.svelte';
export { default as AboutSection } from '../src/lib/ui/settings/AboutSection.svelte';
export { default as ReloadDialog } from '../src/lib/ui/workspace/ReloadDialog.svelte';
