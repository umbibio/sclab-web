// 10x mtx folders: finding the three files by name, in a listing, in a picked local folder or at a
// plain https folder URL. Pure logic (no DOM) so it runs in node tests and in a worker.
//
// sclab's reader takes one set: all gzipped (`matrix.mtx.gz`, `features.tsv.gz`, `barcodes.tsv.gz`,
// Cell Ranger 3+) or all plain (`matrix.mtx`, `genes.tsv`, `barcodes.tsv`, legacy). The app shows the
// chosen files to sclab under those standard names, so a prefix or a renamed file is no problem; a
// mixed-compression choice is (see `checkRoles`).

// decimal (1 GB = 10^9 bytes, as every displayed size; nb.ts's GB, not imported: this file also loads bare in node tests)
const GB = 1e9;

export type MtxRole = 'matrix' | 'features' | 'barcodes';
export interface MtxRoles {
  matrix?: string;
  features?: string;
  barcodes?: string;
}
export interface MtxDetection {
  /** `mtx`: all three found; `maybe`: a .mtx file but a role is missing (the user assigns it); `no` */
  status: 'mtx' | 'maybe' | 'no';
  roles: MtxRoles;
  missing: MtxRole[];
  /** what precedes `matrix.mtx` in the matrix name (`GSM123_`), '' for the standard names */
  prefix: string;
  /** every file that could play each role, for the user to pick from; several matrices mean
   *  several datasets in one folder */
  candidates: { matrix: string[]; features: string[]; barcodes: string[] };
}

export const MTX_ROLES: MtxRole[] = ['matrix', 'features', 'barcodes'];

const MATRIX_RE = /\.mtx(\.gz)?$/i;
const MATRIX_NAMED_RE = /^(.*?)matrix\.mtx(\.gz)?$/i;
const FEATURES_RE = /^(.*?)(features|genes)\.tsv(\.gz)?$/i;
const BARCODES_RE = /^(.*?)barcodes\.tsv(\.gz)?$/i;
/** The role patterns by file name (a role file's prefix is group 1). */
export const MTX_NAME_RE = { matrix: MATRIX_RE, features: FEATURES_RE, barcodes: BARCODES_RE } as const;

const isGz = (name: string) => /\.gz$/i.test(name);
const lower = (s: string) => s.toLowerCase();

