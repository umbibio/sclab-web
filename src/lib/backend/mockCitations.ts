// The mock backend's citations.list / citations.export (sclab_web.citations): sclab's rendering of a few real
// references (sclab.citation, copied), attributed to the mock History's steps by a fixed map.
import type { CitationEntry, CitationList, CitationRef, CitationUse, ExampleMark, HistoryEntry } from './protocol';
import { MOCK_RESOURCE } from './mockDev76';

export const MOCK_REFS: Record<string, CitationRef> = {
  "sclab": {
    "key": "sclab",
    "kind": "software",
    "text": "Arriojas, A. (2025). SCLab: Interactive Single-Cell Analysis Toolkit. Zenodo. https://doi.org/10.5281/zenodo.23739925",
    "bibtex": "@misc{sclab,\n  author = {Arriojas, Argenis},\n  title = {{SCLab: Interactive Single-Cell Analysis Toolkit}},\n  howpublished = {Zenodo},\n  year = {2025},\n  doi = {10.5281/zenodo.23739925},\n  url = {https://github.com/umbibio/sclab}\n}",
    "ris": "TY  - COMP\nAU  - Arriojas, Argenis\nTI  - SCLab: Interactive Single-Cell Analysis Toolkit\nT2  - Zenodo\nPY  - 2025\nDO  - 10.5281/zenodo.23739925\nUR  - https://github.com/umbibio/sclab\nER  - ",
    "doi": "10.5281/zenodo.23739925",
    "url": "https://github.com/umbibio/sclab",
    "year": 2025,
    "title": "SCLab: Interactive Single-Cell Analysis Toolkit",
    "authors_short": "Arriojas"
  },
  "anndata": {
    "key": "anndata",
    "kind": "article",
    "text": "Virshup, I., Rybakov, S., Theis, F. J., Angerer, P., & Wolf, F. A. (2024). anndata: Access and store annotated data matrices. Journal of Open Source Software, 9(101), 4371. https://doi.org/10.21105/joss.04371",
    "bibtex": "@article{anndata,\n  author = {Virshup, Isaac and Rybakov, Sergei and Theis, Fabian J. and Angerer, Philipp and Wolf, F. Alexander},\n  title = {{anndata: Access and store annotated data matrices}},\n  journal = {Journal of Open Source Software},\n  year = {2024},\n  volume = {9},\n  number = {101},\n  pages = {4371},\n  doi = {10.21105/joss.04371}\n}",
    "ris": "TY  - JOUR\nAU  - Virshup, Isaac\nAU  - Rybakov, Sergei\nAU  - Theis, Fabian J.\nAU  - Angerer, Philipp\nAU  - Wolf, F. Alexander\nTI  - anndata: Access and store annotated data matrices\nT2  - Journal of Open Source Software\nPY  - 2024\nVL  - 9\nIS  - 101\nSP  - 4371\nDO  - 10.21105/joss.04371\nER  - ",
    "doi": "10.21105/joss.04371",
    "url": "https://doi.org/10.21105/joss.04371",
    "year": 2024,
    "title": "anndata: Access and store annotated data matrices",
    "authors_short": "Virshup"
  },
  "scanpy": {
    "key": "scanpy",
    "kind": "article",
    "text": "Wolf, F. A., Angerer, P., & Theis, F. J. (2018). SCANPY: large-scale single-cell gene expression data analysis. Genome Biology, 19, 15. https://doi.org/10.1186/s13059-017-1382-0",
    "bibtex": "@article{scanpy,\n  author = {Wolf, F. Alexander and Angerer, Philipp and Theis, Fabian J.},\n  title = {{SCANPY: large-scale single-cell gene expression data analysis}},\n  journal = {Genome Biology},\n  year = {2018},\n  volume = {19},\n  pages = {15},\n  doi = {10.1186/s13059-017-1382-0}\n}",
    "ris": "TY  - JOUR\nAU  - Wolf, F. Alexander\nAU  - Angerer, Philipp\nAU  - Theis, Fabian J.\nTI  - SCANPY: large-scale single-cell gene expression data analysis\nT2  - Genome Biology\nPY  - 2018\nVL  - 19\nSP  - 15\nDO  - 10.1186/s13059-017-1382-0\nER  - ",
    "doi": "10.1186/s13059-017-1382-0",
    "url": "https://doi.org/10.1186/s13059-017-1382-0",
    "year": 2018,
    "title": "SCANPY: large-scale single-cell gene expression data analysis",
    "authors_short": "Wolf"
  },
  "satija2015": {
    "key": "satija2015",
    "kind": "article",
    "text": "Satija, R., Farrell, J. A., Gennert, D., Schier, A. F., & Regev, A. (2015). Spatial reconstruction of single-cell gene expression data. Nature Biotechnology, 33(5), 495–502. https://doi.org/10.1038/nbt.3192",
    "bibtex": "@article{satija2015,\n  author = {Satija, Rahul and Farrell, Jeffrey A. and Gennert, David and Schier, Alexander F. and Regev, Aviv},\n  title = {{Spatial reconstruction of single-cell gene expression data}},\n  journal = {Nature Biotechnology},\n  year = {2015},\n  volume = {33},\n  number = {5},\n  pages = {495--502},\n  doi = {10.1038/nbt.3192}\n}",
    "ris": "TY  - JOUR\nAU  - Satija, Rahul\nAU  - Farrell, Jeffrey A.\nAU  - Gennert, David\nAU  - Schier, Alexander F.\nAU  - Regev, Aviv\nTI  - Spatial reconstruction of single-cell gene expression data\nT2  - Nature Biotechnology\nPY  - 2015\nVL  - 33\nIS  - 5\nSP  - 495\nEP  - 502\nDO  - 10.1038/nbt.3192\nER  - ",
    "doi": "10.1038/nbt.3192",
    "url": "https://doi.org/10.1038/nbt.3192",
    "year": 2015,
    "title": "Spatial reconstruction of single-cell gene expression data",
    "authors_short": "Satija"
  },
  "umap": {
    "key": "umap",
    "kind": "preprint",
    "text": "McInnes, L., Healy, J., & Melville, J. (2018). UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. arXiv, 1802.03426. https://doi.org/10.48550/arXiv.1802.03426",
    "bibtex": "@article{umap,\n  author = {McInnes, Leland and Healy, John and Melville, James},\n  title = {{UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction}},\n  journal = {arXiv},\n  year = {2018},\n  pages = {1802.03426},\n  doi = {10.48550/arXiv.1802.03426}\n}",
    "ris": "TY  - JOUR\nAU  - McInnes, Leland\nAU  - Healy, John\nAU  - Melville, James\nTI  - UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction\nT2  - arXiv\nPY  - 2018\nSP  - 1802.03426\nDO  - 10.48550/arXiv.1802.03426\nER  - ",
    "doi": "10.48550/arXiv.1802.03426",
    "url": "https://doi.org/10.48550/arXiv.1802.03426",
    "year": 2018,
    "title": "UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction",
    "authors_short": "McInnes"
  },
  "scrublet": {
    "key": "scrublet",
    "kind": "article",
    "text": "Wolock, S. L., Lopez, R., & Klein, A. M. (2019). Scrublet: Computational Identification of Cell Doublets in Single-Cell Transcriptomic Data. Cell Systems, 8(4), 281–291.e9. https://doi.org/10.1016/j.cels.2018.11.005",
    "bibtex": "@article{scrublet,\n  author = {Wolock, Samuel L. and Lopez, Romain and Klein, Allon M.},\n  title = {{Scrublet: Computational Identification of Cell Doublets in Single-Cell Transcriptomic Data}},\n  journal = {Cell Systems},\n  year = {2019},\n  volume = {8},\n  number = {4},\n  pages = {281--291.e9},\n  doi = {10.1016/j.cels.2018.11.005}\n}",
    "ris": "TY  - JOUR\nAU  - Wolock, Samuel L.\nAU  - Lopez, Romain\nAU  - Klein, Allon M.\nTI  - Scrublet: Computational Identification of Cell Doublets in Single-Cell Transcriptomic Data\nT2  - Cell Systems\nPY  - 2019\nVL  - 8\nIS  - 4\nSP  - 281\nEP  - 291.e9\nDO  - 10.1016/j.cels.2018.11.005\nER  - ",
    "doi": "10.1016/j.cels.2018.11.005",
    "url": "https://doi.org/10.1016/j.cels.2018.11.005",
    "year": 2019,
    "title": "Scrublet: Computational Identification of Cell Doublets in Single-Cell Transcriptomic Data",
    "authors_short": "Wolock"
  },
  "harmony": {
    "key": "harmony",
    "kind": "article",
    "text": "Korsunsky, I., Millard, N., Fan, J., Slowikowski, K., Zhang, F., Wei, K., Baglaenko, Y., Brenner, M., Loh, P.-r., & Raychaudhuri, S. (2019). Fast, sensitive and accurate integration of single-cell data with Harmony. Nature Methods, 16(12), 1289–1296. https://doi.org/10.1038/s41592-019-0619-0",
    "bibtex": "@article{harmony,\n  author = {Korsunsky, Ilya and Millard, Nghia and Fan, Jean and Slowikowski, Kamil and Zhang, Fan and Wei, Kevin and Baglaenko, Yuriy and Brenner, Michael and Loh, Po-ru and Raychaudhuri, Soumya},\n  title = {{Fast, sensitive and accurate integration of single-cell data with Harmony}},\n  journal = {Nature Methods},\n  year = {2019},\n  volume = {16},\n  number = {12},\n  pages = {1289--1296},\n  doi = {10.1038/s41592-019-0619-0}\n}",
    "ris": "TY  - JOUR\nAU  - Korsunsky, Ilya\nAU  - Millard, Nghia\nAU  - Fan, Jean\nAU  - Slowikowski, Kamil\nAU  - Zhang, Fan\nAU  - Wei, Kevin\nAU  - Baglaenko, Yuriy\nAU  - Brenner, Michael\nAU  - Loh, Po-ru\nAU  - Raychaudhuri, Soumya\nTI  - Fast, sensitive and accurate integration of single-cell data with Harmony\nT2  - Nature Methods\nPY  - 2019\nVL  - 16\nIS  - 12\nSP  - 1289\nEP  - 1296\nDO  - 10.1038/s41592-019-0619-0\nER  - ",
    "doi": "10.1038/s41592-019-0619-0",
    "url": "https://doi.org/10.1038/s41592-019-0619-0",
    "year": 2019,
    "title": "Fast, sensitive and accurate integration of single-cell data with Harmony",
    "authors_short": "Korsunsky"
  }
};

