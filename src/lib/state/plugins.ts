// Which steps come from a plugin (docs/contracts/plugins.md): env.info `plugins[].steps` names them. Pure.
import type { PluginInfo } from '../backend/protocol';

/** The plugin that registered the step `name` (a step's schema name): "sclab-celltypist 0.1.0" (no version: the name
 *  alone; no package: the entry point's name), or null for sclab's own steps. */
export function pluginOf(plugins: PluginInfo[] | undefined | null, name: string): string | null {
  const p = plugins?.find((q) => q.steps.some((s) => s.name === name));
  return p ? [p.package ?? p.name, p.version].filter(Boolean).join(' ') : null;
}

/** "Plugin · sclab-celltypist 0.1.0": the marker's tooltip and the panel's line. */
export const pluginText = (plugin: string) => `Plugin · ${plugin}`;
