// The Python the app runs in a fresh kernel (silent execute_requests, no history) before the comm opens:
//
//   probe     sclab's version, and sclab_web.kernel's hello() from the app's own private package if this kernel
//             already has it (a reload), else from the installed sclab_web
//   push      the installed package is missing or another version: the app's own src/py/sclab_web/*.py written into
//             a temp folder as package `<private>` (a name from their hash) and imported from there
//   register  <module>.kernel.register(): the comm target "sclab_web"
//
// Each prints one line `MARK + JSON`, read from the request's stdout (complete once the kernel reports idle).

export const MARK = '@@sclab-web-boot@@ ';

/** A JS string as a Python literal (a JSON string is one). */
const py = (s: string) => JSON.stringify(s);

/** FNV-1a 32 over the files (sorted by name): the private package's name follows the sources, so a kernel keeps using
 *  a package it got earlier only while the app's sources are the same. */
export function privateName(files: Record<string, string>): string {
  let h = 0x811c9dc5;
  for (const name of Object.keys(files).sort()) {
    for (const s of [name, '\0', files[name], '\0']) {
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    }
  }
  return `_sclab_web_app_${h.toString(16).padStart(8, '0')}`;
}

export function probeCode(privateModule: string): string {
  return `
def _sclab_web_probe(private):
    import importlib, json, sys
    out = {"python": sys.version.split()[0], "sclab": None, "hello": None, "module": None}
    try:
        import sclab
        out["sclab"] = str(getattr(sclab, "__version__", "") or "unknown")
    except Exception as e:
        out["sclab_error"] = f"{type(e).__name__}: {e}"
    for mod in ([private] if private in sys.modules else []) + ["sclab_web"]:
        try:
            out["hello"] = importlib.import_module(mod + ".kernel").hello()
            out["module"] = mod
            break
        except Exception as e:
            out.setdefault("error", f"{type(e).__name__}: {e}")
    print(${py(MARK)} + json.dumps(out, default=str), flush=True)
try:
    _sclab_web_probe(${py(privateModule)})
finally:
    del _sclab_web_probe
`;
}

export function pushCode(privateModule: string, files: Record<string, string>): string {
  return `
def _sclab_web_push(name, b64):
    import base64, importlib, json, os, sys, tempfile, traceback
    out = {"hello": None, "module": name}
    try:
        files = json.loads(base64.b64decode(b64).decode("utf-8"))
        root = tempfile.mkdtemp(prefix="sclab-web-")
        pkg = os.path.join(root, name)
        os.makedirs(pkg)
        for fn, text in files.items():
            if os.path.basename(fn) != fn or not fn.endswith(".py"):
                continue
            with open(os.path.join(pkg, fn), "w", encoding="utf-8") as f:
                f.write(text)
        sys.path.insert(0, root)
        importlib.invalidate_caches()
        out["hello"] = importlib.import_module(name + ".kernel").hello()
    except Exception as e:
        out["error"] = f"{type(e).__name__}: {e}"
        out["traceback"] = traceback.format_exc()
    print(${py(MARK)} + json.dumps(out, default=str), flush=True)
try:
    _sclab_web_push(${py(privateModule)}, ${py(base64Utf8(JSON.stringify(files)))})
finally:
    del _sclab_web_push
`;
}

export function registerCode(module: string): string {
  return `
def _sclab_web_register(name):
    import importlib, json
    importlib.import_module(name + ".kernel").register()
    print(${py(MARK)} + json.dumps({"ok": True}), flush=True)
try:
    _sclab_web_register(${py(module)})
finally:
    del _sclab_web_register
`;
}

/** The JSON of the request's MARK line; null when there is none. */
export function readMarked<T>(stdout: string): T | null {
  for (const line of stdout.split('\n')) {
    const i = line.indexOf(MARK);
    if (i >= 0) return JSON.parse(line.slice(i + MARK.length)) as T;
  }
  return null;
}

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** A traceback without the terminal's colour codes. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}