const DEFAULTS = ['sclab', 'anndata', 'scanpy'];

/** what each mock step records beyond the defaults (by the History's step description); Guided Pseudotime: the app's
 *  EXTRA (it cites sclab) */
const STEP_KEYS: Record<string, string[]> = {
  Preprocess: ['satija2015'],
  UMAP: ['umap'],
  'Doublet Detection': ['scrublet'],
  Integration: ['harmony'],
  'Guided Pseudotime': ['sclab'],
};

/** The citation keys of the built-in resources a run used (sclab dev76 `<prefix>_resource`): sclab records the
 *  resource's key for the run. */
function resourceKeys(params: Record<string, unknown> | null | undefined): string[] {
  return Object.entries(params ?? {}).flatMap(([k, v]) =>
    k.endsWith('_resource') && v === MOCK_RESOURCE.name && MOCK_RESOURCE.citation && MOCK_REFS[MOCK_RESOURCE.citation] ? [MOCK_RESOURCE.citation] : [],
  );
}

/** as sclab_web.citations.option */
export function mockOption(step: string, params: Record<string, unknown> | undefined): string | null {
  const p = params ?? {};
  const k = step.trim().toLowerCase().replace(/ /g, '_');
  if (k === 'preprocess') {
    const m = typeof p.hvg_methods === 'string' ? [p.hvg_methods] : Array.isArray(p.hvg_methods) ? p.hvg_methods.map(String) : [];
    return m.length ? `HVG ${m.join(' + ')}` : null;
  }
  if (k === 'doublet_detection' || k === 'integration') return p.flavor ? String(p.flavor) : null;
  if (k === 'differential_expression') return p.method ? String(p.method) : null;
  return null;
}

