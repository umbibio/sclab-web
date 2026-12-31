// URL arguments ?open= and ?server= (src/lib/urlArgs.ts; docs/contracts/url-args.md) in node, no app state. Placeholder hosts
// only (example.org, documentation addresses). Checks: what is local (127.0.0.0/8, localhost, ::1); the deploy's list
// (comma or space separated, junk entries dropped); host matching (exact, case, ports and default ports, "*." for
// subdomains only, IPv6 bare and in brackets, an entry written as an address); ?server's kinds (local and listed:
// filled; another https host: asked; remote http: refused; junk: ignored), its base URL (lab/tree dropped, query and a
// token dropped, no scheme: http for this machine, https else); ?open's refusals (not https), its kinds (a file, a
// Zarr store from its .zarr path, maybe a Zarr store for any other https address, with a file name for when it is
// none), its address, name and host; the link's roles, title, basis and color (each open gathers the roles and title
// after it; only the first open opens; dropped parameters named; a link over 8,000 characters refused); the precedence (?demo over ?open, ?server kept, a
// top-level token dropped with ?server, the rest of
// the query kept).
//
//   node scripts/test-url-args.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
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
const { readLinkArgs, parseRoles, parseTitle, parseName, fileNameOf, LINK_MAX, TITLE_MAX, NAME_MAX, ROLES_MAX } = A;
/** readAddressArgs without its link (checked on its own below) */
const ra = (search) => {
  const { open, server, rest } = readAddressArgs(search);
  return { open, server, rest };
};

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
  eq(parseOpenArg(v), { kind: 'ok', url, name, host: 'data.example.org', format: 'maybe-zarr', fileUrl: new URL(v).href, fileName: fileNameOf(new URL(v)) }, `maybe a Zarr store (checked after Open): ${v}`);
// an API's download link (Zenodo's): maybe a Zarr store, else a file named by its last meaningful segment
eq(
  parseOpenArg('https://zenodo.example.org/api/records/123/files/pbmc%203k.h5ad/content?download=1'),
  { kind: 'ok', url: 'https://zenodo.example.org/api/records/123/files/pbmc%203k.h5ad/content', name: 'pbmc 3k.h5ad', host: 'zenodo.example.org', format: 'maybe-zarr', fileUrl: 'https://zenodo.example.org/api/records/123/files/pbmc%203k.h5ad/content?download=1', fileName: 'pbmc 3k.h5ad' },
  'Zenodo: named by the file segment, the file address keeps its query',
);
for (const [v, name] of [
  ['https://data.example.org/api/records/9/files/atlas/content', 'atlas.h5ad'],
  ['https://data.example.org/ndownloader/files/12345', '12345.h5ad'],
  ['https://data.example.org/datasets/lung/download', 'lung.h5ad'],
  ['https://data.example.org/x/a.H5/raw', 'a.H5'],
  ['https://data.example.org/content', 'data.example.org.h5ad'],
  ['https://data.example.org/a%2Fb/download', 'a_b.h5ad'],
])
  eq(fileNameOf(new URL(v)), name, `the file name of ${v}`);
eq(parseOpenArg('https://data.example.org/stores/atlas.zarr').fileUrl, undefined, 'a .zarr: no file fallback');
eq(parseOpenArg('https://data.example.org/a.h5ad').fileUrl, undefined, 'a file: none needed');
eq('unsupported' in T, false, 'no file type is refused from the text any more');
eq('zarrSuffix' in T, false, 'no refusal of a store at an address without .zarr (sclab reads it with format="zarr")');
eq(T.cantReach('data.example.org', '404 Not Found'), "Can't reach data.example.org · 404 Not Found", "Can't reach");
eq(T.notZarr, 'Not a Zarr store · no zarr.json or .zmetadata at this address', 'not a Zarr store (the embed\'s words)');
section('?open: refusals, files, Zarr and maybe Zarr, name and host');

