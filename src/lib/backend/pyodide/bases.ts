// Where the Python runtime is loaded from (docs/contracts/runtime-assets.md). Default: the build's own pyodide/ folder.
// A build may name another address for the Pyodide engine and for the package files (both optional, absolute URLs):
//   VITE_SCLAB_ENGINE_URL    the folder of ENGINE_FILES, for this build's Pyodide version
//   VITE_SCLAB_PACKAGES_URL  one flat folder with every file the lock names
// manifest.json and sclab-lock.json always come from the build. No imports: vite.config.ts and node scripts read this.
//
// An address on another origin is read with CORS requests without credentials (Pyodide's own: import() of the .mjs,
// default fetch of the wasm, the stdlib and the wheels). Its host must send on every file Access-Control-Allow-Origin
// and Cross-Origin-Resource-Policy: cross-origin, and Content-Type text/javascript on .mjs, application/wasm on .wasm.

export const ENGINE_URL_VAR = 'VITE_SCLAB_ENGINE_URL';
export const PACKAGES_URL_VAR = 'VITE_SCLAB_PACKAGES_URL';

/** The files of one Pyodide version, under the engine address. */
export const ENGINE_FILES = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'] as const;

/** The per-build files that stay with the app. */
export const BUILD_FILES = ['manifest.json', 'sclab-lock.json'] as const;

/** Absolute folder URLs, each ending in '/'. */
export interface RuntimeBases {
  /** BUILD_FILES: the build's own pyodide/ */
  local: string;
  /** ENGINE_FILES */
  engine: string;
  /** the lock's package files */
  packages: string;
}

/** A configured address as a folder URL ('' when unset). Throws unless absolute http(s) without query or fragment. */
export function assetUrl(value: string | undefined, name: string): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  const url = /^https?:\/\//i.test(v) && !/[?#]/.test(v) && URL.canParse(v) ? new URL(v) : null;
  if (!url) throw new Error(`${name}: not an absolute http(s) folder URL: ${v}`);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

/** `base` is the build's pyodide/ folder (resolved against `page`); an unset address falls back to it. */
export function runtimeBases(base: string, page: string, env: { engine?: string; packages?: string }): RuntimeBases {
  const local = new URL(base, page).href;
  return {
    local,
    engine: assetUrl(env.engine, ENGINE_URL_VAR) || local,
    packages: assetUrl(env.packages, PACKAGES_URL_VAR) || local,
  };
}
