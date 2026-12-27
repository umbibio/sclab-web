// fetch as a page on another origin sees a data host (CORS, no credentials), for node tests against
// scripts/zarr-fixture-server.mjs. Addresses under `https://<host>/` are sent to the local server instead, so the
// reader's address guard (https, public host) runs on the addresses as a page would give them.
//
//   const f = corsFetch({ server: srv.url, host: 'data.example.org' });
//   f.calls: [{ url, init }] as the reader passed them; f.log: [method, path, 'ok' | 'cors' | 'preflight']
//
// CORS as browsers apply it: a GET or HEAD whose only header is a simple Range (`bytes=a-b`, `bytes=a-`) goes straight
// out; any other Range (a suffix, `bytes=-n`) needs a preflight that allows the Range header. An answer without
// Access-Control-Allow-Origin is unreadable. Either failure is the TypeError a page gets.
const failed = () => new TypeError('Failed to fetch');
const SIMPLE_RANGE = /^bytes=\d+-\d*$/;

export function corsFetch({ server, host = 'data.example.org', origin = 'https://embed.example.net' }) {
  const calls = [];
  const log = [];
  const f = async (input, init = {}) => {
    calls.push({ url: String(input), init });
    const u = new URL(String(input));
    if (u.protocol !== 'https:' || u.host !== host) throw failed();
    const target = server + u.pathname + u.search;
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]);
    const unsafe = headers.filter(([k, v]) => !(k === 'range' && SIMPLE_RANGE.test(v)));
    if (method !== 'GET' && method !== 'HEAD') throw failed();
    if (unsafe.length) {
      let pre;
      try {
        pre = await fetch(target, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': unsafe.map(([k]) => k).join(',') } });
      } catch {
        throw failed();
      }
      const allowed = (pre.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(',').map((s) => s.trim());
      if (!pre.ok || !pre.headers.get('access-control-allow-origin') || unsafe.some(([k]) => !allowed.includes(k))) {
        log.push([method, u.pathname, 'preflight']);
        throw failed();
      }
    }
    let res;
    try {
      res = await fetch(target, { method, headers: Object.fromEntries([...headers, ['origin', origin]]), redirect: init.redirect, signal: init.signal });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      throw failed();
    }
    const acao = res.headers.get('access-control-allow-origin');
    if (acao !== '*' && acao !== origin) {
      await res.body?.cancel().catch(() => {});
      log.push([method, u.pathname, 'cors']);
      throw failed();
    }
    log.push([method, u.pathname, 'ok']);
    return res;
  };
  f.calls = calls;
  f.log = log;
  return f;
}
