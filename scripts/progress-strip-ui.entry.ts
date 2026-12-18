// Entry for scripts/test-progress-strip-ui.mjs: the step header's strip, the top-bar chip and the job tray
// (docs/contracts/progress-strip.md) with the mock backend, bundled for node as a server (SSR) build, so that the
// components render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { queue } from '../src/lib/state/queue.svelte';
export { progress } from '../src/lib/state/progress.svelte';
export { stripView, fmtClock, STRIP_TEXT } from '../src/lib/state/progressStrip';
export { openPending } from '../src/lib/state/session';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
export { default as StepStrip } from '../src/lib/ui/workspace/StepStrip.svelte';
export { default as TopBar } from '../src/lib/ui/workspace/TopBar.svelte';
export { default as JobTray } from '../src/lib/ui/workspace/JobTray.svelte';
export { default as Inspector } from '../src/lib/ui/workspace/Inspector.svelte';
export { default as Workspace } from '../src/lib/ui/workspace/Workspace.svelte';
