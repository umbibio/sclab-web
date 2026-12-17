// The example datasets a deploy serves (scripts/build-demo.mjs): ./demo/demo.json next to the app, each file in ./demo/.
// Builds without them (the kernel build, a dev server, `deploy-pages --no-demo`) have no demo.json: no examples.

/** One entry of demo/demo.json */
export interface Example {
  id: string;
  /** display name, e.g. "PBMC 3k" */
  name: string;
  /** the .h5ad's file name in demo/ */
  file: string;
  cells: number;
  genes: number;
  /** the file's size */
  bytes: number;
  /** the file's sha256, hex */
  sha256: string;
  /** who published the data, e.g. "10x Genomics" */
  source: string;
  /** where the data came from */
  source_url: string;
  license: string;
  license_url: string;
  citation: string;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function isExample(e: unknown): e is Example {
  if (!e || typeof e !== 'object') return false;
  const x = e as Record<string, unknown>;
  return (
    str(x.id) &&
    str(x.name) &&
    str(x.file) &&
    NAME.test(x.file) &&
    count(x.cells) &&
    count(x.genes) &&
    count(x.bytes) &&
    str(x.sha256) &&
    /^[0-9a-f]{64}$/.test(x.sha256) &&
    str(x.source) &&
    str(x.source_url) &&
    str(x.license) &&
    str(x.license_url) &&
    str(x.citation)
  );
}

/** The app's base URL (where index.html is served), absolute; '' when there is no document. */
function appBase(): string {
  try {
    return new URL(import.meta.env.BASE_URL || './', document.baseURI).href;
  } catch {
    return '';
  }
}

/** The demo folder's URL: `demo/` under `base` (default: the app's base). */
export function demoBaseUrl(base: string = appBase()): string {
  return new URL('demo/', base).href;
}

/** The URL of an example's file. */
export function exampleUrl(example: Pick<Example, 'file'>, base: string = appBase()): string {
  return new URL(encodeURIComponent(example.file), demoBaseUrl(base)).href;
}

/**
 * The deploy's examples, from demo/demo.json (fetched without the HTTP cache's copy). [] on any failure: no file,
 * an error status, not JSON, not a list; malformed entries are left out.
 */
export async function loadExamples(opts: { base?: string; fetch?: typeof fetch } = {}): Promise<Example[]> {
  try {
    const f = opts.fetch ?? fetch;
    const res = await f(new URL('demo.json', demoBaseUrl(opts.base ?? appBase())).href, { cache: 'no-cache' });
    if (!res.ok) return [];
    const list: unknown = await res.json();
    return Array.isArray(list) ? list.filter(isExample) : [];
  } catch {
    return [];
  }
}