// ---------------------------------------------------------------- precedence and the cleaned query
eq(ra(''), { open: null, server: null, rest: '' }, 'nothing');
eq(ra('?backend=mock'), { open: null, server: null, rest: '?backend=mock' }, 'other arguments stay');
eq(ra('?open=https%3A%2F%2Fdata.example.org%2Fa.h5ad&backend=mock'), { open: 'https://data.example.org/a.h5ad', server: null, rest: '?backend=mock' }, '?open read and removed');
eq(ra('?demo=pbmc3k&open=https%3A%2F%2Fdata.example.org%2Fa.h5ad'), { open: null, server: null, rest: '?demo=pbmc3k' }, '?demo wins over ?open: ?open dropped unread, ?demo left for its reader');
eq(ra('?server=localhost%3A8888&open=https%3A%2F%2Fdata.example.org%2Fa.h5ad'), { open: 'https://data.example.org/a.h5ad', server: 'localhost:8888', rest: '' }, '?server and ?open: both read');
eq(ra('?server=http://localhost:8888/&token=abc&x=1'), { open: null, server: 'http://localhost:8888/', rest: '?x=1' }, 'a top-level token goes with ?server, unread');
eq(ra('?token=abc'), { open: null, server: null, rest: '?token=abc' }, 'no ?server: a token argument is not ours');
eq(ra('?server=http://localhost:8888/lab?token=abc'), { open: null, server: 'http://localhost:8888/lab?token=abc', rest: '' }, 'a token inside ?server: removed from the address with it');
eq(ra('?open='), { open: '', server: null, rest: '' }, 'an empty ?open is read (and refused)');
eq(ra('?open=https%3A%2F%2Fdata.example.org%2Fatlas.zarr&backend=mock'), { open: 'https://data.example.org/atlas.zarr', server: null, rest: '?backend=mock' }, 'a Zarr ?open read and removed');
eq(ra('?open=https%3A%2F%2Fdata.example.org%2Fstores%2Fatlas%3Fsig%3Dabc'), { open: 'https://data.example.org/stores/atlas?sig=abc', server: null, rest: '' }, 'a maybe-Zarr ?open: read whole (parseOpenArg drops its query)');
eq(ra('?demo=pbmc3k&open=https%3A%2F%2Fdata.example.org%2Fatlas.zarr'), { open: null, server: null, rest: '?demo=pbmc3k' }, '?demo wins over a Zarr ?open too');
eq(ra('?demo=a&server=localhost%3A8888&open=x'), { open: null, server: 'localhost:8888', rest: '?demo=a' }, 'all three: ?demo, ?server; ?open dropped');
section('precedence and the cleaned query');

// ---------------------------------------------------------------- the link's roles, title, basis, color
const O = 'open=https%3A%2F%2Fdata.example.org%2Fa.h5ad';
const enc = encodeURIComponent;
eq(readLinkArgs(`?${O}&roles=X:lognorm,raw:counts&title=${enc('PBMC 3k · test')}&basis=X_umap&color=cell_type`), {
  opens: [{ open: 'https://data.example.org/a.h5ad', roles: [['X', 'lognorm'], ['raw', 'counts']], title: 'PBMC 3k · test' }],
  basis: 'X_umap', color: 'cell_type', then: null, refuse: null, ignored: [], notes: [],
}, 'the approved format');
eq(readAddressArgs(`?backend=mock&${O}&roles=X:lognorm&title=t&basis=b&color=c&then=merge`).rest, '?backend=mock', 'the dataset arguments go with ?open');
eq(readAddressArgs(`?demo=pbmc3k&${O}&roles=X:lognorm&title=t&basis=b`), { open: null, link: null, server: null, rest: '?demo=pbmc3k' }, '?demo: dropped with ?open, unread');
eq(readAddressArgs('?roles=X:lognorm&title=t').rest, '?roles=X%3Alognorm&title=t', 'no ?open: not ours, left alone');
// order: each open gathers the roles and title after it
eq(readLinkArgs(`?title=early&roles=X:counts&${O}&title=mine`).opens, [{ open: 'https://data.example.org/a.h5ad', roles: null, title: 'mine' }], 'roles and title before open: dropped');
eq(readLinkArgs(`?title=early&${O}`).notes, ['title before open: dropped'], 'and noted');
eq(readLinkArgs(`?${O}&title=one&title=two`).opens[0].title, 'one', 'a second title: the first kept');
const two = readLinkArgs(`?${O}&roles=X:counts&title=A&open=${enc('https://data.example.org/b.h5ad')}&title=B&then=merge`);
eq(two.opens.map((o) => [o.open, o.title, o.roles]), [['https://data.example.org/a.h5ad', 'A', [['X', 'counts']]], ['https://data.example.org/b.h5ad', 'B', null]], 'two opens: each with its own roles and title (structure for later)');
eq([two.then, two.refuse, two.ignored, two.notes], ['merge', null, [], ['2 datasets: the first opens']], 'a second open: not refused (the first opens), then=merge read');
eq(readAddressArgs(`?${O}&open=${enc('https://data.example.org/b.h5ad')}&open=${enc('https://data.example.org/c.h5ad')}`).link.opens.length, 3, 'all opens counted through readAddressArgs');
eq(readLinkArgs(`?${O}&open=${enc('https://data.example.org/b.h5ad')}&roles=X:raw`).ignored, [], "a later open's bad roles: not the opening dataset's");
// length: the whole link
eq(readLinkArgs(`?${O}`, LINK_MAX).refuse, null, `${LINK_MAX} characters: read`);
eq(readLinkArgs(`?${O}`, LINK_MAX + 1).refuse, T.tooLong, 'one more: refused');
const long = `?${O}&title=${'x'.repeat(LINK_MAX)}`;
eq(readAddressArgs(long).link.refuse, T.tooLong, 'measured from the query when nothing longer is given');
// roles
eq(parseRoles('X:lognorm,raw:counts'), [['X', 'lognorm'], ['raw', 'counts']], 'roles');
eq(parseRoles(' X : LOGNORM , layer:with:colons:scaled ,ign:ignore'), [['X', 'lognorm'], ['layer:with:colons', 'scaled'], ['ign', 'ignore']], 'spaces, case of the role, a layer name with colons (the last colon splits)');
for (const v of ['', 'X', 'X:', ':counts', 'X:raw', 'X:Raw counts', 'X:counts,raw:counts', 'X:counts,X:lognorm', 'X:counts,', 'a\u0007b:counts', `${'l'.repeat(NAME_MAX + 1)}:counts`, Array.from({ length: ROLES_MAX + 1 }, (_, i) => `l${i}:ignore`).join(',')])
  eq(parseRoles(v), null, `roles refused whole: ${JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v)}`);
