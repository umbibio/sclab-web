// H1 in real browsers, judged by memory: scripts/browser/inflate-bomb.html runs the reader's gzip decoder on a 1 GB
// gzip bomb (mode=new) and, as the control, the one-write decoder it replaced (mode=old), each in a fresh page; this
// runner samples the RSS of the browser's whole process tree (Linux /proc) every 20 ms and takes the peak over the
// decode, against the baseline when the page says "bomb made".
//   PASS: the page's own checks are ok (a 3 MB gzip decodes right, the bomb is refused for its decoded bytes), the new
//         decoder's peak stays under NEW_MAX_MB, and the control's peak is over CONTROL_MIN_MB (else the run could not
//         have told them apart: INCONCLUSIVE, exit 1).
//
//   npm run browser:inflate-bomb                 (chromium and firefox; not a test:* script: it needs browsers)
//   node scripts/test-inflate-bomb-browser.mjs firefox
// Needs Playwright with its browsers: the package `playwright` or `playwright-core` from this project, or a path to
// playwright-core in PLAYWRIGHT_CORE. Linux only (the process tree's RSS comes from /proc).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NEW_MAX_MB = 400;
const CONTROL_MIN_MB = 700;
const GB = 1;
const browsers = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'firefox'];

async function playwright() {
  for (const name of [process.env.PLAYWRIGHT_CORE && pathToFileURL(resolve(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href, 'playwright', 'playwright-core'].filter(Boolean)) {
    try {
      return await import(name);
    } catch {
      // the next one
    }
  }
  console.error('test-inflate-bomb-browser: no Playwright (install playwright, or set PLAYWRIGHT_CORE to a playwright-core folder)');
  process.exit(2);
}

/** RSS (bytes) of `pid` and every process under it. */
function treeRss(pid) {
  const kids = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, 'utf8');
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(Number(d));
    } catch {
      // gone
    }
  }
  let sum = 0;
  const todo = [pid];
  while (todo.length) {
    const p = todo.pop();
    try {
      const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${p}/status`, 'utf8'));
      if (m) sum += Number(m[1]) * 1024;
    } catch {
      // gone
    }
    todo.push(...(kids.get(p) ?? []));
  }
  return sum;
}

const pw = await playwright();
const server = await createServer({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  server: { host: '127.0.0.1', port: 0, strictPort: false },
});
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
let allPass = true;
try {
  for (const name of browsers) {
    const bs = await pw[name].launchServer({ headless: true });
    const pid = bs.process().pid;
    const browser = await pw[name].connect(bs.wsEndpoint());
    const res = {};
    try {
      for (const mode of ['new', 'old']) {
        const page = await (await browser.newContext()).newPage();
        await page.goto(`${base}/scripts/browser/inflate-bomb.html?mode=${mode}&gb=${GB}`);
        await page.waitForFunction(() => /bomb made|done/.test(document.title), null, { timeout: 120_000 });
        await new Promise((r) => setTimeout(r, 500)); // inside the page's 2 s pause
        const baseline = treeRss(pid);
        let top = baseline;
        const iv = setInterval(() => (top = Math.max(top, treeRss(pid))), 20);
        await page.waitForFunction(() => /done/.test(document.title), null, { timeout: 180_000 });
        clearInterval(iv);
        const title = await page.title();
        const out = await page.locator('#out').textContent();
        res[mode] = { peakMB: Math.round((top - baseline) / 1e6), checks: /checks ok/.test(title), out: out.trim().split('\n').slice(-2).join(' ') };
        await page.context().close();
      }
    } finally {
      await browser.close();
      await bs.close();
    }
    const memOk = res.new.peakMB < NEW_MAX_MB;
    const sensitive = res.old.peakMB > CONTROL_MIN_MB;
    const verdict = !sensitive ? 'INCONCLUSIVE' : res.new.checks && memOk ? 'PASS' : 'FAIL';
    if (verdict !== 'PASS') allPass = false;
    console.log(`${name}: ${verdict} · new decoder +${res.new.peakMB} MB (under ${NEW_MAX_MB}), checks ${res.new.checks ? 'ok' : 'FAILED'} · old decoder (control) +${res.old.peakMB} MB (over ${CONTROL_MIN_MB})`);
    console.log(`  new: ${res.new.out}`);
    console.log(`  old: ${res.old.out}`);
  }
} finally {
  await server.close();
}
console.log(`test-inflate-bomb-browser: ${allPass ? 'PASS' : 'FAIL'}`);
process.exit(allPass ? 0 : 1);
