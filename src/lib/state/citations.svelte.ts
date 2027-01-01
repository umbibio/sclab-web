// The Citations tab (History & tables): the open dataset's references (`citations.list`, sclab_web.citations) in two
// sections, Methods and Software, the History runs that used each (chips that open History on the row), Copy all,
// Download .bib / .ris, and the History rows' "References: Wolf 2018 · Wolock 2019" links back to an entry.
import { baseName, saveText } from '../download';
import type { CitationEntry, CitationList, CitationUse } from '../backend';
import { hostedSources } from '../geneCatalog';
import { dataset } from './dataset.svelte';
import { files } from './files.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The tab's words, in one place (designer's spec, 2026-12-15). */
export const CIT = {
  tab: (n: number) => `Citations · ${n}`,
  summary: (refs: number, from: number) => (from ? `${plural(refs, 'reference', 'references')} · from ${plural(from, 'step', 'steps')}` : plural(refs, 'reference', 'references')),
  noMethods: 'Methods appear as steps run',
  methods: 'Methods',
  software: 'Software',
  /** an example dataset's reference (state/examples.svelte.ts) */
  data: 'Data',
  section: (label: string, n: number) => `${label} · ${n}`,
  preprint: 'Preprint',
  usedBy: 'Used by',
  copyAll: 'Copy all',
  download: 'Download',
  bib: 'BibTeX (.bib)',
  ris: 'RIS (.ris)',
  copyRef: 'Copy reference',
  copyBib: 'Copy BibTeX',
  copied: 'Copied',
  copiedAll: (n: number) => `Copied ${plural(n, 'reference', 'references')}`,
  blocked: "Can't copy · clipboard blocked",
  refs: 'References:',
  /** a chip: "Preprocess · HVG seurat_v3", a merged dataset's parent's run "pbmc-12k · Preprocess" */
  /** a parent's run: not a row in this History */
  parentTip: (parent: string) => `Ran in ${parent} · not in this History`,
  cantDownload: (error: string) => `Can't download · ${error}`,
  chip: (label: string, option: string | null, parent: string | null) => [parent, label, option].filter(Boolean).join(' · '),
  /** a History row's reference: first author's family name and year */
  short: (e: Pick<CitationEntry, 'authors_short' | 'year'>) => `${e.authors_short} ${e.year}`,
  file: (dataset: string | undefined, ext: 'bib' | 'ris') => `${baseName(dataset)}-references.${ext}`,
};

export const FORMATS = {
  bib: { format: 'bibtex', mime: 'application/x-bibtex' },
  ris: { format: 'ris', mime: 'application/x-research-info-systems' },
} as const;

/** How long a row or an entry stays highlighted after a link to it. */
const FLASH_MS = 2400;

/** "doi.org/10.1038/…" (the link's text): the DOI, else the URL without its scheme, else null. */
export function refLink(e: Pick<CitationEntry, 'doi' | 'url'>): { href: string; text: string } | null {
  if (e.doi) return { href: `https://doi.org/${e.doi}`, text: `doi.org/${e.doi}` };
  if (e.url) return { href: e.url, text: e.url.replace(/^[a-z]+:\/\//i, '').replace(/\/$/, '') };
  return null;
}

/** sclab's formatted text split around "(year)", so that a tag can follow the year. */
export function splitAtYear(e: Pick<CitationEntry, 'text' | 'year'>): [string, string] {
  const y = `(${e.year})`;
  const i = e.text.indexOf(y);
  return i < 0 ? [e.text, ''] : [e.text.slice(0, i + y.length), e.text.slice(i + y.length)];
}

class Citations {
  list = $state<CitationList | null>(null);
  error = $state<string | null>(null);
  /** History index to highlight (a chip was followed) */
  focusRow = $state<number | null>(null);
  /** reference key to highlight (a History row's link was followed) */
  focusKey = $state<string | null>(null);
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly data = $derived((this.list?.entries ?? []).filter((e) => e.section === 'data'));
  readonly methods = $derived((this.list?.entries ?? []).filter((e) => e.section === 'methods'));
  readonly software = $derived((this.list?.entries ?? []).filter((e) => e.section === 'software'));
  /** the tab's label: "Citations · 9", plain "Citations" until loaded */
  readonly tabLabel = $derived(this.list ? CIT.tab(this.list.count) : 'Citations');
  /** References by History index (this dataset's runs; a parent's runs have no row here), in the tab's order */
  readonly byRow = $derived.by(() => {
    const m = new Map<number, CitationEntry[]>();
    for (const e of this.list?.entries ?? []) {
      for (const u of e.used_by) {
        if (u.index === null || u.parent) continue;
        const l = m.get(u.index) ?? [];
        if (!l.includes(e)) l.push(e);
        m.set(u.index, l);
      }
    }
    return m;
  });

  /** Fetch the list for the open dataset (after an open and after each change of the data). */
  async load(): Promise<CitationList | null> {
    const n = ++this.seq;
    try {
      const r = await runtime.backend.call('citations.list', { hosted: hostedSources(files.list) });
      if (n === this.seq) {
        this.list = r;
        this.error = null;
      }
      return r;
    } catch (e) {
      const info = toErrorInfo(e);
      if (n === this.seq && info.type !== 'Stopped') this.error = `${info.type}: ${info.message.split('\n')[0]}`;
      return null;
    }
  }

  reset() {
    this.seq++;
    this.list = null;
    this.error = null;
  }

  /** A chip's text: the run's step label (as History shows it) and its option; a parent's run starts with its name. */
  chipLabel(u: CitationUse): string {
    if (u.temporary) return u.step; // the viewer's temporary analysis: its name
    return CIT.chip(steps.historyLabel(u.step, u.slot, u.slot_label), u.option, u.parent);
  }

  /** "Copy all": the formatted references, Data, Methods then Software, a blank line between them. */
  allText(): string {
    return [...this.data, ...this.methods, ...this.software].map((e) => e.text).join('\n\n');
  }

  async copyAll(): Promise<boolean> {
    const n = this.list?.count ?? 0;
    return this.copy(this.allText(), CIT.copiedAll(n));
  }

  async copyEntry(e: CitationEntry, what: 'text' | 'bibtex'): Promise<boolean> {
    return this.copy(what === 'text' ? e.text : e.bibtex, CIT.copied);
  }

  private async copy(text: string, done: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      toasts.push('info', done);
      return true;
    } catch {
      toasts.push('error', CIT.blocked);
      return false;
    }
  }

  /** Download .bib or .ris ("<dataset>-references.bib"): the backend's export, in the tab's order. */
  async download(ext: 'bib' | 'ris'): Promise<string | null> {
    const f = FORMATS[ext];
    try {
      const text = await runtime.backend.call('citations.export', { format: f.format, hosted: hostedSources(files.list) });
      const name = CIT.file(dataset.summary?.name, ext);
      saveText(name, text, f.mime);
      return name;
    } catch (e) {
      const info = toErrorInfo(e);
      toasts.push('error', CIT.cantDownload(info.message.split('\n')[0]));
      return null;
    }
  }

  /** A chip: open History and highlight the run's row. */
  openRow(index: number) {
    this.focusKey = null;
    this.focusRow = index;
    ui.secTab = 'history';
    this.flash();
  }

  /** A History row's reference: open Citations and highlight its entry. */
  openEntry(key: string) {
    this.focusRow = null;
    this.focusKey = key;
    ui.secTab = 'citations';
    this.flash();
  }

  private flash() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.focusRow = null;
      this.focusKey = null;
    }, FLASH_MS);
  }
}

export const citations = new Citations();
