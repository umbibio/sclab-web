// scType (sclab's step "sctype", designer spec 2026-12-15): the panel's extra state (rpc _adapt_sctype), Annotate by
// (Clusters | Cells: sclab's cluster_key set, or None), and the History row's text.
import { FILES_TEXT, fileSegments, HistoryFile, segmentsText, type Segment } from '../files';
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

/** History's params of a scType run: "sctype · markers.csv · 3f2a9c1d · Immune system · clusters leiden · threshold
 *  0.25", in parts (the file name monospace, the fingerprint muted). `file`: the markers file as History names a library
 *  file (historyFile), else null; then the recorded name with the first 8 characters of its fingerprint. */
export function sctypeSegments(p: Record<string, unknown>, file: HistoryFile | null): Segment[] {
  const sha = typeof p.markers_sha256 === 'string' ? p.markers_sha256 : '';
  const name = typeof p.markers_file === 'string' ? p.markers_file : String(p.markers_path ?? '').split('/').pop();
  const markers = file ?? (sha ? new HistoryFile(String(name), sha) : null);
  const rest = [];
  if (typeof p.tissue === 'string' && p.tissue) rest.push(p.tissue);
  rest.push(typeof p.cluster_key === 'string' && p.cluster_key ? `clusters ${p.cluster_key}` : 'cells');
  if (typeof p.threshold === 'number') rest.push(`threshold ${p.threshold}`);
  if (typeof p.gene_key === 'string' && p.gene_key) rest.push(`matched on ${p.gene_key}`);
  // a file a plugin offers (sclab dev76 `markers_resource`): "ScTypeDB full (built-in)"
  const resource = typeof p.markers_resource === 'string' && p.markers_resource ? p.markers_resource : null;
  return [
    { text: `${String(p.key_added ?? 'sctype')} · ` },
    ...(resource
      ? [{ text: resource }, { text: ` ${FILES_TEXT.builtInTag}`, muted: true }]
      : markers ? fileSegments(markers) : [{ text: String(name ?? ''), mono: true }]),
    { text: ` · ${rest.join(' · ')}` },
  ];
}
export const sctypeText = (p: Record<string, unknown>, file: HistoryFile | null): string => segmentsText(sctypeSegments(p, file));
