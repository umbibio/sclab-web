// URL arguments ?open= and ?server= (src/lib/urlArgs.ts; docs/contracts/url-args.md) in node, no app state. Placeholder hosts
// only (example.org, documentation addresses). Checks: what is local (127.0.0.0/8, localhost, ::1); the deploy's list
// (comma or space separated, junk entries dropped); host matching (exact, case, ports and default ports, "*." for
// subdomains only, IPv6 bare and in brackets, an entry written as an address); ?server's kinds (local and listed:
// filled; another https host: asked; remote http: refused; junk: ignored), its base URL (lab/tree dropped, query and a
// token dropped, no scheme: http for this machine, https else); ?open's refusals (not https), its kinds (a file, a
// Zarr store from its .zarr path, maybe a Zarr store for any other https address), its address, name and host; the precedence (?demo over ?open, ?server kept, a top-level token dropped with ?server, the rest of
// the query kept).
//
//   node scripts/test-url-args.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'url-args-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/url-args.entry.ts'), formats: ['es'], fileName: 'args' } },
});
const A = await import(pathToFileURL(join(out, 'args.js')).href);
const { URL_ARGS_TEXT: T, isLocalHost, serverHostList, hostListed, parseServerArg, parseOpenArg, readAddressArgs } = A;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const no = (c, what) => eq(!!c, false, what);
const section = (s) => console.log(`ok ${s}`);

// ---------------------------------------------------------------- local
for (const h of ['127.0.0.1', '127.1.2.3', 'localhost', 'LOCALHOST', '::1', '[::1]']) ok(isLocalHost(h), `${h} is local`);
for (const h of ['128.0.0.1', 'localhost.example.org', 'mylocalhost', '::2', '0.0.0.0', '127.0.0', 'example.org', '']) no(isLocalHost(h), `${h} is not local`);
section('local hosts');

// ---------------------------------------------------------------- the deploy's list
eq(serverHostList(undefined), [], 'no variable: empty');
eq(serverHostList(''), [], 'empty');
eq(serverHostList('kernel.example.org, *.example.net  hub.example.com:8443'), ['kernel.example.org', '*.example.net', 'hub.example.com:8443'], 'comma or space separated');
eq(serverHostList('a b*c, :80, x:y, ok.example.org'), ['a', 'ok.example.org'], 'junk entries dropped');
section('the list');

// ---------------------------------------------------------------- matching
const L = ['kernel.example.org', 'hub.example.com:8443', '*.lab.example.net', '[2001:db8::1]', '2001:db8::2', '[2001:db8::3]:9000', 'https://addr.example.org/'];
const listed = (u) => hostListed(new URL(u), L);
ok(listed('https://kernel.example.org/'), 'exact host');
ok(listed('https://KERNEL.Example.org/'), 'case ignored');
ok(listed('https://kernel.example.org:8888/'), 'no port in the entry: any port');
no(listed('https://sub.kernel.example.org/'), 'a subdomain of an exact entry: no');
no(listed('https://kernel.example.org.evil.example/'), 'a longer name ending elsewhere: no');
no(listed('https://evilkernel.example.org/'), 'a name with the entry as its tail but no dot: no');
ok(listed('https://hub.example.com:8443/'), 'the entry\'s port');
no(listed('https://hub.example.com/'), 'the default port (443) is not 8443');
no(listed('https://hub.example.com:8444/'), 'another port: no');
ok(hostListed(new URL('https://p.example.org/'), ['p.example.org:443']), 'an entry with 443 matches the https default');
no(hostListed(new URL('http://p.example.org/'), ['p.example.org:443']), 'http defaults to 80');
ok(listed('https://a.lab.example.net/'), '"*." matches a subdomain');
ok(listed('https://b.a.lab.example.net:8000/'), '"*." matches deeper subdomains, any port');
no(listed('https://lab.example.net/'), '"*." does not match the name itself');
no(listed('https://xlab.example.net/'), '"*." needs the dot');
ok(listed('https://[2001:db8::1]:8888/'), 'IPv6 in brackets');
ok(listed('https://[2001:db8::2]/'), 'IPv6 bare');
ok(listed('https://[2001:db8::3]:9000/'), 'IPv6 with its port');
no(listed('https://[2001:db8::3]/'), 'IPv6 without that port');
no(listed('https://[2001:db8::4]/'), 'another IPv6 address');
ok(listed('https://addr.example.org:1234/x/'), 'an entry written as an address: its host');
no(hostListed(new URL('https://kernel.example.org/'), []), 'an empty list lists nothing');
section('matching: ports, subdomains, IPv6');