eq(parseRoles(`${'l'.repeat(NAME_MAX)}:counts`)?.length, 1, `a ${NAME_MAX}-character layer name`);
eq(A.LINK_ROLES, ['counts', 'lognorm', 'scaled', 'ignore'], 'the app\'s four roles');
eq(readLinkArgs(`?${O}&roles=X:raw`).notes, ['roles not valid: dropped'], 'a bad roles value: dropped, noted');
eq(readLinkArgs(`?${O}&roles=X:raw`).ignored, ['roles'], 'and named for the note');
eq(readLinkArgs(`?roles=X:counts&${O}`).ignored, ['roles'], 'roles before any open: named too');
eq(readLinkArgs(`?title=early&${O}`).ignored, [], 'a title before open: not (the title is plain text, never invalid)');
// title: plain text, capped
eq(parseTitle('  <b>Atlas</b>\n\tof   cells  '), '<b>Atlas</b> of cells', 'plain text: white space and control characters made one space; markup kept as text (never rendered)');
eq(parseTitle('   '), null, 'empty: none');
eq(parseTitle('é'.repeat(TITLE_MAX + 50)).length, TITLE_MAX, `cut at ${TITLE_MAX} characters`);
eq([...parseTitle('🧬'.repeat(TITLE_MAX + 1))].length, TITLE_MAX, 'cut by characters, not UTF-16 units');
eq(TITLE_MAX, 120, 'the cap');
eq([parseTitle('t'.repeat(TITLE_MAX)), parseTitle('t'.repeat(TITLE_MAX + 1))], ['t'.repeat(120), `${'t'.repeat(119)}…`], '120 kept whole; more: cut, "…" the 120th');
eq(parseTitle('a\u0000b\u001b[31mc\u202ed\ud800e\r\nf'), 'a b [31mcde f', 'control characters made spaces, bidi overrides and lone surrogates dropped');
eq(readLinkArgs(`?${O}&title=${enc('x'.repeat(300))}`).opens[0].title, `${'x'.repeat(119)}…`, "?open's title: the same cap");
eq([A.titleDiffers('atlas', 'atlas.zarr'), A.titleDiffers('atlas.h5ad', 'atlas.h5ad'), A.titleDiffers('atlas', 'atlas'), A.titleDiffers('My atlas', 'atlas.zarr'), A.titleDiffers('Atlas', 'atlas')], [false, false, false, true, true], 'a name that says more than the file name');
// basis, color
eq([parseName(' X_umap '), parseName(''), parseName(null), parseName('a\nb'), parseName('c'.repeat(NAME_MAX + 1))], ['X_umap', null, null, null, null], 'basis and color: plain names, else ignored');
eq(readLinkArgs(`?${O}&color=${enc('a\nb')}`).notes, ['color not valid: dropped'], 'noted');
eq(readLinkArgs(`?color=&basis=${enc('a\tb')}&roles=X:x&${O}&roles=raw:counts`).ignored, ['roles', 'basis', 'color'], 'every dropped parameter named, in the order roles, basis, color');
eq(readLinkArgs(`?${O}&basis=X_umap&color=c`).ignored, [], 'valid: none');
eq([T.rolesSet, T.change, T.roleRefused('counts', 'X', 'not whole numbers'), T.notInDataset(['X_tsne', 'celltype'])], ['Layer roles set from the link', 'Change', "counts doesn't fit X · not whole numbers", 'Not in this dataset: X_tsne, celltype'], "the designer's words");
eq([T.tooLong, T.onlyFirst(3), T.ignored(['roles', 'color'])], ['Link too long · at most 8,000 characters', 'Only the first of 3 datasets opens for now', 'Ignored from the link: roles, color'], "the designer's words: length, several opens, dropped parameters");
eq('oneOpen' in T, false, 'a second open is no longer refused');
section('the link: roles, title, basis, color; several opens (the first opens); what was ignored; its length');

