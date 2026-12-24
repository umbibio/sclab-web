// The mock backend's Enrichment results (sclab.tools.enrichment's table, synthetic): a run makes a deterministic table
// of GO-like terms × lists (Enrichment.dc.html makeRows: three list profiles with their significant terms, the others
// not), stored under enrichment[_<name>] (numbered when taken, as sclab's step); `enrichment.view`, `.top` and `.table`
// answer as the rpc does (docs/contracts/enrichment.md, protocol.ts). Genes are the mock dataset's (its MOCK_GENES-like
// names and Gene00015 …), so a gene chip opens a gene the mock has. Synthetic data only.
import { BackendError, type EnrichmentInfo, type EnrichmentRow, type EnrichmentView, type ParamsOf, type ResultInfo, type ResultOf } from './protocol';

/** sclab.tools.enrichment.COLUMNS, in order. */
export const ENRICHMENT_COLUMNS = [
  'method', 'list', 'direction', 'effect', 'collection', 'set_id', 'set_name', 'k', 'n', 'K', 'N', 'size', 'odds_ratio', 'ES', 'NES',
  'p', 'q', 'q_global', 'significant', 'leaf', 'genes', 'leading_edge', 'rank_metric',
] as const;

type Cell = string | number | boolean | null;
type Stored = Record<(typeof ENRICHMENT_COLUMNS)[number], Cell>;

/** The mock dataset's first genes (mock.ts MOCK_GENES), then its Gene00015 … */
const NAMED = ['CD3E', 'CD8A', 'MS4A1', 'LYZ', 'NKG7', 'GNLY', 'CD14', 'FCGR3A', 'PPBP', 'IL7R', 'CCR7', 'S100A8', 'HBB', 'CST3', 'FCER1A'];
const gene = (i: number) => NAMED[i] ?? `Gene${String(i).padStart(5, '0')}`;
/** `n` genes of a term: `named` of the named ones, then numbered ones from `seed`. */
const genesOf = (seed: number, n: number, named: number[] = []) => [...named.map(gene), ...Array.from({ length: n - named.length }, (_, i) => gene(15 + ((seed * 97 + i * 13) % 1900)))];

