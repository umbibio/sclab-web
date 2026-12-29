// The math of the 3D scatter, apart from WebGL so it can run (and be tested) anywhere: robust normalization of the
// data into a unit box, a turntable camera (z up), perspective matrices, screen picking and the axis gizmo.
//
// Conventions: matrices are column-major Float32Array(16) (what WebGL takes); view depth `w` is the distance along the
// view direction (clip.w of the perspective matrix); data is normalized so the robust bounds span [-0.5, 0.5].

export type Vec3 = [number, number, number];

/** Everything the camera is: serializable, so a view can be saved and restored. */
export interface CameraState {
  /** azimuth around z (rad) of the eye as seen from the target */
  yaw: number;
  /** elevation above the xy plane (rad), kept off the poles */
  pitch: number;
  /** eye to target (normalized units) */
  dist: number;
  target: Vec3;
}

/** Vertical half-angle tangent of the short side of the view: ~35° field of view, mild perspective. */
export const TAN_HALF = Math.tan((35 * Math.PI) / 360);
const PITCH_MAX = 1.55;
export const DIST_MIN = 0.1;
export const DIST_MAX = 30;
/** the near plane follows the distance so depth keeps its precision; the far plane covers outliers */
export const FAR = 500;
export const nearOf = (dist: number): number => Math.max(0.01, dist * 0.05);

export const HOME_ANGLES = { yaw: -0.8, pitch: 0.4 };

// ---------------------------------------------------------------------------------------------- normalization

export type Bounds = [[number, number], [number, number], [number, number]];

/** Quantile `q` (0–1) of the sorted array, interpolated. */
function quantile(sorted: Float32Array, q: number): number {
  const p = q * (sorted.length - 1);
  const i = Math.floor(p);
  const f = p - i;
  return i + 1 < sorted.length ? sorted[i] * (1 - f) + sorted[i + 1] * f : sorted[i];
}

/** [lo, hi] percentiles of the finite values (from at most `sample` of them, evenly strided); null if none are finite. */
export function robustRange(v: Float32Array, lo = 0.005, hi = 0.995, sample = 60000): [number, number] | null {
  const step = Math.max(1, Math.ceil(v.length / sample));
  const s = new Float32Array(Math.ceil(v.length / step));
  let m = 0;
  for (let i = 0; i < v.length; i += step) if (Number.isFinite(v[i])) s[m++] = v[i];
  if (!m) return null;
  const a = s.subarray(0, m).sort();
  return [quantile(a, lo), quantile(a, hi)];
}

export interface Normalization {
  center: Vec3;
  /** normalized = (raw − center) * scale, per axis */
  scale: Vec3;
  /** half extent of the robust box in normalized units (0.5 on the longest axis, or on all with 'cube') */
  half: Vec3;
}

/** Sentinel for points that aren't drawn: far outside any frustum whatever the view direction (|p| ≫ FAR). */
export const OFF = 1e30;

/**
 * Normalize x, y, z into `out` (interleaved, 3n). The robust bounds (0.5–99.5 percentiles, so outliers don't shrink
 * the rest) map to [-0.5, 0.5]: with 'equal' by one scale for all axes (shapes stay true), with 'cube' per axis.
 * A point with any non-finite coordinate gets the OFF sentinel.
 */
export function normalize(x: Float32Array, y: Float32Array, z: Float32Array, out: Float32Array, aspect: 'equal' | 'cube' = 'equal'): Normalization {
  const n = x.length;
  const r = [robustRange(x), robustRange(y), robustRange(z)];
  const center: Vec3 = [0, 0, 0];
  const ext: Vec3 = [0, 0, 0];
  r.forEach((b, k) => {
    if (!b) return;
    center[k] = (b[0] + b[1]) / 2;
    ext[k] = b[1] - b[0];
  });
  const longest = Math.max(ext[0], ext[1], ext[2]);
  const scale: Vec3 = [1, 1, 1];
  for (let k = 0; k < 3; k++) {
    const e = aspect === 'cube' ? ext[k] : longest;
    scale[k] = e > 0 ? 1 / e : 1;
  }
  const half: Vec3 = [(ext[0] * scale[0]) / 2, (ext[1] * scale[1]) / 2, (ext[2] * scale[2]) / 2];
  const [cx, cy, cz] = center;
  const [sx, sy, sz] = scale;
  for (let i = 0; i < n; i++) {
    const a = (x[i] - cx) * sx;
    const b = (y[i] - cy) * sy;
    const c = (z[i] - cz) * sz;
    const j = 3 * i;
    if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
      out[j] = a;
      out[j + 1] = b;
      out[j + 2] = c;
    } else {
      out[j] = out[j + 1] = out[j + 2] = OFF;
    }
  }
  return { center, scale, half };
}

