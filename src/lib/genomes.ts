// The genome registry (docs/contracts/genomes.md): organisms › genomes › annotation releases in sclab's `sclab.genomes`
// format v1, the app's built-ins (PRESETS, fixed `builtin:` ids), validation, the merge of the user's entries over the
// presets, the resolved entries, gene ID patterns (a prefix or a /regex/), their live count on gene names, the JS sniff
// of a GFF/GTF head, Import/Export, the per-entry "newer copy wins" merge of two stores (browser, server), and every
// string of the Genomes page. Pure: no Svelte, no backend (scripts/test-genomes.mjs).
//
// When sclab ships sclab.genomes (presets() / load() / count_matches() / sniff_annotation()), PRESETS is replaced by
// presets(), merge() by load() through the backend, countMatches by count_matches (the app already asks the backend first:
// state/genomes.svelte.ts) and sniffAnnotation by sniff_annotation. The contract lists exactly what changes.

// ---------------------------------------------------------------- the format (v1)

/** The key of the resolved entries' preset/user marker. sclab hasn't named it yet: change it here only. */
export const ORIGIN = 'origin' as const;
export type Origin = 'preset' | 'user';

/** A gene ID pattern: a prefix ("TGME49_") or a regex (typed as /…/, stored without the slashes); label, strain optional. */
export interface IdPattern {
  prefix?: string;
  regex?: string;
  label?: string;
  strain?: string;
}

/** App-only fields (never sent to sclab): `modified`, ms since the epoch (the newer copy of an entry wins). */
interface Stamped {
  id: string;
  modified?: number;
}

export interface OrganismEntry extends Stamped {
  name: string;
  /** NCBI Taxonomy id (digits); none allowed (the CELLxGENE check flags it) */
  taxon_id?: number | null;
  strain?: string | null;
}