/** [key, family, name, GO id, set size, genes]; family "a" the first GO collection's terms, "b" the second's. */
const TERMS: [string, 'a' | 'b', string, string, number, string[]][] = [
  ['infl', 'a', 'inflammatory response', 'GO:0006954', 180, genesOf(1, 12, [3, 6, 11])],
  ['ifng', 'a', 'response to type II interferon', 'GO:0034341', 92, genesOf(2, 10, [4, 5])],
  ['ifn1', 'a', 'type I interferon-mediated signaling pathway', 'GO:0060337', 64, genesOf(3, 8)],
  ['virus', 'a', 'defense response to virus', 'GO:0051607', 160, genesOf(4, 9, [4])],
  ['cyto', 'a', 'cytokine-mediated signaling pathway', 'GO:0019221', 240, genesOf(5, 9, [9, 10])],
  ['nfkb', 'a', 'positive regulation of NF-kappaB transcription factor activity', 'GO:0051092', 150, genesOf(6, 7)],
  ['lps', 'a', 'response to lipopolysaccharide', 'GO:0032496', 210, genesOf(7, 7, [6, 11])],
  ['mhc1', 'a', 'antigen processing and presentation of peptide antigen via MHC class I', 'GO:0002474', 40, genesOf(8, 7, [1])],
  ['reginfl', 'a', 'regulation of inflammatory response', 'GO:0050727', 260, genesOf(9, 5)],
  ['viralrep', 'a', 'negative regulation of viral genome replication', 'GO:0045071', 50, genesOf(10, 5)],
  ['apop', 'a', 'negative regulation of apoptotic process', 'GO:0043066', 480, genesOf(11, 6)],
  ['div', 'a', 'cell division', 'GO:0051301', 320, genesOf(12, 12)],
  ['mitcc', 'a', 'mitotic cell cycle', 'GO:0000278', 260, genesOf(13, 8)],
  ['dnarep', 'a', 'DNA replication', 'GO:0006260', 140, genesOf(14, 10)],
  ['chrseg', 'a', 'chromosome segregation', 'GO:0007059', 190, genesOf(15, 6)],
  ['kinet', 'a', 'kinetochore assembly', 'GO:0051382', 30, genesOf(16, 5)],
  ['spindle', 'a', 'mitotic spindle organization', 'GO:0007052', 110, genesOf(17, 5)],
  ['dnarepair', 'a', 'DNA repair', 'GO:0006281', 480, genesOf(18, 4)],
  ['g1s', 'a', 'G1/S transition of mitotic cell cycle', 'GO:0000082', 90, genesOf(19, 5)],
  ['cohes', 'a', 'sister chromatid cohesion', 'GO:0007062', 60, genesOf(20, 4)],
  ['ctrans', 'a', 'cytoplasmic translation', 'GO:0002181', 110, genesOf(21, 5)],
  ['ecm', 'a', 'extracellular matrix organization', 'GO:0030198', 280, genesOf(22, 7)],
  ['coll', 'a', 'collagen fibril organization', 'GO:0030199', 48, genesOf(23, 5)],
  ['hypox', 'a', 'cellular response to hypoxia', 'GO:0071456', 150, genesOf(24, 10, [12])],
  ['glyc', 'a', 'glycolytic process', 'GO:0006096', 52, genesOf(25, 9)],
  ['cglyc', 'a', 'canonical glycolysis', 'GO:0061621', 28, genesOf(26, 7)],
  ['unf', 'a', 'response to unfolded protein', 'GO:0006986', 120, genesOf(27, 7)],
  ['chol', 'a', 'cholesterol biosynthetic process', 'GO:0006695', 40, genesOf(28, 8)],
  ['angio', 'a', 'angiogenesis', 'GO:0001525', 230, genesOf(29, 5)],
  ['migr', 'a', 'positive regulation of cell migration', 'GO:0030335', 300, genesOf(30, 4)],
  ['er', 'a', 'response to endoplasmic reticulum stress', 'GO:0034976', 160, genesOf(31, 6)],
  ['wnt', 'a', 'Wnt signaling pathway', 'GO:0016055', 320, genesOf(32, 2)],
  ['axon', 'a', 'axon guidance', 'GO:0007411', 210, genesOf(33, 2)],
  ['fao', 'a', 'fatty acid beta-oxidation', 'GO:0006635', 70, genesOf(34, 2)],
  ['splice', 'a', 'mRNA splicing, via spliceosome', 'GO:0000398', 300, genesOf(35, 2)],
  ['autoph', 'a', 'autophagy', 'GO:0006914', 260, genesOf(36, 2)],
  ['cilium', 'a', 'cilium assembly', 'GO:0060271', 230, genesOf(37, 1)],
  ['synap', 'a', 'chemical synaptic transmission', 'GO:0007268', 390, genesOf(38, 1)],
  ['ubiq', 'a', 'protein ubiquitination', 'GO:0016567', 470, genesOf(39, 3)],
  ['b_trans', 'b', 'translation', 'GO:0006412', 210, genesOf(40, 11)],
  ['b_ptrans', 'b', 'protein transport', 'GO:0015031', 180, genesOf(41, 8)],
  ['b_prot', 'b', 'proteolysis', 'GO:0006508', 210, genesOf(42, 7)],
  ['b_phos', 'b', 'protein phosphorylation', 'GO:0006468', 160, genesOf(43, 8)],
  ['b_mt', 'b', 'microtubule-based movement', 'GO:0007018', 44, genesOf(44, 6)],
  ['b_carb', 'b', 'carbohydrate metabolic process', 'GO:0005975', 90, genesOf(45, 6)],
  ['b_rna', 'b', 'RNA processing', 'GO:0006396', 150, genesOf(46, 6)],
  ['b_dna', 'b', 'DNA replication', 'GO:0006260', 60, genesOf(47, 7)],
  ['b_glyc', 'b', 'glycolytic process', 'GO:0006096', 24, genesOf(48, 6)],
  ['b_tm', 'b', 'transmembrane transport', 'GO:0055085', 190, genesOf(49, 3)],
  ['b_fa', 'b', 'fatty acid biosynthetic process', 'GO:0006633', 30, genesOf(50, 2)],
  ['b_trna', 'b', 'tRNA aminoacylation for protein translation', 'GO:0006418', 36, genesOf(51, 2)],
];