/** Radius of the sphere around the normalized data (at least that of a flat unit square, so thin data isn't enormous). */
export const radiusOf = (half: Vec3): number => Math.max(0.5, Math.hypot(half[0], half[1], half[2]));

// ---------------------------------------------------------------------------------------------- camera

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Tangents of the half field of view [x, y]: the short side of the view has TAN_HALF. */
export function frustum(aspect: number): [number, number] {
  return aspect >= 1 ? [TAN_HALF * aspect, TAN_HALF] : [TAN_HALF, TAN_HALF / aspect];
}

/** The distance at which a sphere of `radius` around the target just fits the view (a little air around it). */
export function homeDist(radius: number, aspect: number): number {
  const [tx, ty] = frustum(aspect);
  const t = Math.min(tx, ty);
  return (radius * 1.08) / Math.sin(Math.atan(t));
}

/** The share of the view's short side the data fills at zoom 1, as 2D fills its plot. */
export const FIT_FILL = 0.85;
/** the points fitView sorts for the percentile box, at most; the full extent is checked on every point */
const FIT_SAMPLE = 2_000;

/** The least room (CSS px) between a dot's edge and the usable area's edges, or the gizmo's box, at zoom 1. */
export const fitPad = (short: number): number => Math.max(8, 0.02 * short);

/** A box in CSS px from the view's top left. */
export interface FitBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The view (CSS px): w × h less `right` px kept for a legend; `dot` the largest dot's diameter; `avoid` a box in the
 *  bottom-left corner no dot may enter at zoom 1 (the axis gizmo). */
export interface FitArea {
  w: number;
  h: number;
  right?: number;
  dot?: number;
  avoid?: FitBox;
}

/** Zoom 1: the camera's distance and target, and the strip kept free for the gizmo (`left` or `bottom` px; the
 *  usable area is the view less these and the legend, and its centre is the view's centre). */
export interface Framing {
  dist: number;
  target: Vec3;
  left: number;
  bottom: number;
}

/**
 * Zoom 1, as 2D frames its plot: the distance and target from which the data, seen from (yaw, pitch), is centred in
 * the usable area and as large as two rules allow, whichever is tighter: the 0.5–99.5th percentile box of the
 * projected points (the robust bounds `normalize` keeps) at most `fill` of the usable short side on each axis, and
 * every dot (point and radius) at least `fitPad` inside the area. The full drawn extent is centred: the target moves
 * to its middle, so the plot turns about the data's centre as seen. If a dot would enter `avoid` (the gizmo), a strip
 * on the left or at the bottom is kept free as well, whichever leaves the data larger (the left one on a tie).
 * Perspective included; the percentiles on at most FIT_SAMPLE points, the extent on every point. null without points.
 */
