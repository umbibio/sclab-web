// First import of scripts/viewer-tier.entry.ts: viewer mode set before the state modules load (as src/main.ts does
// before it imports the viewer), from the configuration scripts/test-viewer-tier.mjs puts on globalThis.
import { viewerMode } from '../src/lib/viewer/mode';
import type { ViewerConfig } from '../src/lib/viewer/config';

const config = (globalThis as { __SCLAB_TIER__?: ViewerConfig }).__SCLAB_TIER__;
if (config) viewerMode.set(config, [], false);
