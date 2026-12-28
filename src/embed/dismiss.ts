// A popup that closes on a pointerdown outside its area, on any scroll, and on Escape (the plot's tooltip: a tap
// leaves it open on touch screens, where no pointerleave comes).

interface Listens {
  addEventListener(type: string, f: (e: Event) => void, o?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, f: (e: Event) => void, o?: boolean | EventListenerOptions): void;
}

/** Calls `close` on a pointerdown outside `inside()` (null: everywhere outside), a scroll anywhere (captured), or
 *  Escape; returns the cleanup. */
export function dismissOn(win: Listens, inside: () => { contains(n: unknown): boolean } | null | undefined, close: () => void): () => void {
  const down = (e: Event) => {
    const el = inside();
    if (!el || !el.contains(e.target)) close();
  };
  const scroll = () => close();
  const key = (e: Event) => {
    if ((e as KeyboardEvent).key === 'Escape') close();
  };
  win.addEventListener('pointerdown', down, true);
  win.addEventListener('scroll', scroll, true);
  win.addEventListener('keydown', key);
  return () => {
    win.removeEventListener('pointerdown', down, true);
    win.removeEventListener('scroll', scroll, true);
    win.removeEventListener('keydown', key);
  };
}
