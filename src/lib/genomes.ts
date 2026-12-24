// The genome registry (docs/contracts/genomes.md) as the app holds it: sclab's `sclab.genomes` format v2 (species
// ("organisms") › strains › genomes (assemblies) › annotation releases, references by id; a stored v1 is migrated on
// read), its normalized entries (Registry.to_dict(): every key, `source_kind`, the resolved names), gene ID patterns (a prefix followed by a digit, or a /regex/), the per-entry "newer copy wins"
// merge of two stores (browser, server), Import/Export, the tree and every string of the Genomes page. Pure: no Svelte,
// no backend (scripts/test-genomes.mjs).
//
// sclab does the work wherever Python runs (state/genomes.svelte.ts: genomes.presets / load / check / count / sniff /
// guess). The JS here is the fallback where it doesn't (the mock backend, a server with an older sclab, the moment before
// Python is ready): PRESETS is the build-time snapshot of sclab's presets() (genomePresets.ts), merge() mirrors load(),
// countMatches mirrors count_matches (JS and Python regexes differ: lookbehind, named groups, inline flags),
// sniffAnnotation mirrors sniff_annotation (plus the release a VEuPathDB file name gives).
import { PRESET_DATA } from './genomePresets.ts';

// ---------------------------------------------------------------- the format (v2)

export const VERSION = 2;

/** The key of the normalized entries' preset/user marker (sclab's). */
export const ORIGIN = 'source_kind' as const;
export type Origin = 'preset' | 'user';

/** A gene ID pattern: a prefix ("TGME49_", followed by a digit) or a regex (typed as /…/, stored without the slashes);
 *  `label` names the evidence (sclab: by default the prefix or regex). */
export interface IdPattern {
  prefix?: string;
  regex?: string;
  label?: string | null;
}

/** App-only fields (never sent to sclab): `modified`, ms since the epoch (the newer copy of an entry wins). */
interface Stamped {
  id: string;
  modified?: number;
}

export interface OrganismEntry extends Stamped {
  name: string;
  /** NCBI Taxonomy id (digits, as text); none allowed (the CELLxGENE check flags it) */
  taxon_id?: string | null;
}

export interface StrainEntry extends Stamped {
  name: string;
  /** an organism's id */
  organism: string;
  /** NCBI Taxonomy id of the strain or isolate, where there is one */
  taxon_id?: string | null;
  aliases?: string[];
}

export interface GenomeEntry extends Stamped {
  name: string;
  /** an organism's id */
  organism: string;
  /** the id of the strain the assembly was built from (of its organism), not the strain of a sample aligned to it */
  strain?: string | null;
  /** NCBI assembly accession with its version ("GCA_000006565.2"; GenBank preferred) */
  accession?: string | null;
  /** the paired RefSeq one (GCF_…) */
  refseq_accession?: string | null;
  aliases?: string[];
  /** "Build name pattern": a build name (10x var 'genome', a GTF/GFF header) matching it at its start, any case */
  build_regex?: string | null;
  id_patterns?: IdPattern[];
  /** species-wide gene IDs (Ensembl's ENSG…): a match names the organism, no genome */
  organism_level?: boolean;
  /** Ensembl / NCBI / VEuPathDB / UCSC / Custom */
  source?: string | null;
}

export interface AnnotationEntry extends Stamped {
  /** a genome's id */
  genome: string;
  /** "ToxoDB 68" */
  release: string;
  date?: string | null;
  source?: string | null;
  url?: string | null;
  /** the gene table: a Files library path (not exported) */
  table?: string | null;
}

/** A genome of a reference: a registry genome (assembly) and its annotation release (null: none chosen yet). */
export interface ReferenceComponent {
  genome: string;
  annotation: string | null;
}

/** Extra sequences of a reference (a FASTA, optionally a GTF): their gene ids; `flag` "marker" / "construct" (DE and
 *  enrichment mark or skip these), null for plain extra sequences. */
export interface ReferenceExtra {
  id: string;
  /** null when left out (sclab: name, flag and genes may be omitted; null, null and []) */
  name: string | null;
  flag: 'marker' | 'construct' | null;
  genes: string[];
}

/** The registry's `references` section (sclab 0.5.0.dev92): what reads were aligned to, a library entry of one or more
 *  genome components plus extra sequences. No built-ins. */
export interface ReferenceEntry extends Stamped {
  name: string;
  components: ReferenceComponent[];
  extras: ReferenceExtra[];
}

export type Section = 'organisms' | 'strains' | 'genomes' | 'annotations';
export const SECTIONS: Section[] = ['organisms', 'strains', 'genomes', 'annotations'];
export type Entry = OrganismEntry | StrainEntry | GenomeEntry | AnnotationEntry;

/** A genomes document: the user's entries. `deleted`: app-only tombstones, id → ms. */
export interface GenomesDoc {
  version: 2;
  organisms: OrganismEntry[];
  strains: StrainEntry[];
  genomes: GenomeEntry[];
  annotations: AnnotationEntry[];
  /** the reference library (the Genomes page's references); left out (none) by documents of earlier versions */
  references?: ReferenceEntry[];
  deleted?: Record<string, number>;
}

export const emptyDoc = (): GenomesDoc => ({ version: VERSION, organisms: [], strains: [], genomes: [], annotations: [], references: [], deleted: {} });

/** Each section's keys, in sclab's order (load() rejects any other). */
const KEYS: Record<Section, string[]> = {
  organisms: ['id', 'name', 'taxon_id'],
  strains: ['id', 'name', 'organism', 'taxon_id', 'aliases'],
  genomes: ['id', 'name', 'organism', 'strain', 'accession', 'refseq_accession', 'aliases', 'build_regex', 'id_patterns', 'organism_level', 'source'],
  annotations: ['id', 'genome', 'release', 'date', 'source', 'url', 'table'],
};

/** An entry as sclab's load() takes it: its section's keys only (app-only and derived ones dropped), a pattern's
 *  prefix/regex/label only, a numeric taxon id as text. */
export function toSclab<E extends Entry>(section: Section, e: E): E {
  const out: Record<string, unknown> = {};
  for (const k of KEYS[section]) if ((e as unknown as Record<string, unknown>)[k] !== undefined) out[k] = (e as unknown as Record<string, unknown>)[k];
  if (typeof out.taxon_id === 'number') out.taxon_id = String(out.taxon_id);
  if (section === 'genomes' && Array.isArray(out.id_patterns)) out.id_patterns = (out.id_patterns as IdPattern[]).map(wirePattern);
  return out as unknown as E;
}

/** A reference as sclab's load() takes it: its keys only (no `modified`), each component's genome and annotation, each
 *  extra's id, name, flag and genes. */
export function referenceForSclab(r: ReferenceEntry): ReferenceEntry {
  return {
    id: r.id,
    name: r.name,
    components: r.components.map((c) => ({ genome: c.genome, annotation: c.annotation ?? null })),
    extras: (r.extras ?? []).map((x) => ({ id: x.id, name: x.name ?? null, flag: x.flag ?? null, genes: [...(x.genes ?? [])] })),
  };
}

