// Look up a species in NCBI Taxonomy (Mockups layouts/specs/organism-lookup.md §3): an external call made only on an
// explicit choice (the "Look up '…' in NCBI Taxonomy" row), one request per choice, from the browser (also with a
// Jupyter kernel). Sends the typed text and nothing else: no cookies, no referrer, no API key, nothing about the
// dataset. Pure apart from the injected fetch (scripts/test-dataset-info-ui.mjs stubs it).
//
// Endpoint: NCBI Datasets v2 `taxonomy/taxon_suggest/<text>` (one request: name, common name, taxon ID and rank).
// E-utilities would need two (esearch for IDs, esummary for names). Checked 2026-12-30: both answer cross-origin GETs
// (taxon_suggest echoes the Origin in Access-Control-Allow-Origin; eutils sends `*`), the app's own CSP sets no
// connect-src, the embed's allows https:. Should a deploy block it anyway, the page sees a CSP violation for the host
// and drops the row (state/speciesField.svelte.ts); the "Look up ↗" link (genomes.ts taxonUrl) stays.

export const NCBI_HOST = 'api.ncbi.nlm.nih.gov';
export const NCBI_SUGGEST = `https://${NCBI_HOST}/datasets/v2/taxonomy/taxon_suggest/`;
/** no answer within this: "No answer" */
export const LOOKUP_TIMEOUT_MS = 10_000;
/** shown at most */
export const MAX_RESULTS = 5;

/** A species-rank result. */
export interface TaxonHit {
  name: string;
  /** '' none */
  common: string;
  /** digits */
  taxon: string;
}

/** The answer: up to `MAX_RESULTS` species, `total` the species found; `strains` the names of results below species
 *  rank (the caller may know their species by name: a strain-level hit fills Species with its species). */
export interface Lookup {
  hits: TaxonHit[];
  total: number;
  strains: string[];
}

/** HTTP/2 answers carry no status text: the common ones by number. */
const STATUS: Record<number, string> = {
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  408: 'Request Timeout',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

/** A failed lookup: `why` the failure line's tail ("No answer", "429 Too Many Requests"). */
export class LookupError extends Error {
  constructor(readonly why: string) {
    super(why);
  }
}

export const TAXON_TEXT = {
  noMatch: 'No species match',
  lookUp: (q: string) => `Look up '${q}' in NCBI Taxonomy`,
  lookUpTip: (q: string) => `Sends '${q}' to NCBI Taxonomy`,
  offline: 'Offline',
  looking: 'Looking up in NCBI Taxonomy…',
  head: 'NCBI Taxonomy',
  more: (shown: number, total: number) => `${shown} of ${total} · type more to narrow`,
  notFound: 'Not found in NCBI Taxonomy · check the spelling',
  cantReach: (why: string) => `Can't reach NCBI Taxonomy · ${why}`,
  noAnswer: 'No answer',
  retry: 'Retry',
  addTaxon: 'Add taxon ID',
  /** a stored species the library lacks: add it as Mine */
  addToLibrary: 'Add to library',
  inReference: (names: string[]) => `In the reference · ${names.join(', ')}`,
  add: 'Add',
  /** the live region */
  nMatch: (n: number) => `${n} species match`,
  nResults: (n: number) => `${n} ${n === 1 ? 'result' : 'results'} from NCBI Taxonomy`,
  /** the tag */
  tag: (taxon: string) => `NCBITaxon:${taxon}`,
  /** a row's accessible name: "Homo sapiens, human, NCBITaxon 9606" */
  rowName: (name: string, common: string, taxon: string) => [name, common, taxon ? `NCBITaxon ${taxon}` : ''].filter(Boolean).join(', '),
} as const;

/** The species-rank results of taxon_suggest's JSON (`sci_name_and_ids`), each taxon once, in NCBI's order. */
export function readSuggest(json: unknown): Lookup {
  const list = json && typeof json === 'object' && Array.isArray((json as { sci_name_and_ids?: unknown }).sci_name_and_ids) ? ((json as { sci_name_and_ids: unknown[] }).sci_name_and_ids as Record<string, unknown>[]) : [];
  const seen = new Set<string>();
  const hits: TaxonHit[] = [];
  const strains: string[] = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const name = typeof r.sci_name === 'string' ? r.sci_name.trim() : '';
    const taxon = r.tax_id != null && /^\d+$/.test(String(r.tax_id)) ? String(r.tax_id) : '';
    if (!name || !taxon) continue;
    if (String(r.rank ?? '').toUpperCase() !== 'SPECIES') {
      strains.push(name);
      continue;
    }
    if (seen.has(taxon)) continue;
    seen.add(taxon);
    hits.push({ name, common: typeof r.common_name === 'string' ? r.common_name.trim() : '', taxon });
  }
  return { hits, total: hits.length, strains };
}

/** One request to NCBI Taxonomy for `text`. Rejects with LookupError (the status, or "No answer": a network failure,
 *  no answer in `timeout` ms, an unreadable answer); with the signal's AbortError when `signal` stops it. */
export async function lookupSpecies(text: string, opts: { fetch?: typeof fetch; signal?: AbortSignal; timeout?: number } = {}): Promise<Lookup> {
  const f = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => ((timedOut = true), ctl.abort()), opts.timeout ?? LOOKUP_TIMEOUT_MS);
  const stop = () => ctl.abort();
  opts.signal?.addEventListener('abort', stop);
  try {
    let res: Response;
    try {
      // a simple GET (no custom header: no preflight); no cookies, no referrer
      res = await f(`${NCBI_SUGGEST}${encodeURIComponent(text.trim())}?tax_rank_filter=species`, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ctl.signal });
    } catch (e) {
      if (opts.signal?.aborted && !timedOut) throw e;
      throw new LookupError(TAXON_TEXT.noAnswer);
    }
    if (!res.ok) throw new LookupError(`${res.status} ${res.statusText || STATUS[res.status] || ''}`.trim());
    let json: unknown;
    try {
      json = await res.json();
    } catch (e) {
      if (opts.signal?.aborted && !timedOut) throw e;
      throw new LookupError(TAXON_TEXT.noAnswer);
    }
    return readSuggest(json);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', stop);
  }
}
