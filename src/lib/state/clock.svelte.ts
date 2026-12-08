// One shared 1 s clock for elapsed-time displays (boot phases, job card, top-bar job chip).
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
  return `${Math.round(bytes / 2 ** 20)}`;
}

export function fmtSize(bytes: number): string {
  if (bytes >= 2 ** 30) return `${(bytes / 2 ** 30).toFixed(1)}\u00a0GB`;
  if (bytes >= 2 ** 20) return `${Math.round(bytes / 2 ** 20)}\u00a0MB`;
  if (bytes >= 2 ** 10) return `${Math.round(bytes / 2 ** 10)}\u00a0KB`;
  return `${bytes}\u00a0B`;
}

export const fmtInt = (n: number) => n.toLocaleString('en-US');
