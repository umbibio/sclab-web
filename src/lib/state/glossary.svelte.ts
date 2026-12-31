// Glossary hover, the moving parts (docs/contracts/feedback-2026-12-17-ui.md 1c; terms: src/lib/glossary.ts):
//   - one tooltip for the whole app (ui/common/GlossaryTip.svelte): after HOVER_MS on a term or a control, at once on
//     keyboard focus; gone LEAVE_MS after the pointer leaves (back in time: it stays), at once when focus moves; a
//     safety net while shown: the pointer anywhere else (a missed pointerleave) or the window losing focus hides it;
//   - a panel's scope (glossaryScope, set by the panel through context): a term is underlined (and focusable) only at
//     its first appearance in the panel; outside a scope terms stay plain text (the wiring is opt-in per panel).

import { getContext, setContext } from 'svelte';
import type { GlossaryEntry } from '../glossary';

export const HOVER_MS = 500;
/** after the pointer leaves the term or control: gone this soon (user: "disappear shortly after hover out") */
export const LEAVE_MS = 150;
export const TIP_ID = 'sc-glossary-tip';

export interface GlossaryAnchor {
  top: number;
  bottom: number;
  left: number;
}

class GlossaryTooltip {
  /** the entry on screen and where its anchor is (viewport px); raw: `owner` is compared by identity, which a
   *  $state proxy would break (the tooltip then stays up) */
  shown = $state.raw<{ entry: GlossaryEntry; at: GlossaryAnchor; owner: object } | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private pending: object | null = null;
  /** the element the tooltip is for: the safety net checks the pointer against it */
  private el: Element | null = null;
  private watching = false;

  private show(v: { entry: GlossaryEntry; at: GlossaryAnchor; owner: object }, el?: Element | null) {
    clearTimeout(this.hideTimer);
    this.shown = v;
    this.el = el ?? null;
    this.watch(true);
  }

  private watch(on: boolean) {
    if (on === this.watching || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    this.watching = on;
    if (on) {
      document.addEventListener('pointermove', this.onMove, true);
      window.addEventListener('blur', this.onBlur);
    } else {
      document.removeEventListener('pointermove', this.onMove, true);
      window.removeEventListener('blur', this.onBlur);
    }
  }

  /** a pointer over something else than the tooltip's element: gone shortly (pointerleave can be missed, e.g. when
   *  the element moves or a disabled control swallows it) */
  private onMove = (e: Event) => {
    if (!this.shown || !this.el) return;
    const t = e.target as Node | null;
    if (t && this.el.contains(t)) clearTimeout(this.hideTimer);
    else this.hideSoon(this.shown.owner);
  };

  private onBlur = () => this.hide();

  private hideSoon(owner: object) {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (this.shown?.owner === owner) this.hide();
    }, LEAVE_MS);
  }

  /** The pointer entered a term or a control: the tooltip after HOVER_MS. */
  hover(owner: object, entry: GlossaryEntry, at: () => GlossaryAnchor, el?: Element) {
    clearTimeout(this.timer);
    if (this.shown?.owner === owner) {
      clearTimeout(this.hideTimer); // back in before it went: it stays
      return;
    }
    this.pending = owner;
    this.timer = setTimeout(() => {
      if (this.pending === owner) this.show({ entry, at: at(), owner }, el);
    }, HOVER_MS);
  }

  /** Keyboard focus on a term: the tooltip at once. */
  focus(owner: object, entry: GlossaryEntry, at: GlossaryAnchor, el?: Element) {
    clearTimeout(this.timer);
    this.pending = owner;
    this.show({ entry, at, owner }, el);
  }

  /** The pointer left: hide LEAVE_MS later (only the owner's own tooltip; not yet shown: never). */
  leave(owner: object) {
    if (this.pending === owner) {
      clearTimeout(this.timer);
      this.pending = null;
    }
    if (this.shown?.owner === owner) this.hideSoon(owner);
  }

  /** Focus moved, Esc, destroyed: hide now (only the owner's own tooltip). */
  drop(owner: object) {
    if (this.pending === owner) {
      clearTimeout(this.timer);
      this.pending = null;
    }
    if (this.shown?.owner === owner) this.hide();
  }

  /** Escape on the window (GlossaryTip): hides the tooltip when one is up and no other handler took the key. Never
   *  prevents or stops the event. True when it hid. */
  onEscape(e: { key: string; defaultPrevented?: boolean }): boolean {
    if (e.key !== 'Escape' || e.defaultPrevented || !this.shown) return false;
    this.hide();
    return true;
  }

  hide() {
    clearTimeout(this.timer);
    clearTimeout(this.hideTimer);
    this.pending = null;
    this.shown = null;
    this.el = null;
    this.watch(false);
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
  const enter = () => e && glossaryTip.hover(owner, e, () => anchorOf(node), node);
  const leave = () => glossaryTip.leave(owner);
  const down = () => glossaryTip.drop(owner);
  node.addEventListener('pointerenter', enter);
  node.addEventListener('pointerleave', leave);
  node.addEventListener('pointerdown', down);
  return {
    update(next: GlossaryEntry | undefined) {
      e = next;
      if (!e) down();
    },
    destroy() {
      down();
      node.removeEventListener('pointerenter', enter);
      node.removeEventListener('pointerleave', leave);
      node.removeEventListener('pointerdown', down);
    },
  };
}
