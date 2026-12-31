// The Vite dev server with the hosted gene info at the local fake host (dev-gene-host.mjs; synthetic data only):
// starts the host, then `vite` with VITE_SCLAB_GENE_INFO_URL pointed at it. The host's flags, as --flag=value:
// --host-port (default 8787), --tables, --index, --hosted, --slow; the rest go to vite.
//   npm run dev:gene-info [-- --tables=slow --port 5173]
//   then http://localhost:5173/?backend=mock&genes=ids  (see docs/contracts/gene-info.md "Dev host")
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlags, startGeneHost } from './dev-gene-host.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOST_FLAG = /^--(host-port|tables|index|hosted|slow)=/;
const args = process.argv.slice(2);
const f = parseFlags(args.filter((a) => HOST_FLAG.test(a)).map((a) => a.replace(/^--host-port=/, '--port=')));
const rest = args.filter((a) => !HOST_FLAG.test(a));
const { port = process.env.GENE_HOST_PORT ?? 8787, ...mode } = f;
const host = await startGeneHost({ port: Number(port), mode });
const origin = host.url.replace(/\/v1$/, '');
console.log(`fake gene info host: ${host.url} · switch at ${origin}/_mode?tables=ok|slow|fail|big&index=ok|down&hosted=all|human|toxo|none`);
const vite = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), ...rest], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_SCLAB_GENE_INFO_URL: host.url },
});
const stop = () => {
  vite.kill();
  void host.close();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
vite.on('exit', (code) => {
  void host.close();
  process.exit(code ?? 0);
});
