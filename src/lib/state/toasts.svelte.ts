// Toasts (HANDOFF "Messages: toasts and the bell", LayoutB.dc.html): global notices float at the bottom-right
// of the plot area. Newest at the bottom, max 3; a 4th drops the oldest timed toast (else the oldest).
// Info and success close after 4 s (paused while the stack is hovered or focused); warnings and errors stay.
// Every toast also joins the session's message list (the top bar's bell): newest first, read/unread, Clear. Opening the
// panel marks all read; a message arriving while it is open counts as read; × on a toast marks that one read; a toast that
// times out stays unread.
// A push may carry a dedupe `key` ("step:<runKey>:error"): it replaces the toast and the message that carry the same key,
// so a failure repeating on the same step shows once (the new one, at the bottom) instead of stacking.
// A `sticky` push (an info toast for work in progress, "Restoring <name>") stays until the caller closes it.
// A push may carry `opts.ms` (how long a timed toast stays) and `opts.onClose`: it runs once when the toast leaves for any
// reason but its own action (time up, ×, replaced by newer toasts, cleared); the message's action goes with it (an
// Undo that is only good while the toast is up). The action itself (act) runs without onClose.

import { log } from './log.svelte';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Message {
  id: number;
  kind: ToastKind;
  text: string;
  at: number;
  read: boolean;
  act: ToastAction | null;
  /** dedupe key: a later push with the same key replaces this one */
  key?: string;
}

const TOAST_MS = 4000;
const TOAST_MAX = 3;
const MSG_MAX = 50;
const timed = (k: ToastKind) => k === 'info' || k === 'success';

export interface PushOpts {
  /** how long a timed toast stays (default 4 s) */
  ms?: number;
  /** runs once when the toast closes for any reason but its action */
  onClose?: () => void;
}

interface Timer {
  left: number;
  end: number;
  t: ReturnType<typeof setTimeout> | null;
}

class Toasts {
  msgs = $state<Message[]>([]);
  /** ids shown as toasts, oldest first */
  shown = $state<number[]>([]);
  private seq = 0;
  private sticky = new Set<number>();
  private timers = new Map<number, Timer>();
  private closers = new Map<number, () => void>();
  private held = false;
  /** the bell's panel is open */
  panel = $state(false);

  /** newest first, as the panel lists them */
  get list(): Message[] {
    return [...this.msgs].reverse();
  }
  get unread(): number {
    return this.msgs.filter((m) => !m.read).length;
  }
  /** the bell badge: red with an unread error, amber with an unread warning, else ink */
  get unreadKind(): 'error' | 'warning' | 'info' {
    let k: 'error' | 'warning' | 'info' = 'info';
    for (const m of this.msgs) {
      if (m.read) continue;
      if (m.kind === 'error') return 'error';
      if (m.kind === 'warning') k = 'warning';
    }
    return k;
  }

  get items(): Message[] {
    return this.shown.map((id) => this.msgs.find((m) => m.id === id)).filter((m): m is Message => !!m);
  }

  push(kind: ToastKind, text: string, act: ToastAction | null = null, key?: string, sticky = false, opts: PushOpts = {}): number {
    const id = ++this.seq;
    log.event(text, 'toast', kind);
    if (key !== undefined) {
      for (const m of this.msgs) if (m.key === key) this.clearTimer(m.id);
      for (const m of this.msgs) if (m.key === key) this.fireClose(m.id);
      this.msgs = this.msgs.filter((m) => m.key !== key);
    }
    this.msgs = [...this.msgs, { id, kind, text, at: Date.now(), read: this.panel, act, key }].slice(-MSG_MAX);
    if (opts.onClose) this.closers.set(id, opts.onClose);
    let shown = [...this.shown.filter((s) => this.msgs.some((m) => m.id === s)), id];
    while (shown.length > TOAST_MAX) {
      const drop = shown.find((s) => s !== id && timed(this.kindOf(s)) && !this.sticky.has(s)) ?? shown[0];
      shown = shown.filter((s) => s !== drop);
      this.clearTimer(drop);
      this.fireClose(drop);
    }
    this.shown = shown;
    if (sticky) this.sticky.add(id);
    else if (timed(kind)) {
      this.timers.set(id, { left: opts.ms ?? TOAST_MS, end: 0, t: null });
      if (!this.held) this.runTimer(id);
    }
    return id;
  }

  /** Close a toast: by × or its action (read), or when its time is up (stays unread). */
  close(id: number, read: boolean) {
    this.fireClose(id);
    this.clearTimer(id);
    this.sticky.delete(id);
    this.shown = this.shown.filter((s) => s !== id);
    // the stack unmounts with its last toast, so its pointerleave / focusout never come: don't stay held
    if (!this.shown.length) this.held = false;
    if (read) for (const m of this.msgs) if (m.id === id) m.read = true;
  }

  /** A message's action no longer applies (Invert's Undo after another change): its toast closes, the action goes. */
  retire(id: number) {
    const m = this.msgs.find((x) => x.id === id);
    if (!m?.act) return;
    m.act = null;
    this.close(id, false);
  }

  /** A message's action (from its toast or the list) runs once: the message is read, its toast and the panel close. */
  act(id: number) {
    const m = this.msgs.find((x) => x.id === id);
    const run = m?.act?.run;
    if (!m || !run) return;
    m.act = null;
    this.closers.delete(id);
    this.close(id, true);
    this.panel = false;
    run();
  }

  /** The bell's panel: opening marks every message read. */
  setPanel(open: boolean) {
    this.panel = open;
    if (open) for (const m of this.msgs) if (!m.read) m.read = true;
  }

  /** Clear: empties the list and the toasts. */
  clear() {
    for (const id of [...this.closers.keys()]) this.fireClose(id);
    for (const id of [...this.timers.keys()]) this.clearTimer(id);
    this.sticky.clear();
    this.msgs = [];
    this.shown = [];
    this.held = false;
  }

  /** Pause timers while the stack is hovered or has focus. */
  hold(on: boolean) {
    if (on === this.held) return;
    this.held = on;
    for (const id of this.timers.keys()) {
      if (on) this.pauseTimer(id);
      else this.runTimer(id);
    }
  }

  /** Leaving the dataset: hide toasts (the messages stay in the list). */
  clearShown() {
    for (const id of this.shown) this.fireClose(id);
    for (const id of this.shown) this.clearTimer(id);
    this.sticky.clear();
    this.shown = [];
    this.held = false;
  }

  /** the toast leaves: its onClose runs once and the message's action ends with it */
  private fireClose(id: number) {
    const f = this.closers.get(id);
    if (!f) return;
    this.closers.delete(id);
    const m = this.msgs.find((x) => x.id === id);
    if (m) m.act = null;
    f();
  }
  private kindOf(id: number): ToastKind {
    return this.msgs.find((m) => m.id === id)?.kind ?? 'info';
  }
  private runTimer(id: number) {
    const r = this.timers.get(id);
    if (!r || r.t) return;
    r.end = Date.now() + r.left;
    r.t = setTimeout(() => {
      r.t = null;
      this.close(id, false);
    }, r.left);
  }
  private pauseTimer(id: number) {
    const r = this.timers.get(id);
    if (!r || !r.t) return;
    clearTimeout(r.t);
    r.t = null;
    r.left = Math.max(0, r.end - Date.now());
  }
  private clearTimer(id: number) {
    const r = this.timers.get(id);
    if (r?.t) clearTimeout(r.t);
    this.timers.delete(id);
  }
}

export const toasts = new Toasts();
