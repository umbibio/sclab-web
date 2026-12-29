// Entry for scripts/test-dot-rows.mjs: the dot plot's Rows choice (its rules, the menu, the plot, the state) with the
// mock backend, bundled for node as a server (SSR) build so the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { openPending } from '../src/lib/state/session';
export { results, dotGroupsTag, dotTag } from '../src/lib/state/results.svelte';
export { comparedOf, keepGroups, rowsButton, rowsCaption, rowsOf, toggleRow, ROWS_TEXT } from '../src/lib/plot/dotRows';
export { dotLayout, dotMatrix, dotTarget, drawDot, labelsHidden, rowLabelShown } from '../src/lib/plot/dotFigure';
export { GROUP_LABELS_TEXT } from '../src/lib/plot/cutLabel';
export { MOCK_SUMMARY } from '../src/lib/backend/mock';
export { default as DotPlot } from '../src/lib/ui/results/DotPlot.svelte';
export { default as DotRowsList } from '../src/lib/ui/results/DotRowsList.svelte';
export { default as DotRowsMenu } from '../src/lib/ui/results/DotRowsMenu.svelte';
export { default as Dist1D } from '../src/lib/ui/plot/Dist1D.svelte';