/** Profiles of the lists that have significant terms (A, B, C), their terms in rank order (board PROFILES). */
const PROFILES: Record<string, string[]> = {
  A: ['ifng', 'ifn1', 'virus', 'infl', 'cyto', 'nfkb', 'mhc1', 'b_trans', 'viralrep', 'b_ptrans', 'lps', 'b_prot', 'reginfl', 'b_phos', 'apop', 'b_mt', 'b_carb', 'b_rna'],
  B: ['div', 'mitcc', 'dnarep', 'chrseg', 'spindle', 'kinet', 'b_dna', 'g1s', 'cohes', 'dnarepair', 'ecm', 'coll', 'ctrans', 'b_mt'],
  C: ['hypox', 'glyc', 'cglyc', 'unf', 'er', 'b_glyc', 'chol', 'angio', 'b_carb', 'migr'],
};
const Q0: Record<string, number> = { A: 14, B: 11, C: 9 };
const NONLEAF: Record<string, Record<string, 1>> = { A: { cyto: 1, virus: 1 }, B: { mitcc: 1 }, C: { glyc: 1 } };
const NEG_NES: Record<string, Record<string, 1>> = { B: { ecm: 1, coll: 1 } };

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

type Coll = EnrichmentInfo['collections'][number] & { go: boolean };

/** The collections a run tests: params.collections as objects ({id, name, component|genome, source}) or ids. */
function collectionsOf(v: unknown): Coll[] {
  const shortOf = (name: string) =>
    /biological.process/i.test(name) ? 'GO BP' : /molecular.function/i.test(name) ? 'GO MF' : /cellular.component/i.test(name) ? 'GO CC' : name;
  const list = Array.isArray(v) ? v : [];
  const out: Coll[] = [];
  for (const c of list) {
    const id = isObj(c) ? String(c.id ?? '') : typeof c === 'string' ? c : '';
    if (!id || out.some((x) => x.id === id)) continue;
    const name = isObj(c) && typeof c.name === 'string' && c.name ? c.name : id;
    const comp = isObj(c) ? (c.component ?? c.genome ?? null) : null;
    const short = isObj(c) && typeof c.short === 'string' && c.short ? c.short : shortOf(name);
    const src = isObj(c) && isObj(c.source) ? c.source : null;
    out.push({ id, name, short, component: typeof comp === 'string' ? comp : null, go: short.startsWith('GO ') || src?.kind === 'gaf' || /^go[_:]/i.test(id) });
  }
  if (out.length) return out;
  return [
    { id: 'go_bp:builtin:GRCh38', name: 'GO · biological process', short: 'GO BP', component: 'builtin:GRCh38', go: true },
    { id: 'go_bp:builtin:ME49', name: 'GO · biological process', short: 'GO BP', component: 'builtin:ME49', go: true },
  ];
}

const store = new Map<string, { info: ResultInfo; rows: Stored[] }>();

/** Run the mock Enrichment step: the table for `params` (sclab's Enrichment params: method, de_key, contrasts,
 *  direction, alternative, rank_by, nperm, seed, min_size, max_size, alpha, name, collections, gene_lists) of the DE
 *  result `de` (null: gene lists), stored as a result. Returns its key, info and significant count. */
