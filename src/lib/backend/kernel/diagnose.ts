// Why a request to a cross-origin Jupyter server failed when the page got nothing to read (fetch threw a TypeError).
//
// What a page sees of a Jupyter Server (checked against jupyter_server 2.21 in Chromium, a page with COOP/COEP
// require-corp): CORS headers come only with a successful answer. An error answer (403 wrong token, 404, 500) has none
// (tornado's send_error clears the headers set before it), so a wrong token throws exactly like a refused connection.
// An opaque (no-cors) probe from the page is blocked by COEP require-corp (Jupyter sends no Cross-Origin-Resource-Policy),
// so it can't tell "nothing there" from "there, but not for this origin" either. Hence, in this order:
//
//   1. GET api, a simple CORS request without the token: Jupyter answers it to an allowed origin (it needs no login).
//      Readable: the server is up and allows this page. Then GET api/status with the token: readable, the token works
//      and the failed call got an error answer the page can't read ('unreadable'); not readable, 'token'.
//   2. GET api not readable: nothing answers, or the server doesn't allow this origin. `reach` (a no-cors probe that is
//      allowed to see an opaque answer: reachProbe below) tells which: 'origin' or 'unreachable'; when it can't tell
//      (null), 'unreachable'.
//
// The token never goes into a URL here: the probe of step 1 carries none, api/status sends it in the header.
import { restHeaders, restUrl, type KernelProfile } from './profile';

export type FailureCause = 'unreachable' | 'unknown' | 'origin' | 'token' | 'unreadable';

/** Does anything answer at `url` (an opaque answer is enough)? null: this browser can't tell. */
export type ReachProbe = (url: string) => Promise<boolean | null>;

/** The served path (under the app's base) of the probe worker, public/kernel-reach-worker.js. Served with
 *  `Cross-Origin-Embedder-Policy: credentialless` (vite.config.ts; the pages build: public/coi-serviceworker.min.js):
 *  a worker under credentialless may read an opaque answer that require-corp blocks. */
export const REACH_WORKER = 'kernel-reach-worker.js';
const REACH_MS = 4000;

/**
 * Why a request to `profile`'s server threw. 'unreachable': nothing answers; 'unknown': nothing readable and the page
 * can't tell whether anything answers; 'origin': it answers, not to this origin; 'token': it answers this origin, but
 * the token is refused; 'unreadable': origin and token are fine, the call got an error answer without CORS headers.
 */
export async function diagnose(profile: KernelProfile, fetchFn: typeof fetch, reach: ReachProbe | undefined): Promise<FailureCause> {
  const plain: RequestInit = { method: 'GET', credentials: 'omit', cache: 'no-store' };
  let open = false;
  try {
    await fetchFn(restUrl(profile, 'api'), plain);
    open = true;
  } catch {
    /* not readable */
  }
  if (open) {
    try {
      const res = await fetchFn(restUrl(profile, 'api/status'), { ...plain, headers: restHeaders(profile) });
      return res.status === 401 || res.status === 403 ? 'token' : 'unreadable';
    } catch {
      return 'token';
    }
  }
  let answers: boolean | null = null;
  try {
    answers = reach ? await reach(restUrl(profile, 'api')) : null;
  } catch {
    answers = null;
  }
  return answers === true ? 'origin' : answers === false ? 'unreachable' : 'unknown';
}

/**
 * The browser's reach probe. A page that isn't cross-origin isolated reads an opaque answer itself. An isolated page
 * (COEP require-corp) asks the probe worker, which is served with COEP credentialless; where that header is missing
 * (a host that sends its own) or not supported, the worker doesn't load: null.
 */
export function browserReach(workerUrl: string | null): ReachProbe {
  return async (url) => {
    const g = globalThis as typeof globalThis & { crossOriginIsolated?: boolean };
    if (!g.crossOriginIsolated) {
      try {
        await fetch(url, { mode: 'no-cors', credentials: 'omit', cache: 'no-store' });
        return true;
      } catch {
        return false;
      }
    }
    if (!workerUrl || typeof Worker === 'undefined') return null;
    return new Promise<boolean | null>((resolve) => {
      let w: Worker;
      try {
        w = new Worker(workerUrl);
      } catch {
        resolve(null);
        return;
      }
      const done = (v: boolean | null) => {
        clearTimeout(timer);
        w.terminate();
        resolve(v);
      };
      const timer = setTimeout(() => done(null), REACH_MS);
      w.onmessage = (e: MessageEvent) => done(e.data === true ? true : e.data === false ? false : null);
      w.onerror = () => done(null);
      w.postMessage(url);
    });
  };
}