/** A pattern as sclab takes it: its prefix or regex, and its label when there is one. */
export function wirePattern(p: IdPattern): { prefix?: string; regex?: string; label?: string } {
  const q: { prefix?: string; regex?: string; label?: string } = p.regex != null ? { regex: p.regex } : { prefix: p.prefix ?? '' };
  if (p.label) q.label = p.label;
  return q;
}

/** An entry normalized as load() returns it (every key; `aliases` and `id_patterns` lists, each pattern with a label;
 *  `organism_level` a bool), without the derived keys. */
function normalized(section: Section, e: Entry): Record<string, unknown> {
  const raw = toSclab(section, e) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of KEYS[section]) out[k] = raw[k] ?? null;
  if (section === 'strains' || section === 'genomes') out.aliases = [...((raw.aliases as string[] | null) ?? [])];
  if (section === 'genomes') {
    out.id_patterns = ((raw.id_patterns as IdPattern[] | null) ?? []).map((p) => (p.regex != null ? { regex: p.regex, label: p.label || p.regex } : { prefix: p.prefix, label: p.label || p.prefix }));
    out.organism_level = !!raw.organism_level;
  }
  return out;
}

// ---------------------------------------------------------------- the built-ins

export interface ResolvedOrganism extends OrganismEntry {
  [ORIGIN]: Origin;
}
export interface ResolvedStrain extends StrainEntry {
  aliases: string[];
  organism_name: string;
  [ORIGIN]: Origin;
}
export interface ResolvedGenome extends GenomeEntry {
  aliases: string[];
  id_patterns: IdPattern[];
  organism_level: boolean;
  organism_name: string;
  taxon_id: string | null;
  strain_name: string | null;
  strain_taxon_id: string | null;
  [ORIGIN]: Origin;
}
export interface ResolvedAnnotation extends AnnotationEntry {
  genome_name: string;
  organism_id: string;
  taxon_id: string | null;
  accession: string | null;
  [ORIGIN]: Origin;
}
export interface ResolvedReference extends ReferenceEntry {
  /** its components' distinct organism ids, in order */
  organisms: string[];
  strains: string[];
  /** one per component, null where unknown */
  accessions: (string | null)[];
  [ORIGIN]: Origin;
}

/** sclab's Registry.to_dict() (users' entries first, then the built-ins they didn't replace; the guessing order) and
 *  what the app adds: the user's entries load() refused (left out), patterns several genomes use, the built-ins a user
 *  entry replaces. */
export interface Registry {
  organisms: ResolvedOrganism[];
  strains: ResolvedStrain[];
  genomes: ResolvedGenome[];
  annotations: ResolvedAnnotation[];
  /** the user's references load() took (none built in) */
  references: ResolvedReference[];
  /** a pattern several genomes use: its text and their ids (users' first) */
  duplicates: { pattern: string; ids: string[] }[];
  /** the user's entries load() refused (bad regex, a reference to nothing, an unknown key); they are left out */
  errors: EntryError[];
  /** built-in ids a user entry replaces */
  replaced: string[];
}

/** A registry from sclab's to_dict() (genomes.presets / genomes.load) and load's refusals. */
export function fromWire(w: { organisms: unknown[]; strains: unknown[]; genomes: unknown[]; annotations: unknown[]; references?: unknown[] }, errors: EntryError[] = []): Registry {
  const organisms = w.organisms as ResolvedOrganism[];
  const strains = w.strains as ResolvedStrain[];
  const genomes = w.genomes as ResolvedGenome[];
  const annotations = w.annotations as ResolvedAnnotation[];
  const references = (w.references ?? []) as ResolvedReference[];
  const replaced = [...organisms, ...strains, ...genomes, ...annotations].filter((e) => e[ORIGIN] === 'user' && isBuiltinId(e.id)).map((e) => e.id);
  return { organisms, strains, genomes, annotations, references, duplicates: duplicatesOf(genomes), errors, replaced };
}

/** The built-ins as load() takes them (derived keys dropped). */
const rawPresets = (presets: Registry) => ({
  organisms: presets.organisms.map((e) => toSclab('organisms', e)),
  strains: presets.strains.map((e) => toSclab('strains', e)),
  genomes: presets.genomes.map((e) => toSclab('genomes', e)),
  annotations: presets.annotations.map((e) => toSclab('annotations', e)),
});

export const GENOME_SOURCES = ['Ensembl', 'NCBI', 'VEuPathDB', 'UCSC', 'Custom'] as const;

// ---------------------------------------------------------------- ids

/** The id prefix of a user entry per section (sclab: `organism:tgondii-me49`, `genome:ME49`, `annotation:toxodb-68`). */
export const ID_PREFIX: Record<Section, string> = { organisms: 'organism:', strains: 'strain:', genomes: 'genome:', annotations: 'annotation:' };
export const BUILTIN = 'builtin:';
export const isBuiltinId = (id: string) => id.startsWith(BUILTIN);

/** A new user entry's id: the section's prefix and the name as a slug ("ME49 (copy)" → "genome:ME49-copy"), unique among
 *  `taken` ("-2", "-3", …). Kept for good: a rename doesn't change it. */
