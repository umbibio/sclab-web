// What a user pastes from the local server's start-up output: the address Jupyter prints with its token
// ("http://127.0.0.1:8888/lab?token=…"), anywhere in one or more lines. Pure: the token is returned to the caller,
// which hands it to the connection and keeps it nowhere else.

export type PasteResult =
  | { ok: true; baseUrl: string; host: string; token: string }
  | { ok: false; error: 'empty' | 'noaddress' | 'notoken' };

const URLS = /https?:\/\/[^\s"'<>`]+/g;
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/i;

/** The server's base URL (the printed page, `lab` or `tree`, dropped), its host and the token. Several addresses: the
 *  first on this machine (127.0.0.1, localhost) with a token, else the first with one. A masked token ("…", "...") is
 *  none. */
export function parseServerLine(text: string): PasteResult {
  if (!text.trim()) return { ok: false, error: 'empty' };
  const found: { u: URL; token: string }[] = [];
  let any = false;
  for (const raw of text.match(URLS) ?? []) {
    let u: URL;
    try {
      u = new URL(raw.replace(/[.,;:)\]]+$/, ''));
    } catch {
      continue;
    }
    any = true;
    const token = u.searchParams.get('token') ?? '';
    if (token && !/^[.…]+$/.test(token)) found.push({ u, token });
  }
  if (!found.length) return { ok: false, error: any ? 'notoken' : 'noaddress' };
  const { u, token } = found.find((f) => LOOPBACK.test(f.u.hostname)) ?? found[0];
  const path = u.pathname.replace(/(?:^|\/)(?:lab|tree)\/?$/, '/').replace(/\/?$/, '/');
  return { ok: true, baseUrl: `${u.origin}${path}`, host: u.host, token };
}