export function fitView(pos: Float32Array, yaw: number, pitch: number, area: FitArea, fill = FIT_FILL): Framing | null {
  const n = Math.floor(pos.length / 3);
  const { right: R, up: U, fwd: F } = basis({ yaw, pitch, dist: 1, target: [0, 0, 0] });
  // not drawn: the OFF sentinel
  const drawn = (i: number) => Math.abs(pos[3 * i]) < 1e29 && Math.abs(pos[3 * i + 1]) < 1e29 && Math.abs(pos[3 * i + 2]) < 1e29;
  // all points, or FIT_SAMPLE spread over them by the golden ratio (a fixed stride would alias with ordered data)
  const sample: number[] = [];
  if (n <= FIT_SAMPLE) {
    for (let i = 0; i < n; i++) if (drawn(i)) sample.push(i);
  } else {
    const seen = new Set<number>();
    for (let j = 0; j < FIT_SAMPLE; j++) {
      const i = Math.floor(((j * 0.6180339887498949) % 1) * n);
      if (!seen.has(i) && drawn(i)) seen.add(i), sample.push(i);
    }
  }
  if (!sample.length) {
    for (let i = 0; i < n && sample.length < FIT_SAMPLE; i++) if (drawn(i)) sample.push(i);
    if (!sample.length) return null;
  }
  const ends = extentEnds(pos, n, R, U, F, drawn);
  const w = Math.max(1, area.w);
  const h = Math.max(1, area.h);
  const inset = Math.max(0, area.right ?? 0);
  // px per unit of (offset / depth): the view's short side spans ±TAN_HALF
  const f = Math.min(w, h) / 2 / TAN_HALF;
  const r = (area.dot ?? 0) / 2;
  // a point's offset on screen (px from the usable area's centre) from its offset `a` and depth toward the eye `t`
  const px = (a: number, t: number, d: number) => {
    const depth = d - t;
    return depth > 1e-6 ? (f * a) / depth : a >= 0 ? Infinity : -Infinity;
  };
  // point i about `target`: [right, up, toward the eye]
  const rel = (i: number, target: Vec3): [number, number, number] => {
    const x = pos[3 * i] - target[0];
    const y = pos[3 * i + 1] - target[1];
    const z = pos[3 * i + 2] - target[2];
    return [x * R[0] + y * R[1] + z * R[2], x * U[0] + y * U[1] + z * U[2], -(x * F[0] + y * F[1] + z * F[2])];
  };

  const frame = (left: number, bottom: number): Framing => {
    const W = Math.max(1, w - inset - left);
    const H = Math.max(1, h - bottom);
    const short = Math.min(W, H);
    const pad = fitPad(short);
    const span = fill * short;
    const half = [Math.max(1, W / 2 - pad - r), Math.max(1, H / 2 - pad - r)];
    const target: Vec3 = [0, 0, 0];
    // the points looked at: the sample first (its percentiles), then every point that can be an end of the extent
    const C = sample.concat(ends);
    const k = sample.length;
    const lo = Math.floor(0.005 * (k - 1));
    const hi = Math.ceil(0.995 * (k - 1));
    let ar = new Float64Array(0);
    let au = new Float64Array(0);
    let te = new Float64Array(0);
    const relative = () => {
      ar = new Float64Array(C.length);
      au = new Float64Array(C.length);
      te = new Float64Array(C.length);
      for (let j = 0; j < C.length; j++) [ar[j], au[j], te[j]] = rel(C[j], target);
    };
    const s = new Float64Array(k);
    const box = (a: Float64Array, d: number) => {
      for (let j = 0; j < k; j++) s[j] = px(a[j], te[j], d);
      s.sort();
      return s[hi] - s[lo];
    };
    // the extent on one axis at distance d, and the points at its ends
    const extent = (a: Float64Array, d: number): [number, number, number, number] => {
      let mn = Infinity;
      let mx = -Infinity;
      let jn = 0;
      let jx = 0;
      for (let j = 0; j < a.length; j++) {
        const v = px(a[j], te[j], d);
        if (v < mn) (mn = v), (jn = j);
        if (v > mx) (mx = v), (jx = j);
      }
      return [mn, mx, jn, jx];
    };
    // the move of the target along one axis (world units) that puts the extent's ends at equal distances from the
    // centre: (a1 - m) / D1 + (a2 - m) / D2 = 0, D the ends' depths
    const middle = (a: Float64Array, d: number) => {
      const [, , jn, jx] = extent(a, d);
      const g1 = 1 / Math.max(1e-6, d - te[jn]);
      const g2 = 1 / Math.max(1e-6, d - te[jx]);
      return (a[jn] * g1 + a[jx] * g2) / (g1 + g2);
    };
    const fits = (d: number) =>
      [ar, au].every((a, j) => {
        if (box(a, d) > span) return false;
        const [mn, mx] = extent(a, d);
        return mx - mn <= 2 * half[j];
      });
    const solve = () => {
      // a distance that surely fits: every point within the smaller of fill / 2 and the edge
      const g = Math.min(span / 2, half[0], half[1]) / f;
      let b = DIST_MIN;
      for (let j = 0; j < C.length; j++) b = Math.max(b, te[j] + Math.max(Math.abs(ar[j]), Math.abs(au[j])) / g);
      b = Math.min(b, DIST_MAX);
      if (!fits(b)) return b;
      let a = DIST_MIN;
      for (let it = 0; it < 18; it++) {
        const mid = Math.sqrt(a * b);
        if (fits(mid)) b = mid;
        else a = mid;
      }
      return b;
    };
    relative();
    let dist = solve();
    // centre the full extent: move the target (across the view, so no depth changes) to its middle
    for (let pass = 0; pass < 6; pass++) {
      const [x0, x1] = extent(ar, dist);
      const [y0, y1] = extent(au, dist);
      if (!Number.isFinite(x0 + x1 + y0 + y1) || (Math.abs(x0 + x1) < 0.2 && Math.abs(y0 + y1) < 0.2)) break;
      const mx = middle(ar, dist);
      const my = middle(au, dist);
      for (let j = 0; j < 3; j++) target[j] += R[j] * mx + U[j] * my;
      relative();
      dist = solve();
    }
    return { dist, target, left, bottom };
  };

  const plain = frame(0, 0);
  const a = area.avoid;
  if (!a) return plain;
  // does a dot come within the pad of the box at the plain framing?
  const m = r + fitPad(Math.min(Math.max(1, w - inset), h));
  const cx = (w - inset) / 2;
  const cy = h / 2;
  let enters = false;
  for (let i = 0; i < n && !enters; i++) {
    if (!drawn(i)) continue;
    const [u, v, t] = rel(i, plain.target);
    const X = cx + px(u, t, plain.dist);
    const Y = cy - px(v, t, plain.dist);
    enters = X + m > a.x0 && X - m < a.x1 && Y + m > a.y0 && Y - m < a.y1;
  }
  if (!enters) return plain;
  const byLeft = frame(Math.max(0, a.x1), 0);
  const byBottom = frame(0, Math.max(0, h - a.y0));
  return byBottom.dist < byLeft.dist * 0.995 ? byBottom : byLeft;
}

