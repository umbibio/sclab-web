// The Genomes page (docs/contracts/genomes.md): the tree (Filter, chips All · Mine · Built-in), the selected entry's
// details (built-ins read-only with Duplicate to edit; the user's editable in place, saved on blur, with Delete and its
// usage), Add ▾ (Organism, Genome, Annotation release, From a GFF/GTF…, Import…, Export…) and the context buttons, the
// GFF/GTF dialog, Import's preview with its conflicts, Export. Rules: src/lib/genomes.ts; the store and the forms:
// state/genomes.svelte.ts.
import { saveText } from '../download';
import {
  applyImport,
  entryById,
  exportDoc,
  buildMatches,
  findGenome,
  GENOMES_TEXT as T,
  newId,
  ORIGIN,
  planImport,
  PRESETS,
  sniffLine,
  treeRows,
  type Chip,
  type Entry,
  type GenomeEntry,
  type ImportPlan,
  type Section,
  type Sniff,
  type TreeRow,
} from '../genomes';
import { datasets } from './datasets.svelte';
import { datasetsPage } from './datasetsPage.svelte';
import { filesPanel } from './filesPanel.svelte';
import { GenomeDraft, genomeStore, sniffFile } from './genomes.svelte';
import { toasts } from './toasts.svelte';

const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0];

export interface GffForm {
  file: string;
  line: string;
  org: string; // an organism's id, or 'new'
  orgName: string;
  orgTaxon: string;
  genome: string; // a genome's id, or 'new'
  genomeName: string;
  prefix: string;
  release: string; // an annotation's id, or 'new'
  releaseName: string;
  releaseSource: string;
}

class GenomesPage {
  filter = $state('');
  chip = $state<Chip>('all');
  /** the selected entry's id ('' none, or a new entry's form) */
  selected = $state('');
  draft = $state.raw<GenomeDraft | null>(null);
  addOpen = $state(false);
  /** Delete's ask */
  confirm = $state.raw<{ id: string; section: Section; text: string } | null>(null);
  exportOpen = $state(false);
  onlyMine = $state(true);
  importing = $state.raw<{ file: string; plan: ImportPlan } | null>(null);
  replace = $state.raw<Set<string>>(new Set());
  gff = $state<GffForm | null>(null);
  gffBusy = $state(false);

  get rows(): TreeRow[] {
    return treeRows(genomeStore.reg, this.filter, this.chip);
  }

  /** "Mine" with no entries of one's own */
  get emptyMine(): boolean {
    return this.chip === 'mine' && !genomeStore.reg.organisms.some((o) => o[ORIGIN] === 'user') && !genomeStore.reg.genomes.some((g) => g[ORIGIN] === 'user') && !genomeStore.reg.annotations.some((a) => a[ORIGIN] === 'user');
  }

  get entry() {
    return this.selected ? entryById(genomeStore.reg, this.selected) : null;
  }

  get builtin(): boolean {
    return this.entry?.entry[ORIGIN] === 'preset';
  }

  async open() {
    await genomeStore.sync();
    void genomeStore.detect();
    if (this.selected && !this.entry) this.select('');
  }

  setFilter(t: string) {
    this.filter = t;
  }
  setChip(c: Chip) {
    this.chip = c;
  }

  select(id: string) {
    this.addOpen = false;
    this.selected = id;
    const e = id ? entryById(genomeStore.reg, id) : null;
    this.draft = e ? new GenomeDraft(e.section, e.entry as Entry, false) : null;
  }

  /** a new entry's form (Add ▾, the context buttons): under `parent` (an organism for a genome, a genome for a release) */
  startNew(section: Section, parent = '') {
    this.addOpen = false;
    const d = new GenomeDraft(section);
    const reg = genomeStore.reg;
    const sel = this.entry;
    if (section === 'genomes') d.organism = parent || (sel?.section === 'organisms' ? sel.entry.id : sel?.section === 'genomes' ? (sel.entry as GenomeEntry).organism : '') || reg.organisms[0]?.id || '';
    if (section === 'annotations') d.genome = parent || (sel?.section === 'genomes' ? sel.entry.id : '') || reg.genomes[0]?.id || '';
    this.selected = '';
    this.draft = d;
  }

