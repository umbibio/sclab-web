// Entry for scripts/test-install-ui.mjs: Settings › General "Install app" and its state, and the theme (its theme-color),
// bundled for node as a server (SSR) build.
export { render } from 'svelte/server';
export { install, INSTALL_TEXT } from '../src/lib/state/install.svelte';
export { DEFAULT_THEME, themeVars } from '../src/lib/theme/themes';
export { theme } from '../src/lib/theme/theme.svelte';
export { default as GeneralSection } from '../src/lib/ui/settings/GeneralSection.svelte';