export function mockEnrichmentRun(
  params: Record<string, unknown>,
  de: { key: string; group_key: string | null; groups: string[] } | null,
  historyId: number | null = null,
): { key: string; info: ResultInfo; nSig: number } {
  const gsea = params.method === 'gsea';
  const alpha = num(params.alpha, 0.05);
  const minSize = num(params.min_size, gsea ? 15 : 3);
  const maxSize = num(params.max_size, gsea ? 500 : 0);
  const colls = collectionsOf(params.collections);
  // the lists: gene lists by name, else the DE result's contrasts (ORA: × up/down)
  const gl = params.gene_lists;
  const glNames = isObj(gl) ? Object.keys(gl) : Array.isArray(gl) ? gl.map(String) : [];
  const fromLists = glNames.length > 0 || !de;
  type L = EnrichmentInfo['lists'][number] & { prof: string; rank: number };
  const lists: L[] = [];
  if (fromLists) glNames.forEach((name, i) => lists.push({ id: name, list: name, direction: null, prof: ['C', 'B', 'A'][i % 3], rank: Math.floor(i / 3) }));
  else {
    const want = Array.isArray(params.contrasts) && params.contrasts.length ? params.contrasts.map(String) : de!.groups;
    const cs = de!.groups.filter((g) => want.includes(g));
    const dirs = gsea ? [null] : params.direction === 'up' || params.direction === 'down' ? [params.direction] : ['up', 'down'];
    cs.forEach((c, i) => {
      for (const d of dirs) lists.push({ id: d ? `${c}|${d}` : c, list: c, direction: d as 'up' | 'down' | null, prof: d === 'down' ? '' : ['A', 'B', 'C'][i % 3], rank: Math.floor(i / 3) });
    });
  }
  // the sets of each collection: the first GO collection the "a" terms, the next the "b" terms; a custom one, itself
  let goSeen = 0;
  const sets: { coll: Coll; key: string; id: string; name: string; K: number; genes: string[] }[] = [];
  for (const c of colls) {
    if (c.go) {
      const fam = goSeen++ % 2 === 0 ? 'a' : 'b';
      for (const t of TERMS) if (t[1] === fam) sets.push({ coll: c, key: t[0], id: t[3], name: t[2], K: t[4], genes: t[5] });
    } else sets.push({ coll: c, key: `custom:${c.id}`, id: c.id, name: c.name, K: 24, genes: genesOf(60, 5) });
  }
  const inSize = (K: number) => K >= minSize && (!maxSize || K <= maxSize);
  const rows: Stored[] = [];
  lists.forEach((L, li) => {
    const prof = PROFILES[L.prof] ?? [];
    const n = prof.length;
    for (const t of sets) {
      if (!inSize(t.K)) continue;
      const i = prof.indexOf(t.key);
      const h = hash01(L.id + t.key);
      const custom = t.key.startsWith('custom:');
      let sigP = i >= 0 && !custom;
      let q: number, qAll: number, k: number;
      if (custom) {
        q = [0.21, 0.64, 0.88][li % 3];
        qAll = q;
        k = [3, 2, 1][li % 3];
        sigP = false;
      } else if (sigP) {
        q = 10 ** -(Math.max(4, Q0[L.prof] - 2 * L.rank) - i * 0.6) * (1 + h * 2);
        qAll = Math.min(1, q * 2.4);
        k = t.genes.length;
      } else {
        q = 0.08 + h * 0.9;
        qAll = Math.min(1, q * 1.08 + 0.01);
        k = Math.min(t.genes.length, 1 + Math.floor(h * 3));
      }
      const eff = gsea
        ? sigP
          ? (1.5 + (n - i) * 0.06) * (NEG_NES[L.prof]?.[t.key] ? -1 : 1)
          : (h - 0.5) * 2.4
        : sigP
          ? 2.4 + (n - i) * 0.4
          : 0.6 + h * 1.1;
      const sig = qAll < alpha;
      const go = /^GO:/.test(t.id);
      const le = gsea ? Math.max(1, sigP ? Math.ceil(t.genes.length * 0.75) : k) : 0;
      rows.push({
        method: gsea ? 'gsea' : 'ora',
        list: L.list,
        direction: L.direction,
        effect: null,
        collection: t.coll.id,
        set_id: t.id,
        set_name: t.name,
        k: gsea ? null : k,
        n: gsea ? null : 200,
        K: gsea ? null : t.K,
        N: gsea ? null : 2000,
        size: gsea ? t.K : null,
        odds_ratio: gsea ? null : +eff.toFixed(3),
        ES: gsea ? +(eff * 0.4).toFixed(3) : null,
        NES: gsea ? +eff.toFixed(3) : null,
        p: q / 3,
        q,
        q_global: qAll,
        significant: sig,
        leaf: go ? sig && !NONLEAF[L.prof]?.[t.key] : null,
        genes: gsea ? '' : t.genes.slice(0, k).join(';'),
        leading_edge: gsea ? t.genes.slice(0, le).join(';') : '',
        rank_metric: gsea ? String(params.rank_by ?? 'signed_p') : null,
      });
    }
  });
  // the key and name, as sclab's step and the rpc: enrichment[_<name>], numbered when taken
  const name = String(params.name ?? '').trim();
  const base = name ? `enrichment_${name}` : 'enrichment';
  const taken = [...store.keys()].filter((k) => k.startsWith(base)).length;
  const key = store.has(base) ? `${base}_${taken + 1}` : base;
  const shorts = [...new Set(colls.map((c) => c.short))].join(' + ');
  // a repeated name: "Enrichment · ORA · GO BP (2)" (the rpc's _enrichment_results)
  const plain = name || `Enrichment · ${gsea ? 'GSEA' : 'ORA'} · ${shorts}`;
  const repeats = [...store.values()].filter((x) => x.info.name === plain || x.info.name.startsWith(`${plain} (`)).length;
  const label = repeats ? `${plain} (${repeats + 1})` : plain;
  const nSig = rows.filter((r) => r.significant).length;
  const kept = Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'collections' && k !== 'gene_lists'));
  const used = new Set(rows.map((r) => r.collection));
  const info: ResultInfo = {
    key,
    kind: 'enrichment',
    name: label,
    params: kept,
    history_id: historyId,
    time: new Date().toISOString(),
    groups: [],
    skipped: [],
    identities: [],
    n_rows: rows.length,
    columns: ENRICHMENT_COLUMNS.map((c) => ({ name: c, kind: typeof rows[0]?.[c] === 'number' ? 'number' : 'text' })),
    enrichment: {
      method: gsea ? 'gsea' : 'ora',
      alpha,
      n_tests: rows.length,
      n_sig: nSig,
      lists: lists.map(({ id, list, direction }) => ({ id, list, direction })),
      collections: colls.map(({ id, name, short, component }) => ({ id, name, short, component })),
      has_go: colls.some((c) => c.go && used.has(c.id)),
      de: fromLists ? null : { key: de!.key, group_key: de!.group_key },
    },
  };
  store.set(key, { info, rows });
  return { key, info, nSig };
}