/** a merged dataset's parents: their runs that recorded references, by parent name */
export interface MockCiteParent {
  name: string;
  uses: { step: string; option: string | null; keys: string[] }[];
}

export function mockParent(name: string, history: HistoryEntry[]): MockCiteParent {
  const uses = history
    .filter((e) => (e.status ?? 'success') === 'success' && STEP_KEYS[e.step])
    .map((e) => ({ step: e.step, option: mockOption(e.step, e.params), keys: STEP_KEYS[e.step] }));
  return { name, uses };
}

function collect(history: HistoryEntry[], parents: MockCiteParent[]): CitationEntry[] {
  const uses = new Map<string, CitationUse[]>();
  const first = new Map<string, number>();
  const add = (k: string, u: CitationUse, order: number) => {
    if (!first.has(k)) first.set(k, order);
    uses.set(k, [...(uses.get(k) ?? []), u]);
  };
  parents.forEach((p, pi) =>
    p.uses.forEach((u, j) => u.keys.forEach((k) => add(k, { index: null, parent: p.name, step: u.step, option: u.option }, pi * 1000 + j))),
  );
  history.forEach((e, i) => {
    if ((e.status ?? 'success') !== 'success') return;
    for (const k of new Set([...(STEP_KEYS[e.step] ?? []), ...resourceKeys(e.params)])) add(k, { index: i, parent: null, step: e.step, slot: e.slot ?? null, slot_label: e.slot_label ?? null, option: mockOption(e.step, e.params) }, 1e6 + i);
  });
  DEFAULTS.forEach((k, j) => first.has(k) || first.set(k, 1e9 + j));
  const out = [...first.entries()].map(([k, order]): CitationEntry & { order: number } => {
    const r = MOCK_REFS[k];
    const software = r.kind === 'software' || DEFAULTS.includes(k);
    return { ...r, section: software ? 'software' : 'methods', used_by: uses.get(k) ?? [], legacy: false, order };
  });
  const methods = out.filter((e) => e.section === 'methods').sort((a, b) => a.order - b.order);
  const soft = out.filter((e) => e.section === 'software');
  const head = DEFAULTS.map((k) => soft.find((e) => e.key === k)!);
  const rest = soft.filter((e) => !DEFAULTS.includes(e.key)).sort((a, b) => a.text.localeCompare(b.text));
  return [...methods, ...head, ...rest].map(({ order: _, ...e }) => e);
}

