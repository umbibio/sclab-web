// A value passed on only when it changes, and only after the frame's layout: the plot learns what it reports (a split
// drawn unsplit) while laying out for a ResizeObserver; set at once, the note it adds would change the plot's height in
// the same round ("ResizeObserver loop completed with undelivered notifications").

/** `send(v)` for the last value given, once `schedule` runs (requestAnimationFrame), when it differs from the last sent. */
export function changesLater<T>(send: (v: T) => void, schedule: (f: () => void) => unknown): (v: T) => void {
  let sent: { v: T } | null = null;
  let next: T;
  let pending = false;
  return (v: T) => {
    next = v;
    if (pending || (sent && sent.v === v)) return;
    pending = true;
    schedule(() => {
      pending = false;
      if (sent && sent.v === next) return;
      sent = { v: next };
      send(next);
    });
  };
}
