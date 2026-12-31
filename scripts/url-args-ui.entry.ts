// Entry for scripts/test-url-args-ui.mjs: ?open= and ?server= in the app (their dialogs, the open path, the Kernel
// connect panel) and Preview features (the registry, Settings › Preview features, the tag), bundled for node as a
// server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { log } from '../src/lib/state/log.svelte';
export { probeHere } from '../src/lib/state/backendSwitch.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { records } from '../src/lib/state/records.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { plots, autoDataKey, defaultEmbedding } from '../src/lib/state/plots.svelte';
export { picker, headOrFirstByte, HEAD_CHECK_MS } from '../src/lib/state/picker.svelte';
export { kernelUi, REMEMBER_KEY } from '../src/lib/state/kernel.svelte';
export { openPending } from '../src/lib/state/session';
export { viewLinks } from '../src/lib/state/viewLinks.svelte';
export { encodeFragment } from '../src/lib/state/viewLink';
export { urlArgs, checkZarr } from '../src/lib/state/urlArgs.svelte';
export { linkFragment as embedLinkFragment } from '../src/embed/params';
export { URL_ARGS_TEXT } from '../src/lib/urlArgs';
export { parseServerLine } from '../src/lib/serverSetup/paste';
export { preview, PREVIEW_TEXT, PREVIEW_KEY, PREVIEW_FEATURES } from '../src/lib/state/preview.svelte';
export { default as UrlArgsDialog } from '../src/lib/ui/workspace/UrlArgsDialog.svelte';
export { default as KernelConnect } from '../src/lib/ui/settings/KernelConnect.svelte';
export { default as Picker } from '../src/lib/ui/picker/Picker.svelte';
export { default as SettingsPage } from '../src/lib/ui/settings/SettingsPage.svelte';
export { default as PreviewSection } from '../src/lib/ui/settings/PreviewSection.svelte';
export { default as PreviewTag } from '../src/lib/ui/common/PreviewTag.svelte';
export { default as ViewLinkBanner } from '../src/lib/ui/workspace/ViewLinkBanner.svelte';
export { default as SizeCheck } from '../src/lib/ui/sizecheck/SizeCheck.svelte';
export { ROLES_STEP } from '../src/lib/state/expression';
export { default as RolesTable } from '../src/lib/ui/common/RolesTable.svelte';
export { visualBoxStyle } from '../src/lib/ui/common/popover';
