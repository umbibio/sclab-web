// The published dataset viewer's configuration (docs/contracts/viewer.md): `viewer.json` at the deploy root. Its
// presence switches the app into viewer mode (src/main.ts reads it before anything else loads). Pure: no DOM, no
// state, so the deploy script's checks, the tests and the app read it the same way.

export interface ViewerCitation {
  /** the top bar's link, e.g. "Smith et al. 2027 · Cell" */
  short: string;
  /** the full reference (plain text) */
  full: string;
  /** without the resolver, e.g. "10.1234/example.5678"; '' when none */
  doi: string;
}

export interface ViewerLink {
  label: string;
  url: string;
}

export interface ViewerFigure {
  /** e.g. "Figure 2A · UMAP by cell type" */
  label: string;
  /** a view link's fragment ("v=1&view=…", what Copy link puts after '#'); a whole copied link is accepted too */
  view: string;
}

export interface ViewerDataset {
  /** [A-Za-z0-9._-], unique: `?dataset=<id>` and the key of this browser's pinned views */
  id: string;
  title: string;
  /** short description, markdown (rendered without raw HTML) */
  description_md: string;
  cells: number;
  genes: number;
  /** a data file of the deploy, next to viewer.json (its plain name; listed with its sha256 for the deploy's guard) */
  file?: string;
  sha256?: string;
  /** or an https address the browser downloads it from (CORS needed) */
  url?: string;
  citation: ViewerCitation;
  data_links: ViewerLink[];
  figures: ViewerFigure[];
  /** the data download address the Code's script reads; default: the address the viewer loads */
  code_url?: string;
}

export interface ViewerConfig {
  datasets: ViewerDataset[];
  /** the viewer tier (a by_address deployment, SPEC §3.1): also any public dataset by its address, `#src=<address>` (a Zarr
   *  store, read in JavaScript first and by Python later, §3.10; or an .h5ad, asked first); `datasets` may be empty */
  by_address: boolean;
  /** hosts refused for `#src` besides the reader's own list (exact, or a parent domain) */
  blocked_hosts: string[];
  /** site origins allowed to embed the viewer (`https://host[:port]`) */
  embed_allow: string[];
  /** where "Made with sclab" links to (none: plain text; the deploy's own viewer.json sets it) */
  sclab_site_url?: string;
}

export type ParsedConfig = { ok: true; config: ViewerConfig } | { ok: false; error: string };

