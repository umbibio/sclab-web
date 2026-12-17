// Entry for scripts/test-examples-ui.mjs: example datasets in the app (the picker's section, ?demo, the tag, the
// citation, view links on an example) with the stores and the components they touch, bundled for node as a server
// (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { plots } from '../src/lib/state/plots.svelte';
export { citations, CIT } from '../src/lib/state/citations.svelte';
export { viewLinks } from '../src/lib/state/viewLinks.svelte';
export { VIEW_LINK_TEXT, encodeFragment, decodeFragment } from '../src/lib/state/viewLink';
export { examples, EX_TEXT, EX_SHOWN, markOf } from '../src/lib/state/examples.svelte';
export { exampleUrl } from '../src/lib/examples';
export { default as ExampleDatasets } from '../src/lib/ui/picker/ExampleDatasets.svelte';
export { default as Picker } from '../src/lib/ui/picker/Picker.svelte';
export { default as TopBar } from '../src/lib/ui/workspace/TopBar.svelte';
export { default as ViewLinkBanner } from '../src/lib/ui/workspace/ViewLinkBanner.svelte';
export { default as CitationsTab } from '../src/lib/ui/history/CitationsTab.svelte';
