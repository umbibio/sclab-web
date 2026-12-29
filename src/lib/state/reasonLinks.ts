// Reasons that end in a link (a step panel's line under Run or under the title, NeedsLoad.svelte): the words at the end
// of the message are a button that opens a step or a Settings section. One place for the words and their targets, so
// that a renamed step is repointed here only. The backend's reasons carry the words verbatim: the layer roles' reasons
// ("Needs raw counts · see Layer roles", a plugin step's "Needs raw counts or log-normalized data · see Layer roles":
// links Layer roles and Transform layer; "Set layer roles first": all of it opens Layer roles), and the hint
// sclab_web.plugins adds to a plugin step's missing package ("Needs celltypist · install it in Settings → Packages"),
// and R methods while they are off (rpc R_OFF: "Uses R · turn on R methods in Settings › Backend").
import type { SetSection } from './ui.svelte';
import { ROLES_STEP, SECTION_TITLE, SET_ROLES_FIRST, TRANSFORM_LINK, TRANSFORM_STEP } from './expression';

/** The step "see Layer roles" opens. */
export const LAYER_ROLES_STEP = ROLES_STEP;

export type ReasonTarget = { step: string } | { settings: SetSection };

/** The words, and where they go. `lead`: words of the match that stay text ("see "); `also`: links after it, joined
 *  by " · "; `whole`: the match may be the whole message. The longest match counts: none is the end of another. */
export const REASON_LINKS: { text: string; target: ReasonTarget; lead?: string; also?: { text: string; target: ReasonTarget }[]; whole?: boolean }[] = [
  { text: `see ${SECTION_TITLE}`, lead: 'see ', target: { step: LAYER_ROLES_STEP }, also: [{ text: TRANSFORM_LINK, target: { step: TRANSFORM_STEP } }] },
  { text: SET_ROLES_FIRST, target: { step: LAYER_ROLES_STEP }, whole: true },
  // Periodic genes' missing time (docs/contracts/periodic-genes.md)
  { text: 'see Guided Pseudotime', lead: 'see ', target: { step: 'guided_pseudotime' } },
  { text: 'fit a closed path in Guided Pseudotime', lead: 'fit a closed path in ', target: { step: 'guided_pseudotime' } },
  { text: 'install it in Settings → Packages', target: { settings: 'packages' } },
  { text: 'Settings › Backend', target: { settings: 'backend' } },
];

/** `message` split into its text and the link words at its end (and the links after them), or null when it has none. */
export function reasonLink(
  message: string | null | undefined,
): { head: string; text: string; target: ReasonTarget; also: { text: string; target: ReasonTarget }[] } | null {
  if (!message) return null;
  for (const l of REASON_LINKS) {
    if ((message.length > l.text.length || (l.whole && message === l.text)) && message.endsWith(l.text)) {
      const lead = l.lead ?? '';
      return { head: message.slice(0, -l.text.length) + lead, text: l.text.slice(lead.length), target: l.target, also: l.also ?? [] };
    }
  }
  return null;
}
