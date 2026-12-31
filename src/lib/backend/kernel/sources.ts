// The app's own Python package (src/py/sclab_web/*.py), sent into a kernel that lacks sclab_web or has another version.
// Lazy: a chunk of its own, fetched only by the kernel backend.
const FILES = import.meta.glob('../../../py/sclab_web/*.py', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

/** What the kernel needs (sclab_web.kernel and what it imports); not the server extension (server.py) or the command
 *  (cli.py), which import Jupyter Server. */
export const KERNEL_FILES = ['__init__.py', '_version.py', 'cells_export.py', 'citations.py', 'csv_safe.py', 'dataset_info.py', 'expression.py', 'files.py', 'gene_info.py', 'genomes.py', 'hdf5_header.py', 'kernel.py', 'lineage.py', 'live.py', 'match_on.py', 'pcs.py', 'periodic.py', 'pkginstall.py', 'pkgmgr.py', 'plugins.py', 'rpc.py', 'serverfiles.py', 'slash_keys.py', 'start_over.py', 'umapgrid.py', 'viewer_temp.py', 'warm.py'];

/** file name -> text */
export async function appSources(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [path, load] of Object.entries(FILES)) {
    const name = path.split('/').pop()!;
    if (KERNEL_FILES.includes(name)) out[name] = await load();
  }
  return out;
}