function commonLen(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** A matrix file's prefix ("GSM1_" of "GSM1_matrix.mtx.gz"). */
export function matrixPrefix(name: string): string {
  const m = MATRIX_NAMED_RE.exec(name);
  return m ? m[1] : name.replace(MATRIX_RE, '');
}

/** Best file for a role next to a matrix: same prefix first, then same compression, features
 *  over genes. With several datasets in the folder only the same prefix (or none) counts. */
function pick(names: string[], re: RegExp, mPrefix: string, mGz: boolean, strict: boolean): { name: string; exact: boolean } | undefined {
  let best: { name: string; score: number; exact: boolean } | undefined;
  for (const name of names) {
    const m = re.exec(name);
    if (!m) continue;
    const prefix = m[1];
    const exact = lower(prefix) === lower(mPrefix);
    if (strict && !exact && prefix !== '') continue;
    const score = (exact ? 1000 : commonLen(lower(prefix), lower(mPrefix))) + (isGz(name) === mGz ? 10 : 0) + (lower(m[2] ?? '') === 'features' ? 1 : 0);
    if (!best || score > best.score || (score === best.score && name < best.name)) best = { name, score, exact };
  }
  return best && { name: best.name, exact: best.exact };
}

/** Roles in a folder's file names. Matches `matrix.mtx(.gz)` / `features.tsv(.gz)` / `genes.tsv(.gz)`
 *  / `barcodes.tsv(.gz)` with any common prefix (GEO: `GSM123_matrix.mtx.gz`); a matrix with another
 *  name is still a candidate, and its missing partners are for the user to assign. */
export function detectMtx(names: string[]): MtxDetection {
  const files = names.filter((n) => n && !n.startsWith('.')); // not macOS `._` or hidden files
  const matrices = files.filter((n) => MATRIX_RE.test(n)).sort();
  const candidates = {
    matrix: matrices,
    features: files.filter((n) => FEATURES_RE.test(n)).sort(),
    barcodes: files.filter((n) => BARCODES_RE.test(n)).sort(),
  };
  if (!matrices.length) return { status: 'no', roles: {}, missing: [], prefix: '', candidates };

  const strict = matrices.length > 1;
  let best: { roles: MtxRoles; prefix: string; score: number } | undefined;
  for (const matrix of matrices) {
    const prefix = matrixPrefix(matrix);
    const gz = isGz(matrix);
    const f = pick(files, FEATURES_RE, prefix, gz, strict);
    const b = pick(files, BARCODES_RE, prefix, gz, strict);
    const score =
      (f ? 100 : 0) + (b ? 100 : 0) + (f?.exact ? 10 : 0) + (b?.exact ? 10 : 0) + (MATRIX_NAMED_RE.test(matrix) ? 5 : 0) + (gz ? 1 : 0);
    if (!best || score > best.score) best = { roles: { matrix, features: f?.name, barcodes: b?.name }, prefix, score };
  }
  const roles: MtxRoles = {};
  for (const r of MTX_ROLES) if (best!.roles[r]) roles[r] = best!.roles[r];
  const missing = MTX_ROLES.filter((r) => !roles[r]);
  return { status: missing.length ? 'maybe' : 'mtx', roles, missing, prefix: best!.prefix, candidates };
}

const V3_NAMES: Record<MtxRole, string> = { matrix: 'matrix.mtx.gz', features: 'features.tsv.gz', barcodes: 'barcodes.tsv.gz' };
const LEGACY_NAMES: Record<MtxRole, string> = { matrix: 'matrix.mtx', features: 'genes.tsv', barcodes: 'barcodes.tsv' };

/** The name sclab expects for `role`, following the matrix: gzipped matrix, the v3 set; plain, the
 *  legacy set. Without a matrix chosen yet: v3. */
export function standardName(role: MtxRole, roles: MtxRoles): string {
  return (roles.matrix && !isGz(roles.matrix) ? LEGACY_NAMES : V3_NAMES)[role];
}

/** Why the chosen files can't be read as one 10x set, or null if they can: a role missing, one file
 *  in two roles, or compression that differs from the matrix's (sclab reads all gzipped or all
 *  plain). Names only: it can't see inside a file (a `genes.tsv.gz` has no feature-type column). */
export function checkRoles(roles: MtxRoles): string | null {
  for (const r of MTX_ROLES) if (!roles[r]) return `No ${r} file`;
  const { matrix, features, barcodes } = roles as Required<MtxRoles>;
  if (matrix === features) return 'Matrix and features are the same file';
  if (matrix === barcodes) return 'Matrix and barcodes are the same file';
  if (features === barcodes) return 'Features and barcodes are the same file';
  const gz = isGz(matrix);
  for (const r of ['features', 'barcodes'] as const) {
    if (isGz(roles[r]!) !== gz) return `${r[0].toUpperCase()}${r.slice(1)} must be ${gz ? 'gzipped' : 'plain'} like the matrix`;
  }
  return null;
}

export const ROLE_LABEL: Record<MtxRole, string> = { matrix: 'Matrix', features: 'Features', barcodes: 'Barcodes' };
/** The standard names as one line per role, for "not found" texts. */
export const STD_SHOWN: Record<MtxRole, string> = {
  matrix: 'matrix.mtx(.gz)',
  features: 'features.tsv(.gz) or genes.tsv',
  barcodes: 'barcodes.tsv(.gz)',
};

/** The files to put in one folder for sclab: each chosen file under its standard name, whatever
 *  prefix or name it had. A role missing from `roles` is left out (check with `checkRoles` first). */
export function stagePlan(roles: MtxRoles): { role: MtxRole; from: string; to: string }[] {
  return MTX_ROLES.filter((r) => roles[r]).map((role) => ({ role, from: roles[role]!, to: standardName(role, roles) }));
}

// --- plain https folder (no listing) ---

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export interface MtxProbe extends MtxDetection {
  /** the folder URL with a trailing slash; file URLs are `base + encodeURIComponent(name)` */
  base: string;
  /** set when no request got an answer, e.g. "Can't check · server doesn't allow this site" */
  error?: string;
  /** bytes of each found file by name, when the server says (a browser hides Content-Length unless exposed) */
  sizes: Record<string, number>;
  /** per role, the name looked for: the one typed, else the standard v3 name ("Missing <name>") */
  tried: Record<MtxRole, string>;
}

/** Whether `url` exists, by HEAD; a server that rejects HEAD (405/501) or a browser that can't make
 *  it gets a GET with `Range: bytes=0-0`, whose body is dropped at once. A 200 HTML page is a
 *  catch-all route, not a file. `ok` null: no answer at all. `size`: 0 when unknown. */
async function exists(url: string, f: FetchLike): Promise<{ ok: boolean | null; size: number }> {
  const isFile = (r: Response) => (r.ok || r.status === 416) && !/text\/html/i.test(r.headers.get('content-type') ?? '');
  const sizeOf = (r: Response) => {
    const total = Number(/\/(\d+)\s*$/.exec(r.headers.get('content-range') ?? '')?.[1]);
    if (total > 0) return total;
    const len = Number(r.headers.get('content-length'));
    return r.status !== 206 && len > 0 ? len : 0;
  };
  let head: Response | null = null;
  try {
    head = await f(url, { method: 'HEAD', credentials: 'omit' });
  } catch {
    // fall through to GET
  }
  if (head && head.status !== 405 && head.status !== 501) return { ok: isFile(head), size: isFile(head) ? sizeOf(head) : 0 };
  try {
    const r = await f(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, credentials: 'omit' });
    await r.body?.cancel().catch(() => {});
    return { ok: isFile(r), size: isFile(r) ? sizeOf(r) : 0 };
  } catch {
    return { ok: head ? false : null, size: 0 };
  }
}

