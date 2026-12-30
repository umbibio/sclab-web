// The gene info offer (docs/contracts/gene-info.md §3): the quiet note "Genes are IDs without names" (Data › Genes, the
// Genes tab, the gene search's footer; ui/geneinfo/GeneInfoNote.svelte); its "Add gene info…" opens the Attach gene
// info step panel, whose Gene info select lists the hosted releases (specs gene-aliases.md; the Add gene info dialog
// is gone). The note's × hides it for that dataset, kept in this browser (localStorage, by dataset name; the dataset
// itself is not changed).
import { dataset } from './dataset.svelte';
import { geneInfoUi } from './geneInfo.svelte';
import { geneLabels } from './geneLabels.svelte';

const HIDE_KEY = 'sclab.geneInfoNote.hidden';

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

  /** "Add gene info…": the Attach gene info step panel (specs gene-aliases.md decision 2) */
  open() {
    geneInfoUi.openAttach();
  }
}

export const geneOffer = new GeneOffer();
