// The build's pins, in one place: the sclab commit the Pyodide bundle (build-pyodide.mjs), the dev kernel env
// (kernel-env.mjs) and the local server's install commands (server-pins.mjs → src/lib/serverSetup/pins.ts) are built
// from, and the kernel env's Python. Change them here; then `npm run server:pins -- --constraints`.

/** pinned sclab commit: 0.5.0.dev77 (develop 6ce9229; the tag is local to scLab Dev's checkout) */
export const SCLAB_REF = '6ce9229';
/** the kernel env's Python (uv venv --python) */
export const PYTHON = '3.12';
/** where users' installs fetch sclab from (public) */
export const SCLAB_GIT = 'https://git.mathbiolab.org/umbibio/sclab';