/** Detects a 10x folder at a plain https URL without a listing: tries the standard v3 names, then
 *  the legacy ones. `names` (the "Other file names" fields) replaces the search for a role by that
 *  one name: a role it names that isn't there is missing even if the standard name is. Result
 *  shaped like `detectMtx` (over the names found), plus the `base` URL, sizes and what was tried. */
export async function probeMtxUrl(folderUrl: string, opts: { fetch?: FetchLike; names?: MtxRoles } = {}): Promise<MtxProbe> {
  const f: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const typed: MtxRoles = {};
  for (const r of MTX_ROLES) {
    const t = opts.names?.[r]?.trim();
    if (t) typed[r] = t;
  }
  const tried = Object.fromEntries(MTX_ROLES.map((r) => [r, typed[r] ?? V3_NAMES[r]])) as Record<MtxRole, string>;
  let base: string;
  try {
    const u = new URL(folderUrl.trim());
    u.search = '';
    u.hash = '';
    base = u.href.replace(/\/*$/, '/');
  } catch {
    return { ...detectMtx([]), base: folderUrl, error: 'Not a URL', sizes: {}, tried };
  }
  const sizes: Record<string, number> = {};
  const found: string[] = [];
  let answered = false;
  const look = async (names: string[]): Promise<boolean[]> => {
    const res = await Promise.all(names.map((n) => exists(base + encodeURIComponent(n), f)));
    return res.map((r, i) => {
      if (r.ok !== null) answered = true;
      if (r.ok) {
        found.push(names[i]);
        if (r.size) sizes[names[i]] = r.size;
      }
      return !!r.ok;
    });
  };
  if (Object.keys(typed).length < MTX_ROLES.length) {
    for (const set of [V3_NAMES, LEGACY_NAMES]) {
      const names = Object.values(set);
      await look(names);
      if (names.every((n) => found.includes(n))) break;
    }
  }
  const detection = detectMtx(found);
  const roles: MtxRoles = { ...detection.roles };
  if (detection.status === 'no') {
    // no matrix to anchor on: still report a features or barcodes file that answered
    if (detection.candidates.features[0]) roles.features = detection.candidates.features[0];
    if (detection.candidates.barcodes[0]) roles.barcodes = detection.candidates.barcodes[0];
  }
  for (const r of MTX_ROLES) {
    const name = typed[r];
    if (!name) continue;
    delete roles[r];
    if ((await look([name]))[0]) roles[r] = name;
  }
  const missing = MTX_ROLES.filter((r) => !roles[r]);
  return {
    ...detection,
    status: !roles.matrix ? 'no' : missing.length ? 'maybe' : 'mtx',
    roles,
    missing,
    base,
    sizes,
    tried,
    ...(answered ? {} : { error: "Can't check · server doesn't allow this site" }),
  };
}

// --- local folder pick ---

export interface LocalMtxGroup<T> extends MtxDetection {
  /** folder path as picked (`study/sampleA`), '' for loose files */
  folder: string;
  files: T[];
}

/** Groups a picked local selection (`<input webkitdirectory>` / dropped folder) by parent folder and
 *  runs `detectMtx` on each, so a study folder with one mtx folder per sample gives one group per
 *  sample. `files` keeps the caller's objects (e.g. `File`) so roles map back to them by name. */
export function detectLocalMtx<T extends { name: string; webkitRelativePath?: string }>(files: Iterable<T>): LocalMtxGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const f of files) {
    const rel = f.webkitRelativePath || f.name;
    const i = rel.lastIndexOf('/');
    const folder = i < 0 ? '' : rel.slice(0, i);
    (groups.get(folder) ?? groups.set(folder, []).get(folder)!).push(f);
  }
  return [...groups]
    .map(([folder, fs]) => ({ folder, files: fs, ...detectMtx(fs.map((f) => f.name)) }))
    .sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0));
}

