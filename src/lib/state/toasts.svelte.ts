// Toasts (HANDOFF "Messages: toasts and the bell", LayoutB.dc.html): global notices float at the bottom-right
// of the plot area. Newest at the bottom, max 3; a 4th drops the oldest timed toast (else the oldest).
// Info and success close after 4 s (paused while the stack is hovered or focused); warnings and errors stay.
// Every toast also joins the session's message list (kept for the bell, not built yet).
// A push may carry a dedupe `key` ("step:<runKey>:error"): it replaces the toast and the message that carry the same key,
// so a failure repeating on the same step shows once (the new one, at the bottom) instead of stacking.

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
  private timers = new Map<number, Timer>();
  private held = false;

  get items(): Message[] {
    return this.shown.map((id) => this.msgs.find((m) => m.id === id)).filter((m): m is Message => !!m);
  }

  push(kind: ToastKind, text: string, act: ToastAction | null = null, key?: string): number {
    const id = ++this.seq;
    log.event(text, 'toast', kind);
    if (key !== undefined) {
      for (const m of this.msgs) if (m.key === key) this.clearTimer(m.id);
      this.msgs = this.msgs.filter((m) => m.key !== key);
    }
    this.msgs = [...this.msgs, { id, kind, text, at: Date.now(), read: false, act, key }].slice(-MSG_MAX);
    let shown = [...this.shown.filter((s) => this.msgs.some((m) => m.id === s)), id];
    while (shown.length > TOAST_MAX) {
      const drop = shown.find((s) => s !== id && timed(this.kindOf(s))) ?? shown[0];
      shown = shown.filter((s) => s !== drop);
      this.clearTimer(drop);
    }
    this.shown = shown;
    if (timed(kind)) {
      this.timers.set(id, { left: TOAST_MS, end: 0, t: null });
      if (!this.held) this.runTimer(id);
    }
    return id;
  }

  /** Close a toast: by × or its action (read), or when its time is up (stays unread). */
  close(id: number, read: boolean) {
    this.clearTimer(id);
    this.shown = this.shown.filter((s) => s !== id);
    if (read) for (const m of this.msgs) if (m.id === id) m.read = true;
  }

  act(id: number) {
    const m = this.msgs.find((x) => x.id === id);
    this.close(id, true);
    m?.act?.run();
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
    for (const id of this.shown) this.clearTimer(id);
    this.shown = [];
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