export interface GenomeEntry extends Stamped {
  name: string;
  /** an organism's id */
  organism: string;
  aliases?: string[];
  /** "Build name pattern": matches the genome name in 10x and GFF files */
  build_regex?: string | null;
  id_patterns?: IdPattern[];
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

export type Section = 'organisms' | 'genomes' | 'annotations';
export const SECTIONS: Section[] = ['organisms', 'genomes', 'annotations'];
export type Entry = OrganismEntry | GenomeEntry | AnnotationEntry;

/** A genomes document: the user's entries (or the presets). `deleted`: app-only tombstones, id → ms. */
export interface GenomesDoc {
  version: 1;
  organisms: OrganismEntry[];
  genomes: GenomeEntry[];
  annotations: AnnotationEntry[];
  deleted?: Record<string, number>;
}

export const emptyDoc = (): GenomesDoc => ({ version: 1, organisms: [], genomes: [], annotations: [], deleted: {} });

// ---------------------------------------------------------------- the built-ins

/** The app's built-ins until sclab's presets() (ids fixed forever; the contract lists them). Organisms: scientific
 *  names; their ids keep the app's earlier organism keys. Genomes: the earlier presets in order (per organism the most
 *  recent first), then the strains the gene ID rules name. Patterns only where a prefix names the genome (an Ensembl
 *  prefix names only the organism: the built-in rules in organisms.ts keep those). */
export const PRESETS: GenomesDoc = {
  version: 1,
  organisms: [
    { id: 'builtin:human', name: 'Homo sapiens', taxon_id: 9606 },
    { id: 'builtin:mouse', name: 'Mus musculus', taxon_id: 10090 },
    { id: 'builtin:rat', name: 'Rattus norvegicus', taxon_id: 10116 },
    { id: 'builtin:zebrafish', name: 'Danio rerio', taxon_id: 7955 },
    { id: 'builtin:fly', name: 'Drosophila melanogaster', taxon_id: 7227 },
    { id: 'builtin:worm', name: 'Caenorhabditis elegans', taxon_id: 6239 },
    { id: 'builtin:yeast', name: 'Saccharomyces cerevisiae', taxon_id: 559292, strain: 'S288C' },
    { id: 'builtin:toxoplasma', name: 'Toxoplasma gondii', taxon_id: 5811 },
    { id: 'builtin:plasmodium', name: 'Plasmodium falciparum', taxon_id: 5833 },
  ],
  genomes: [
    { id: 'builtin:GRCh38', name: 'GRCh38', organism: 'builtin:human', aliases: ['hg38'], build_regex: '^(GRCh38|hg38)', source: 'Ensembl' },
    { id: 'builtin:GRCh37', name: 'GRCh37', organism: 'builtin:human', aliases: ['hg19'], build_regex: '^(GRCh37|hg19)', source: 'Ensembl' },
    { id: 'builtin:GRCm39', name: 'GRCm39', organism: 'builtin:mouse', aliases: ['mm39'], build_regex: '^(GRCm39|mm39)', source: 'Ensembl' },
    { id: 'builtin:GRCm38', name: 'GRCm38', organism: 'builtin:mouse', aliases: ['mm10'], build_regex: '^(GRCm38|mm10)', source: 'Ensembl' },
    { id: 'builtin:mRatBN7.2', name: 'mRatBN7.2', organism: 'builtin:rat', aliases: ['rn7'], build_regex: '^(mRatBN7|rn7)', source: 'Ensembl' },
    { id: 'builtin:GRCz11', name: 'GRCz11', organism: 'builtin:zebrafish', aliases: ['danRer11'], build_regex: '^(GRCz11|danRer11)', source: 'Ensembl' },
    { id: 'builtin:BDGP6', name: 'BDGP6', organism: 'builtin:fly', aliases: ['dm6'], build_regex: '^(BDGP6|dm6)', source: 'Ensembl' },
    { id: 'builtin:WBcel235', name: 'WBcel235', organism: 'builtin:worm', aliases: ['ce11'], build_regex: '^(WBcel235|ce11)', source: 'Ensembl' },
    { id: 'builtin:R64', name: 'R64', organism: 'builtin:yeast', aliases: ['sacCer3'], build_regex: '^(R64|sacCer3)', source: 'Ensembl' },
    { id: 'builtin:ME49', name: 'ME49', organism: 'builtin:toxoplasma', aliases: [], id_patterns: [{ prefix: 'TGME49_', label: 'ME49 genes', strain: 'ME49' }], source: 'VEuPathDB' },
    { id: 'builtin:GT1', name: 'GT1', organism: 'builtin:toxoplasma', aliases: [], id_patterns: [{ prefix: 'TGGT1_', label: 'GT1 genes', strain: 'GT1' }], source: 'VEuPathDB' },
    { id: 'builtin:VEG', name: 'VEG', organism: 'builtin:toxoplasma', aliases: [], id_patterns: [{ prefix: 'TGVEG_', label: 'VEG genes', strain: 'VEG' }], source: 'VEuPathDB' },
    { id: 'builtin:3D7', name: '3D7', organism: 'builtin:plasmodium', aliases: [], id_patterns: [{ prefix: 'PF3D7_', label: '3D7 genes', strain: '3D7' }], source: 'VEuPathDB' },
  ],
  annotations: [],
};

export const GENOME_SOURCES = ['Ensembl', 'NCBI', 'VEuPathDB', 'UCSC', 'Custom'] as const;

// ---------------------------------------------------------------- ids

/** The id prefix of a user entry per section (sclab: `organism:tgondii-me49`, `genome:ME49`, `annotation:toxodb-68`). */
export const ID_PREFIX: Record<Section, string> = { organisms: 'organism:', genomes: 'genome:', annotations: 'annotation:' };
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

/** The barnyard guard sclab puts before custom patterns: no letter or digit right before ("GRCh38_TGME49_…" matches). */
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

/** A pattern compiled (JS semantics; sclab's count uses Python's `re`: lookbehind and named groups differ). null: bad
 *  regex or empty prefix. A prefix is escaped and start-anchored, both get the barnyard guard. */
export function compilePattern(p: IdPattern): RegExp | null {
  if (p.regex != null) {
    if (!p.regex || regexError(p.regex)) return null;
    return new RegExp(`${GUARD}(?:${p.regex})`);
  }
  if (!p.prefix) return null;
  return new RegExp(`(?:^|${GUARD}(?<=[_.:|-]))${escapeRe(p.prefix)}`);
}

/** A pattern's key for duplicates: the prefix, or /regex/. */
const patternKey = (p: IdPattern) => patternText(p);

/** Of `names`, how many any of `patterns` matches (the live count, until sclab's count_matches). */
export function countMatches(patterns: readonly IdPattern[], names: readonly string[]): { matched: number; total: number } {
  const res = patterns.map(compilePattern).filter((r): r is RegExp => !!r);
  let matched = 0;
  if (res.length) for (const n of names) if (res.some((r) => r.test(n))) matched++;
  return { matched, total: names.length };
}

// ---------------------------------------------------------------- validation

export interface EntryError {
  /** the entry's id ('' when it has none) */
  id: string;
  section: Section;
  /** the field: 'id', 'name', 'taxon_id', 'id_patterns', 'build_regex', 'organism', 'genome', 'release' */
  field: string;
  /** for a pattern: its index */
  index?: number;
  message: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** An entry's problems (the form's inline errors; Import's and load's refusals). `known`: the ids references may name
 *  (the presets' and the user's). */
export function entryErrors(section: Section, e: Partial<Entry>, known?: { organisms: Set<string>; genomes: Set<string> }): EntryError[] {
  const out: EntryError[] = [];
  const id = str(e.id);
  const err = (field: string, message: string, index?: number) => out.push({ id, section, field, message, ...(index != null ? { index } : {}) });
  if (!id) err('id', T.idRequired);
  if (section === 'organisms') {
    const o = e as Partial<OrganismEntry>;
    if (!str(o.name).trim()) err('name', T.nameRequired);
    if (o.taxon_id != null && !/^\d+$/.test(str(o.taxon_id))) err('taxon_id', T.digitsOnly);
  } else if (section === 'genomes') {
    const g = e as Partial<GenomeEntry>;
    if (!str(g.name).trim()) err('name', T.nameRequired);
    if (!str(g.organism)) err('organism', T.organismRequired);
    else if (known && !known.organisms.has(str(g.organism))) err('organism', T.unknownRef(str(g.organism)));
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
export function validate(doc: GenomesDoc, presets: GenomesDoc = PRESETS): EntryError[] {
  const known = {
    organisms: new Set([...presets.organisms, ...doc.organisms].map((x) => x.id)),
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

// ---------------------------------------------------------------- the merged registry

export interface ResolvedOrganism extends OrganismEntry {
  [ORIGIN]: Origin;
}
export interface ResolvedGenome extends GenomeEntry {
  organism_name: string;
  taxon_id: number | null;
  [ORIGIN]: Origin;
}
export interface ResolvedAnnotation extends AnnotationEntry {
  genome_name: string;
  organism_id: string;
  taxon_id: number | null;
  [ORIGIN]: Origin;
}

export interface Registry {
  organisms: ResolvedOrganism[];
  genomes: ResolvedGenome[];
  annotations: ResolvedAnnotation[];
  /** a pattern several genomes use: its text and their ids (users' first) */
  duplicates: { pattern: string; ids: string[] }[];
  /** the user's entries that load() would refuse (bad regex, a reference to nothing); they are left out */
  errors: EntryError[];
  /** preset ids a user entry overrides */
  replaced: string[];
}

/** The user's entries merged over the presets (sclab's load()): a user entry with a preset's id overrides it on purpose;
 *  entries load() would refuse are left out (their errors listed); references resolved (organism_name, taxon_id; an
 *  annotation's genome_name, organism_id, taxon_id); each entry marked preset or user (ORIGIN). Users' entries first. */
export function merge(user: GenomesDoc, presets: GenomesDoc = PRESETS): Registry {
  const errors = validate(user, presets);
  const bad = new Set(errors.map((e) => `${e.section}|${e.id}`));
  const ok = <S extends Section>(s: S) => (user[s] as Entry[]).filter((e) => e.id && !bad.has(`${s}|${e.id}`)) as GenomesDoc[S];
  const replaced: string[] = [];
  const pick = <E extends Entry>(s: Section, mine: E[], pre: E[]): [E, Origin][] => {
    const ids = new Set(mine.map((e) => e.id));
    for (const p of pre) if (ids.has(p.id)) replaced.push(p.id);
    return [...mine.map((e) => [e, 'user'] as [E, Origin]), ...pre.filter((p) => !ids.has(p.id)).map((p) => [p, 'preset'] as [E, Origin])];
  };
  const organisms: ResolvedOrganism[] = pick('organisms', ok('organisms'), presets.organisms).map(([e, o]) => ({ ...e, [ORIGIN]: o }));
  const orgById = new Map(organisms.map((o) => [o.id, o]));
  const genomes: ResolvedGenome[] = pick('genomes', ok('genomes'), presets.genomes)
    .filter(([g]) => orgById.has(g.organism))
    .map(([g, o]) => {
      const org = orgById.get(g.organism)!;
      return { ...g, organism_name: org.name, taxon_id: org.taxon_id ?? null, [ORIGIN]: o };
    });
  const genById = new Map(genomes.map((g) => [g.id, g]));
  const annotations: ResolvedAnnotation[] = pick('annotations', ok('annotations'), presets.annotations)
    .filter(([a]) => genById.has(a.genome))
    .map(([a, o]) => {
      const g = genById.get(a.genome)!;
      return { ...a, genome_name: g.name, organism_id: g.organism, taxon_id: g.taxon_id, [ORIGIN]: o };
    });
  const byPattern = new Map<string, string[]>();
  for (const g of genomes) for (const p of g.id_patterns ?? []) byPattern.set(patternKey(p), [...new Set([...(byPattern.get(patternKey(p)) ?? []), g.id])]);
  const duplicates = [...byPattern.entries()].filter(([, ids]) => ids.length > 1).map(([pattern, ids]) => ({ pattern, ids }));
  return { organisms, genomes, annotations, duplicates, errors, replaced };
}

// ---------------------------------------------------------------- lookups

export const genomeById = (reg: Registry, id: string) => reg.genomes.find((g) => g.id === id) ?? null;
export const organismById = (reg: Registry, id: string) => reg.organisms.find((o) => o.id === id) ?? null;
export const annotationById = (reg: Registry, id: string) => reg.annotations.find((a) => a.id === id) ?? null;
export function entryById(reg: Registry, id: string): { section: Section; entry: ResolvedOrganism | ResolvedGenome | ResolvedAnnotation } | null {
  for (const s of SECTIONS) {
    const e = (reg[s] as (ResolvedOrganism | ResolvedGenome | ResolvedAnnotation)[]).find((x) => x.id === id);
    if (e) return { section: s, entry: e };
  }
  return null;
}

/** The genome a text names: its id; its name; an alias; its build pattern (users' first in each). null: none. */
export function findGenome(reg: Registry, text: string): ResolvedGenome | null {
  const t = text.trim();
  if (!t) return null;
  const low = t.toLowerCase();
  return (
    reg.genomes.find((g) => g.id === t) ??
    reg.genomes.find((g) => g.name.toLowerCase() === low) ??
    reg.genomes.find((g) => (g.aliases ?? []).some((a) => a.toLowerCase() === low)) ??
    reg.genomes.find((g) => {
      if (!g.build_regex || regexError(g.build_regex)) return false;
      return new RegExp(g.build_regex, 'i').test(t);
    }) ??
    null
  );
}

// ---------------------------------------------------------------- tags by id

/** A stored tag as the app keeps it: an entry's id. A tag equal to a built-in genome's name ("GRCh38", the tags written
 *  before the registry) becomes its id; anything else stays as it is (plain text). */
export function tagId(tag: string, reg: Registry = PRESET_REGISTRY): string {
  if (reg.genomes.some((g) => g.id === tag)) return tag;
  const p = PRESETS.genomes.find((g) => g.name === tag);
  return p ? p.id : tag;
}

/** Tags normalized (tagId), unique, order kept. */
export const tagIds = (tags: readonly string[], reg: Registry = PRESET_REGISTRY): string[] => [...new Set(tags.map((t) => tagId(t, reg)))];

/** A tag as shown: its genome's current name (a rename shows everywhere); plain text as it is. */
export function tagLabel(tag: string, reg: Registry = PRESET_REGISTRY): string {
  return genomeById(reg, tag)?.name ?? tag;
}

/** A tag's organism name: its genome's (null: plain text, no organism grouping). */
export function tagOrganism(tag: string, reg: Registry = PRESET_REGISTRY): string | null {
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
        if (re) out.push({ re, genome: g, label: p.prefix ? p.prefix.replace(/_+$/, '') : patternText(p) });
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
  out.deleted = deleted;
  return out;
}

/** A stored document read back: the v1 sections (lists of objects with string ids), anything else dropped. A wrong
 *  version or shape throws (Import: "Can't read … · <detail>"). */
export function readDoc(v: unknown): GenomesDoc {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(T.notGenomes);
  const o = v as Record<string, unknown>;
  if (o.version !== 1) throw new Error(T.badVersion(o.version));
  const out = emptyDoc();
  for (const s of SECTIONS) {
    const list = o[s];
    if (list == null) continue;
    if (!Array.isArray(list)) throw new Error(T.notGenomes);
    (out[s] as Entry[]) = list.filter((e): e is Entry => !!e && typeof e === 'object' && typeof (e as Entry).id === 'string' && !!(e as Entry).id);
  }
  const d = o.deleted;
  if (d && typeof d === 'object' && !Array.isArray(d)) out.deleted = Object.fromEntries(Object.entries(d).filter(([, t]) => typeof t === 'number')) as Record<string, number>;
  return out;
}

/** The document sclab's load() takes: the v1 sections, app-only fields (`modified`, tombstones) left out. */
export function forSclab(doc: GenomesDoc): Omit<GenomesDoc, 'deleted'> {
  const strip = <E extends Entry>(e: E) => {
    const { modified: _m, ...rest } = e;
    void _m;
    return rest as E;
  };
  return { version: 1, organisms: doc.organisms.map(strip), genomes: doc.genomes.map(strip), annotations: doc.annotations.map(strip) };
}

// ---------------------------------------------------------------- Import / Export

/** Export: the user's entries (Only my entries), or all of them with the built-ins; file links left out. */
export function exportDoc(user: GenomesDoc, onlyMine: boolean, presets: GenomesDoc = PRESETS): Omit<GenomesDoc, 'deleted'> {
  const mine = forSclab(user);
  const noLink = (a: AnnotationEntry) => {
    const { table: _t, ...rest } = a;
    void _t;
    return rest;
  };
  if (onlyMine) return { ...mine, annotations: mine.annotations.map(noLink) };
  const ids = (s: Section) => new Set((mine[s] as Entry[]).map((e) => e.id));
  return {
    version: 1,
    organisms: [...mine.organisms, ...presets.organisms.filter((e) => !ids('organisms').has(e.id))],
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
export function planImport(text: string, user: GenomesDoc, presets: GenomesDoc = PRESETS): ImportPlan {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(String((e as Error).message ?? e));
  }
  const doc = readDoc(raw);
  doc.deleted = {};
  for (const s of SECTIONS) (doc[s] as Entry[]) = (doc[s] as Entry[]).filter((e) => !(presets[s] as Entry[]).some((p) => p.id === e.id && same(p, e)));
  const merged: GenomesDoc = { ...doc, organisms: [...user.organisms, ...doc.organisms], genomes: [...user.genomes, ...doc.genomes] };
  const errors = validate({ ...doc, organisms: merged.organisms.filter((o, i, l) => l.findIndex((x) => x.id === o.id) === i), genomes: merged.genomes.filter((g, i, l) => l.findIndex((x) => x.id === g.id) === i) }, presets).filter((e) =>
    (doc[e.section] as Entry[]).some((x) => x.id === e.id),
  );
  const conflicts: ImportPlan['conflicts'] = [];
  for (const s of SECTIONS)
    for (const e of doc[s] as Entry[]) {
      const mine = (user[s] as Entry[]).find((u) => u.id === e.id);
      if (mine && !same(mine, e)) conflicts.push({ section: s, id: e.id, name: entryName(s, mine) });
    }
  return { doc, counts: { organisms: doc.organisms.length, genomes: doc.genomes.length, annotations: doc.annotations.length }, conflicts, errors };
}

/** Import: the plan's entries into the user's (a conflict: Replace takes the file's, else mine stays), stamped `now`;
 *  entries with errors left out. Returns the new document and how many entries came in. */
export function applyImport(plan: ImportPlan, user: GenomesDoc, replace: ReadonlySet<string>, now: number): { doc: GenomesDoc; added: number } {
  const bad = new Set(plan.errors.map((e) => `${e.section}|${e.id}`));
  const out: GenomesDoc = { ...user, organisms: [...user.organisms], genomes: [...user.genomes], annotations: [...user.annotations], deleted: { ...(user.deleted ?? {}) } };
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
  taxon_id: number | null;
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
    if (sp && out.taxon_id == null) out.taxon_id = Number(sp[1]);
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
  /** has children (organisms: genomes; genomes: releases) */
  parent: boolean;
}

/** The tree organism › genome › annotation release: Mine first within each level, then built-ins (in preset order; Mine
 *  by name). The filter field matches names, aliases, patterns, taxon ids (a match keeps its ancestors); the chips keep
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
      const gSelf = want(g[ORIGIN]) && (hit(g.name, ...(g.aliases ?? []), ...(g.id_patterns ?? []).map(patternText), g.source) || hit(o.name, o.taxon_id));
      if (gSelf || aRows.length) sub.push({ section: 'genomes', id: g.id, name: g.name, depth: 1, builtin: g[ORIGIN] === 'preset', parent: anns.length > 0 }, ...aRows);
    }
    const oSelf = want(o[ORIGIN]) && hit(o.name, o.taxon_id, o.strain);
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
  strain: 'Strain',
  noTaxon: 'Without it, the CELLxGENE check flags this organism',
  digitsOnly: 'Use digits only',
  // genome form
  organism: 'Organism',
  aliases: 'Aliases',
  addAlias: 'Add alias', // invented (the chips field's placeholder)
  removeAlias: (a: string) => `Remove ${a}`, // invented
  source: 'Source',
  patterns: 'Gene ID patterns',
  colStarts: 'Starts with',
  colRegex: 'Regex',
  colLabel: 'Label',
  colStrain: 'Strain',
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
  preview: (c: Record<Section, number>) => [plural(c.organisms, 'organism'), plural(c.genomes, 'genome'), plural(c.annotations, 'release')].join(', '),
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
  notGenomes: 'Not a genomes file',
  badVersion: (v: unknown) => `Not a genomes file · version ${String(v ?? 'missing')}`,
  saveFailed: (detail: string) => `Can't save to the server · ${detail}`, // invented
};
const T = GENOMES_TEXT;

/** NCBI Taxonomy's page for a taxon (the "Look up ↗" link; with no id, its search). */
export const taxonUrl = (id: string | number | null | undefined, name = '') =>
  id != null && /^\d+$/.test(String(id)) ? `https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${id}` : `https://www.ncbi.nlm.nih.gov/taxonomy/?term=${encodeURIComponent(name)}`;

/** The built-ins alone (the default of every lookup). */
export const PRESET_REGISTRY: Registry = merge(emptyDoc());
