// Gene info's shared UI state (docs/contracts/gene-info.md): the Make gene table and Add gene info dialogs (opened from
// Files, Attach gene info's "From GFF/GTF…", the IDs note's "Add gene info…"), and opening Attach gene info with a table
// picked. The dialogs: ui/geneinfo/GeneInfoDialogs.svelte (mounted once in App.svelte).
import { steps } from './steps.svelte';
import { ui } from './ui.svelte';

export const GENE_INFO_STEP = 'attach_gene_info';

/** The GFF / GTF a gene table is made from: a library file (its path, fingerprint) or, on a kernel, a server file (its
 *  contents path, `sha256` null until known); `tags`: its genome tags (copied to the table). */
export interface MakeSource {
  path: string;
  name: string;
  sha256: string | null;
  tags: string[];
  /** a server file (kernel): the table is saved to the server too */
  server?: boolean;
}

class GeneInfoUi {
  /** Make gene table: its source, and whether it was opened from Attach gene info (Save and attach then picks it) */
  make = $state.raw<{ source: MakeSource | null; fromAttach: boolean; onMade?: (path: string) => void } | null>(null);
  /** Add gene info is open */
  add = $state(false);

  /** Make gene table on `source` (null: choose a GFF / GTF in the dialog) */
  openMake(source: MakeSource | null, fromAttach = false, onMade?: (path: string) => void) {
    this.add = false;
    this.make = { source, fromAttach, ...(onMade ? { onMade } : {}) };
  }

  closeMake() {
    this.make = null;
  }

  openAdd() {
    this.make = null;
    this.add = true;
  }

  closeAdd() {
    this.add = false;
  }

  /** Attach gene info's item key ('' when sclab lists no such step) */
  get key(): string {
    return steps.items.find((i) => i.step.name === GENE_INFO_STEP)?.key ?? '';
  }

  /** Set Attach gene info's table to library path `path`; the ID column and the columns follow their defaults again
   *  (the new table's best ID column, all its columns). */
  pickTable(path: string) {
    const k = this.key;
    if (!k) return;
    steps.unsetValue(k, 'id_column');
    steps.unsetValue(k, 'columns');
    steps.setValue(k, 'path', path);
  }

  /** Open Attach gene info's panel; with `path`, that table picked. false: no such step here. */
  openAttach(path?: string): boolean {
    const k = this.key;
    if (!k) return false;
    if (path) this.pickTable(path);
    this.make = null;
    this.add = false;
    ui.section = 'analyze';
    steps.pick(k);
    return true;
  }
}

export const geneInfoUi = new GeneInfoUi();
