// Glossary hover, the moving parts (docs/contracts/feedback-2026-12-17-ui.md 1c; terms: src/lib/glossary.ts):
//   - one tooltip for the whole app (ui/common/GlossaryTip.svelte): after HOVER_MS on a term or a control, at once on
//     keyboard focus; gone when the pointer leaves or focus moves;
//   - a panel's scope (glossaryScope, set by the panel through context): a term is underlined (and focusable) only at
//     its first appearance in the panel; outside a scope terms stay plain text (the wiring is opt-in per panel).

import { getContext, setContext } from 'svelte';
import type { GlossaryEntry } from '../glossary';

export const HOVER_MS = 500;
export const TIP_ID = 'sc-glossary-tip';

export interface GlossaryAnchor {
  top: number;
  bottom: number;
  left: number;
}

class GlossaryTooltip {
  /** the entry on screen and where its anchor is (viewport px) */
  shown = $state<{ entry: GlossaryEntry; at: GlossaryAnchor; owner: object } | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: object | null = null;

  /** The pointer entered a term or a control: the tooltip after HOVER_MS. */
  hover(owner: object, entry: GlossaryEntry, at: () => GlossaryAnchor) {
    clearTimeout(this.timer);
    this.pending = owner;
    this.timer = setTimeout(() => {
      if (this.pending === owner) this.shown = { entry, at: at(), owner };
    }, HOVER_MS);
  }

  /** Keyboard focus on a term: the tooltip at once. */
  focus(owner: object, entry: GlossaryEntry, at: GlossaryAnchor) {
    clearTimeout(this.timer);
    this.pending = owner;
    this.shown = { entry, at, owner };
  }

  /** The pointer left, focus moved, Esc: hide (only the owner's own tooltip). */
  leave(owner: object) {
    if (this.pending === owner) {
      clearTimeout(this.timer);
      this.pending = null;
    }
    if (this.shown?.owner === owner) this.shown = null;
  }

  hide() {
    clearTimeout(this.timer);
    this.pending = null;
    this.shown = null;
  }

  isShown(owner: object): boolean {
    return this.shown?.owner === owner;
  }
}

export const glossaryTip = new GlossaryTooltip();

/** A panel's record of the terms shown so far: the first Term of each claims it. `view`: what the panel shows now
 *  (StepPanel: the step), so a panel that stays mounted while its content changes starts afresh for the new content
 *  (the old content's terms let go of their claims only after the new ones are made). */
export class GlossaryScope {
  private claims = new Map<string, object>();
  constructor(private view: () => string = () => '') {}

  private key = (term: string) => `${this.view()}\u0000${term}`;

  /** Whether `owner` is the term's first appearance in this panel (claims it if free). Returns the claim's key. */
  claim(term: string, owner: object): string | null {
    const k = this.key(term);
    const held = this.claims.get(k);
    if (held && held !== owner) return null;
    this.claims.set(k, owner);
    return k;
  }

  /** The owner went away (its text changed, the field hid): the next appearance may claim the term. */
  release(key: string, owner: object) {
    if (this.claims.get(key) === owner) this.claims.delete(key);
  }
}

const KEY = Symbol('glossary-scope');

/** Called by a panel (StepPanel, a result) during its init: terms in it are underlined once each. */
export function glossaryScope(view?: () => string): GlossaryScope {
  const s = new GlossaryScope(view);
  setContext(KEY, s);
  return s;
}

/** The panel's scope, or null outside one (terms stay plain). */
export const currentScope = (): GlossaryScope | null => getContext<GlossaryScope | undefined>(KEY) ?? null;

/** Where a tooltip goes: under the element (GlossaryTip moves it above when there is no room). */
export function anchorOf(el: Element): GlossaryAnchor {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left };
}

/** Svelte action for a button, chip, table cell or header that holds a term (no underline there): the same tooltip on
 *  hover of the whole control. `entry` undefined: nothing. */
export function glossaryHover(node: HTMLElement, entry: GlossaryEntry | undefined) {
  const owner = {};
  let e = entry;
  const enter = () => e && glossaryTip.hover(owner, e, () => anchorOf(node));
  const leave = () => glossaryTip.leave(owner);
  node.addEventListener('pointerenter', enter);
  node.addEventListener('pointerleave', leave);
  node.addEventListener('pointerdown', leave);
  return {
    update(next: GlossaryEntry | undefined) {
      e = next;
      if (!e) leave();
    },
    destroy() {
      leave();
      node.removeEventListener('pointerenter', enter);
      node.removeEventListener('pointerleave', leave);
      node.removeEventListener('pointerdown', leave);
    },
  };
}
