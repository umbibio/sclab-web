import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles/tokens.css';
import './styles/base.css';
import { mount } from 'svelte';
import { theme } from './lib/theme/theme.svelte';
import { datasetUrl, loadViewerConfig } from './lib/viewer/config';
import { frameEnv, fullAppAllowed, viewerAllowed } from './lib/viewer/frameGuard';
import { viewerMode } from './lib/viewer/mode';
import { VIEWER_TEXT } from './lib/viewer/text';
import PageNotice from './lib/ui/viewer/PageNotice.svelte';

// the saved theme goes on <html> before anything renders, so the first paint is already themed
theme.init();

/**
 * A viewer.json at the deploy root makes this the published dataset viewer (docs/contracts/viewer.md); without one,
 * the full app. Read before the app's modules load: viewer mode is set first, so the state modules (the backend, the
 * routes) start with it. Neither renders inside a frame it may not run in (viewer/frameGuard.ts): the full app never,
 * the viewer only on its own origin and the sites of embed_allow.
 */
async function start() {
  const target = document.getElementById('app')!;
  const base = new URL(import.meta.env.BASE_URL || './', document.baseURI).href;
  const parsed = await loadViewerConfig(base);
  const env = frameEnv();
  const ownTab = location.href;
  if (!parsed) {
    if (!fullAppAllowed(env)) return mount(PageNotice, { target, props: { text: VIEWER_TEXT.framedApp, href: ownTab } });
    const { default: App } = await import('./App.svelte');
    return mount(App, { target });
  }
  if (!parsed.ok) return mount(PageNotice, { target, props: { text: VIEWER_TEXT.badConfig(parsed.error) } });
  const config = parsed.config;
  if (!viewerAllowed(env, config.embed_allow)) return mount(PageNotice, { target, props: { text: VIEWER_TEXT.framedViewer, href: ownTab } });
  viewerMode.set(
    config,
    config.datasets.map((d) => datasetUrl(d, base)),
    new URLSearchParams(location.search).get('embed') === '1',
  );
  const { default: ViewerApp } = await import('./lib/ui/viewer/ViewerApp.svelte');
  return mount(ViewerApp, { target });
}

export default start();
