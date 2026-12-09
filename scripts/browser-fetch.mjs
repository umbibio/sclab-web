// fetch as a cross-origin isolated page sees it (Chromium, COOP same-origin + COEP require-corp), for node tests against
// scripts/fake-jupyter.mjs: CORS (a preflight for a non-simple request; Access-Control-Allow-Origin must match the page,
// else a TypeError with nothing to read) and COEP (an opaque no-cors answer without Cross-Origin-Resource-Policy is
// blocked: a TypeError too). A refused connection is the same TypeError. Same-origin requests go through as they are.
//
//   const f = browserFetch({ origin: 'http://localhost:5173' })      // isolated (default)
//   const g = browserFetch({ origin, isolated: false })               // no COEP: no-cors answers come back opaque
//   reachFrom()   // the probe worker of src/lib/backend/kernel/diagnose.ts (COEP credentialless): true | false
//
// `f.log` lists what the page could read: [method, path, 'ok' | 'cors' | 'coep' | 'network'].
const failed = () => new TypeError('Failed to fetch');
const SAFE_HEADERS = new Set(['accept', 'accept-language', 'content-language']);
const SAFE_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']);

function headerList(h) {
  if (!h) return [];
  if (typeof h.entries === 'function') return [...h.entries()];
  return Object.entries(h);
}

export function browserFetch({ origin, isolated = true } = {}) {
  const log = [];
  const f = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method ?? 'GET').toUpperCase();
    const at = `${url.pathname}`;
    if (url.origin === origin) return fetch(input, init);
    const headers = headerList(init.headers).map(([k, v]) => [k.toLowerCase(), String(v)]);
    const send = async (m, h, body) => {
      try {
        return await fetch(url, { method: m, headers: Object.fromEntries(h), body, signal: init.signal, cache: 'no-store' });
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        log.push([method, at, 'network']);
        throw failed();
      }
    };
    if (init.mode === 'no-cors') {
      const res = await send(method, [['origin', origin]], undefined);
      await res.arrayBuffer().catch(() => {});
      if (isolated && !res.headers.get('cross-origin-resource-policy')) {
        log.push([method, at, 'coep']);
        throw failed();
      }
      log.push([method, at, 'ok']);
      return { type: 'opaque', status: 0, ok: false, headers: new Headers(), text: async () => '', json: async () => null, arrayBuffer: async () => new ArrayBuffer(0), body: null };
    }
    const unsafe = headers.filter(([k, v]) => !(SAFE_HEADERS.has(k) || (k === 'content-type' && SAFE_TYPES.has(v.split(';')[0].trim()))));
    const allowed = (res) => {
      const a = res.headers.get('access-control-allow-origin');
      return a === origin || a === '*';
    };
    if (unsafe.length || !['GET', 'HEAD', 'POST'].includes(method)) {
      const pre = await send('OPTIONS', [
        ['origin', origin],
        ['access-control-request-method', method],
        ...(unsafe.length ? [['access-control-request-headers', unsafe.map(([k]) => k).sort().join(',')]] : []),
      ]);
      await pre.arrayBuffer().catch(() => {});
      const allowH = (pre.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(',').map((s) => s.trim());
      const allowM = (pre.headers.get('access-control-allow-methods') ?? '').toUpperCase().split(',').map((s) => s.trim());
      const okH = unsafe.every(([k]) => allowH.includes(k) || (k !== 'authorization' && allowH.includes('*')));
      const okM = ['GET', 'HEAD', 'POST'].includes(method) || allowM.includes(method) || allowM.includes('*');
      if (!pre.ok || !allowed(pre) || !okH || !okM) {
        log.push([method, at, 'cors']);
        throw failed();
      }
    }
    const res = await send(method, [...headers, ['origin', origin]], init.body);
    if (!allowed(res)) {
      await res.arrayBuffer().catch(() => {});
      log.push([method, at, 'cors']);
      throw failed();
    }
    log.push([method, at, 'ok']);
    return res;
  };
  f.log = log;
  return f;
}

/** The reach probe as the credentialless worker runs it: anything that answers counts (no CORS, no CORP needed). */
export const reachFrom = () => async (url) => {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    await r.arrayBuffer().catch(() => {});
    return true;
  } catch {
    return false;
  }
};