export const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** a local data file: a plain name of one of the readable single-file types */
export const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(h5ad|h5)$/i;
const SHA = /^[0-9a-f]{64}$/;
/** a host name of blocked_hosts: labels of letters, digits and hyphens */
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** An absolute http(s) address (https only unless `http` allows it). */
export function webUrl(v: unknown, http = false): v is string {
  if (!str(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || (http && u.protocol === 'http:');
  } catch {
    return false;
  }
}

/** A site origin as a browser writes it: scheme, host, port; no path. */
export function originOf(v: unknown): string | null {
  if (!str(v)) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Check a parsed viewer.json; the first problem names its place ("datasets[1].citation.short"). */
export function parseViewerConfig(raw: unknown): ParsedConfig {
  const bad = (error: string): ParsedConfig => ({ ok: false, error });
  if (!isObj(raw)) return bad('not an object');
  if (raw.by_address !== undefined && typeof raw.by_address !== 'boolean') return bad('by_address: true or false');
  const byAddress = raw.by_address === true;
  if (!Array.isArray(raw.datasets) || (!raw.datasets.length && !byAddress)) return bad('datasets: a non-empty list');
  const seen = new Set<string>();
  const datasets: ViewerDataset[] = [];
  for (const [i, d] of raw.datasets.entries()) {
    const at = `datasets[${i}]`;
    if (!isObj(d)) return bad(`${at}: not an object`);
    if (!str(d.id) || !ID.test(d.id)) return bad(`${at}.id: letters, digits, . _ -`);
    if (seen.has(d.id)) return bad(`${at}.id: ${d.id} twice`);
    seen.add(d.id);
    if (!str(d.title)) return bad(`${at}.title`);
    if (typeof d.description_md !== 'string') return bad(`${at}.description_md`);
    if (!count(d.cells) || !count(d.genes)) return bad(`${at}.cells, genes: whole numbers`);
    const hasFile = d.file !== undefined;
    const hasUrl = d.url !== undefined;
    if (hasFile === hasUrl) return bad(`${at}: file or url, one of them`);
    if (hasFile && (!str(d.file) || !FILE.test(d.file))) return bad(`${at}.file: a plain .h5ad or .h5 name`);
    if (hasFile && (!str(d.sha256) || !SHA.test(d.sha256))) return bad(`${at}.sha256: 64 hex digits (with file)`);
    if (hasUrl && !webUrl(d.url)) return bad(`${at}.url: an https address`);
    if (d.code_url !== undefined && !webUrl(d.code_url)) return bad(`${at}.code_url: an https address`);
    const c = d.citation;
    if (!isObj(c) || !str(c.short) || !str(c.full) || (c.doi !== undefined && typeof c.doi !== 'string')) return bad(`${at}.citation: short, full, doi`);
    const links: ViewerLink[] = [];
    if (d.data_links !== undefined && !Array.isArray(d.data_links)) return bad(`${at}.data_links: a list`);
    for (const [j, l] of ((d.data_links as unknown[]) ?? []).entries()) {
      if (!isObj(l) || !str(l.label) || !webUrl(l.url, true)) return bad(`${at}.data_links[${j}]: label, http(s) url`);
      links.push({ label: l.label, url: l.url });
    }
    const figures: ViewerFigure[] = [];
    if (d.figures !== undefined && !Array.isArray(d.figures)) return bad(`${at}.figures: a list`);
    for (const [j, f] of ((d.figures as unknown[]) ?? []).entries()) {
      if (!isObj(f) || !str(f.label) || !str(f.view) || !figureFragment(f.view)) return bad(`${at}.figures[${j}]: label, view (a view link)`);
      figures.push({ label: f.label, view: f.view });
    }
    datasets.push({
      id: d.id,
      title: d.title,
      description_md: d.description_md,
      cells: d.cells,
      genes: d.genes,
      ...(hasFile ? { file: d.file as string, sha256: d.sha256 as string } : { url: d.url as string }),
      citation: { short: c.short as string, full: c.full as string, doi: ((c.doi as string | undefined) ?? '').trim() },
      data_links: links,
      figures,
      ...(d.code_url !== undefined ? { code_url: d.code_url as string } : {}),
    });
  }
  const embed: string[] = [];
  if (raw.embed_allow !== undefined && !Array.isArray(raw.embed_allow)) return bad('embed_allow: a list of site origins');
  for (const [i, o] of ((raw.embed_allow as unknown[]) ?? []).entries()) {
    const origin = originOf(o);
    if (!origin) return bad(`embed_allow[${i}]: a site origin (https://host[:port])`);
    embed.push(origin);
  }
  if (raw.sclab_site_url != null && !webUrl(raw.sclab_site_url, true)) return bad('sclab_site_url: an http(s) address, or left out');
  const blocked: string[] = [];
  if (raw.blocked_hosts !== undefined && !Array.isArray(raw.blocked_hosts)) return bad('blocked_hosts: a list of host names');
  for (const [i, h] of ((raw.blocked_hosts as unknown[]) ?? []).entries()) {
    if (!str(h) || !HOST.test(h.trim().toLowerCase())) return bad(`blocked_hosts[${i}]: a host name`);
    blocked.push(h.trim().toLowerCase());
  }
  const site = raw.sclab_site_url != null ? { sclab_site_url: raw.sclab_site_url as string } : {};
  return { ok: true, config: { datasets, embed_allow: embed, ...site, by_address: byAddress, blocked_hosts: blocked } };
}

/** A figure's view as a fragment without '#': "v=1&view=…" (from the fragment itself, "#v=1…" or a whole link). */
export function figureFragment(view: string): string | null {
  const v = view.trim();
  const frag = v.includes('#') ? v.slice(v.indexOf('#') + 1) : v;
  const q = new URLSearchParams(frag);
  return q.get('v') && q.get('view') ? frag : null;
}

/** The address the viewer loads a dataset from: its url, or its file next to viewer.json (`base`: the app's base). */
export function datasetUrl(d: Pick<ViewerDataset, 'file' | 'url'>, base: string): string {
  return d.url ?? new URL(encodeURIComponent(d.file!), base).href;
}

/** The file name a dataset is read under (what the app names it). */
export function datasetFileName(d: Pick<ViewerDataset, 'file' | 'url'>): string {
  if (d.file) return d.file;
  const path = new URL(d.url!).pathname.replace(/\/+$/, '');
  return decodeURIComponent(path.split('/').pop() || 'dataset');
}

export const doiUrl = (doi: string) => `https://doi.org/${doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')}`;

/**
 * The deploy's viewer.json (`base`: the app's base URL). null: none (not found, an error status, or not JSON: a host
 * that answers every path with the app's page); a JSON that isn't a valid configuration is `{ ok: false }` (the viewer
 * then refuses to start rather than falling back to the full app).
 */
export async function loadViewerConfig(base: string, f: typeof fetch = fetch): Promise<ParsedConfig | null> {
  let res: Response;
  try {
    res = await f(new URL('viewer.json', base).href, { cache: 'no-cache' });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(await res.text());
  } catch {
    return null;
  }
  return parseViewerConfig(raw);
}