/**
 * Every point that can be an end of the projected extent across the view (left, right, bottom or top), whatever the
 * distance and wherever the target moves across the view: on screen a point is offset by a / (d - t) (a its offset
 * across, t its depth toward the eye), so one with both a larger offset and a larger t is always farther out. Points
 * bucketed by offset (1024 per side) are kept only where no bucket nearer that side holds a point nearer the eye: a
 * superset of those not outdone (the Pareto front), in three passes over the points.
 */
function extentEnds(pos: Float32Array, n: number, R: Vec3, U: Vec3, F: Vec3, drawn: (i: number) => boolean): number[] {
  const B = 1024;
  // each point's offsets across (right, up) and depth toward the eye
  const ax = new Float32Array(n);
  const ay = new Float32Array(n);
  const at = new Float32Array(n);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let m = 0;
  for (let i = 0; i < n; i++) {
    if (!drawn(i)) {
      at[i] = NaN;
      continue;
    }
    const x = pos[3 * i];
    const y = pos[3 * i + 1];
    const z = pos[3 * i + 2];
    ax[i] = x * R[0] + y * R[1] + z * R[2];
    ay[i] = x * U[0] + y * U[1] + z * U[2];
    at[i] = -(x * F[0] + y * F[1] + z * F[2]);
    // as stored (float32)
    const a = ax[i];
    const u = ay[i];
    if (a < x0) x0 = a;
    if (a > x1) x1 = a;
    if (u < y0) y0 = u;
    if (u > y1) y1 = u;
    m++;
  }
  if (!m) return [];
  const kx = (B - 1) / Math.max(1e-12, x1 - x0);
  const ky = (B - 1) / Math.max(1e-12, y1 - y0);
  // per side (right, left, top, bottom) and bucket counted from that side: the nearest depth, then the nearest of
  // all buckets nearer the side
  const near = new Float64Array(4 * (B + 1)).fill(-Infinity);
  const cap = (v: number) => Math.min(B - 1, Math.max(0, Math.floor(v)));
  const buckets = (i: number, b: Int32Array) => {
    b[0] = cap((x1 - ax[i]) * kx);
    b[1] = B + 1 + cap((ax[i] - x0) * kx);
    b[2] = 2 * (B + 1) + cap((y1 - ay[i]) * ky);
    b[3] = 3 * (B + 1) + cap((ay[i] - y0) * ky);
  };
  const b = new Int32Array(4);
  for (let i = 0; i < n; i++) {
    const t = at[i];
    if (t !== t) continue;
    buckets(i, b);
    for (let q = 0; q < 4; q++) if (t > near[b[q]]) near[b[q]] = t;
  }
  // bucket 0 is nearest its side: a running max from there, shifted by one (strictly nearer buckets)
  for (let q = 0; q < 4; q++) {
    let run = -Infinity;
    for (let j = 0; j <= B; j++) {
      const v = near[q * (B + 1) + j];
      near[q * (B + 1) + j] = run;
      if (v > run) run = v;
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = at[i];
    if (t !== t) continue;
    buckets(i, b);
    if (t >= near[b[0]] || t >= near[b[1]] || t >= near[b[2]] || t >= near[b[3]]) out.push(i);
  }
  return out;
}

export function homeCamera(radius: number, aspect: number): CameraState {
  return { ...HOME_ANGLES, dist: homeDist(radius, aspect), target: [0, 0, 0] };
}

export function eyeOf(c: CameraState): Vec3 {
  const cp = Math.cos(c.pitch);
  return [c.target[0] + c.dist * cp * Math.cos(c.yaw), c.target[1] + c.dist * cp * Math.sin(c.yaw), c.target[2] + c.dist * Math.sin(c.pitch)];
}

/** The camera's axes in world space: right, up and forward (the view direction). */
export function basis(c: CameraState): { right: Vec3; up: Vec3; fwd: Vec3 } {
  const cp = Math.cos(c.pitch);
  const sp = Math.sin(c.pitch);
  const fwd: Vec3 = [-cp * Math.cos(c.yaw), -cp * Math.sin(c.yaw), -sp];
  // right = fwd × z, normalized (|fwd × z| = cos pitch > 0 inside the pitch limit)
  const right: Vec3 = [-Math.sin(c.yaw), Math.cos(c.yaw), 0];
  // up = right × fwd
  const up: Vec3 = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  return { right, up, fwd };
}

export function viewMatrix(c: CameraState): Float32Array {
  const { right: s, up: u, fwd: f } = basis(c);
  const e = eyeOf(c);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // prettier-ignore
  return new Float32Array([
    s[0], u[0], -f[0], 0,
    s[1], u[1], -f[1], 0,
    s[2], u[2], -f[2], 0,
    -dot(s, e), -dot(u, e), dot(f, e), 1,
  ]);
}

export function projMatrix(aspect: number, near: number, far: number): Float32Array {
  const [tx, ty] = frustum(aspect);
  // prettier-ignore
  return new Float32Array([
    1 / tx, 0, 0, 0,
    0, 1 / ty, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

export function mul(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

/** View-projection matrix for a w × h (CSS px) view. */
export function viewProj(c: CameraState, w: number, h: number): Float32Array {
  return mul(projMatrix(w / h, nearOf(c.dist), FAR), viewMatrix(c));
}

/** Drag by (dx, dy) px: like grabbing the scene (dragging right turns its front to the right). `k`: rad per px. */
export function orbit(c: CameraState, dx: number, dy: number, k = 0.006): CameraState {
  return { ...c, yaw: c.yaw - dx * k, pitch: clamp(c.pitch + dy * k, -PITCH_MAX, PITCH_MAX) };
}

/** Wheel or pinch: `f` > 1 moves the eye away. */
export function zoom(c: CameraState, f: number): CameraState {
  return { ...c, dist: clamp(c.dist * f, DIST_MIN, DIST_MAX) };
}

/** Slide the target in the view plane so the scene follows a drag of (dx, dy) px on a w × h view. */
export function pan(c: CameraState, dx: number, dy: number, w: number, h: number): CameraState {
  const [tx, ty] = frustum(w / h);
  const { right, up } = basis(c);
  const kx = (2 * c.dist * tx) / w;
  const ky = (2 * c.dist * ty) / h;
  const t: Vec3 = [0, 1, 2].map((i) => c.target[i] - right[i] * dx * kx + up[i] * dy * ky) as Vec3;
  return { ...c, target: t };
}

/** Between two cameras (t 0–1): angles by the short way round. */
export function lerpCamera(a: CameraState, b: CameraState, t: number): CameraState {
  let dy = b.yaw - a.yaw;
  dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
  const m = (p: number, q: number) => p + (q - p) * t;
  return {
    yaw: a.yaw + dy * t,
    pitch: m(a.pitch, b.pitch),
    // distance moves geometrically so a zoom feels even
    dist: a.dist * Math.pow(b.dist / a.dist, t),
    target: [m(a.target[0], b.target[0]), m(a.target[1], b.target[1]), m(a.target[2], b.target[2])],
  };
}

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** A camera as plain JSON for a pinned view (`web.camera`): rounded, the yaw within ±π. */
export function cameraToJSON(c: CameraState): CameraState {
  const yaw = c.yaw - Math.round(c.yaw / (2 * Math.PI)) * 2 * Math.PI;
  return { yaw: r5(yaw), pitch: r5(c.pitch), dist: r5(c.dist), target: [r5(c.target[0]), r5(c.target[1]), r5(c.target[2])] };
}

/** A camera read back from JSON (a stored view), clamped into the camera's limits; null when it isn't one. */
export function cameraFromJSON(u: unknown): CameraState | null {
  if (!u || typeof u !== 'object') return null;
  const o = u as Record<string, unknown>;
  const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const t = o.target;
  if (!fin(o.yaw) || !fin(o.pitch) || !fin(o.dist) || !Array.isArray(t) || t.length !== 3 || !t.every(fin)) return null;
  return { yaw: o.yaw, pitch: clamp(o.pitch, -PITCH_MAX, PITCH_MAX), dist: clamp(o.dist, DIST_MIN, DIST_MAX), target: [t[0], t[1], t[2]] };
}

/** The same camera up to `tol` (the yaw by the short way round). */
export const sameCamera = (a: CameraState, b: CameraState, tol = 1e-4): boolean =>
  Math.abs(a.yaw - b.yaw - Math.round((a.yaw - b.yaw) / (2 * Math.PI)) * 2 * Math.PI) < tol &&
  Math.abs(a.pitch - b.pitch) < tol &&
  Math.abs(a.dist - b.dist) < tol * a.dist &&
  [0, 1, 2].every((i) => Math.abs(a.target[i] - b.target[i]) < tol);

// ---------------------------------------------------------------------------------------------- appearance

/** the depth cue's size factors: the nearest point of the data, the farthest */
export const DEPTH_NEAR = 1.2;
export const DEPTH_FAR = 0.8;

/** Size factor of a point at view depth `w`, the data a sphere of `radius` around the target at `dist`: 1.2× at its
 *  near side to 0.8× at its far side, linear between. It depends on where the point sits in the data, not on the
 *  distance, so a zoom moves points apart without growing them (as in 2D). The vertex shader in gl3d.ts has the same. */
export const depthScale = (w: number, dist: number, radius: number): number =>
  DEPTH_NEAR + (DEPTH_FAR - DEPTH_NEAR) * clamp((w - (dist - radius)) / Math.max(2 * radius, 1e-6), 0, 1);

/** Depth cue 0 (the front of the data) to 1 (the back) of a point at view depth `w`. */
export const depthCue = (w: number, dist: number, radius: number): number => clamp((w - (dist - radius)) / (2 * radius), 0, 1);

// ---------------------------------------------------------------------------------------------- projection and picking

/** Screen position (CSS px, y down) and view depth of a normalized point; null behind the near plane. */
export function project(vp: Float32Array, p: Vec3, w: number, h: number, near = 0): { x: number; y: number; depth: number } | null {
  const cw = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  if (!(cw > near)) return null;
  const cx = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
  const cy = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
  return { x: (cx / cw * 0.5 + 0.5) * w, y: (0.5 - (cy / cw) * 0.5) * h, depth: cw };
}

/**
 * The point drawn under (qx, qy) (CSS px), or -1. `radius(depth)` is the pick radius in px of a point at that view
 * depth (its drawn radius plus slack). Among the points within their radius the nearest to the eye wins, but one
 * off-center counts as farther (up to 1.5×), so with layers of similar depth the point under the cursor wins.
 * CPU projection of every point: one pass, no allocation (~2–4 ms for 500k points).
 */
export function pickPoint(pos: Float32Array, vp: Float32Array, w: number, h: number, qx: number, qy: number, radius: (depth: number, i: number) => number, maxRadius: number, near: number): number {
  const n = pos.length / 3;
  const [m0, m1, m3, m4, m5, m7, m8, m9, m11, m12, m13, m15] = [vp[0], vp[1], vp[3], vp[4], vp[5], vp[7], vp[8], vp[9], vp[11], vp[12], vp[13], vp[15]];
  // the pointer in NDC and the pick window around it, so most points are rejected by a compare, with no division
  const ux = (qx / w) * 2 - 1;
  const uy = 1 - (qy / h) * 2;
  const tx = (2 * maxRadius) / w;
  const ty = (2 * maxRadius) / h;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos[3 * i];
    const y = pos[3 * i + 1];
    const z = pos[3 * i + 2];
    const cw = m3 * x + m7 * y + m11 * z + m15;
    if (!(cw > near && cw < FAR)) continue;
    const ex = m0 * x + m4 * y + m8 * z + m12 - ux * cw;
    if (ex > tx * cw || ex < -tx * cw) continue;
    const ey = m1 * x + m5 * y + m9 * z + m13 - uy * cw;
    if (ey > ty * cw || ey < -ty * cw) continue;
    const sx = ((ex / cw) * 0.5 * w);
    const sy = -((ey / cw) * 0.5 * h);
    const r = radius(cw, i);
    const d2 = sx * sx + sy * sy;
    if (d2 > r * r) continue;
    const score = cw * (1 + (0.5 * d2) / (r * r));
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------- gizmo

/** The three world axes as the camera sees them: screen direction (x right, y down; unit length at most) and depth
 *  (positive = pointing away from the viewer). */
export function gizmoAxes(c: CameraState): { x: number; y: number; depth: number }[] {
  const { right, up, fwd } = basis(c);
  return [0, 1, 2].map((i) => ({ x: right[i], y: -up[i], depth: fwd[i] }));
}

/** What a drag does (keyboard shortcuts 2026-12-20: no Mod+drag zoom): the middle button zooms (drag up: closer), the
 *  right button or Shift pans, anything else rotates. Ctrl / ⌘ change nothing. */
export function dragMode(e: { button: number; shiftKey: boolean }): 'zoom' | 'pan' | 'orbit' {
  return e.button === 1 ? 'zoom' : e.button === 2 || e.shiftKey ? 'pan' : 'orbit';
}

/** The zoom factor of a wheel event (null: no zoom step). A trackpad pinch arrives as a wheel event with ctrlKey and
 *  small deltas, so it zooms with a stronger factor; a sideways or sub-pixel wheel does nothing. */
export function wheelZoom(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number | null {
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  if (Math.abs(dy) < (e.ctrlKey ? 0.01 : 0.5)) return null;
  return Math.exp(Math.max(-1, Math.min(1, dy * (e.ctrlKey ? 0.01 : 0.0015))));
}