/** Every mock Enrichment result, in run order (results.list adds them after the others). */
export function mockEnrichmentResults(): ResultInfo[] {
  return [...store.values()].map((r) => r.info);
}

/** `result.delete` of an Enrichment result: whether it was one. */
export function mockEnrichmentDelete(key: string): boolean {
  return store.delete(key);
}

/** Forget every result (a new dataset). */
export function mockEnrichmentReset() {
  store.clear();
}

function get(key: string) {
  const r = store.get(key);
  if (!r) throw new BackendError({ type: 'KeyError', message: `No enrichment result '${key}'` });
  return r;
}

/** A stored row as the view's row (EnrichmentRow): list id "list|direction" for an ORA DE list; genes split. */
function viewRow(r: Stored): EnrichmentRow {
  const split = (v: Cell) => (typeof v === 'string' && v ? v.split(';') : []);
  const n = (v: Cell) => (typeof v === 'number' ? v : null);
  return {
    list: r.direction ? `${r.list}|${r.direction}` : String(r.list),
    collection: String(r.collection),
    set_id: String(r.set_id),
    set_name: String(r.set_name),
    k: n(r.k),
    K: n(r.K),
    size: n(r.size),
    n_le: r.method === 'gsea' ? split(r.leading_edge).length : null,
    odds_ratio: n(r.odds_ratio),
    NES: n(r.NES),
    q: n(r.q),
    q_global: n(r.q_global),
    significant: r.significant === true,
    leaf: typeof r.leaf === 'boolean' ? r.leaf : null,
    genes: split(r.genes),
    leading_edge: split(r.leading_edge),
  };
}

const lq = (q: number) => -Math.log10(Math.max(q, 1e-300));

/** `enrichment.view`: the filtered, sorted page and the plot's numbers (the plot follows every filter but Significant
 *  only). */
