// Registry genomes and the genome names of hosted tables and VEuPathDB files (specs gene-aliases.md §1, §2, §7): a hosted
// stem's genome is VEuPathDB's organism code ("Pfalciparum3D7", "TgondiiME49") or Ensembl's "<Species>.<assembly>"
// ("Homo_sapiens.GRCh38"). The index names no registry genome: the code is derived from the registry genome (species,
// strain, assembly). Pure (node tests).
import type { Registry, ResolvedGenome } from './genomes';
import { assemblyName, compTag, speciesSource, veupathSite } from './references';

/** VEuPathDB's organism code: genus initial, species epithet, strain (else the genome's name): "Pfalciparum3D7". */
export function veupathCode(g: Pick<ResolvedGenome, 'organism_name' | 'strain_name' | 'name'>): string {
  const [genus = '', species = ''] = (g.organism_name ?? '').trim().split(/\s+/);
  if (!genus || !species) return '';
  return `${genus[0].toUpperCase()}${species.toLowerCase()}${(g.strain_name || g.name || '').replace(/[^A-Za-z0-9]/g, '')}`;
}

/** Ensembl's genome name in file names: "Homo_sapiens.GRCh38". */
export function ensemblCode(g: Pick<ResolvedGenome, 'organism_name' | 'name'>): string {
  const sp = (g.organism_name ?? '').trim().replace(/\s+/g, '_');
  return sp && g.name ? `${sp[0].toUpperCase()}${sp.slice(1)}.${g.name}` : '';
}

/** The codes a registry genome may go by in hosted tables and VEuPathDB file names, its source's first: the code of
 *  its hosted tables, written in var gene_genome ("Pfalciparum3D7"; "Homo_sapiens.GRCh38"). VEuPathDB's for a VEuPathDB
 *  genome (none given: a VEuPathDB species'), else Ensembl's. */
export function genomeCodes(g: ResolvedGenome): string[] {
  const veupath = g.source === 'VEuPathDB' || (!g.source && !!veupathSite(g.organism));
  return (veupath ? [veupathCode(g), ensemblCode(g)] : [ensemblCode(g), veupathCode(g)]).filter(Boolean);
}

/** The registry genome a stem's genome names ("Pfalciparum3D7", "Homo_sapiens.GRCh38"), compared without case; or
 *  its id (a run's genome= for a library genome with no code records the id). */
export function genomeForCode(reg: Registry, code: string): ResolvedGenome | null {
  const c = code.toLowerCase();
  if (!c) return null;
  return reg.genomes.find((g) => genomeCodes(g).some((x) => x.toLowerCase() === c)) ?? reg.genomes.find((g) => g.id.toLowerCase() === c) ?? null;
}

/** A genome's short label ("GRCh38", "3D7"), as the gene set groups show it. */
export function genomeTag(reg: Registry, g: ResolvedGenome): string {
  return compTag(g.strain_name, assemblyName(g), speciesSource(reg, g.organism));
}

/** A recorded genome's short label (History, Info, the Gene IDs rows): the registry genome's tag, else Ensembl's assembly
 *  ("Homo_sapiens.GRCh38" → "GRCh38"), else the code as recorded; '' for "default" / none (All genes). */
export function genomeShort(reg: Registry, code: string | null | undefined): string {
  if (!code || code === 'default') return '';
  const g = genomeForCode(reg, code);
  if (g) return genomeTag(reg, g);
  const dot = code.lastIndexOf('.');
  return dot > 0 ? code.slice(dot + 1) : code;
}

/** A genome's VEuPathDB site and organism code ({site: "PlasmoDB", code: "Pfalciparum3D7"}); null when it isn't a
 *  VEuPathDB genome. `site`/`code` given (the index's source and genome) win. */
export function veupathOf(reg: Registry, g: ResolvedGenome, given?: { site?: string; code?: string }): { site: string; code: string } | null {
  const site = given?.site || veupathSite(g.organism);
  if (!site && g.source !== 'VEuPathDB') return null;
  return { site, code: given?.code || veupathCode(g) };
}

/** VEuPathDB's raw-file links (verified 2026-12-30): `https://<site>.org/a/service/raw-files/release-<N>/<Genome>/txt/
 *  <Site>-<N>_<Genome>_GeneAliases.txt` and `…/gff/data/<Site>-<N>_<Genome>.gff`; the site's downloads page when the
 *  organism code is unknown. */
export function veupathLinks(site: string, release: string, code: string): { aliases: { name: string; url: string }; gff: { name: string; url: string } } | null {
  const n = release.replace(/^\D+/, '').trim();
  if (!site || !code || !n) return null;
  const base = `https://${site.toLowerCase()}.org/a/service/raw-files/release-${encodeURIComponent(n)}/${encodeURIComponent(code)}`;
  const stem = `${site}-${n}_${code}`;
  return {
    aliases: { name: `${stem}_GeneAliases.txt`, url: `${base}/txt/${stem}_GeneAliases.txt` },
    gff: { name: `${stem}.gff`, url: `${base}/gff/data/${stem}.gff` },
  };
}

/** VEuPathDB sites of the hosted index and their web app's path ("PlasmoDB" → plasmodb.org/plasmo/app/…). */
export const VEUPATH_APP: Record<string, string> = { PlasmoDB: 'plasmo', ToxoDB: 'toxo', CryptoDB: 'cryptodb', GiardiaDB: 'giardiadb', PiroplasmaDB: 'piro' };

/** A VEuPathDB site's downloads page (the one link when the organism code is unknown). */
export const veupathDownloads = (site: string) => `https://${site.toLowerCase()}.org/${VEUPATH_APP[site] ?? 'a'}/app/downloads`;
