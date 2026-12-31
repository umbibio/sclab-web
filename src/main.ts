import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles/tokens.css';
import './styles/base.css';
import { mount } from 'svelte';
import { install } from './lib/state/install.svelte';
import { theme } from './lib/theme/theme.svelte';
import { datasetUrl, loadViewerConfig } from './lib/viewer/config';
import { decideStart, frameEnv } from './lib/viewer/frameGuard';
import { viewerMode } from './lib/viewer/mode';
import PageNotice from './lib/ui/viewer/PageNotice.svelte';

// the saved theme goes on <html> before anything renders, so the first paint is already themed
theme.init();
// the browser offers an install early, often before the app's modules have loaded: listen from the start
install.init(window);

/**
 * A viewer.json at the deploy root makes this the published dataset viewer (docs/contracts/viewer.md); without one,
 * the full app. Read before the app's modules load: viewer mode is set first, so the state modules (the backend, the
 * routes) start with it. Neither renders inside a frame it may not run in (viewer/frameGuard.ts): the full app never,
 * the viewer only on its own origin and the sites of embed_allow.
 */
async function start() {
  const target = document.getElementById('app')!;
  const base = new URL(import.meta.env.BASE_URL || './', document.baseURI).href;
  const choice = decideStart(await loadViewerConfig(base), frameEnv(), location.href);
  if (choice.kind === 'notice') return mount(PageNotice, { target, props: { text: choice.text, href: choice.href } });
  if (choice.kind === 'app') {
    // dev only: stand-in folders for the This computer tab (`?folders=demo`; dev/demoFolders.ts), before the app loads
    const folders = import.meta.env.DEV ? new URLSearchParams(location.search).get('folders') : null;
    const demo = folders ? await import('./lib/dev/demoFolders') : null;
    demo?.installDemoFolders(folders!);
    const { default: App } = await import('./App.svelte');
    await demo?.afterDemoModules();
    return mount(App, { target });
  }
  const config = choice.config;
  viewerMode.set(
    config,
    config.datasets.map((d) => datasetUrl(d, base)),
    new URLSearchParams(location.search).get('embed') === '1',
  );
  const { default: ViewerApp } = await import('./lib/ui/viewer/ViewerApp.svelte');
  return mount(ViewerApp, { target });
}

export default start();
