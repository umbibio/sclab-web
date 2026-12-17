// Entry for scripts/test-feedback-ui.mjs: the 2026-12-17 feedback batch's UI (docs/contracts/feedback-2026-12-17-ui.md
// 1a New workflow, 1b first-visit hints, 1c glossary hover, 4 Preprocess) with the stores they touch, bundled for node
// as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui, SET_SECS } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { workflows, NEW_WF_TEXT } from '../src/lib/state/workflows.svelte';
export { editor } from '../src/lib/state/editor.svelte';
export { tips, TIP_TEXT, TIPS, pickTip, pageKey, tipText, isMacPlatform, IDLE_MS, SEEN_KEY, OFF_KEY } from '../src/lib/state/tips.svelte';
export { createIdleWatcher, POLL_MS } from '../src/lib/state/hintWatch';
export { GLOSSARY, splitTerms, glossaryLine, glossaryTitle, firstTerm, glossaryEntry } from '../src/lib/glossary';
export { glossaryTip, GlossaryScope, HOVER_MS, LEAVE_MS, TIP_ID } from '../src/lib/state/glossary.svelte';
export { PREPROCESS_TEXT, moreLabel, isMoreOption, moreIsSet } from '../src/lib/state/preprocessPanel';
export { default as WorkflowsPage } from '../src/lib/ui/workflows/WorkflowsPage.svelte';
export { default as WorkflowPicker } from '../src/lib/ui/workspace/WorkflowPicker.svelte';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
export { default as SettingsPage } from '../src/lib/ui/settings/SettingsPage.svelte';
export { default as GeneralSection } from '../src/lib/ui/settings/GeneralSection.svelte';
export { default as Hint } from '../src/lib/ui/common/Hint.svelte';
export { default as GlossaryText } from '../src/lib/ui/common/GlossaryText.svelte';
export { default as DataGrid } from '../src/lib/ui/common/DataGrid.svelte';
export { default as GlossaryTip } from '../src/lib/ui/common/GlossaryTip.svelte';