/** An example dataset's Data reference, as sclab_web.citations._data_entry renders it. */
export function mockDataEntry(ex: ExampleMark): CitationEntry {
  const year = Number(ex.citation.match(/\b(19|20)\d\d\b/)?.[0]) || null;
  const bib: [string, string | null][] = [['title', `{${ex.name}}`], ['howpublished', ex.source], ['year', year ? String(year) : null], ['url', ex.source_url], ['note', ex.citation]];
  const ris: [string, string | null][] = [['TY', 'DATA'], ['TI', ex.name], ['PB', ex.source], ['PY', year ? String(year) : null], ['UR', ex.source_url], ['N1', ex.citation]];
  return {
    key: `data-${ex.id}`,
    kind: 'dataset',
    section: 'data',
    text: ex.citation,
    bibtex: `@misc{${ex.id},\n${bib.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`,
    ris: `${ris.filter(([, v]) => v).map(([t, v]) => `${t}  - ${v}`).join('\n')}\nER  - `,
    doi: null,
    url: ex.source_url,
    year,
    title: ex.name,
    authors_short: ex.source,
    used_by: [],
    legacy: false,
  };
}

export function mockCitations(history: HistoryEntry[], parents: MockCiteParent[], example: ExampleMark | null = null): CitationList {
  const entries = [...(example ? [mockDataEntry(example)] : []), ...collect(history, parents)];
  const steps = new Set(entries.flatMap((e) => e.used_by.map((u) => `${u.parent}:${u.index}`)));
  return { entries, count: entries.length, steps: steps.size };
}

export function mockCitationExport(history: HistoryEntry[], parents: MockCiteParent[], format: 'bibtex' | 'ris' | 'text', example: ExampleMark | null = null): string {
  if (!['bibtex', 'ris', 'text'].includes(format)) throw new Error(`format must be one of bibtex, ris, text, got ${format}`);
  return [...(example ? [mockDataEntry(example)] : []), ...collect(history, parents)].map((e) => e[format]).join('\n\n') + '\n';
}
