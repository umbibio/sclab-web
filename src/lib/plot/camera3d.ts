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
/** the points fitView looks at, at most (evenly spread) */
const FIT_SAMPLE = 2_000;

/** The usable area of the view (CSS px): w × h less `right` px kept for a legend; `dot` the largest dot's diameter. */
export interface FitArea {
  w: number;
  h: number;
  right?: number;
  dot?: number;
}

/**
 * Zoom 1, as 2D frames its plot: the distance and target from which the data, seen from (yaw, pitch), fills `fill` of
 * the usable area's short side. The 0.5–99.5th percentile box of the projected points (the robust bounds `normalize`
 * keeps) is at most `fill` of that side on each axis and centred in the area (the target moves to the box's middle,
 * so the plot turns about the data's centre as seen), and every point with its dot's radius stays inside the area.
 * Perspective included; on at most FIT_SAMPLE points. null without points. The view's centre is the area's centre
 * (gl3d shifts the projection by `right`).
 */
export function fitView(pos: Float32Array, yaw: number, pitch: number, area: FitArea, fill = FIT_FILL): { dist: number; target: Vec3 } | null {
  const n = Math.floor(pos.length / 3);
  const { right, up, fwd } = basis({ yaw, pitch, dist: 1, target: [0, 0, 0] });
  const step = Math.max(1, Math.ceil(n / FIT_SAMPLE));
  const P: number[] = [];
  for (let i = 0; i < n; i += step) {
    const x = pos[3 * i];
    const y = pos[3 * i + 1];
    const z = pos[3 * i + 2];
    // not drawn (the OFF sentinel)
    if (Math.abs(x) < 1e29 && Math.abs(y) < 1e29 && Math.abs(z) < 1e29) P.push(x, y, z);
  }
  const k = P.length / 3;
  if (!k) return null;
  const W = Math.max(1, area.w - (area.right ?? 0));
  const H = Math.max(1, area.h);
  // px per unit of (offset / depth): the view's short side spans ±TAN_HALF
  const f = Math.min(Math.max(1, area.w), H) / 2 / TAN_HALF;
  const r = (area.dot ?? 0) / 2;
  const span = fill * Math.min(W, H);
  const halfs = [Math.max(1, W / 2 - r), Math.max(1, H / 2 - r)];
  const ar = new Float64Array(k);
  const au = new Float64Array(k);
  const toEye = new Float64Array(k);
  const s = new Float64Array(k);
  const lo = Math.floor(0.005 * (k - 1));
  const hi = Math.ceil(0.995 * (k - 1));
  const target: Vec3 = [0, 0, 0];
  const relative = () => {
    for (let i = 0; i < k; i++) {
      const x = P[3 * i] - target[0];
      const y = P[3 * i + 1] - target[1];
      const z = P[3 * i + 2] - target[2];
      ar[i] = x * right[0] + y * right[1] + z * right[2];
      au[i] = x * up[0] + y * up[1] + z * up[2];
      toEye[i] = -(x * fwd[0] + y * fwd[1] + z * fwd[2]);
    }
  };
  // the projected offsets (px from the area's centre) on one axis at distance d, sorted
  const proj = (a: Float64Array, d: number) => {
    for (let i = 0; i < k; i++) {
      const depth = d - toEye[i];
      s[i] = depth > 1e-6 ? (f * a[i]) / depth : a[i] >= 0 ? Infinity : -Infinity;
    }
    return s.sort();
  };
  const fits = (d: number) =>
    [ar, au].every((a, j) => {
      const q = proj(a, d);
      return q[hi] - q[lo] <= span && Math.max(-q[0], q[k - 1]) <= halfs[j];
    });
  const solve = () => {
    // a distance that surely fits: every point within the smaller of fill / 2 and the edge
    const g = Math.min(span / 2, halfs[0], halfs[1]) / f;
    let b = DIST_MIN;
    for (let i = 0; i < k; i++) b = Math.max(b, toEye[i] + Math.max(Math.abs(ar[i]), Math.abs(au[i])) / g);
    b = Math.min(b, DIST_MAX);
    if (!fits(b)) return b;
    let a = DIST_MIN;
    for (let it = 0; it < 16; it++) {
      const mid = Math.sqrt(a * b);
      if (fits(mid)) b = mid;
      else a = mid;
    }
    return b;
  };
  relative();
  let dist = solve();
  // centre the box: move the target by the box's middle (px back to world units at the target's depth)
  for (let pass = 0; pass < 3; pass++) {
    const cx = ((q) => (q[lo] + q[hi]) / 2)(proj(ar, dist));
    const cy = ((q) => (q[lo] + q[hi]) / 2)(proj(au, dist));
    if (Math.abs(cx) < 0.5 && Math.abs(cy) < 0.5) break;
    for (let j = 0; j < 3; j++) target[j] += ((right[j] * cx + up[j] * cy) / f) * dist;
    relative();
    dist = solve();
  }
  return { dist, target };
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