export function newId(section: Section, name: string, taken: Iterable<string>): string {
  const slug =
    name
      .trim()
      .replace(/[^A-Za-z0-9._]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'entry';
  const used = new Set(taken);
  const base = `${ID_PREFIX[section]}${slug}`;
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

// ---------------------------------------------------------------- patterns

/** A pattern as typed and shown: the prefix, or the regex between slashes. */
export const patternText = (p: IdPattern): string => (p.regex != null ? `/${p.regex}/` : (p.prefix ?? ''));

/** A typed pattern: "/…/" is a regex (slashes stripped), anything else a prefix (kept as is, never made a regex). */
export function parsePattern(text: string): Pick<IdPattern, 'prefix' | 'regex'> {
  const t = text.trim();
  const m = /^\/(.*)\/$/s.exec(t);
  return m ? { regex: m[1] } : { prefix: t };
}

/** sclab's guard before every pattern: no letter or digit right before (barnyard ids "GRCh38_ENSG…" match). */
const GUARD = '(?<![A-Za-z0-9])';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A regex's error ('' fine): "Invalid regular expression: … Unterminated group" → its detail. */
export function regexError(src: string): string {
  try {
    new RegExp(src);
    return '';
  } catch (e) {
    return String((e as Error).message ?? e)
      .replace(/^Invalid regular expression: \/.*\/[a-z]*: /s, '')
      .trim();
  }
}

/** A pattern compiled as sclab matches it (searched anywhere after the guard; a prefix escaped and followed by a digit:
 *  TGME49_ matches TGME49_200010, not TGME49_API01). JS semantics (sclab uses Python's `re`). null: bad or empty. */
export function compilePattern(p: IdPattern): RegExp | null {
  if (p.regex != null) {
    if (!p.regex || regexError(p.regex)) return null;
    try {
      return new RegExp(`${GUARD}(?:${p.regex})`);
    } catch {
      return null;
    }
  }
  if (!p.prefix) return null;
  return new RegExp(`${GUARD}${escapeRe(p.prefix)}\\d`);
}

/** A pattern's key for duplicates: the prefix, or /regex/. */
const patternKey = (p: IdPattern) => patternText(p);

/** Of `names`, how many any of `patterns` matches (count_matches' fallback where Python isn't there). */
export function countMatches(patterns: readonly IdPattern[], names: readonly string[]): { matched: number; total: number } {
  const res = patterns.map(compilePattern).filter((r): r is RegExp => !!r);
  let matched = 0;
  if (res.length) for (const n of names) if (res.some((r) => r.test(n))) matched++;
  return { matched, total: names.length };
}

/** A genome's build name pattern from its name and aliases, exact and (as sclab matches it) any case: "^(?:ME49|me-49)$".
 *  A genome saved without one gets it (sclab matches build names only through build_regex). */
export function derivedBuildRegex(name: string, aliases: readonly string[] = []): string {
  const names = [name, ...aliases].map((x) => x.trim()).filter(Boolean);
  return names.length ? `^(?:${names.map(escapeRe).join('|')})$` : '';
}

// ---------------------------------------------------------------- validation

export interface EntryError {
  /** the entry's id ('' when it has none) */
  id: string;
  section: Section | 'references';
  /** the field: 'id', 'name', 'taxon_id', 'id_patterns', 'build_regex', 'organism', 'strain', 'accession',
   *  'refseq_accession', 'genome', 'release' ('' sclab's message about the whole entry) */
  field: string;
  /** for a pattern: its index */
  index?: number;
  message: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** An NCBI assembly accession with its version: GenBank (GCA_) or RefSeq (GCF_). */
export const ACCESSION = /^GC[AF]_\d{9}\.\d+$/;
const REFSEQ = /^GCF_\d{9}\.\d+$/;

/** The ids references may name (`strains`: each one's organism). */
export interface KnownIds {
  organisms: Set<string>;
  strains: Map<string, string>;
  genomes: Set<string>;
}

/** An entry's problems (the form's inline errors; Import's and load's refusals). `known`: the ids references may name
 *  (the presets' and the user's). */
export function entryErrors(section: Section, e: Partial<Entry>, known?: KnownIds): EntryError[] {
  const out: EntryError[] = [];
  const id = str(e.id);
  const err = (field: string, message: string, index?: number) => out.push({ id, section, field, message, ...(index != null ? { index } : {}) });
  if (!id) err('id', T.idRequired);
  if (section === 'organisms' || section === 'strains') {
    const o = e as Partial<StrainEntry>;
    if (!str(o.name).trim()) err('name', T.nameRequired);
    if (o.taxon_id != null && !/^\d+$/.test(str(o.taxon_id))) err('taxon_id', T.digitsOnly);
    if (section === 'strains') {
      if (!str(o.organism)) err('organism', T.organismRequired);
      else if (known && !known.organisms.has(str(o.organism))) err('organism', T.unknownRef(str(o.organism)));
    }
  } else if (section === 'genomes') {
    const g = e as Partial<GenomeEntry>;
    if (!str(g.name).trim()) err('name', T.nameRequired);
    if (!str(g.organism)) err('organism', T.organismRequired);
    else if (known && !known.organisms.has(str(g.organism))) err('organism', T.unknownRef(str(g.organism)));
    if (g.strain && known) {
      const of = known.strains.get(g.strain);
      if (of === undefined) err('strain', T.unknownRef(g.strain));
      else if (of !== g.organism) err('strain', T.otherStrain);
    }
    if (g.accession && !ACCESSION.test(g.accession)) err('accession', T.badAccession);
    if (g.refseq_accession && !REFSEQ.test(g.refseq_accession)) err('refseq_accession', T.badAccession);
    if (g.organism_level && (g.strain || g.accession || g.refseq_accession)) err('accession', T.levelNoAccession);
    (g.id_patterns ?? []).forEach((p, i) => {
      if (p.regex != null) {
        const d = regexError(p.regex);
        if (d || !p.regex) err('id_patterns', T.badPattern(d || T.emptyPattern), i);
      } else if (!str(p.prefix)) err('id_patterns', T.badPattern(T.emptyPattern), i);
    });
    if (g.build_regex) {
      const d = regexError(g.build_regex);
      if (d) err('build_regex', T.badPattern(d));
    }
  } else {
    const a = e as Partial<AnnotationEntry>;
    if (!str(a.release).trim()) err('release', T.releaseRequired);
    if (!str(a.genome)) err('genome', T.genomeRequired);
    else if (known && !known.genomes.has(str(a.genome))) err('genome', T.unknownRef(str(a.genome)));
  }
  return out;
}

/** A whole document's problems: each entry's, duplicate ids within a section, references to ids neither it nor the
 *  presets have. */
export function validate(doc: GenomesDoc, presets: Pick<Registry, 'organisms' | 'strains' | 'genomes'> = PRESETS): EntryError[] {
  const known: KnownIds = {
    organisms: new Set([...presets.organisms, ...doc.organisms].map((x) => x.id)),
    strains: new Map([...presets.strains, ...doc.strains].map((x) => [x.id, x.organism])),
    genomes: new Set([...presets.genomes, ...doc.genomes].map((x) => x.id)),
  };
  const out: EntryError[] = [];
  for (const s of SECTIONS) {
    const seen = new Set<string>();
    for (const e of doc[s] as Entry[]) {
      out.push(...entryErrors(s, e, known));
      if (e.id && seen.has(e.id)) out.push({ id: e.id, section: s, field: 'id', message: T.duplicateId(e.id) });
      seen.add(e.id);
    }
  }
  return out;
}

// ---------------------------------------------------------------- the merged registry (load()'s fallback)

function duplicatesOf(genomes: readonly ResolvedGenome[]): Registry['duplicates'] {
  const byPattern = new Map<string, string[]>();
  for (const g of genomes) for (const p of g.id_patterns ?? []) byPattern.set(patternKey(p), [...new Set([...(byPattern.get(patternKey(p)) ?? []), g.id])]);
  return [...byPattern.entries()].filter(([, ids]) => ids.length > 1).map(([pattern, ids]) => ({ pattern, ids }));
}

/** The user's entries merged over the built-ins as sclab's load() does it, where Python isn't there: users' entries
 *  first (in order), then the built-ins they didn't replace; an entry equal to the built-in of its id is that built-in
 *  (source_kind "preset", in its place); entries load() would refuse are left out (listed in `errors`); references
 *  resolved (organism_name, taxon_id; an annotation's genome_name, organism_id, taxon_id). */
export function merge(user: GenomesDoc, presets: Registry = PRESETS): Registry {
  const pre = rawPresets(presets);
  const errors = validate(user, presets);
  const bad = new Set(errors.map((e) => `${e.section}|${e.id}`));
  const replaced: string[] = [];
  const pick = (s: Section): [Record<string, unknown>, Origin][] => {
    const builtin = new Map((pre[s] as Entry[]).map((e) => [e.id, JSON.stringify(normalized(s, e))]));
    const mine = (user[s] as Entry[]).filter((e) => e.id && !bad.has(`${s}|${e.id}`)).map((e) => normalized(s, e));
    const own = mine.filter((e) => builtin.get(e.id as string) !== JSON.stringify(e));
    const taken = new Set(own.map((e) => e.id as string));
    for (const id of taken) if (builtin.has(id)) replaced.push(id);
    return [...own.map((e) => [e, 'user'] as [Record<string, unknown>, Origin]), ...(pre[s] as Entry[]).filter((e) => !taken.has(e.id)).map((e) => [normalized(s, e), 'preset'] as [Record<string, unknown>, Origin])];
  };
  const organisms = pick('organisms').map(([e, o]) => ({ ...e, [ORIGIN]: o }) as unknown as ResolvedOrganism);
  const orgById = new Map(organisms.map((o) => [o.id, o]));
  const strains = pick('strains')
    .filter(([s]) => orgById.has(s.organism as string))
    .map(([s, o]) => ({ ...s, [ORIGIN]: o, organism_name: orgById.get(s.organism as string)!.name }) as unknown as ResolvedStrain);
  const strById = new Map(strains.map((s) => [s.id, s]));
  const genomes = pick('genomes')
    .filter(([g]) => orgById.has(g.organism as string) && (!g.strain || strById.get(g.strain as string)?.organism === g.organism))
    .map(([g, o]) => {
      const org = orgById.get(g.organism as string)!;
      const s = g.strain ? strById.get(g.strain as string)! : null;
      return { ...g, [ORIGIN]: o, organism_name: org.name, taxon_id: org.taxon_id ?? null, strain_name: s?.name ?? null, strain_taxon_id: s?.taxon_id ?? null } as unknown as ResolvedGenome;
    });
  const genById = new Map(genomes.map((g) => [g.id, g]));
  const annotations = pick('annotations')
    .filter(([a]) => genById.has(a.genome as string))
    .map(([a, o]) => {
      const g = genById.get(a.genome as string)!;
      return { ...a, [ORIGIN]: o, genome_name: g.name, organism_id: g.organism, taxon_id: g.taxon_id, accession: g.accession ?? null } as unknown as ResolvedAnnotation;
    });
  const annById = new Map(annotations.map((a) => [a.id, a]));
  const references: ResolvedReference[] = [];
  const refIds = new Set<string>();
  for (const r of user.references ?? []) {
    const errs = referenceErrors(r, genById, annById);
    if (!errs.length && refIds.has(r.id)) errs.push({ id: r.id, section: 'references', field: 'id', message: T.duplicateId(r.id) });
    if (errs.length) {
      errors.push(...errs);
      continue;
    }
    refIds.add(r.id);
    const gs = r.components.map((c) => genById.get(c.genome)!);
    references.push({
      ...referenceForSclab(r),
      organisms: [...new Set(gs.map((g) => g.organism))],
      strains: [...new Set(gs.map((g) => g.strain).filter((x): x is string => !!x))],
      accessions: gs.map((g) => g.accession ?? null),
      [ORIGIN]: 'user',
    });
  }
  return { organisms, strains, genomes, annotations, references, duplicates: duplicatesOf(genomes), errors, replaced };
}

/** A reference's problems as sclab's load() refuses it (the JS fallback): no component, a genome or release it doesn't
 *  know or of another genome, a genome twice, an extra id twice or a component's genome id, a gene id in two extras. */
export function referenceErrors(r: ReferenceEntry, genomes: ReadonlyMap<string, { name: string }>, annotations: ReadonlyMap<string, { genome: string }>): EntryError[] {
  const out: EntryError[] = [];
  const err = (field: string, message: string) => out.push({ id: r.id, section: 'references', field, message });
  if (!r.id) err('id', T.idRequired);
  if (!str(r.name).trim()) err('name', T.nameRequired);
  if (!r.components?.length) err('components', T.refNoGenome);
  const seen = new Set<string>();
  for (const c of r.components ?? []) {
    if (!genomes.has(c.genome)) err('components', T.unknownRef(c.genome));
    else if (seen.has(c.genome)) err('components', T.refGenomeTwice(genomes.get(c.genome)!.name));
    seen.add(c.genome);
    if (c.annotation) {
      const a = annotations.get(c.annotation);
      if (!a) err('components', T.unknownRef(c.annotation));
      else if (a.genome !== c.genome) err('components', T.refOtherRelease(c.annotation));
    }
  }
  const ids = new Set<string>();
  const genes = new Set<string>();
  for (const x of r.extras ?? []) {
    if (seen.has(x.id)) err('extras', T.refExtraId(x.id));
    else if (ids.has(x.id)) err('extras', T.refExtraTwice(x.id));
    ids.add(x.id);
    for (const g of x.genes ?? []) {
      if (genes.has(g)) err('extras', T.refGeneTwice(g));
      genes.add(g);
    }
  }
  return out;
}

// ---------------------------------------------------------------- lookups

export const genomeById = (reg: Registry, id: string) => reg.genomes.find((g) => g.id === id) ?? null;
export const organismById = (reg: Registry, id: string) => reg.organisms.find((o) => o.id === id) ?? null;
export const annotationById = (reg: Registry, id: string) => reg.annotations.find((a) => a.id === id) ?? null;
type Resolved = ResolvedOrganism | ResolvedStrain | ResolvedGenome | ResolvedAnnotation;
export function entryById(reg: Registry, id: string): { section: Section; entry: Resolved } | null {
  for (const s of SECTIONS) {
    const e = (reg[s] as Resolved[]).find((x) => x.id === id);
    if (e) return { section: s, entry: e };
  }
  return null;
}

/** Whether a build name ("GRCh38.p14", a 10x var 'genome' value) is the genome's: its build_regex at the start, any
 *  case (sclab's rule). */
export function buildMatches(g: Pick<GenomeEntry, 'build_regex'>, build: string): boolean {
  if (!g.build_regex) return false;
  try {
    return new RegExp(`^(?:${g.build_regex})`, 'i').test(build);
  } catch {
    return false;
  }
}

/** The genome a text names (typed in a field): its id; its name; an alias; its build pattern (users' first in each).
 *  null: none. */
export function findGenome(reg: Registry, text: string): ResolvedGenome | null {
  const t = text.trim();
  if (!t) return null;
  const low = t.toLowerCase();
  return (
    reg.genomes.find((g) => g.id === t) ??
    reg.genomes.find((g) => g.name.toLowerCase() === low) ??
    reg.genomes.find((g) => (g.aliases ?? []).some((a) => a.toLowerCase() === low)) ??
    reg.genomes.find((g) => buildMatches(g, t)) ??
    null
  );
}

// ---------------------------------------------------------------- tags by id

/** A stored tag as the app keeps it: an entry's id. A tag equal to a built-in genome's name ("GRCh38", the tags written
 *  before the registry) becomes its id; anything else stays as it is (plain text). */
export function tagId(tag: string, reg: Registry = PRESETS): string {
  if (reg.genomes.some((g) => g.id === tag)) return tag;
  const p = PRESETS.genomes.find((g) => g.name === tag && !g.organism_level);
  return p ? p.id : tag;
}

/** Tags normalized (tagId), unique, order kept. */
export const tagIds = (tags: readonly string[], reg: Registry = PRESETS): string[] => [...new Set(tags.map((t) => tagId(t, reg)))];

/** A tag as shown: its genome's current name (a rename shows everywhere); plain text as it is. */
export function tagLabel(tag: string, reg: Registry = PRESETS): string {
  return genomeById(reg, tag)?.name ?? tag;
}

/** A tag's organism name: its genome's (null: plain text, no organism grouping). */
export function tagOrganism(tag: string, reg: Registry = PRESETS): string | null {
  return genomeById(reg, tag)?.organism_name ?? null;
}

// ---------------------------------------------------------------- user patterns for the guess

export interface UserRule {
  re: RegExp;
  genome: ResolvedGenome;
  /** "TGME49_" / "/…/" or its label, for the tooltip's evidence */
  label: string;
}

/** The user's genomes' gene ID patterns, in registry order (they come before the built-in rules). */
export function userRules(reg: Registry): UserRule[] {
  const out: UserRule[] = [];
  for (const g of reg.genomes)
    if (g[ORIGIN] === 'user')
      for (const p of g.id_patterns ?? []) {
        const re = compilePattern(p);
        if (re) out.push({ re, genome: g, label: p.label || (p.prefix ? p.prefix.replace(/_+$/, '') : patternText(p)) });
      }
  return out;
}

// ---------------------------------------------------------------- the store merge (browser, server)

const newer = (a: Stamped | undefined, b: Stamped | undefined) => ((b?.modified ?? 0) > (a?.modified ?? 0) ? b : a);

/** Two copies of the user's entries merged per entry: the newer copy wins (ties: `a`); a tombstone removes the entries
 *  not newer than it, a newer entry drops it. */
export function mergeNewer(a: GenomesDoc, b: GenomesDoc): GenomesDoc {
  const deleted: Record<string, number> = { ...(a.deleted ?? {}) };
  for (const [id, t] of Object.entries(b.deleted ?? {})) deleted[id] = Math.max(deleted[id] ?? 0, t);
  const out = emptyDoc();
  for (const s of SECTIONS) {
    const map = new Map<string, Entry>();
    for (const e of a[s] as Entry[]) map.set(e.id, e);
    for (const e of b[s] as Entry[]) map.set(e.id, newer(map.get(e.id), e) as Entry);
    const kept: Entry[] = [];
    for (const [id, e] of map) {
      const t = deleted[id];
      if (t != null && (e.modified ?? 0) <= t) continue;
      if (t != null) delete deleted[id];
      kept.push(e);
    }
    (out[s] as Entry[]) = kept;
  }
  const refs = new Map<string, ReferenceEntry>();
  for (const e of a.references ?? []) refs.set(e.id, e);
  for (const e of b.references ?? []) refs.set(e.id, newer(refs.get(e.id), e) as ReferenceEntry);
  out.references = [];
  for (const [id, e] of refs) {
    const t = deleted[id];
    if (t != null && (e.modified ?? 0) <= t) continue;
    if (t != null) delete deleted[id];
    out.references.push(e);
  }
  out.deleted = deleted;
  return out;
}

// ---------------------------------------------------------------- format v1

/** taxon ids of built-in organisms in sclab 0.5.0.dev85-dev88 */
const V1_TAXON_IDS: Record<string, string> = { 'builtin:plasmodium-falciparum': '36329' };
/** genome keys format v1 did not have */
const V2_GENOME_KEYS = ['strain', 'accession', 'refseq_accession'];

/** A v1 document's entries in v2, as sclab's load() migrates them: an organism with a `strain` becomes a strain (same id)
 *  of the organism of its name (else a new `<id>-species` one); a genome on such a strain refers to its organism and the
 *  strain; a built-in organism or genome stored as is becomes the current built-in (with its strain and accessions). */
function migrateV1(doc: GenomesDoc, presets: Registry = PRESETS): GenomesDoc {
  type V1Organism = OrganismEntry & { strain?: string | null };
  const stamp = (e: Stamped) => (e.modified != null ? { modified: e.modified } : {});
  const list = doc.organisms as V1Organism[];
  const species = new Map<string, string>();
  for (const o of [...list, ...(presets.organisms as V1Organism[])]) if (!o.strain && !species.has(o.name)) species.set(o.name, o.id);
  const moved = new Map<string, StrainEntry>(presets.strains.map((s) => [s.id, s]));
  const organisms: OrganismEntry[] = [];
  const strains = [...doc.strains];
  for (const { strain, ...o } of list) {
    if (!strain) {
      const p = presets.organisms.find((x) => x.id === o.id);
      const taxon = o.taxon_id == null ? null : String(o.taxon_id);
      const asIs = p && o.name === p.name && [null, p.taxon_id, V1_TAXON_IDS[p.id]].includes(taxon);
      organisms.push(asIs ? { ...toSclab('organisms', p), ...stamp(o) } : o);
      continue;
    }
    let organism = species.get(o.name);
    if (organism === undefined) {
      organism = `${o.id}-species`;
      species.set(o.name, organism);
      organisms.push({ id: organism, name: o.name, ...stamp(o) });
    }
    const s: StrainEntry = { id: o.id, name: strain, organism, taxon_id: o.taxon_id ?? null, ...stamp(o) };
    strains.push(s);
    moved.set(s.id, s);
  }
  const v1Keys = (g: Entry) => JSON.stringify(Object.entries(normalized('genomes', g)).filter(([k]) => !V2_GENOME_KEYS.includes(k)));
  const genomes = doc.genomes.map((g) => {
    if (V2_GENOME_KEYS.some((k) => k in g)) return g;
    const s = moved.get(g.organism);
    const n = s ? { ...g, organism: s.organism, strain: s.id } : g;
    const p = presets.genomes.find((x) => x.id === g.id);
    return p && v1Keys(n) === v1Keys(p) ? { ...toSclab('genomes', p), ...stamp(g) } : n;
  });
  return { ...doc, organisms, strains, genomes };
}

/** A stored document read back: the sections (lists of objects with string ids), anything else dropped; v1 migrated to
 *  v2. A wrong version or shape throws (Import: "Can't read … · <detail>"). */
export function readDoc(v: unknown): GenomesDoc {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(T.notGenomes);
  const o = v as Record<string, unknown>;
  if (o.version !== 1 && o.version !== VERSION) throw new Error(T.badVersion(o.version));
  const out = emptyDoc();
  for (const s of SECTIONS) {
    const list = o[s];
    if (list == null) continue;
    if (!Array.isArray(list)) throw new Error(T.notGenomes);
    (out[s] as Entry[]) = list.filter((e): e is Entry => !!e && typeof e === 'object' && typeof (e as Entry).id === 'string' && !!(e as Entry).id);
  }
  const refs = o.references;
  if (refs != null) {
    if (!Array.isArray(refs)) throw new Error(T.notGenomes);
    out.references = refs.filter((e): e is ReferenceEntry => !!e && typeof e === 'object' && typeof (e as ReferenceEntry).id === 'string' && !!(e as ReferenceEntry).id && Array.isArray((e as ReferenceEntry).components)).map((e) => ({ ...e, extras: Array.isArray(e.extras) ? e.extras : [] }));
  }
  const d = o.deleted;
  if (d && typeof d === 'object' && !Array.isArray(d)) out.deleted = Object.fromEntries(Object.entries(d).filter(([, t]) => typeof t === 'number')) as Record<string, number>;
  return o.version === 1 ? migrateV1(out) : out;
}

/** The document sclab's load() takes: the v2 sections, each entry its section's keys only (app-only `modified`,
 *  tombstones and anything else left out); `references` only when there are any. */
export function forSclab(doc: GenomesDoc): Omit<GenomesDoc, 'deleted'> {
  const out: Omit<GenomesDoc, 'deleted'> = {
    version: VERSION,
    organisms: doc.organisms.map((e) => toSclab('organisms', e)),
    strains: doc.strains.map((e) => toSclab('strains', e)),
    genomes: doc.genomes.map((e) => toSclab('genomes', e)),
    annotations: doc.annotations.map((e) => toSclab('annotations', e)),
  };
  if (doc.references?.length) out.references = doc.references.map(referenceForSclab);
  return out;
}

// ---------------------------------------------------------------- Import / Export

/** Export: the user's entries (Only my entries), or all of them with the built-ins; file links left out. */
export function exportDoc(user: GenomesDoc, onlyMine: boolean, presetReg: Registry = PRESETS): Omit<GenomesDoc, 'deleted'> {
  const { references: _refs, ...mine } = forSclab(user); // references: the library's Export
  void _refs;
  const presets = rawPresets(presetReg);
  const noLink = (a: AnnotationEntry) => {
    const { table: _t, ...rest } = a;
    void _t;
    return rest;
  };
  if (onlyMine) return { ...mine, annotations: mine.annotations.map(noLink) };
  const ids = (s: Section) => new Set((mine[s] as Entry[]).map((e) => e.id));
  return {
    version: VERSION,
    organisms: [...mine.organisms, ...presets.organisms.filter((e) => !ids('organisms').has(e.id))],
    strains: [...mine.strains, ...presets.strains.filter((e) => !ids('strains').has(e.id))],
    genomes: [...mine.genomes, ...presets.genomes.filter((e) => !ids('genomes').has(e.id))],
    annotations: [...mine.annotations, ...presets.annotations.filter((e) => !ids('annotations').has(e.id))].map(noLink),
  };
}

export interface ImportPlan {
  doc: GenomesDoc;
  counts: Record<Section, number>;
  /** entries whose id the user already has, with different content: Keep mine (default) or Replace */
  conflicts: { section: Section; id: string; name: string }[];
  errors: EntryError[];
}

const entryName = (s: Section, e: Entry) => (s === 'annotations' ? (e as AnnotationEntry).release : (e as OrganismEntry).name);
const same = (a: Entry, b: Entry) => JSON.stringify({ ...a, modified: 0 }) === JSON.stringify({ ...b, modified: 0 });

/** Import's preview: the file's entries (built-ins it repeats unchanged left out), the conflicts with the user's, the
 *  entries load() would refuse. */
export function planImport(text: string, user: GenomesDoc, presetReg: Registry = PRESETS): ImportPlan {
  const presets = rawPresets(presetReg);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(String((e as Error).message ?? e));
  }
  const doc = readDoc(raw);
  doc.deleted = {};
  for (const s of SECTIONS) (doc[s] as Entry[]) = (doc[s] as Entry[]).filter((e) => !(presets[s] as Entry[]).some((p) => p.id === e.id && JSON.stringify(normalized(s, p)) === JSON.stringify(normalized(s, e))));
  const byId = <E extends Entry>(xs: E[]) => xs.filter((e, i) => xs.findIndex((x) => x.id === e.id) === i);
  const errors = validate({ ...doc, organisms: byId([...user.organisms, ...doc.organisms]), strains: byId([...user.strains, ...doc.strains]), genomes: byId([...user.genomes, ...doc.genomes]) }, presetReg).filter((e) =>
    (doc[e.section] as Entry[]).some((x) => x.id === e.id),
  );
  const conflicts: ImportPlan['conflicts'] = [];
  for (const s of SECTIONS)
    for (const e of doc[s] as Entry[]) {
      const mine = (user[s] as Entry[]).find((u) => u.id === e.id);
      if (mine && !same(mine, e)) conflicts.push({ section: s, id: e.id, name: entryName(s, mine) });
    }
  return { doc, counts: { organisms: doc.organisms.length, strains: doc.strains.length, genomes: doc.genomes.length, annotations: doc.annotations.length }, conflicts, errors };
}

/** Import: the plan's entries into the user's (a conflict: Replace takes the file's, else mine stays), stamped `now`;
 *  entries with errors left out. Returns the new document and how many entries came in. */
export function applyImport(plan: ImportPlan, user: GenomesDoc, replace: ReadonlySet<string>, now: number): { doc: GenomesDoc; added: number } {
  const bad = new Set(plan.errors.map((e) => `${e.section}|${e.id}`));
  const out: GenomesDoc = { ...user, organisms: [...user.organisms], strains: [...user.strains], genomes: [...user.genomes], annotations: [...user.annotations], deleted: { ...(user.deleted ?? {}) } };
  let added = 0;
  for (const s of SECTIONS)
    for (const e of plan.doc[s] as Entry[]) {
      if (bad.has(`${s}|${e.id}`)) continue;
      const list = out[s] as Entry[];
      const i = list.findIndex((u) => u.id === e.id);
      if (i >= 0) {
        if (same(list[i], e) || !replace.has(e.id)) continue;
        list[i] = { ...e, modified: now };
      } else list.push({ ...e, modified: now });
      delete out.deleted![e.id];
      added++;
    }
  return { doc: out, added };
}

// ---------------------------------------------------------------- the GFF/GTF sniff (until sclab's sniff_annotation)

export interface Sniff {
  taxon_id: string | null;
  build: string | null;
  id_prefix: string | null;
  source: string | null;
  organism: string | null;
  /** from the file name ("ToxoDB-68_TgondiiME49.gff" → "ToxoDB 68") */
  release: string | null;
}

/** What a GFF/GTF's name and head say: the taxon (##species … id=5811, #!organism-taxid), the build (#!genome-build, a
 *  VEuPathDB file name's strain), the gene IDs' common prefix ("TGME49_"), the source (the records' source column), the
 *  organism (#!organism), the release (a VEuPathDB file name). */
export function sniffAnnotation(name: string, head: string): Sniff {
  const out: Sniff = { taxon_id: null, build: null, id_prefix: null, source: null, organism: null, release: null };
  const lines = head.split(/\r?\n/);
  for (const l of lines) {
    if (!l.startsWith('#')) continue;
    const b = /^#[#!]\s*genome-(?:build|version)\s+(\S+)/i.exec(l);
    if (b && !out.build) out.build = b[1].replace(/\.p\d+$/, '');
    const sp = /^##species\s+\S*?[?&]id=(\d+)/i.exec(l) ?? /^#[#!]\s*(?:organism-)?taxid\s+(\d+)/i.exec(l);
    if (sp && out.taxon_id == null) out.taxon_id = sp[1];
    const org = /^#[#!]\s*organism\s+(.+)$/i.exec(l);
    if (org && !out.organism) out.organism = org[1].trim();
  }
  const base = name.replace(/^.*[\\/]/, '').replace(/\.gz$/i, '');
  const vb = /^([A-Za-z]+DB)-(\d+)_([A-Z][a-z]+)([A-Z0-9][A-Za-z0-9]*?)(?:_[A-Za-z]+)?\.(?:[Gg][Ff][Ff]3?|[Gg][Tt][Ff])$/.exec(base);
  if (vb) {
    out.release = `${vb[1]} ${vb[2]}`;
    out.build ??= vb[4];
    out.source = 'VEuPathDB';
  }
  const ids: string[] = [];
  const sources: string[] = [];
  for (const l of lines) {
    if (!l || l.startsWith('#')) continue;
    const c = l.split('\t');
    if (c.length < 9) continue;
    if (c[1] && c[1] !== '.') sources.push(c[1]);
    const id = /(?:gene_id\s+"|\bID=(?:gene:)?|gene_id=)([A-Za-z0-9_.:-]+)/.exec(c[8])?.[1];
    if (id) ids.push(id);
    if (ids.length >= 200) break;
  }
  if (!out.source && sources.length) out.source = mostCommon(sources);
  const prefixes = ids.map((id) => /^([A-Za-z][A-Za-z0-9]*?_)\d/.exec(id)?.[1] ?? /^([A-Za-z]+)\d/.exec(id)?.[1] ?? '').filter(Boolean);
  if (prefixes.length) out.id_prefix = mostCommon(prefixes);
  return out;
}

function mostCommon(xs: string[]): string {
  const c = new Map<string, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** The registry genome a GFF/GTF's sniff names (its build, else its gene ID prefix); organism-level genomes are no
 *  assembly. null: none. */
export function genomeOfSniff(reg: Registry, s: Pick<Sniff, 'build' | 'id_prefix'>): ResolvedGenome | null {
  const pick = reg.genomes.filter((g) => !g.organism_level);
  const byBuild = s.build ? (pick.find((g) => buildMatches(g, s.build!)) ?? pick.find((g) => g.name === s.build)) : null;
  return byBuild ?? (s.id_prefix ? (pick.find((g) => (g.id_patterns ?? []).some((p) => p.prefix === s.id_prefix)) ?? null) : null);
}

/** "Read from the file: taxon 5811 · build ME49 · IDs start with TGME49_" (the parts found; '' none). */
export function sniffLine(s: Pick<Sniff, 'taxon_id' | 'build' | 'id_prefix'>): string {
  const parts = [s.taxon_id != null ? `taxon ${s.taxon_id}` : '', s.build ? `build ${s.build}` : '', s.id_prefix ? `IDs start with ${s.id_prefix}` : ''].filter(Boolean);
  return parts.length ? `${T.readFromFile} ${parts.join(' · ')}` : '';
}

// ---------------------------------------------------------------- the tree

export type Chip = 'all' | 'mine' | 'builtin';

export interface TreeRow {
  section: Section;
  id: string;
  name: string;
  depth: 0 | 1 | 2;
  builtin: boolean;
  /** a genome's strain, when its name is another one */
  strain?: string;
  /** has children (organisms: genomes; genomes: releases) */
  parent: boolean;
}

/** The tree organism › genome › annotation release (strains are no level: a genome shows its strain): Mine first within each level, then built-ins (in preset order; Mine
 *  by name). The filter field matches names, aliases, patterns, strains, accessions, taxon ids (a match keeps its ancestors); the chips keep
 *  only Mine or Built-in rows (and the ancestors they need). */
export function treeRows(reg: Registry, filter = '', chip: Chip = 'all'): TreeRow[] {
  const q = filter.trim().toLowerCase();
  const hit = (...xs: (string | number | null | undefined)[]) => !q || xs.some((x) => x != null && String(x).toLowerCase().includes(q));
  const want = (o: Origin) => chip === 'all' || (chip === 'mine' ? o === 'user' : o === 'preset');
  const order = <E extends { name?: string; release?: string; [ORIGIN]: Origin }>(xs: E[]) => [
    ...xs.filter((x) => x[ORIGIN] === 'user').sort((a, b) => String(a.name ?? a.release).localeCompare(String(b.name ?? b.release))),
    ...xs.filter((x) => x[ORIGIN] === 'preset'),
  ];
  const rows: TreeRow[] = [];
  for (const o of order(reg.organisms)) {
    const genomes = order(reg.genomes.filter((g) => g.organism === o.id));
    const sub: TreeRow[] = [];
    for (const g of genomes) {
      const anns = order(reg.annotations.filter((a) => a.genome === g.id));
      const aRows = anns.filter((a) => want(a[ORIGIN]) && (hit(a.release, a.source, a.date) || hit(g.name) || hit(o.name))).map((a) => ({ section: 'annotations' as const, id: a.id, name: a.release, depth: 2 as const, builtin: a[ORIGIN] === 'preset', parent: false }));
      const gSelf = want(g[ORIGIN]) && (hit(g.name, ...(g.aliases ?? []), ...(g.id_patterns ?? []).map(patternText), g.source, g.strain_name, g.accession, g.refseq_accession) || hit(o.name, o.taxon_id));
      const strain = g.strain_name && g.strain_name !== g.name ? { strain: g.strain_name } : {};
      if (gSelf || aRows.length) sub.push({ section: 'genomes', id: g.id, name: g.name, depth: 1, builtin: g[ORIGIN] === 'preset', ...strain, parent: anns.length > 0 }, ...aRows);
    }
    const oSelf = want(o[ORIGIN]) && hit(o.name, o.taxon_id);
    if (oSelf || sub.length) rows.push({ section: 'organisms', id: o.id, name: o.name, depth: 0, builtin: o[ORIGIN] === 'preset', parent: genomes.length > 0 }, ...sub);
  }
  return rows;
}

// ---------------------------------------------------------------- the strings

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** The Genomes page's strings (docs/contracts/genomes.md, verbatim; "invented" where the spec gave none). */
export const GENOMES_TEXT = {
  title: 'Genomes',
  savedBrowser: 'Saved in this browser',
  savedBoth: 'Saved in this browser and on the server',
  filter: 'Filter',
  chips: { all: 'All', mine: 'Mine', builtin: 'Built-in' } as Record<Chip, string>,
  builtin: 'Built-in',
  emptyMine: 'No entries of your own · use Add or Import',
  noMatch: 'No entries match', // invented
  // Add ▾
  add: 'Add',
  addOrganism: 'Organism',
  addGenome: 'Genome',
  addAnnotation: 'Annotation release',
  fromGff: 'From a GFF/GTF…',
  import: 'Import…',
  export: 'Export…',
  ctxAddGenome: 'Add genome',
  ctxAddAnnotation: 'Add annotation release',
  addGenomeEllipsis: 'Add genome…',
  // details
  duplicate: 'Duplicate to edit',
  copyName: (name: string) => `${name} (copy)`,
  delete: 'Delete',
  replaces: (name: string) => `Replaces the built-in ${name}`,
  selectHint: 'Select an entry', // invented (the details panel with nothing selected)
  kindOrganism: 'Organism', // invented (the details panel's heading kind)
  kindGenome: 'Genome', // invented
  kindAnnotation: 'Annotation release', // invented
  // organism form
  name: 'Name',
  taxon: 'NCBI taxon ID',
  lookUp: 'Look up ↗',
  noTaxon: 'Without it, the CELLxGENE check flags this organism',
  digitsOnly: 'Use digits only',
  // genome form
  organism: 'Organism',
  strain: 'Strain',
  noStrain: 'None', // invented (the empty Strain choice)
  accession: 'Accession',
  badAccession: 'Use an assembly accession · GCA_000001405.15', // invented
  otherStrain: 'Strain of another organism', // invented
  levelNoAccession: 'Species-wide IDs · no strain or accession', // invented
  aliases: 'Aliases',
  addAlias: 'Add alias', // invented (the chips field's placeholder)
  removeAlias: (a: string) => `Remove ${a}`, // invented
  source: 'Source',
  patterns: 'Gene ID patterns',
  colStarts: 'Starts with',
  colRegex: 'Regex',
  colLabel: 'Label',
  /** the "Starts with" column's hint: a prefix needs a digit after it (sclab's rule) */
  prefixHint: 'Followed by a digit · use a regex for other IDs', // invented
  /** "8,104 genes" (the row's live count in the current dataset) */
  genes: (n: number) => plural(n, 'gene'),
  useRegex: 'Use a regex',
  usePrefix: 'Use a prefix', // invented (the ⋯ item back from regex mode)
  remove: 'Remove',
  rowMenu: 'Pattern actions', // invented (the ⋯ button's accessible name)
  addPattern: 'Add pattern',
  badPattern: (detail: string) => `Not a valid pattern · ${detail}`,
  emptyPattern: 'empty', // invented (the detail of an empty pattern)
  alsoUsedBy: (names: string) => `Also used by ${names}`,
  /** the live test line: "Matches 8,104 of 8,322 genes in pbmc-12k" */
  matches: (m: number, total: number, dataset: string) => `Matches ${fmt(m)} of ${fmt(total)} genes in ${dataset}`,
  openToTest: 'Open a dataset to test',
  moreOptions: 'More options',
  buildPattern: 'Build name pattern',
  buildHint: 'Matches the genome name in 10x and GFF files',
  speciesWide: 'Species-wide IDs', // invented (organism_level)
  speciesWideHint: 'Same IDs in every assembly · the guess names the organism, not the assembly', // invented
  // annotation form
  genome: 'Genome',
  release: 'Release',
  date: 'Date',
  url: 'URL',
  geneTable: 'Gene table',
  /** the gene table field's link: Make gene table, the new table fills the field */
  fromGffShort: 'From GFF/GTF…',
  // the GFF/GTF dialog
  gffTitle: 'From a GFF/GTF', // invented (its title)
  readFromFile: 'Read from the file:',
  newEntry: 'New',
  cancel: 'Cancel',
  addBtn: 'Add',
  added: (genome: string, release: string) => (release ? `Added ${genome} · ${release}` : `Added ${genome}`),
  cantReadFile: (name: string, detail: string) => `Can't read ${name} · ${detail}`,
  // Export
  exportTitle: 'Export genomes', // invented
  onlyMine: 'Only my entries',
  fileName: 'sclab-genomes.json',
  noLinks: "File links aren't exported",
  exportBtn: 'Export', // invented
  // Import
  importTitle: 'Import genomes', // invented
  /** "3 organisms, 5 genomes, 4 releases" */
  preview: (c: Record<Section, number>) => [plural(c.organisms, 'organism'), c.strains ? plural(c.strains, 'strain') : '', plural(c.genomes, 'genome'), plural(c.annotations, 'release')].filter(Boolean).join(', '),
  keepMine: 'Keep mine',
  replace: 'Replace',
  importBtn: 'Import',
  imported: (n: number) => `Imported ${plural(n, 'entry', 'entries')}`,
  cantRead: (file: string, detail: string) => `Can't read ${file} · ${detail}`,
  nothingNew: 'Nothing new to import', // invented
  skipped: (n: number) => `${plural(n, 'entry', 'entries')} with errors left out`, // invented
  // Delete
  /** "Delete ME49? · used by 4 files and 2 datasets · their tags stay as plain text" (an organism: "· and its 2 genomes") */
  deleteConfirm: (name: string, files: number, datasets: number, genomes: number | null) =>
    [
      `Delete ${name}?`,
      files || datasets ? `used by ${[files ? plural(files, 'file') : '', datasets ? plural(datasets, 'dataset') : ''].filter(Boolean).join(' and ')}` : '',
      files || datasets ? 'their tags stay as plain text' : '',
      genomes ? `and its ${plural(genomes, 'genome')}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  deleted: (name: string) => `Deleted ${name}`, // invented (the toast)
  // Dataset info
  notInGenomes: 'Not in Genomes',
  // validation (invented)
  idRequired: 'Id required',
  nameRequired: 'Name required',
  releaseRequired: 'Release required',
  organismRequired: 'Organism required',
  genomeRequired: 'Genome required',
  unknownRef: (id: string) => `No such entry · ${id}`,
  duplicateId: (id: string) => `Id used twice · ${id}`,
  // a reference's (the JS fallback of sclab's load(); with Python, sclab's messages)
  refNoGenome: 'Needs a genome',
  refGenomeTwice: (name: string) => `Already in this reference · ${name}`,
  refOtherRelease: (id: string) => `Release of another genome · ${id}`,
  refExtraId: (id: string) => `Extra id is a genome id · ${id}`,
  refExtraTwice: (id: string) => `Extra id used twice · ${id}`,
  refGeneTwice: (id: string) => `Gene ID used twice · ${id}`,
  notGenomes: 'Not a genomes file',
  badVersion: (v: unknown) => `Not a genomes file · version ${String(v ?? 'missing')}`,
  saveFailed: (detail: string) => `Can't save to the server · ${detail}`, // invented
};
const T = GENOMES_TEXT;

/** NCBI Taxonomy's page for a taxon (the "Look up ↗" link; with no id, its search). */
export const taxonUrl = (id: string | number | null | undefined, name = '') =>
  id != null && /^\d+$/.test(String(id)) ? `https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${id}` : `https://www.ncbi.nlm.nih.gov/taxonomy/?term=${encodeURIComponent(name)}`;

/** sclab's built-ins, the build-time snapshot of presets() (the backend's genomes.presets replaces it when it answers;
 *  the default of every lookup). */
export const PRESETS: Registry = fromWire(PRESET_DATA);
