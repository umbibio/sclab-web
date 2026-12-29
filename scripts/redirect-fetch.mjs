// A data host that answers with redirects, as a browser shows it, for node tests (no network): addresses under `from`
// are read from `inner` at `at` (the fixtures' address). `key` under `from` redirects when `when(key)`, to
// `to()/key?SIG`: with `redirect: 'follow'` the answer of type "cors", redirected, at that signed address; with 'error'
// the TypeError a page gets; with 'manual' an opaque redirect. Other keys are answered as they are (type "cors").
//
//   const f = redirectFetch({ inner, from, at, to: () => 'https://cdn.example.net/blobs', when });
//   f.calls: [{ url, redirect, method }] · f.bodies: per redirected answer, { read, canceled }
export const SIG = 'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=cdnsecret0123';

/** What must appear in nothing the app shows or records. */
export const FINAL = /cdnsecret|X-Amz|cdn\.example\.net/;

export function redirectFetch({ inner, from, at = from, to = () => 'https://cdn.example.net/blobs', when = () => true, type = 'cors' }) {
  const calls = [];
  const bodies = [];
  const f = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(from)) return inner(input, init);
    calls.push({ url, redirect: init.redirect, method: init.method ?? 'GET' });
    const key = url.slice(from.length);
    const redirects = when(key);
    if (redirects && init.redirect === 'error') throw new TypeError('Failed to fetch');
    if (redirects && init.redirect === 'manual') return Object.defineProperties(new Response(null), { type: { value: 'opaqueredirect' }, status: { value: 0 }, ok: { value: false } });
    const res = await inner(`${at}${key}`, { ...init, redirect: 'follow' });
    const final = `${to(key)}/${key.split('?')[0]}?${SIG}`;
    // read through a reader taken now (node cancels a fetched answer's unread, unlocked stream once that answer is
    // collected); a redirected one records whether a byte of it was taken, or it was canceled
    const seen = { read: 0, canceled: false };
    if (redirects) bodies.push(seen);
    const reader = res.body?.getReader();
    const body = reader
      ? new ReadableStream(
          {
            async pull(ctl) {
              const { done, value } = await reader.read();
              if (done) return ctl.close();
              seen.read += value.byteLength;
              ctl.enqueue(value);
            },
            cancel() {
              seen.canceled = true;
              return reader.cancel();
            },
          },
          { highWaterMark: 0 },
        )
      : null;
    const out = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    Object.defineProperties(out, { redirected: { value: redirects }, url: { value: redirects ? final : url }, type: { value: type } });
    return out;
  };
  f.calls = calls;
  f.bodies = bodies;
  return f;
}