export function mockEnrichmentView(p: ParamsOf<'enrichment.view'>): ResultOf<'enrichment.view'> {
  const { info, rows } = get(p.key);
  const e = info.enrichment!;
  const gsea = e.method === 'gsea';
  const q = (p.query ?? '').trim().toLowerCase();
  const all = rows.map(viewRow);
  const base = all.filter(
    (r) =>
      (p.list == null || r.list === p.list) &&
      (p.collection == null || r.collection === p.collection) &&
      (!p.leaf_only || r.leaf === true) &&
      (!q || r.set_name.toLowerCase().includes(q) || r.set_id.toLowerCase().includes(q)),
  );
  const kept = base.filter((r) => !p.significant_only || r.significant);
  const order = new Map(e.lists.map((l, i) => [l.id, i]));
  const val = (r: EnrichmentRow): number | string | null => {
    switch (p.sort) {
      case 'term':
        return r.set_name.toLowerCase();
      case 'list':
        return order.get(r.list) ?? 0;
      case 'genes':
        return gsea ? r.n_le : r.k;
      case 'effect':
        return gsea ? r.NES : r.odds_ratio;
      case 'q_global':
        return r.q_global;
      default:
        return r.q;
    }
  };
  const sign = p.desc ? -1 : 1;
  const sorted = [...kept].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1; // NA last
    } else if (x !== y) return sign * (x < y ? -1 : 1);
    return (a.q ?? Infinity) - (b.q ?? Infinity);
  });
  const offset = Math.max(0, p.offset ?? 0);
  const page = sorted.slice(offset, offset + Math.max(0, p.limit ?? 50));
  // the plot: the lists shown, the top 20 terms by their best q over the base rows
  const lists = e.lists.map((l) => l.id).filter((id) => p.list == null || id === p.list);
  const best = new Map<string, EnrichmentRow>();
  const at = new Map<string, EnrichmentRow>();
  for (const r of base) {
    const t = `${r.collection}|${r.set_id}`;
    at.set(`${r.list}|${t}`, r);
    const b = best.get(t);
    if (!b || (r.q ?? 1) < (b.q ?? 1)) best.set(t, r);
  }
  const top = [...best.values()].sort((a, b) => (a.q ?? 1) - (b.q ?? 1)).slice(0, 20);
  const kOf = (r: EnrichmentRow) => (gsea ? (r.n_le ?? 0) : (r.k ?? 0));
  const view: EnrichmentView = {
    total: kept.length,
    base: base.length,
    rows: page,
    dots: {
      lists,
      terms: top.map((r) => ({ collection: r.collection, set_id: r.set_id, set_name: r.set_name })),
      cells: top.map((t) =>
        lists.map((l) => {
          const r = at.get(`${l}|${t.collection}|${t.set_id}`);
          return r && r.q !== null ? { k: kOf(r), q: r.q, significant: r.significant } : null;
        }),
      ),
    },
    bars: lists.map((l) => ({
      list: l,
      rows: base
        .filter((r) => r.list === l && r.q !== null)
        .sort((a, b) => a.q! - b.q!)
        .slice(0, 8)
        .map((r) => ({ collection: r.collection, set_id: r.set_id, set_name: r.set_name, q: r.q!, significant: r.significant })),
    })),
    q_max: Math.max(1, Math.ceil(Math.max(1, ...base.map((r) => (r.q === null ? 0 : lq(r.q)))))),
    k_max: Math.max(1, ...base.map(kOf)),
  };
  return view;
}

/** `enrichment.top`: per list (in order) its `n` significant rows with the lowest q. */
export function mockEnrichmentTop(p: ParamsOf<'enrichment.top'>): ResultOf<'enrichment.top'> {
  const { info, rows } = get(p.key);
  const all = rows.map(viewRow);
  return {
    lists: info.enrichment!.lists.map((l) => ({
      id: l.id,
      rows: all
        .filter((r) => r.list === l.id && r.significant && r.q !== null)
        .sort((a, b) => a.q! - b.q!)
        .slice(0, p.n ?? 5)
        .map((r) => ({ collection: r.collection, set_id: r.set_id, set_name: r.set_name, q: r.q! })),
    })),
  };
}

/** `enrichment.table`: the table as stored (sclab's columns, genes ";"-joined), paged. */
export function mockEnrichmentTable(p: ParamsOf<'enrichment.table'>): ResultOf<'enrichment.table'> {
  const { rows } = get(p.key);
  const offset = Math.max(0, p.offset ?? 0);
  const limit = p.limit ?? rows.length;
  return { columns: [...ENRICHMENT_COLUMNS], rows: rows.slice(offset, offset + limit).map((r) => ENRICHMENT_COLUMNS.map((c) => r[c])), total: rows.length };
}
