// Regression test: RPC replies and plot buffers survive a wasm heap past 2 GB. Pyodide 314.0.7 copies a Python str,
// bytes or buffer that lies above 2 GB into JS from the wrong place (the address is taken as a signed int), so the
// app reads them through MEMFS files (sclab_web.rpc.dispatch_to, take_buffers_to; worker.ts call, withBuffers).
// Also checks that the direct conversion is still broken, so the workaround can go once Pyodide fixes it.
//
//   node scripts/test-heap-2gb.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(['numpy'], { messageCallback: () => {} });
py.FS.mkdirTree('/home/pyodide/sclab_web');
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`/home/pyodide/sclab_web/${f}`, readFileSync(join(pydir, f), 'utf8'));
py.runPython(`
import numpy as np, sclab_web.rpc as r
keep = []
@r.method("debug.big")
def _big():
    r._BUFFERS.update(x=np.arange(500000, dtype=np.float32), c=(np.arange(500000) % 7).astype(np.uint8))
    return {"vals": list(range(300000))}
`);
const mb = () => (py._module.HEAPU8.buffer.byteLength / 2 ** 20).toFixed(0);
let above = 0;
let directBroken = false;
let directWorks = false;
for (let step = 0; step < 13; step++) {
  // the direct path first (a fresh big str at the top of the heap), for the record
  const [direct, addr] = py.runPython('_s = r.json.dumps({"vals": list(range(300000))}); (_s, id(_s))').toJs();
  const directOk = direct.startsWith('{"vals"');
  const high = addr > 2 ** 31;
  const res = JSON.parse(await rpcReply(py, 'debug.big'));
  const b = takeBuffers(py);
  const ok = res.ok && res.result.vals[299999] === 299999 && b.x[499999] === 499999 && b.c[13] === 6;
  if (Number(mb()) > 2200) above++;
  if (high && !directOk) directBroken = true;
  if (high && directOk) directWorks = true;
  console.log(`heap ${mb()} MB · files ${ok ? 'ok' : 'WRONG'} · direct str at ${(addr / 2 ** 20).toFixed(0)} MB ${directOk ? 'ok' : 'wrong'}`);
  if (!ok) throw new Error(`FAILED: reply or buffers wrong at ${mb()} MB`);
  py.runPython('keep.extend(bytearray(64 * 2**20) for _ in range(4))');
}
if (!above) throw new Error('FAILED: the heap never passed 2.2 GB');
console.log(`heap 2 GB test ok: files right above 2 GB (${above} rounds)${directBroken ? ' · direct conversion still broken in this Pyodide' : directWorks ? ' · direct conversion now works above 2 GB: the file route can go' : ''}`);
