// Where the time goes when a dataset opens, in node Pyodide (as the worker boots and calls the rpc): Pyodide load, boot
// (import sclab, sclab_web; packages.offer; env.info), then dataset.open split into import time (modules the call
// imported, with the 10 costliest by cumulative import time), read time (peek, layer roles, read_adata) and Session
// construction (plugins, Session, steps), then the first panel_state calls (steps.list, the first steps' panels).
// Imports are timed by wrapping importlib._bootstrap._find_and_load (what `python -X importtime` hooks), so nested
// imports count in their parent's cumulative time; the open's import time is the sum of its outermost imports.
// Two runs, each in a fresh Pyodide: (a) the open right after boot, (b) the open after the worker's warm-up
// (src/lib/backend/pyodide/warmup.ts with sclab_web.warm, as the worker runs it) has finished, and the warm-up's time.
//   node scripts/time-open.mjs <sclab-web root> <synthetic.h5ad>      (npm run time:open -- <root> <file>)
// Defaults: the current folder and /tmp/claude-1001/synthetic_3k.h5ad. Synthetic data only.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(process.argv[2] ?? '.');
const data = process.argv[3] ?? '/tmp/claude-1001/synthetic_3k.h5ad';
const { PyQueue, warmUp } = await import(pathToFileURL(join(root, 'src/lib/backend/pyodide/warmup.ts')).href);
const PANELS = 4; // the first panel_state calls timed one by one
const now = () => performance.now();
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const lock = JSON.parse(readFileSync(base + 'sclab-lock.json', 'utf8'));
const s = (ms) => (ms / 1000).toFixed(2);

