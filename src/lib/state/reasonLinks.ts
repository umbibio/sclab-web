// Reasons that end in a link (a step panel's line under Run or under the title, NeedsLoad.svelte): the words at the end
// of the message are a button that opens a step or a Settings section. One place for the words and their targets, so
// that a renamed step is repointed here only. The backend's reasons carry the words verbatim: a plugin's step
// ("Needs raw counts or log-normalized data · see Layer roles"), and the hint sclab_web.plugins adds to a plugin
// step's missing package ("Needs celltypist · install it in Settings → Packages").
import type { SetSection } from './ui.svelte';
import { EXPR_STEP } from './expression';

/** The step "see Layer roles" opens (today Expression data, `set_expression`). */
export const LAYER_ROLES_STEP = EXPR_STEP;

export type ReasonTarget = { step: string } | { settings: SetSection };

/** The words, and where they go. The longest match counts: none is the end of another. */
export const REASON_LINKS: { text: string; target: ReasonTarget }[] = [
  { text: 'see Layer roles', target: { step: LAYER_ROLES_STEP } },
  { text: 'install it in Settings → Packages', target: { settings: 'packages' } },
];

/** `message` split into its text and the link words at its end, or null when it has none. */
export function reasonLink(message: string | null | undefined): { head: string; text: string; target: ReasonTarget } | null {
  if (!message) return null;
  for (const l of REASON_LINKS) {
    if (message.length > l.text.length && message.endsWith(l.text)) return { head: message.slice(0, -l.text.length), text: l.text, target: l.target };
  }
  return null;
}
