// The worker's reply and buffer paths (src/lib/backend/pyodide/worker.ts call, withBuffers) for the Node scripts:
// replies and plot arrays come back through MEMFS files, since Pyodide 314.0.7 copies a Python str, bytes or buffer
// that lies above 2 GB of the wasm heap from the wrong place (see sclab_web.rpc.dispatch_to).
const utf8 = new TextDecoder();
let seq = 0;

const takeFile = (py, path) => {
  try {
    return py.FS.readFile(path);
  } finally {
    try {
      py.FS.unlink(path);
    } catch {
      /* not written */
    }
  }
};

/** sclab_web.dispatch_to's reply (the JSON text). */
export async function rpcReply(py, method, params = {}) {
  const path = `/tmp/rpc-reply-${++seq}.json`;
  const dispatchTo = py.pyimport('sclab_web').dispatch_to;
  try {
    await dispatchTo(method, JSON.stringify(params), path);
  } finally {
    dispatchTo.destroy?.();
  }
  return utf8.decode(takeFile(py, path));
}

const TYPED = { '<f4': Float32Array, '<f8': Float64Array, '|u1': Uint8Array, '|b1': Uint8Array, '|i1': Int8Array, '<u2': Uint16Array, '<i2': Int16Array, '<u4': Uint32Array, '<i4': Int32Array };

/** The arrays the last plot.* or result.dotplot call left, by name (sclab_web.rpc.take_buffers_to). */
export function takeBuffers(py) {
  const prefix = `/tmp/rpc-buffers-${++seq}`;
  const mod = py.pyimport('sclab_web.rpc');
  let count;
  try {
    count = Number(mod.take_buffers_to(prefix));
  } finally {
    mod.destroy();
  }
  const meta = JSON.parse(utf8.decode(takeFile(py, `${prefix}.json`)));
  const out = {};
  for (let i = 0; i < count; i++) {
    const bytes = takeFile(py, `${prefix}.${i}`).slice();
    const { name, dtype, n } = meta[i];
    if (!TYPED[dtype]) throw new Error(`Unexpected buffer dtype ${dtype} (${name})`);
    out[name] = new TYPED[dtype](bytes.buffer, 0, n);
  }
  return out;
}
