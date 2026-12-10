// One shared 1 s clock for elapsed-time displays (boot phases, job card, top-bar job chip).
import { GB, KB, MB } from '../nb';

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

export function fmtSize(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)}\u00a0GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)}\u00a0MB`;
  if (bytes >= KB) return `${Math.round(bytes / KB)}\u00a0KB`;
  return `${bytes}\u00a0B`;
}

export const fmtInt = (n: number) => n.toLocaleString('en-US');
