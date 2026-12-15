// scType (sclab's step "sctype", designer spec 2026-12-15): the panel's extra state (rpc _adapt_sctype), Annotate by
// (Clusters | Cells: sclab's cluster_key set, or None), and the History row's text.
export const SCTYPE_STEP = 'sctype';
/** its History entries' step (sclab records the description) */
export const SCTYPE_TITLE = 'Cell type (scType)';
export const isSctype = (step: string) => step === SCTYPE_STEP || step === SCTYPE_TITLE;
/** the Results table's row of the cells below the threshold (missing labels) */
export const SCTYPE_UNKNOWN = 'Unknown';
/** Annotate by: Clusters picked with no categorical column to pick (rpc says the others) */
export const SCTYPE_NO_CLUSTERS = 'Needs clusters · run Leiden or choose Cells';
export type AnnotateBy = 'clusters' | 'cells';
export const ANNOTATE_BY: [string, AnnotateBy][] = [
  ['Clusters', 'clusters'],
  ['Cells', 'cells'],
];
/** The cluster column Annotate by starts with (designer review 2026-12-15): while the user chose neither Annotate by
 *  nor a column and none is set, the panel's default (rpc: leiden, else the first categorical column), so Clusters;
 *  null: leave it (no categorical column: Cells). */
export function sctypeDefaultCluster(chosen: boolean, value: unknown, def: string | null | undefined): string | null {
  return !chosen && value == null && def ? def : null;
}
/** the muted lines under fields (spec) */
export const SCTYPE_NOTES = {
  cells: 'Uses the neighbors graph',
  threshold: 'Below it: Unknown',
  saveScores: 'Adds one score column per cell type',
};
/** The Markers field's file types: marker tables and .gmt gene sets */
export const SCTYPE_ACCEPT = '.csv,.tsv,.txt,.gz,.xlsx,.gmt';

/** History's params of a scType run: "sctype · markers.csv (3f2a9c1d) · Immune system · clusters leiden · threshold
 *  0.25". `file`: the markers file as History names a library file (historyFileText), else null; then the recorded
 *  name with the first 8 characters of its fingerprint. */
export function sctypeText(p: Record<string, unknown>, file: string | null): string {
  const sha = typeof p.markers_sha256 === 'string' ? p.markers_sha256.slice(0, 8) : '';
  const name = typeof p.markers_file === 'string' ? p.markers_file : String(p.markers_path ?? '').split('/').pop();
  const parts = [String(p.key_added ?? 'sctype'), file ?? (sha ? `${name} (${sha})` : String(name ?? ''))];
  if (typeof p.tissue === 'string' && p.tissue) parts.push(p.tissue);
  parts.push(typeof p.cluster_key === 'string' && p.cluster_key ? `clusters ${p.cluster_key}` : 'cells');
  if (typeof p.threshold === 'number') parts.push(`threshold ${p.threshold}`);
  return parts.join(' · ');
}
