# Local server setup

The hosted app shows the commands that install and start a local Jupyter server it can connect to (setup 1 of
[kernel-backends.md](kernel-backends.md)). The page only shows text: nothing runs or downloads from it, and the token
never appears in a command (Jupyter makes one and prints it with the address).

Generator: `src/lib/serverSetup` (`serverCommands(opts) → {install, start}`, pure TS). Options: system (`unix`: bash or
zsh; `windows`: PowerShell), sclab extras, JupyterLab, plugins (published package names with optional extras and
version specifiers; anything else, shell metacharacters included, is refused), data folder, port (1024–65535), the
page's origin and base URL.

## What the commands do

Install (run once; run again to update):

1. Install uv when it isn't on the PATH (`curl -LsSf https://astral.sh/uv/install.sh | sh`;
   `irm https://astral.sh/uv/install.ps1 | iex`) and put `~/.local/bin` on this shell's PATH.
2. `uv venv --allow-existing --managed-python --python <PYTHON> ~/sclab-server` (`%USERPROFILE%\sclab-server`): uv's own
   Python, the same build everywhere and with the headers a package without a wheel needs to build (annoy, which
   `sclab[doublets]` pulls in, has none: that extra also needs a C/C++ compiler). A re-run keeps the venv.
3. `uv pip install --python <venv> -c <base URL>/server/constraints-<hash>.txt "sclab[<extras>] @ git+<SCLAB_GIT>@<sha>"
   <helper deps> [jupyterlab] [plugins]`. The helper deps are the third-party imports of the Python the app sends into
   the kernel (this repo's `pyproject.toml` dependencies without sclab); the `sclab-web` package itself is not
   installed.

Start: make the data folder, then `<venv>/bin/jupyter-server` (`jupyter-lab` with JupyterLab; `Scripts\*.exe` on Windows)
with `--no-browser --ServerApp.answer_yes=True --ServerApp.ip=127.0.0.1 --ServerApp.port=<port>
--ServerApp.port_retries=0 --ServerApp.allow_origin=<origin> --ServerApp.root_dir=<data folder>`. The app sends its
token in the `Authorization` header (no cookie), so neither `allow_credentials` nor a disabled XSRF check is needed.

Quoting: bash/zsh values go in single quotes (`~/…` becomes `"$HOME"…`); PowerShell values in single quotes with every
single-quote character doubled (typographic ones too), the home folder through `Join-Path $env:USERPROFILE`, and every
`--Class.trait=value` option quoted (PowerShell splits an unquoted `-a.b=c`).

## The dialog

Kernel connect form → "Set up a local server" (`ui/settings/ServerSetupDialog.svelte`, `state/serverSetup.svelte.ts`):
options left (System, defaulting to the detected one; Features: the offered extras and JupyterLab, all off; Plugins;
Data folder, one per system; Port), remembered in browser storage (`sclab-web:server-setup`); Install and Start on the
right, live, changed lines tinted, Copy; an option with an error grays them out and hides Copy. No "Needs uv" line: the
install installs uv. Connect: the pasted start-up output is parsed (`serverSetup/paste.ts`: the first address on this
machine with a token; `lab`/`tree` dropped; a masked `?token=...` is none) and handed to `kernelUi.connect` (not
remembered on this device); its run line and result show in the dialog; success closes it. The pasted line stays in its
field; the store keeps only the host.

## Where the pins come from

- `scripts/pins.mjs`: the sclab commit (`SCLAB_REF`, also used by `build-pyodide.mjs` and `kernel-env.mjs`), the Python
  version and sclab's public git URL.
- `npm run server:pins` writes `src/lib/serverSetup/pins.ts` (committed): the full sha, sclab's version, its extras
  from `pyproject.toml` at that commit with what uses them (`sclab._compat.FEATURES`), R-only extras (rpy2,
  anndata2ri) and those with nothing visible in the app (`jscatter`, `scanpy`, `lazy`) left out; the helper deps and the `lab` extra from this repo's
  `pyproject.toml`; the constraints file's name.
- `npm run server:pins -- --constraints` re-resolves `public/server/constraints-<hash>.txt` (committed, served with the
  pages build next to `index.html`): `uv pip compile --universal --python-version <PYTHON>` of sclab with every offered
  extra, JupyterLab and the helper deps, constrained to the dev kernel env's versions (`.venv-kernel`) where it has the
  package; sclab's own line dropped. Its header records the sha, Python and an inputs fingerprint. The name is a hash of
  the content. Older files stay committed and published, so an Install command copied from an earlier release still works when run again; the current one is the file whose header matches the inputs. `uv pip install -c <https URL>` reads it directly.

## Checks

- `npm run test:server-setup`: `server-pins.mjs --check` (fails when `pins.ts` or the constraints file is stale vs
  `scripts/pins.mjs`, sclab's pyproject or this repo's), then unit tests (quoting run in bash against stub `uv` and
  `jupyter`, PowerShell text, plugins, origin/port plumbing) and the dialog's (SSR render and store: options →
  commands, errors, storage, paste parsing, Connect).
- `npm run check:server-setup -- <synthetic.h5ad>` (network, outside the sandbox): runs the unix install and start in a
  fresh temp home for no extras (uv installed by the command) and `doublets` + JupyterLab (the install run twice), the
  constraints from a local static server; checks the installed versions against the pins, connects the app's
  KernelBackend, opens the dataset, runs QC (and scrublet), stops the server and deletes everything.

## Release

When the sclab pin or the Python changes: edit `scripts/pins.mjs`, `npm run server:pins -- --constraints`, run
`check:server-setup`, commit `pins.ts` and the new constraints file. `test:server-setup` fails until then.

## Browsers (not checked in a browser yet)

- Chrome 142+ asks for Local Network Access when a public https page first reaches `127.0.0.1`: the user must allow it,
  else the connection fails like an unreachable server. Earlier Private Network Access preflights
  (`Access-Control-Request-Private-Network`) are not answered by Jupyter Server.
- `http://127.0.0.1` and `ws://127.0.0.1` from an https page: allowed by Chrome and Firefox (loopback counts as
  secure); Safari to be checked.
