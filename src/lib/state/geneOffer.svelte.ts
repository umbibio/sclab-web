// The gene info offer (docs/contracts/gene-info.md §3): the quiet note "Genes are IDs without names" (Data › Genes, the
// Genes tab, the gene search's footer; ui/geneinfo/GeneInfoNote.svelte) and the Add gene info dialog's hosted rows
// (ui/geneinfo/AddGeneInfoDialog.svelte; the catalog: geneCatalog.ts). The note's × hides it for that dataset, kept in
// this browser (localStorage, by dataset name; the dataset itself is not changed).
import { FILES_TEXT } from '../files';
import { downloadTable, fetchCatalog, GENE_OFFER_TEXT as T, hostedMeta, rankCatalog, type CatalogEntry, type CatalogMatch } from '../geneCatalog';
import { dataset } from './dataset.svelte';
import { files } from './files.svelte';
import { geneInfoUi } from './geneInfo.svelte';
import { geneLabels } from './geneLabels.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';

const HIDE_KEY = 'sclab.geneInfoNote.hidden';
const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];

function readHidden(): string[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(HIDE_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

class GeneOffer {
  /** datasets (by name) whose note was closed */
  hidden = $state.raw<string[]>(readHidden());
  /** the dialog: 'idle' until it loads, 'loading', then 'ready' */
  status = $state<'idle' | 'loading' | 'ready'>('idle');
  /** the hosted rows, the best match first (≥ 50%) */
  rows = $state.raw<CatalogMatch[]>([]);
  /** one line: the catalog or a download failed */
  error = $state('');
  /** the row being downloaded (its id) and its progress line */
  using = $state<string | null>(null);
  progress = $state('');
  private seq = 0;

  private get name(): string {
    return dataset.summary?.name ?? '';
  }

  /** Genes are ids and no column gives names, and the note wasn't closed for this dataset. */
  get show(): boolean {
    return !!dataset.summary?.n_vars && geneLabels.kind !== 'symbol' && !geneLabels.cols.names && !this.hidden.includes(this.name);
  }

  /** The note's ×: not for this dataset again (in this browser). */
  hide() {
    const n = this.name;
    if (!n || this.hidden.includes(n)) return;
    this.hidden = [...this.hidden, n];
    try {
      globalThis.localStorage?.setItem(HIDE_KEY, JSON.stringify(this.hidden));
    } catch {
      // private mode: hidden for this session
    }
  }

  /** "Add gene info…" */
  open() {
    geneInfoUi.openAdd();
  }

  /** The dialog opened (a click): read the catalog (none configured: no rows, nothing fetched) and match it. */
  async load() {
    const n = ++this.seq;
    this.status = 'loading';
    this.error = '';
    this.rows = [];
    try {
      const entries = await fetchCatalog();
      let rows: CatalogMatch[] = [];
      if (entries.length && dataset.summary) {
        const v = await runtime.backend.call('var.labels', { names: null, descs: null, alt: null });
        rows = rankCatalog(entries, v.ids);
      }
      if (n !== this.seq) return;
      this.rows = rows;
    } catch (e) {
      if (n === this.seq) this.error = T.cantLoad(firstLine(e));
    } finally {
      if (n === this.seq) this.status = 'ready';
    }
  }

  /** "Use": download (progress), check its sha256, save it to Files (Gene info, the genome tag, the license and
   *  citation as its meta), then open Attach gene info with it picked. */
  async use(e: CatalogEntry) {
    if (this.using) return;
    this.using = e.id;
    this.error = '';
    this.progress = FILES_TEXT.downloading(e.file, 0, e.size || null);
    try {
      const bytes = await downloadTable(e, (done, total) => (this.progress = FILES_TEXT.downloading(e.file, done, total)));
      const r = await files.call('files.add', { file: new Blob([bytes]), name: e.file, kind: 'gene_table' });
      const sha = r.file.sha256;
      const hosted = hostedMeta(e);
      await files.call('files.set_meta', { sha256: sha, meta: { ...(r.file.meta ?? {}), hosted } });
      await files.call('files.set_organisms', { sha256: sha, organisms: [e.genome] });
      await files.load();
      const f = files.list.find((x) => x.sha256 === sha) ?? r.file;
      if (!geneInfoUi.openAttach(f.path, hosted)) this.error = T.noStep;
    } catch (err) {
      this.error = FILES_TEXT.cantDownload(e.file, firstLine(err));
    } finally {
      this.using = null;
      this.progress = '';
    }
  }

  /** tests */
  reset() {
    this.seq++;
    this.status = 'idle';
    this.rows = [];
    this.error = '';
    this.using = null;
    this.progress = '';
  }
}

export const geneOffer = new GeneOffer();