// ---------------------------------------------------------------- ?server=
const S = (v, list = L) => parseServerArg(v, list);
eq(S('http://localhost:8888/lab?token=abc'), { kind: 'listed', address: 'http://localhost:8888/', host: 'localhost:8888' }, 'local, the printed line: lab and the token dropped');
eq(S('http://127.0.0.1:8888/tree'), { kind: 'listed', address: 'http://127.0.0.1:8888/', host: '127.0.0.1:8888' }, 'local, tree dropped');
eq(S('http://[::1]:8888/'), { kind: 'listed', address: 'http://[::1]:8888/', host: '[::1]:8888' }, 'IPv6 local');
eq(S('localhost:8888'), { kind: 'listed', address: 'http://localhost:8888/', host: 'localhost:8888' }, 'no scheme, this machine: http');
eq(S('https://localhost:8888/'), { kind: 'listed', address: 'https://localhost:8888/', host: 'localhost:8888' }, 'https to this machine: fine');
eq(S('https://kernel.example.org/user/x/?token=secret#frag'), { kind: 'listed', address: 'https://kernel.example.org/user/x/', host: 'kernel.example.org' }, 'listed: base path kept, token and fragment dropped');
eq(S('kernel.example.org:8443'), { kind: 'listed', address: 'https://kernel.example.org:8443/', host: 'kernel.example.org:8443' }, 'no scheme, remote: https');
eq(S('https://dev.example.org/'), { kind: 'other', address: 'https://dev.example.org/', host: 'dev.example.org' }, 'not listed: asked');
eq(S('https://hub.example.com/'), { kind: 'other', address: 'https://hub.example.com/', host: 'hub.example.com' }, 'listed host on another port: asked');
eq(S('https://kernel.example.org/', []), { kind: 'other', address: 'https://kernel.example.org/', host: 'kernel.example.org' }, 'empty list: every remote host asked');
eq(S('http://kernel.example.org/'), { kind: 'http', address: 'http://kernel.example.org/', host: 'kernel.example.org' }, 'remote http: refused, even when listed');
eq(S('http://dev.example.org:8888/'), { kind: 'http', address: 'http://dev.example.org:8888/', host: 'dev.example.org:8888' }, 'remote http: refused');
for (const junk of ['', '   ', 'javascript:alert(1)', 'ftp://example.org/', 'file:///etc/passwd', 'https://', 'http://user:pw@localhost:8888/', 'not a host at all', 'data:text/html,x'])
  eq(S(junk), { kind: 'bad' }, `junk ignored: ${JSON.stringify(junk)}`);
for (const v of ['http://localhost:8888/?token=abc', 'https://kernel.example.org/lab?a=1&token=abc', 'https://dev.example.org/?token=abc'])
  no(JSON.stringify(S(v)).includes('abc'), `no token kept from ${v}`);
section('?server: kinds, base URL, the token dropped, junk');

// ---------------------------------------------------------------- ?open=
eq(parseOpenArg('https://data.example.org/atlas/atlas.h5ad'), { kind: 'ok', url: 'https://data.example.org/atlas/atlas.h5ad', name: 'atlas.h5ad', host: 'data.example.org', format: 'file' }, 'an https .h5ad');
eq(parseOpenArg('https://data.example.org:8443/x/pbmc%201k.H5?dl=1'), { kind: 'ok', url: 'https://data.example.org:8443/x/pbmc%201k.H5?dl=1', name: 'pbmc 1k.H5', host: 'data.example.org:8443', format: 'file' }, 'a 10x .h5: the port in the host, the name decoded, the query kept');
eq(parseOpenArg('https://sub.data.example.org/a.h5ad'), { kind: 'ok', url: 'https://sub.data.example.org/a.h5ad', name: 'a.h5ad', host: 'sub.data.example.org', format: 'file' }, 'the full host with subdomains');
for (const v of ['http://data.example.org/a.h5ad', 'ftp://data.example.org/a.h5ad', 'data.example.org/a.h5ad', '', 'javascript:alert(1)', 'not a url', 'http://data.example.org/a.zarr', 'http://data.example.org/store/'])
  eq(parseOpenArg(v), { kind: 'refuse', text: 'Only https addresses can be opened' }, `refused, not https: ${JSON.stringify(v)}`);
