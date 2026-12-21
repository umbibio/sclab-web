// Entry for scripts/test-make-categorical.mjs: Make categorical's state (state/columns.svelte.ts) and its UI (the Columns
// panel, the confirm, the hint under Attach Metadata's strip, the History rows) with the mock backend, bundled for node as
// a server (SSR) build so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export * from '../src/lib/state/columns';
export { columns } from '../src/lib/state/columns.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { tables } from '../src/lib/state/tables.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { historyRows } from '../src/lib/ui/history/historyRows';
export { default as ColumnsPanel } from '../src/lib/ui/history/ColumnsPanel.svelte';
export { default as MakeCategoricalDialog } from '../src/lib/ui/history/MakeCategoricalDialog.svelte';
export { default as MakeCategoricalHint } from '../src/lib/ui/history/MakeCategoricalHint.svelte';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
