// One shared 1 s clock for elapsed-time displays (boot phases, job card, top-bar job chip).
import { MB } from '../nb';

class Clock {
  now = $state(Date.now());
  constructor() {
    setInterval(() => (this.now = Date.now()), 250);
  }
  /** Whole seconds since `t` (ms timestamp). */
  since(t: number | undefined): number {
    return t ? Math.max(0, Math.floor((this.now - t) / 1000)) : 0;
  }
}

export const clock = new Clock();

/** "34 s", "3 min 20 s" (Boot board format). */
export function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}\u00a0s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}\u00a0min ${r}\u00a0s` : `${m}\u00a0min`;
}

/** Bytes as MB with no decimals ("38 of 71 MB" style). */
export function fmtMB(bytes: number): string {
  return `${Math.round(bytes / MB)}`;
}

// in nb.ts (no runes) so plain modules (files.ts, the mock backend) can use it
export { fmtSize } from '../nb';

export const fmtInt = (n: number) => n.toLocaleString('en-US');
