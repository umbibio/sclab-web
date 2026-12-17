// The first-visit hints' clock (ui/common/HintHost.svelte): `tick` runs every POLL_MS once the page has had IDLE_MS
// without input. A single timer armed by input is not enough: if it fires while Python boots or a job runs (or before the
// target is built) nothing asks again until the next input, so a target that shows up later never got a tip.

export const POLL_MS = 500;

export interface WatchEnv {
  now: () => number;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (h: unknown) => void;
}

const realEnv: WatchEnv = {
  now: () => Date.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

export function createIdleWatcher(o: { idleMs: number; tick: () => void; pollMs?: number; env?: WatchEnv }) {
  const env = o.env ?? realEnv;
  let last = env.now();
  let handle: unknown;
  return {
    /** an input event (pointer, key, wheel): the idle time restarts */
    activity() {
      last = env.now();
    },
    start() {
      last = env.now();
      if (handle === undefined) {
        handle = env.setInterval(() => {
          if (env.now() - last >= o.idleMs) o.tick();
        }, o.pollMs ?? POLL_MS);
      }
    },
    stop() {
      if (handle !== undefined) env.clearInterval(handle);
      handle = undefined;
    },
  };
}
