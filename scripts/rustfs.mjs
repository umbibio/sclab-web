// Dev-only helper: runs a REAL S3-compatible server (RustFS) on this machine, for realism checks that scripts/fake-s3.mjs
// cannot give (real SigV4 / CORS / multipart behaviour). Not used by any test or by the app.
//
//   node scripts/rustfs.mjs [--port 9100] [--data DIR] [--bucket test] [--origin http://127.0.0.1:5173] [--download-only]
//
// Downloads one pinned release (linux x86_64, musl build) to ~/.cache/sclab-web/rustfs/<version>/ (never the repo), checks its
// sha256 against the pin below, starts it on 127.0.0.1 with throwaway keys and an empty data dir (default: a fresh folder under
// the system temp dir, removed on exit; --data keeps what you give it), creates the bucket and sets its CORS for the origin,
// prints endpoint, region and keys, and runs until Ctrl-C. Needs curl and unzip (or python3). No data from anywhere else.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { signRequest } from '../src/lib/storage/sigv4.ts';

const VERSION = '1.0.7';
const ASSET = 'rustfs-linux-x86_64-musl-v1.0.7.zip';
// From the release's published asset digest (sha256); the script refuses a file that does not match.
const SHA256 = 'c90a40ba8cdc1468c71029a4d65fdd13449720183d3a8e00bc61ab09fcd448a5';
const URL_ = `https://github.com/rustfs/rustfs/releases/download/${VERSION}/${ASSET}`;
const ACCESS_KEY = 'rustfs-test-key';
const SECRET_KEY = 'rustfs-test-secret-123'; // throwaway, local only
const REGION = 'us-east-1';

const arg = (n, d) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const port = Number(arg('--port', 9100));
const bucket = arg('--bucket', 'test');
const origin = arg('--origin', 'http://127.0.0.1:5173');
const cacheDir = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'sclab-web', 'rustfs', VERSION);
const die = (m) => {
  console.error(m);
  process.exit(1);
};

const sha256File = (p) =>
  new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(p).on('data', (c) => h.update(c)).on('end', () => res(h.digest('hex'))).on('error', rej);
  });
const findBinary = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      const f = findBinary(p);
      if (f) return f;
    } else if (e.name === 'rustfs') return p;
  }
  return null;
};

async function ensureBinary() {
  const have = existsSync(cacheDir) && findBinary(join(cacheDir, 'bin'));
  if (have) return have;
  mkdirSync(join(cacheDir, 'bin'), { recursive: true });
  const zip = join(cacheDir, ASSET);
  if (!existsSync(zip)) {
    console.log(`downloading ${URL_}\n  to ${zip}`);
    const r = spawnSync('curl', ['-fL', '--retry', '2', '-o', zip + '.part', URL_], { stdio: 'inherit' });
    if (r.status !== 0) die('download failed (curl exit ' + r.status + '): nothing was installed');
    spawnSync('mv', [zip + '.part', zip]);
  }
  const got = await sha256File(zip);
  if (got !== SHA256) {
    rmSync(zip);
    die(`sha256 mismatch for ${ASSET}\n  got  ${got}\n  want ${SHA256}\nthe file was deleted; check the release and update the pin if it was republished`);
  }
  console.log(`sha256 ok ${got}`);
  const out = join(cacheDir, 'bin');
  let x = spawnSync('unzip', ['-o', '-q', zip, '-d', out], { stdio: 'inherit' });
  if (x.error || x.status !== 0) x = spawnSync('python3', ['-I', '-m', 'zipfile', '-e', zip, out], { stdio: 'inherit' });
  if (x.status !== 0) die('could not unzip (install unzip or python3)');
  const bin = findBinary(out);
  if (!bin) die('no rustfs binary in the archive');
  chmodSync(bin, 0o755);
  return bin;
}

const bin = await ensureBinary();
if (process.argv.includes('--download-only')) {
  console.log(`binary: ${bin} (${(statSync(bin).size / 2 ** 20).toFixed(0)} MiB)`);
  process.exit(0);
}

const ownData = !process.argv.includes('--data');
const data = ownData ? mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'sclab-rustfs-')) : arg('--data');
mkdirSync(data, { recursive: true });
const endpoint = `http://127.0.0.1:${port}`;
const child = spawn(bin, [data], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: {
    ...process.env,
    RUSTFS_ADDRESS: `127.0.0.1:${port}`,
    RUSTFS_ACCESS_KEY: ACCESS_KEY,
    RUSTFS_SECRET_KEY: SECRET_KEY,
    RUSTFS_VOLUMES: data,
    RUSTFS_CONSOLE_ENABLE: 'false',
    RUSTFS_CORS_ALLOWED_ORIGINS: origin,
  },
});
const stop = () => {
  child.kill('SIGTERM');
  if (ownData) rmSync(data, { recursive: true, force: true });
};
process.on('SIGINT', () => (stop(), process.exit(0)));
process.on('SIGTERM', () => (stop(), process.exit(0)));
child.on('exit', (c) => {
  if (ownData) rmSync(data, { recursive: true, force: true });
  die(`rustfs exited (${c})`);
});

const s3 = async (method, path, body, headers = {}) => {
  const url = endpoint + path;
  const h = await signRequest({ method, url, headers, body, region: REGION, credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY } });
  return fetch(url, { method, headers: h, body });
};
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  try {
    up = (await s3('GET', '/')).status < 500;
  } catch {
    await new Promise((r) => setTimeout(r, 500));
  }
}
if (!up) (stop(), die('rustfs did not come up in 30 s'));

const made = await s3('PUT', `/${bucket}`);
if (!made.ok && made.status !== 409) console.warn(`create bucket: ${made.status} ${await made.text()}`);
const cors =
  `<CORSConfiguration><CORSRule><AllowedOrigin>${origin}</AllowedOrigin>` +
  ['GET', 'HEAD', 'PUT', 'POST', 'DELETE'].map((m) => `<AllowedMethod>${m}</AllowedMethod>`).join('') +
  '<AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3000</MaxAgeSeconds></CORSRule></CORSConfiguration>';
const md5 = createHash('md5').update(cors).digest('base64');
const c = await s3('PUT', `/${bucket}?cors`, cors, { 'content-type': 'application/xml', 'content-md5': md5 });
if (!c.ok) console.warn(`bucket CORS: ${c.status} ${(await c.text()).slice(0, 200)}  (the server-wide RUSTFS_CORS_ALLOWED_ORIGINS=${origin} may still apply)`);

console.log(`\nRustFS ${VERSION} on ${endpoint}  (Ctrl-C to stop)`);
console.log(`  bucket ${bucket}  region ${REGION}  path style  CORS origin ${origin}`);
console.log(`  access key ${ACCESS_KEY}  secret ${SECRET_KEY}  (throwaway)`);
console.log(`  data ${data}${ownData ? '  (removed on exit)' : ''}`);