// the worker downloads an address's file as it was checked: no cookies, no referrer, past the cache; a bucket's object
// (signed) keeps its defaults
eq(A.PUBLIC_GET, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }, 'PUBLIC_GET');
{
  const w = readFileSync(join(root, 'src/lib/backend/pyodide/worker.ts'), 'utf8');
  ok(/download\(src\.url, [^\n]*, downloadOpts\(src\)\)/.test(w), "the worker's URL download: downloadOpts");
  ok(/if \(src\.linked\) return \{ init: LINK_GET, maxBytes: LINK_MAX_BYTES/.test(w), "a link's file: LINK_GET, capped");
  ok(/return own \? \{ viewer: false \} : \{ init: PUBLIC_GET/.test(w), "the deploy's own files (same origin): the default fetch; another origin: PUBLIC_GET");
  ok(/res = await fetch\(url, o\.init\);\n\s*if \(o\.maxBytes\) res = capBody\(res, o\.maxBytes, url\);/.test(w), 'download passes it to fetch, the cap on the body');
  ok(/installLinkFetch\(self, \(\) => linkBases\)/.test(w) && /if \(src\.kind === 'url' && src\.linked && !src\.viewer\)/.test(w), "a link's base registered under the worker's fetch (Python's Zarr reads too)");
}
eq(A.LINK_GET, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error' }, 'LINK_GET: no redirect either');
// a link's download that fails (a redirect refused, no CORS, an HTTP error): the check's words, the host only
{
  const url = 'https://data.example.org/files/secret-token/a.h5ad?X-Amz-Signature=abc';
  eq(A.linkDownloadError(url), { type: 'LinkUnreachable', message: "Can't reach data.example.org · Blocked or no answer · server must allow this site (CORS)" }, "a link's download refused: the check's words");
  eq(A.linkDownloadError(url, 404).message, "Can't reach data.example.org · HTTP 404", "a link's download answering 404");
  ok(!A.linkDownloadError(url).message.includes('secret') && !A.linkDownloadError(url, 403).message.includes('https://'), 'never the address');
  eq(A.linkDownloadError('not a url').message.startsWith("Can't reach the server · "), true, 'no host: "the server"');
  const w = readFileSync(join(root, 'src/lib/backend/pyodide/worker.ts'), 'utf8');
  ok(/if \(o\.link\) throw linkDownloadError\(url, undefined, e instanceof LinkRedirectError \? e\.message : undefined\)/.test(w) && /throw o\.link \? \(linkDownloadError\(url, res\.status\)/.test(w), "the worker's download: a link's errors through linkDownloadError");
  ok(/if \(src\.linked\) return \{[^}]*link: true \}/.test(w), "a link's download: link set");
  const sd = readFileSync(join(root, 'src/lib/ui/picker/SelectedData.svelte'), 'utf8');
  ok(/\{#if err\.type === 'LinkUnreachable' \|\| \(err\.type === 'HTTPError' && err\.message\.startsWith\("Can't download "\)\)\}\s*<span>\{err\.message\}<\/span>/.test(sd), 'Selected data: a link\'s error shown as its words alone (no "Can\'t open · LinkUnreachable:")');
}
eq(A.LINK_MAX_BYTES, 4 * 1024 ** 3, "a link's download: at most 4 GiB");
{
  // the worker's fetch to a link's origin: no cookies, referrer or redirect; other origins and the app's own as they were
  const seen = [];
  const APP = 'https://app.example.net';
  const bases = [A.linkBase('https://data.example.org/s/atlas.zarr/?x=1', true), A.linkBase('https://files.example.org/f/a.h5ad?sig=1', false)];
  const f = A.linkFetch((input, init) => (seen.push([String(input), init ?? null]), Promise.resolve(new Response('x'))), () => bases, APP);
  await f('https://data.example.org/s/atlas.zarr/X/c/0/0', { headers: { Range: 'bytes=0-9' } });
  await f('https://data.example.org/s/atlas.zarr');
  await f('https://files.example.org/f/a.h5ad?sig=1', { credentials: 'include', referrerPolicy: 'unsafe-url', redirect: 'follow' });
  await f('https://data.example.org/?list-type=2&prefix=s%2Fatlas.zarr%2F');
  await f('https://data.example.org/other/path.json');
  await f('https://elsewhere.example.org/s/atlas.zarr/zarr.json');
  await f('/pyodide/x.whl');
  await f(`${APP}/pyodide/y.whl`);
  const L = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' };
  eq(seen.map(([u, i]) => [u, i && { credentials: i.credentials, referrerPolicy: i.referrerPolicy, redirect: i.redirect }]), [
    ['https://data.example.org/s/atlas.zarr/X/c/0/0', L],
    ['https://data.example.org/s/atlas.zarr', L],
    ['https://files.example.org/f/a.h5ad?sig=1', L],
    ['https://data.example.org/?list-type=2&prefix=s%2Fatlas.zarr%2F', L],
    ['https://data.example.org/other/path.json', L],
    ['https://elsewhere.example.org/s/atlas.zarr/zarr.json', null],
    ['/pyodide/x.whl', null],
    [`${APP}/pyodide/y.whl`, null],
  ], "a link's origin (its keys, its file, a bucket listing at the root, any path): no cookies, referrer or redirect, the caller's asked overridden; another origin, the app's own: as asked");
  eq(seen[0][1].headers, { Range: 'bytes=0-9' }, 'a chunk read keeps its headers (the range)');
  eq(
    [A.underLink('https://h.example.org/bucket/?list-type=2&prefix=x.zarr%2F', ['https://h.example.org/bucket/x.zarr']), A.underLink('https://g.example.org/bucket/x.zarr/zarr.json', ['https://h.example.org/bucket/x.zarr'])],
    [true, false],
    "a bucket's listing at its root: the link's; another origin: not",
  );
  eq(A.underLink(`${APP}/data/x.zarr/zarr.json`, [`${APP}/data/x.zarr`], APP), false, 'a link on the app\'s own origin: untouched (Pyodide\'s own loads)');
}
section("the worker's download of an address: no cookies, no referrer; a link's: no redirect, capped; its Zarr reads too");

// redirects: followed only from the listed hosts, the final address checked, the answer under the address asked
{
  eq(A.REDIRECT_HOSTS, ['huggingface.co', 'figshare.com', 'zenodo.org', 'github.com'], 'the listed hosts');
  const listed = ['https://huggingface.co/datasets/a/b/resolve/main/x.h5ad', 'https://figshare.com/x', 'https://ndownloader.figshare.com/files/1', 'https://zenodo.org/api/records/1/files/a/content', 'https://sandbox.zenodo.org/x', 'https://github.com/a/b/releases/download/v1/x.h5ad', 'https://HuggingFace.co/x'];
  const not = ['https://huggingface.co.evil.example/x.h5ad', 'https://evilhuggingface.co/x.h5ad', 'https://huggingface.com/x', 'https://data.example.org/huggingface.co/x', 'https://data.example.org/x?u=https://zenodo.org', 'https://huggingface.co@data.example.org/x', 'http://huggingface.co/x', 'https://raw.githubusercontent.com/x', 'not a url'];
  eq(listed.filter((u) => !A.mayRedirect(u)), [], 'a listed host or a subdomain of one, https');
  eq(not.filter((u) => A.mayRedirect(u)), [], 'a lookalike, another host, http: not listed');
  eq([A.linkGet(listed[0]).redirect, A.linkGet(not[0]).redirect, A.linkGet(not[1]).redirect], ['follow', 'error', 'error'], 'linkGet: followed only for a listed host');
  eq({ ...A.linkGet(listed[0]), redirect: 'error' }, A.LINK_GET, 'otherwise LINK_GET: no cookies, referrer, never cached');

  const SIG = 'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=0123secretsignature&X-Amz-Credential=secretcredential';
  const CDN = `https://cdn-lfs.example.com/repos/blob123?${SIG}`;
  const secret = /secretsignature|secretcredential|X-Amz|cdn-lfs|blob123/;
  let canceled = 0;
  /** what a browser gives for a followed (to: the final address) or a direct answer */
  const answer = (to, o = {}) => {
    const body = new ReadableStream({ pull: (c) => (c.enqueue(new TextEncoder().encode('cells')), c.close()), cancel: () => void canceled++ }, { highWaterMark: 0 });
    const r = new Response(body, { status: o.status ?? 200, headers: { 'content-length': '5' } });
    Object.defineProperty(r, 'redirected', { value: to !== null });
    Object.defineProperty(r, 'url', { value: to ?? o.url });
    Object.defineProperty(r, 'type', { value: o.type ?? 'cors' });
    return r;
  };
  const URL1 = listed[0];
  const direct = answer(null, { url: URL1 });
  ok(A.followedResponse(direct, URL1) === direct, 'not redirected: the answer as it is');
  const sealed = A.followedResponse(answer(CDN, { status: 206 }), URL1);
  eq([sealed.url, sealed.status, sealed.headers.get('content-length'), await sealed.text()], [URL1, 206, '5', 'cells'], 'followed to an allowed CDN: the bytes, under the address asked');
  ok(!secret.test(JSON.stringify([sealed.url, [...sealed.headers]])), 'the final address is nowhere in it');

  const refusedFinal = [
    `https://127.0.0.1/a?${SIG}`, `https://169.254.169.254/latest?${SIG}`, `https://[::1]/a`, `https://192.168.1.4/a`, `https://localhost/a`, `https://10.0.0.1.nip.io/a`, `https://data.internal/a`,
    `https://user:pw@cdn-lfs.example.com/a`, `http://cdn-lfs.example.com/repos/blob123?${SIG}`, '',
  ];
  for (const to of refusedFinal) {
    canceled = 0;
    let err = null;
    let res = null;
    const r = answer(to);
    try {
      res = A.followedResponse(r, URL1);
    } catch (e) {
      err = e;
    }
    await new Promise((s) => setTimeout(s, 0));
    eq([res, err?.name, err?.message, canceled, r.bodyUsed], [null, 'LinkRedirectError', T.redirectBlocked, 1, true], `redirected to ${to || '(no address)'}: refused, the body canceled, no bytes used`);
    ok(!secret.test(`${err.message} ${err.stack}`), 'no address in the error');
  }
  // a listed host's answer not of type "cors" (built anew by an older service worker: not redirected, at the address
  // asked, whatever happened): refused unread; an unlisted host's (never followed) as it is
  for (const type of ['basic', 'default', 'opaque']) {
    canceled = 0;
    let err = null;
    try {
      A.followedResponse(answer(null, { url: URL1, type }), URL1);
    } catch (e) {
      err = e;
    }
    await new Promise((s) => setTimeout(s, 0));
    eq([err?.name, err?.message, canceled], ['LinkRedirectError', T.blocked, 1], `a listed host's answer of type "${type}": refused, the body canceled`);
  }
  const plain = answer(null, { url: not[3], type: 'basic' });
  ok(A.followedResponse(plain, not[3]) === plain, "an unlisted host's: not checked (its redirect is refused by the browser)");
  eq(sealed.type, 'cors', 'the sealed answer keeps its type');
  eq(
    A.linkDownloadError(URL1, undefined, T.redirectBlocked).message,
    "Can't reach huggingface.co · Redirects to a blocked address",
    "a link's download redirected to a blocked address",
  );
  eq([T.redirects, T.redirectBlocked], ['Redirects elsewhere · use the direct address', 'Redirects to a blocked address'], 'the words');

  // the worker's fetch (Python's Zarr reads): followed for a listed host's chunks, checked on each
  const APP = 'https://app.example.net';
  const bases = [A.linkBase('https://huggingface.co/datasets/a/b/resolve/main/atlas.zarr', true), A.linkBase('https://data.example.org/s/atlas.zarr', true)];
  const seen = [];
  let to = CDN;
  const fake = async (input, init) => {
    seen.push([String(input), init.redirect, init.credentials, init.referrerPolicy]);
    // as a browser does: 'error' on a redirecting server rejects
    if (init.redirect === 'error') throw new TypeError('Failed to fetch');
    return answer(to);
  };
  const f = A.linkFetch(fake, () => bases, APP);
  const chunk = 'https://huggingface.co/datasets/a/b/resolve/main/atlas.zarr/X/c/0/0';
  const res = await f(chunk, { headers: { Range: 'bytes=0-4' }, redirect: 'error' });
  eq([seen.at(-1), res.url, await res.text()], [[chunk, 'follow', 'omit', 'no-referrer'], chunk, 'cells'], "a listed host's chunk: followed without cookies or a referrer, its url the chunk's");
  for (const bad of ['https://169.254.169.254/latest/meta-data/', `http://cdn-lfs.example.com/x?${SIG}`]) {
    to = bad;
    canceled = 0;
    const e = await f(chunk).then(() => null, (x) => x);
    await new Promise((s) => setTimeout(s, 0));
    eq([e?.name, e?.message, canceled], ['LinkRedirectError', T.redirectBlocked, 1], `a chunk redirected to ${new URL(bad).host} (${new URL(bad).protocol}): refused, unread`);
  }
  const other = 'https://data.example.org/s/atlas.zarr/zarr.json';
  const e = await f(other, { redirect: 'follow' }).then(() => null, (x) => x);
  eq([seen.at(-1)[1], e?.message], ['error', 'Failed to fetch'], "an unlisted host's chunk: redirect refused, whatever the caller asks");

  // the probe that tells a redirect from another failure (nothing followed)
  const asked = (status, type = 'basic') => async () => ({ status, type, body: null });
  eq(
    await Promise.all([A.answersRedirect(asked(0, 'opaqueredirect')), A.answersRedirect(asked(302)), A.answersRedirect(asked(200)), A.answersRedirect(asked(404)), A.answersRedirect(async () => Promise.reject(new TypeError('x')))]),
    [true, true, false, false, false],
    'a redirect (the browser: opaque) told from an answer and from no answer',
  );
}
section('redirects: only from the listed hosts, the final address checked, never shown');

// the coi service worker (static hosts): a cross-origin answer must reach the app as it came, or nothing is checked (a
// Response built anew would read as not redirected, at the address asked: seen in Chromium)
{
  const { runInNewContext } = await import('node:vm');
  const APP = 'https://app.example.net';
  let onFetch = null;
  let next = null;
  const self = { addEventListener: (t, f) => void (t === 'fetch' && (onFetch = f)), skipWaiting() {}, clients: { claim() {} }, location: { origin: APP } };
  runInNewContext(readFileSync(join(root, 'public/coi-serviceworker.min.js'), 'utf8'), { self, fetch: async () => next, Request, Response, Headers, URL, console });
  /** what the worker hands the page for `req`, the network's answer redirected to `to` (or not) */
  const through = async (req, to) => {
    next = new Response('cells');
    Object.defineProperties(next, { redirected: { value: !!to }, url: { value: to ?? req.url }, type: { value: 'cors' } });
    let out = null;
    onFetch({ request: req, respondWith: (p) => (out = p) });
    return out;
  };
  const passed = async (req, to) => {
    const out = await through(req, to);
    return [out === next, out.headers.has('cross-origin-opener-policy')];
  };
  const link = { url: 'https://huggingface.co/x', mode: 'cors', credentials: 'omit', cache: 'no-store' };
  eq(
    [await passed(link, 'https://cdn-lfs.example.com/b?sig=1'), await passed(link, 'https://cdn.example.com/x.wasm'), await passed(link, null)],
    [[true, false], [true, false], [true, false]],
    "a link's answer, redirected (a .wasm too) or not: as it came, its url and type kept",
  );
  eq(
    [await passed({ ...link, url: `${APP}/a.wasm` }, null), await passed({ ...link, credentials: 'same-origin' }, 'https://cdn.example.com/b'), await passed({ ...link, mode: 'no-cors' }, null)],
    [[false, true], [false, true], [false, true]],
    "the app's own, a request with credentials, no-cors: rewrapped with the headers, as before",
  );
  // end to end: what the worker hands on, then the app's check
  for (const bad of ['https://10.0.0.1/x.wasm', 'https://10.0.0.1/data.h5ad']) {
    const res = await through(link, bad);
    let err = null;
    try {
      A.followedResponse(res, link.url);
    } catch (e) {
      err = e;
    }
    eq([err?.name, err?.message], ['LinkRedirectError', T.redirectBlocked], `through the service worker, redirected to ${bad}: refused`);
  }
}
section('the service worker passes a cross-origin answer as it came; a private .wasm redirect refused');

// ?open's host: the embed's check (address.ts) before any request
{
  const R = (u, b) => A.linkHostRefusal(u, b);
  eq(
    [R('https://data.example.org/a.h5ad'), R('https://data.example.org/s/atlas.zarr'), R('https://zenodo.org/api/records/1/files/a/content')],
    [null, null, null],
    'public hosts: no refusal (an .h5ad too: the embed refuses it only as not a Zarr store)',
  );
  eq(
    [R('https://127.0.0.1/a.h5ad'), R('https://localhost/a.zarr'), R('https://10.0.0.5/a.h5ad'), R('https://[::1]/a.zarr'), R('https://x.nip.io/a.h5ad'), R('https://data.internal/a.h5ad'), R('https://user:pw@data.example.org/a.h5ad')],
    [T.blockedHost('127.0.0.1'), T.blockedHost('localhost'), T.blockedHost('10.0.0.5'), T.blockedHost('[::1]'), T.blockedHost('x.nip.io'), T.blockedHost('data.internal'), T.blockedHost('data.example.org')],
    "private, local, wildcard-DNS hosts and a user name refused, in the viewer's words",
  );
  eq(R('https://data.example.org/a.h5ad', ['example.org']), T.blockedHost('data.example.org'), "the deploy's blocked hosts too");
  eq(T.blockedHost('x.nip.io'), "Can't show data from x.nip.io · this host is blocked", "the viewer's words");
}
section("?open's host checked as the embed's (no request to a refused one)");

// names in notes: at most 5, each cut to 40 characters; format characters dropped; "/" and "\\" made "_" or "-"
{
  const long = 'n'.repeat(60);
  eq(T.notInDataset(['a', 'b', 'c', 'd', 'e', 'f', 'g']), 'Not in this dataset: a, b, c, d, e and 2 more', 'at most 5 names, then "and N more"');
  eq(T.notInDataset([long]), `Not in this dataset: ${'n'.repeat(39)}…`, 'a name cut to 40 characters');
  eq(parseTitle('\u202eevil\u200b \ufeffname\u2066x\u2069'), 'evil namex', 'bidi overrides and isolates, zero-width, BOM dropped');
  const a = parseOpenArg('https://data.example.org/files/a%2Fb%5Cc.h5ad');
  eq(a.name, 'a_b_c.h5ad', '"/" and "\\" in an address-derived name made "_"');
  const z = parseOpenArg('https://zenodo.org/api/records/7/files/abc/content');
  eq([z.name, z.fileName], ['abc.h5ad', 'abc.h5ad'], 'an address without a file type: the dialog names it with .h5ad');
  // wherever the serving word sits (after the name, before it): named as a file; no serving word (a store's path):
  // its last segment
  for (const [v, want] of [
    ['https://data.example.org/download/abc', 'abc.h5ad'],
    ['https://data.example.org/abc/download', 'abc.h5ad'],
    ['https://data.example.org/files/abc/', 'abc.h5ad'],
    ['https://data.example.org/api/v1/records/7', '7.h5ad'],
    ['https://data.example.org/abc', 'abc'],
    ['https://data.example.org/stores/atlas', 'atlas'],
    ['https://data.example.org/download/abc.h5', 'abc.h5'],
    ['https://data.example.org/download/a.csv', 'a.csv'],
    ['https://data.example.org/download/v1.', 'v1..h5ad'],
  ])
    eq(parseOpenArg(v).name, want, `the dialog's name of ${v}: ${want}`);
}
section('names in notes capped; format characters dropped; separators replaced');

console.log(`url args: ${n} checks passed`);