  /** Blur in the details: save; a new entry, once saved, becomes the selection */
  async commit() {
    const d = this.draft;
    if (!d) return;
    const wasNew = d.isNew;
    const id = await d.commit();
    if (id && wasNew) this.selected = id;
  }

  /** "Replaces the built-in ME49": a user entry with a built-in's id, or its name ('' none) */
  get replaces(): string {
    const e = this.entry;
    if (!e || e.entry[ORIGIN] !== 'user') return '';
    const pre = genomeStore.presets[e.section] as unknown as Entry[];
    const nameOf = (x: Entry) => String((x as { name?: string; release?: string }).name ?? (x as { release?: string }).release ?? '');
    const same = pre.find((p) => p.id === e.entry.id) ?? pre.find((p) => nameOf(p).toLowerCase() === nameOf(e.entry as Entry).toLowerCase());
    return same ? T.replaces(nameOf(same)) : '';
  }

  /** "Duplicate to edit": a user copy "ME49 (copy)" (its patterns then come first), selected */
  async duplicate() {
    const e = this.entry;
    if (!e) return;
    const src = { ...(e.entry as unknown as Record<string, unknown>) };
    const derived = {
      organisms: [],
      strains: ['organism_name'],
      genomes: ['organism_name', 'taxon_id', 'strain_name', 'strain_taxon_id'],
      annotations: ['genome_name', 'organism_id', 'taxon_id', 'accession'],
    }[e.section];
    for (const k of [...derived, ORIGIN, 'modified']) delete src[k];
    const nameKey = e.section === 'annotations' ? 'release' : 'name';
    src[nameKey] = T.copyName(String(src[nameKey] ?? ''));
    const taken = [...genomeStore.reg[e.section].map((x) => x.id), ...Object.keys(genomeStore.user.deleted ?? {})];
    src.id = newId(e.section, String(src[nameKey]), taken);
    if (Array.isArray(src.id_patterns)) src.id_patterns = (src.id_patterns as object[]).map((p) => ({ ...p }));
    if (Array.isArray(src.aliases)) src.aliases = [...(src.aliases as string[])];
    await genomeStore.put(e.section, src as unknown as Entry);
    this.select(src.id as string);
  }

  // ------------------------------------------------------------ delete

  /** the files and datasets that use the entry (an organism: through its genomes) */
  usage(section: Section, id: string): { files: number; datasets: number; genomes: number } {
    const reg = genomeStore.reg;
    const ids = section === 'organisms' ? reg.genomes.filter((g) => g.organism === id).map((g) => g.id) : section === 'genomes' ? [id] : [];
    const uses = (tags: readonly string[]) => tags.some((t) => ids.includes(t));
    const files = filesPanel.items.filter((it) => !it.guess && uses(it.tags)).length;
    const ds = datasets.list.filter((r) => {
      const g = datasetsPage.genomes(r);
      return !g.guess && uses(g.tags);
    }).length;
    return { files, datasets: ds, genomes: section === 'organisms' ? ids.length : 0 };
  }

  askDelete() {
    const e = this.entry;
    if (!e || e.entry[ORIGIN] !== 'user') return;
    const u = this.usage(e.section, e.entry.id);
    const name = e.section === 'annotations' ? String((e.entry as { release: string }).release) : String((e.entry as { name: string }).name);
    this.confirm = { id: e.entry.id, section: e.section, text: T.deleteConfirm(name, u.files, u.datasets, e.section === 'organisms' ? u.genomes : null) };
  }