/** Which folder of a picked local selection is the dataset: the picked folder itself if it holds mtx files,
 *  else the first complete mtx folder, else the first "maybe". null: none. */
export function pickLocalGroup<T>(groups: LocalMtxGroup<T>[]): LocalMtxGroup<T> | null {
  const root = groups.find((g) => !g.folder.includes('/'));
  if (root && root.status !== 'no') return root;
  return groups.find((g) => g.status === 'mtx') ?? groups.find((g) => g.status === 'maybe') ?? null;
}

// --- the roles a user chose, for the picker ---

/** A file in a folder the roles are chosen from (a listing or a picked local folder). */
export interface MtxFile {
  name: string;
  /** bytes, 0 when unknown */
  size: number;
}

const listJoin = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

export interface MtxRoleRow {
  role: MtxRole;
  label: string;
  /** the chosen file's name ('' when none) */
  value: string;
  /** its size in bytes, 0 when unknown */
  size: number;
}
export interface MtxRolesModel {
  roles: MtxRoleRow[];
  /** why Open is off, '' when the chosen files can be read as one dataset */
  blocked: string;
  /** bytes of the chosen files (those with a known size) */
  bytes: number;
  matrixBytes: number;
  /** roles without a file */
  unset: MtxRole[];
}

function rows(picks: MtxRoles, sizeOf: (name: string) => number) {
  const roles: MtxRoleRow[] = MTX_ROLES.map((role) => ({ role, label: ROLE_LABEL[role], value: picks[role] ?? '', size: picks[role] ? sizeOf(picks[role]!) : 0 }));
  return {
    roles,
    bytes: roles.reduce((s, r) => s + r.size, 0),
    matrixBytes: roles[0].size,
    unset: roles.filter((r) => !r.value).map((r) => r.role),
  };
}

/** Roles picked from a folder's files (the selects of the aside): sizes from the listing, and the reason
 *  Open is off ("Choose the matrix and barcodes files", or `checkRoles`' text) or ''. */
export function selectModel(files: MtxFile[], picks: MtxRoles): MtxRolesModel {
  const size = new Map(files.map((f) => [f.name, f.size]));
  const m = rows(picks, (n) => size.get(n) ?? 0);
  const blocked = m.unset.length ? `Choose the ${listJoin(m.unset)} file${m.unset.length > 1 ? 's' : ''}` : (checkRoles(picks) ?? '');
  return { ...m, blocked };
}

/** What probing a plain https folder found (the list of the aside): sizes from the probe, and the reason
 *  Open is off ("Set the features file name under Other file names", or `checkRoles`' text) or ''. */
export function probeModel(p: Pick<MtxProbe, 'roles' | 'sizes'>): MtxRolesModel {
  const m = rows(p.roles, (n) => p.sizes[n] ?? 0);
  const blocked = m.unset.length
    ? `Set the ${listJoin(m.unset)} file name${m.unset.length > 1 ? 's' : ''} under Other file names`
    : (checkRoles(p.roles) ?? '');
  return { ...m, blocked };
}

/** "about 0.9 GB" in memory for a matrix file of `matrixBytes` (about 5.4x its size), '' when unknown. */
export function loadEstimate(matrixBytes: number): string {
  return matrixBytes > 0 ? `about ${Math.max(0.1, (matrixBytes * 5.4) / GB).toFixed(1)}\u00a0GB` : '';
}