async function run(warm) {
  const rows = [];
  const row = (what, ms, note = '') => rows.push([what, s(ms), note]);

  let t = now();
  const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
  const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
  row('Pyodide load', now() - t, 'runtime, no packages');
  t = now();
  await py.loadPackage(manifest.packages, { messageCallback: () => {} });
  row('Packages load', now() - t, `${manifest.packages.length} packages`);

  // the import timer, before anything of sclab is imported
  py.runPython(`
import sys, time, json
import importlib._bootstrap as _bs
_T = {"stack": [], "ev": [], "phase": {}}
_orig = _bs._find_and_load
def _wrapped(name, import_):
    t0 = time.perf_counter()
    st = _T["stack"]
    st.append(0.0)
    try:
        return _orig(name, import_)
    finally:
        t1 = time.perf_counter()
        dt = t1 - t0
        child = st.pop()
        if st:
            st[-1] += dt
        _T["ev"].append((name, t0, t1, dt, dt - child, len(st)))
_bs._find_and_load = _wrapped

def _take():
    """The imports since the last take: [outermost seconds, count, top 10 by cumulative], and the phase marks."""
    ev, _T["ev"] = _T["ev"], []
    top = sorted(ev, key=lambda e: -e[3])[:10]
    return json.dumps({
        "outer": sum(e[3] for e in ev if e[5] == 0), "count": len(ev),
        "top": [[e[0], e[3], e[4]] for e in top],
        "ev": [[e[0], e[1], e[2], e[5]] for e in ev], "phase": _T["phase"],
    })
`);
  const take = () => JSON.parse(py.runPython('_take()'));

  const dir = '/home/pyodide/sclab_web';
  py.FS.mkdirTree(dir);
  for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py')))
    py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));

  const call = async (method, params = {}) => {
    const res = JSON.parse(await rpcReply(py, method, params));
    if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
    return res.result;
  };

  // boot: import sclab, sclab_web; packages.offer; env.info
  t = now();
  await py.runPythonAsync('import sclab, sclab_web');
  const tImport = now() - t;
  const bootImports = take();
  t = now();
  const versions = Object.fromEntries(Object.entries(lock.packages).map(([k, p]) => [k, { version: p.version, depends: p.depends ?? [] }]));
  await call('packages.offer', { optional: manifest.optional ?? {}, core: manifest.packages, lock: versions });
  const tOffer = now() - t;
  t = now();
  const info = await call('env.info', {});
  const tInfo = now() - t;
  const infoImports = take();
  row('Boot · import sclab, sclab_web', tImport, `${bootImports.count} modules, imports ${s(bootImports.outer * 1000)} s`);
  row('Boot · packages.offer', tOffer);
  row('Boot · env.info', tInfo, `sclab ${info.sclab ?? info.versions?.sclab ?? ''} · ${infoImports.count} modules`.trim());

  // patch the open's phases (Python-side clocks, same as the import timer)
  py.runPython(`
from sclab_web import rpc
_P = _T["phase"]
_ns = rpc._new_session
def _new_session(*a, **k):
    _P["session0"] = time.perf_counter()
    try:
        return _ns(*a, **k)
    finally:
        _P["session1"] = time.perf_counter()
rpc._new_session = _new_session
_open = rpc.HANDLERS["dataset.open"]
def _dataset_open(**k):
    _P["open0"] = time.perf_counter()
    try:
        return _open(**k)
    finally:
        _P["open1"] = time.perf_counter()
rpc.HANDLERS["dataset.open"] = _dataset_open
`);

  let warmed = null;
  if (warm) {
    // the worker's warm-up after boot: sclab_web.warm.MODULES, a step per queue task, to the end
    const mod = py.pyimport('sclab_web.warm');
    const names = mod.MODULES.toJs();
    mod.destroy();
    const steps = [];
    t = now();
    const r = await warmUp(names, (name) => {
      const m = py.pyimport('sclab_web.warm');
      try {
        steps.push([name, 1000 * m.step(name)]);
      } finally {
        m.destroy();
      }
    }, new PyQueue());
    const wi = take();
    row('Warm-up (after boot, idle)', now() - t, `${r.steps} steps, imports ${s(r.importMs)} s · ${wi.count} modules`);
    warmed = steps.sort((a, b) => b[1] - a[1]);
  }

  py.FS.mkdirTree('/data');
  const path = `/data/${basename(data)}`;
  t = now();
  py.FS.writeFile(path, readFileSync(data));
  const size = statSync(data).size;
  row('Stage file', now() - t, `${(size / 1e6).toFixed(1)} MB into MEMFS`);

  t = now();
  const summary = await call('dataset.open', { path, name: basename(data) });
  const tOpen = now() - t;
  const o = take();
  const P = o.phase;
  // imports (outermost) inside [a, b]
  const within = (a, b) => o.ev.filter((e) => e[3] === 0 && e[1] >= a && e[2] <= b).reduce((x, e) => x + (e[2] - e[1]), 0);
  const nIn = (a, b) => o.ev.filter((e) => e[1] >= a && e[2] <= b).length;
  const readSpan = P.session0 - P.open0;
  const sessSpan = P.session1 - P.session0;
  const afterSpan = P.open1 - P.session1;
  const impRead = within(P.open0, P.session0), impSess = within(P.session0, P.session1), impAfter = within(P.session1, P.open1);
  const imp = impRead + impSess + impAfter;
  row(`Open · dataset.open (${summary.n_obs} x ${summary.n_vars})`, tOpen, `Python ${s(1000 * (P.open1 - P.open0))} s, reply and call ${s(tOpen - 1000 * (P.open1 - P.open0))} s`);
  row('  imports', imp * 1000, `${o.count} modules · read ${s(impRead * 1000)} · session ${s(impSess * 1000)} · after ${s(impAfter * 1000)}`);
  row('  read (peek, roles, read_adata)', (readSpan - impRead) * 1000, 'without imports');
  row('  Session construction', (sessSpan - impSess) * 1000, 'plugins, Session, steps; without imports');
  row('  summary and the rest', (afterSpan - impAfter) * 1000, 'without imports');

  // the first panel_state calls
  t = now();
  const list = await call('steps.list', {});
  row('steps.list', now() - t, `${list.length} steps`);
  const imps = take();
  let first = 0;
  const panels = [];
  let total = 0;
  for (const st of list) {
    if (!st.available || st.hidden || !(st.slots?.length ? st.slots : [{ id: undefined }]).length) continue;
    const slot = st.slots?.[0]?.id;
    const t1 = now();
    try {
      await call('step.panel_state', { step: st.name, params: {}, ...(slot ? { slot } : {}) });
    } catch (e) {
      panels.push([st.name, now() - t1, `failed ${String(e.message).slice(0, 40)}`, 0]);
      continue;
    }
    const dt = now() - t1;
    total += dt;
    const pi = take();
    if (first < PANELS) panels.push([st.name, dt, pi.count ? `${pi.count} modules, imports ${s(pi.outer * 1000)} s` : '', pi.count]);
    first++;
  }
  for (const [name, dt, note] of panels) row(`panel_state · ${name}`, dt, note);
  row(`panel_state · all ${first} steps`, total, `${s(total / Math.max(1, first))} s each on average`);

  const dask = o.ev.filter((e) => e[0] === 'dask' || e[0].startsWith('dask.')).length;
  const top = (list) => list.map(([name, cum, self]) => `  ${name.padEnd(40)} ${cum.toFixed(3).padStart(7)}  ${self.toFixed(3).padStart(7)}`).join('\n');
  const extra = [`Top 10 imports during open (cumulative s, self s)\n${top(o.top)}`, `dask during open: ${dask ? `${dask} modules` : 'not imported'}`];
  if (warmed) extra.push(`Warm-up steps (s)\n${warmed.map(([n, ms]) => `  ${n.padEnd(40)} ${s(ms).padStart(7)}`).join('\n')}`);
  else extra.push(`Boot imports: top 5\n${top(bootImports.top.slice(0, 5))}`);
  return { rows, extra };
}

const a = await run(false);
const b = await run(true);
const byLabel = new Map(b.rows.map((r) => [r[0], r]));
const labels = [...a.rows.map((r) => r[0]), ...b.rows.map((r) => r[0]).filter((l) => !a.rows.some((r) => r[0] === l))];
const wid = Math.max(...labels.map((l) => l.length));
console.log(`\n${'Step'.padEnd(wid)}  ${'(a) s'.padStart(6)}  ${'(b) s'.padStart(6)}  note (b, else a)`);
console.log(`${''.padEnd(wid)}  ${'boot'.padStart(6)}  ${'warmed'.padStart(6)}`);
for (const l of labels) {
  const ra = a.rows.find((r) => r[0] === l), rb = byLabel.get(l);
  console.log(`${l.padEnd(wid)}  ${(ra?.[1] ?? '-').padStart(6)}  ${(rb?.[1] ?? '-').padStart(6)}  ${rb?.[2] || ra?.[2] || ''}`);
}
console.log(`\n(a) open right after boot\n${a.extra.join('\n')}`);
console.log(`\n(b) open after the warm-up\n${b.extra.join('\n')}`);
process.exit(0);