  /** Delete: the entry (an organism with its strains and genomes, a genome with its releases); tags on files and datasets become
   *  the plain text of the name. */
  async doDelete() {
    const c = this.confirm;
    this.confirm = null;
    if (!c) return;
    const reg = genomeStore.reg;
    const e = entryById(reg, c.id);
    if (!e) return;
    const items: { section: Section; id: string }[] = [{ section: c.section, id: c.id }];
    const genomes = c.section === 'organisms' ? reg.genomes.filter((g) => g.organism === c.id && g[ORIGIN] === 'user') : c.section === 'genomes' ? [e.entry as GenomeEntry] : [];
    if (c.section === 'organisms') {
      items.push(...genomes.map((g) => ({ section: 'genomes' as const, id: g.id })));
      items.push(...reg.strains.filter((s) => s.organism === c.id && s[ORIGIN] === 'user').map((s) => ({ section: 'strains' as const, id: s.id })));
    }
    for (const g of genomes) items.push(...reg.annotations.filter((a) => a.genome === g.id && a[ORIGIN] === 'user').map((a) => ({ section: 'annotations' as const, id: a.id })));
    const plain = new Map(genomes.map((g) => [g.id, g.name]));
    const name = c.section === 'annotations' ? String((e.entry as { release: string }).release) : String((e.entry as { name: string }).name);
    // tags stay, as plain text
    if (plain.size) {
      const swap = (tags: readonly string[]) => tags.map((t) => plain.get(t) ?? t);
      for (const it of filesPanel.items) if (!it.guess && it.tags.some((t) => plain.has(t))) await filesPanel.setTags(it, swap(it.tags));
      for (const r of datasets.list) if (Array.isArray(r.genomes) && r.genomes.some((t) => plain.has(t))) r.genomes = swap(r.genomes);
    }
    await genomeStore.remove(items);
    this.select('');
    toasts.push('success', T.deleted(name));
  }

  // ------------------------------------------------------------ Export / Import

  doExport() {
    const doc = exportDoc(genomeStore.user, this.onlyMine);
    saveText(T.fileName, `${JSON.stringify(doc, null, 2)}\n`, 'application/json');
    this.exportOpen = false;
  }

  /** Import…: the file read and checked; its preview (or the error toast) */
  async pickImport(file: Blob & { name: string }) {
    this.addOpen = false;
    try {
      const plan = planImport(await file.text(), genomeStore.user);
      this.replace = new Set();
      this.importing = { file: file.name, plan };
    } catch (e) {
      toasts.push('error', T.cantRead(file.name, firstLine(e)));
    }
  }

  setReplace(id: string, on: boolean) {
    const s = new Set(this.replace);
    if (on) s.add(id);
    else s.delete(id);
    this.replace = s;
  }

  async doImport() {
    const im = this.importing;
    if (!im) return;
    const { doc, added } = applyImport(im.plan, genomeStore.user, this.replace, Date.now());
    this.importing = null;
    await genomeStore.replaceAll(doc);
    toasts.push('success', added ? T.imported(added) : T.nothingNew);
  }

  // ------------------------------------------------------------ From a GFF/GTF…

  /** The file's head read and sniffed; the dialog prefilled (an existing match selected, else "New"). */
  async pickGff(file: Blob & { name: string }) {
    this.addOpen = false;
    let s: Sniff;
    try {
      s = (await sniffFile(file)).sniff;
    } catch (e) {
      toasts.push('error', T.cantReadFile(file.name, firstLine(e)));
      return;
    }
    this.gff = gffForm(file.name, s);
  }

  /** the GFF dialog's organism changed: its genome choice follows */
  setGffOrg(id: string) {
    const g = this.gff;
    if (!g) return;
    g.org = id;
    const reg = genomeStore.reg;
    if (g.genome !== 'new' && reg.genomes.find((x) => x.id === g.genome)?.organism !== id) g.genome = 'new';
  }