// Zarr: from the address alone when the path ends in .zarr (a trailing slash too)
eq(parseOpenArg('https://data.example.org/atlas/atlas.zarr'), { kind: 'ok', url: 'https://data.example.org/atlas/atlas.zarr', name: 'atlas.zarr', host: 'data.example.org', format: 'zarr' }, 'an https .zarr');
eq(parseOpenArg('https://data.example.org/atlas.zarr/'), { kind: 'ok', url: 'https://data.example.org/atlas.zarr/', name: 'atlas.zarr', host: 'data.example.org', format: 'zarr' }, 'a .zarr/ : the store, its name without the slash');
eq(parseOpenArg('https://Data.Example.org:8443/x/My%20Atlas.ZARR?sig=abc#frag'), { kind: 'ok', url: 'https://data.example.org:8443/x/My%20Atlas.ZARR', name: 'My Atlas.ZARR', host: 'data.example.org:8443', format: 'zarr' }, 'a .zarr: case ignored, the name decoded, the query and fragment dropped (every key is read under the path)');
// any other https address: maybe a Zarr store, not refused from the text
for (const [v, url, name] of [
  ['https://data.example.org/stores/atlas', 'https://data.example.org/stores/atlas', 'atlas'],
  ['https://data.example.org/folder/', 'https://data.example.org/folder/', 'folder'],
  ['https://data.example.org/a.h5ad.gz', 'https://data.example.org/a.h5ad.gz', 'a.h5ad.gz'],
  ['https://data.example.org/a.csv?x=1', 'https://data.example.org/a.csv', 'a.csv'],
  ['https://data.example.org/a.zarr.v3', 'https://data.example.org/a.zarr.v3', 'a.zarr.v3'],
  ['https://data.example.org/', 'https://data.example.org/', 'data.example.org'],
])
  eq(parseOpenArg(v), { kind: 'ok', url, name, host: 'data.example.org', format: 'maybe-zarr' }, `maybe a Zarr store (checked after Open): ${v}`);
eq('unsupported' in T, false, 'no file type is refused from the text any more');
eq('zarrSuffix' in T, false, 'no refusal of a store at an address without .zarr (sclab reads it with format="zarr")');
eq(T.cantReach('data.example.org', '404 Not Found'), "Can't reach data.example.org · 404 Not Found", "Can't reach");
eq(T.notZarr, 'Not a Zarr store · no zarr.json or .zmetadata at this address', 'not a Zarr store (the embed\'s words)');
section('?open: refusals, files, Zarr and maybe Zarr, name and host');

// ---------------------------------------------------------------- precedence and the cleaned query
eq(readAddressArgs(''), { open: null, server: null, rest: '' }, 'nothing');
eq(readAddressArgs('?backend=mock'), { open: null, server: null, rest: '?backend=mock' }, 'other arguments stay');
eq(readAddressArgs('?open=https%3A%2F%2Fdata.example.org%2Fa.h5ad&backend=mock'), { open: 'https://data.example.org/a.h5ad', server: null, rest: '?backend=mock' }, '?open read and removed');
eq(readAddressArgs('?demo=pbmc3k&open=https%3A%2F%2Fdata.example.org%2Fa.h5ad'), { open: null, server: null, rest: '?demo=pbmc3k' }, '?demo wins over ?open: ?open dropped unread, ?demo left for its reader');
eq(readAddressArgs('?server=localhost%3A8888&open=https%3A%2F%2Fdata.example.org%2Fa.h5ad'), { open: 'https://data.example.org/a.h5ad', server: 'localhost:8888', rest: '' }, '?server and ?open: both read');
eq(readAddressArgs('?server=http://localhost:8888/&token=abc&x=1'), { open: null, server: 'http://localhost:8888/', rest: '?x=1' }, 'a top-level token goes with ?server, unread');
eq(readAddressArgs('?token=abc'), { open: null, server: null, rest: '?token=abc' }, 'no ?server: a token argument is not ours');
eq(readAddressArgs('?server=http://localhost:8888/lab?token=abc'), { open: null, server: 'http://localhost:8888/lab?token=abc', rest: '' }, 'a token inside ?server: removed from the address with it');
eq(readAddressArgs('?open='), { open: '', server: null, rest: '' }, 'an empty ?open is read (and refused)');
eq(readAddressArgs('?open=https%3A%2F%2Fdata.example.org%2Fatlas.zarr&backend=mock'), { open: 'https://data.example.org/atlas.zarr', server: null, rest: '?backend=mock' }, 'a Zarr ?open read and removed');
eq(readAddressArgs('?open=https%3A%2F%2Fdata.example.org%2Fstores%2Fatlas%3Fsig%3Dabc'), { open: 'https://data.example.org/stores/atlas?sig=abc', server: null, rest: '' }, 'a maybe-Zarr ?open: read whole (parseOpenArg drops its query)');
eq(readAddressArgs('?demo=pbmc3k&open=https%3A%2F%2Fdata.example.org%2Fatlas.zarr'), { open: null, server: null, rest: '?demo=pbmc3k' }, '?demo wins over a Zarr ?open too');
eq(readAddressArgs('?demo=a&server=localhost%3A8888&open=x'), { open: null, server: 'localhost:8888', rest: '?demo=a' }, 'all three: ?demo, ?server; ?open dropped');
section('precedence and the cleaned query');

console.log(`url args: ${n} checks passed`);