  async addGff() {
    const g = this.gff;
    if (!g || this.gffBusy) return;
    const reg = genomeStore.reg;
    this.gffBusy = true;
    try {
      let org = g.org;
      if (org === 'new') {
        const d = new GenomeDraft('organisms');
        d.name = g.orgName;
        d.taxon = g.orgTaxon;
        org = (await d.commit()) ?? '';
        if (!org) return;
      }
      let genome = g.genome;
      let gName = reg.genomes.find((x) => x.id === genome)?.name ?? '';
      if (genome === 'new') {
        const d = new GenomeDraft('genomes');
        d.name = g.genomeName;
        d.organism = org;
        if (g.prefix.trim()) d.rows = [{ mode: 'prefix', text: g.prefix.trim(), label: '' }];
        genome = (await d.commit()) ?? '';
        if (!genome) return;
        gName = g.genomeName.trim();
      }
      let rel = '';
      if (g.release === 'new' && g.releaseName.trim()) {
        const d = new GenomeDraft('annotations');
        d.genome = genome;
        d.release = g.releaseName;
        d.source = g.releaseSource;
        if (!(await d.commit())) return;
        rel = g.releaseName.trim();
      } else if (g.release !== 'new') rel = genomeStore.reg.annotations.find((a) => a.id === g.release)?.release ?? '';
      this.gff = null;
      toasts.push('success', T.added(gName, rel));
      this.select(genome);
    } finally {
      this.gffBusy = false;
    }
  }

  /** tests */
  reset() {
    this.filter = '';
    this.chip = 'all';
    this.selected = '';
    this.draft = null;
    this.addOpen = false;
    this.confirm = null;
    this.exportOpen = false;
    this.onlyMine = true;
    this.importing = null;
    this.gff = null;
  }
}

/** The GFF dialog's fields from what the file says: an organism with its taxon (or name), a genome its build or ID
 *  prefix names, a release of that genome with the file's release name; else "New", prefilled. */
export function gffForm(file: string, s: Sniff): GffForm {
  const reg = genomeStore.reg;
  // a build names a genome through its build_regex (sclab's rule), else by its name
  const byBuild = s.build ? (reg.genomes.find((g) => buildMatches(g, s.build!)) ?? reg.genomes.find((g) => !g.organism_level && g.name === s.build)) : null;
  const byPrefix = s.id_prefix ? (reg.genomes.find((g) => (g.id_patterns ?? []).some((p) => p.prefix === s.id_prefix)) ?? null) : null;
  const genome = byBuild ?? byPrefix;
  // a taxon id names an organism, or the organism of a strain
  const strain = s.taxon_id != null ? reg.strains.find((x) => x.taxon_id === s.taxon_id) : null;
  const org =
    (genome && reg.organisms.find((o) => o.id === genome.organism)) ??
    (s.taxon_id != null ? reg.organisms.find((o) => o.taxon_id === s.taxon_id) : null) ??
    (strain ? reg.organisms.find((o) => o.id === strain.organism) : null) ??
    (s.organism ? reg.organisms.find((o) => o.name.toLowerCase() === s.organism!.toLowerCase()) : null) ??
    null;
  const rel = genome && s.release ? reg.annotations.find((a) => a.genome === genome.id && a.release.toLowerCase() === s.release!.toLowerCase()) : null;
  return {
    file,
    line: sniffLine(s),
    org: org?.id ?? 'new',
    orgName: org ? '' : (s.organism ?? ''),
    orgTaxon: org || s.taxon_id == null ? '' : String(s.taxon_id),
    genome: genome && (!org || genome.organism === org.id) ? genome.id : 'new',
    genomeName: genome ? '' : (s.build ?? ''),
    prefix: genome ? '' : (s.id_prefix ?? ''),
    release: rel?.id ?? 'new',
    releaseName: rel ? '' : (s.release ?? ''),
    releaseSource: rel ? '' : (s.source ?? ''),
  };
}

export const genomesPage = new GenomesPage();
