// WebGL2 point renderer of the 3D scatter: one draw call for all points (round, antialiased sprites, depth test, a mild
// depth cue), an orbit camera driven by the pointer, picking, and a 2D overlay canvas with the axis gizmo and the
// hover ring. No dependencies; the math lives in camera3d.ts.
//
// Data flow: positions (normalized once, uploaded once) and the per-point style (color, size bucket, "behind" flag,
// uploaded when the colors change) are separate buffers, so a recolor never touches the positions. Both are also kept
// on the CPU: the positions for picking, the style to rebuild the buffers after a lost context. Frames are drawn on
// demand (one rAF per change), not continuously.
import type { PlotTheme } from './colormaps';
import { SIZE_FACTORS, slotColors, type Encoded } from './encode';
import { drawLabels, LABEL_BOX_H, labelFont, type Placed } from './catLabels';
import { plotDrawn } from './firstDraw';
import {
  type CameraState,
  FAR,
  type FitBox,
  type Framing,
  type Normalization,
  type Vec3,
  DIST_MAX,
  DIST_MIN,
  dragMode,
  eyeOf,
  gizmoAxes,
  homeCamera,
  fitView,
  HOME_ANGLES,
  lerpCamera,
  nearOf,
  normalize,
  orbit,
  pan,
  pickPoint,
  project,
  radiusOf,
  sameCamera,
  depthScale,
  DEPTH_NEAR,
  DEPTH_FAR,
  viewProj,
  wheelZoom,
  zoom,
} from './camera3d';

export type { CameraState } from './camera3d';

/** Pushed away from the eye (normalized units) when drawn "behind": NA and de-emphasized points yield to colored ones. */
const BEHIND_PUSH = 0.03;
/** bucket of "all 1×" (SIZE_FACTORS has 8 buckets) */
const PLAIN = SIZE_FACTORS.length;
const FACTORS = [...SIZE_FACTORS, 1];
const EASE_MS = 450;
/** the smallest dot drawn (CSS px), after the size bucket and the depth cue */
export const MIN_DOT_PX = 2.5;
const AXIS_COLORS = ['#E5484D', '#30A46C', '#3E63DD'];
/** the pointer must travel this far (px) before a press is a drag */
const DRAG_PX = 3;

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_color;
layout(location=2) in vec2 a_aux; // size bucket, behind flag
uniform mat4 u_vp;
uniform vec3 u_fwd;
uniform float u_size, u_near, u_span, u_cue, u_maxPs, u_minPs, u_push;
uniform vec3 u_bg;
uniform float u_f[${FACTORS.length}];
out vec3 v_rgb;
out float v_edge;
void main() {
  vec3 p = a_pos + u_fwd * (a_aux.y * u_push);
  vec4 c = u_vp * vec4(p, 1.0);
  gl_Position = c;
  float w = max(c.w, 1e-4);
  // the base size, the size bucket, then the depth cue (depthScale in camera3d.ts): the same at any zoom
  // NA and a gene's zeros (the "behind" flag): the 2D grey as it is, no depth cue (1×) and no fading
  float d = clamp((w - u_near) / u_span, 0.0, 1.0);
  float k = a_aux.y > 0.5 ? 1.0 : mix(${DEPTH_NEAR.toFixed(2)}, ${DEPTH_FAR.toFixed(2)}, d);
  // at least MIN_DOT_PX (CSS px) after every factor
  float ps = clamp(u_size * u_f[int(a_aux.x + 0.5)] * k, u_minPs, u_maxPs);
  gl_PointSize = ps;
  // the cue fades toward the background instead of using alpha: points stay opaque, so no sorting is needed
  v_rgb = mix(a_color.rgb, u_bg, d * u_cue * (1.0 - a_aux.y));
  v_edge = min(0.9, 1.2 / ps);
}`;

const FS = `#version 300 es
precision mediump float;
in vec3 v_rgb;
in float v_edge;
uniform float u_cut;
out vec4 o;
void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  float a = 1.0 - smoothstep(1.0 - v_edge, 1.0, r);
  if (a <= u_cut) discard;
  o = vec4(v_rgb, a);
}`;

// ---------------------------------------------------------------------------------------------- colors

const cssCache = new Map<string, [number, number, number]>();
let probe: CanvasRenderingContext2D | null = null;

/** CSS color to 0–255 RGB (rgb() and #rrggbb directly, anything else through a canvas). */
export function cssRGB(css: string): [number, number, number] {
  let c = cssCache.get(css);
  if (c) return c;
  const m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(css) ?? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css);
  if (m) c = css[0] === '#' ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [+m[1], +m[2], +m[3]];
  else {
    probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    c = [d[0], d[1], d[2]];
  }
  if (cssCache.size > 600) cssCache.clear();
  cssCache.set(css, c);
  return c;
}

/** What the 2D scatter shows for `enc` under `theme`, as the 3D renderer takes it: the same slot colors (palette,
 *  scale, NA grey), size buckets and, instead of draw order (depth decides here), a flag for the NA slot. */
export function styleOf(enc: Encoded, theme: PlotTheme): { rgba: Uint8Array; size: Uint8Array | null; behind: Uint8Array | null } {
  const table = slotColors(enc, theme).map(cssRGB);
  const n = enc.n;
  const rgba = new Uint8Array(4 * n);
  for (let i = 0; i < n; i++) {
    const c = table[enc.slot[i]] ?? table[0];
    rgba[4 * i] = c[0];
    rgba[4 * i + 1] = c[1];
    rgba[4 * i + 2] = c[2];
    rgba[4 * i + 3] = 255;
  }
  let behind: Uint8Array | null = null;
  if (enc.palette.kind !== 'point') {
    // the last slot is NA (also what a legend highlight greys out)
    behind = new Uint8Array(n);
    const na = enc.nSlots - 1;
    for (let i = 0; i < n; i++) behind[i] = enc.slot[i] === na ? 1 : 0;
  }
  return { rgba, size: enc.size, behind };
}

// ---------------------------------------------------------------------------------------------- renderer

/** Input rules other than the app's (the embed, SPEC §2.11); each left out keeps the app's behavior. */
export interface Gestures {
  /** whether a wheel event zooms; false leaves it to the page (no preventDefault) */
  wheel?: (e: WheelEvent) => boolean;
  /** touch: 'one' (the app's) one finger turns, two move and zoom; 'two' one finger is left to the page
   *  (`onOneFinger` when it drags across), two fingers turn and a pinch zooms */
  touch?: () => 'one' | 'two';
  onOneFinger?: () => void;
  /** a tap of a finger shows the cell under it (onhover), as hover does for a mouse */
  tap?: boolean;
}

export interface Scatter3DOptions {
  canvas: HTMLCanvasElement;
  /** a 2D canvas stacked on top (pointer-events: none): axis gizmo and hover ring */
  overlay: HTMLCanvasElement;
  /** the cell under the pointer (-1: none) and its position in CSS px */
  onhover?: (i: number, at: { x: number; y: number } | null) => void;
  /** the camera moved (once per frame at most): for saving views. `framed`: it shows the framing of the data (the
   *  user hasn't moved it, or reset it) */
  oncamera?: (c: CameraState, framed: boolean) => void;
  /** a frame was drawn, `dt` ms after the previous one */
  onframe?: (dt: number) => void;
  /** opt-in (the embed): input rules other than the app's */
  gestures?: Gestures;
  /** opt-in: the home camera (the first data, reset, a resize while framed) from the data's framing `fit` (the default
   *  angles, the distance that fits the data, the target at its center); left out, `fit` itself */
  home?: (fit: CameraState) => CameraState;
  /** opt-in: a resize keeps the zoom relative to the data's framing (the app keeps the distance) */
  keepZoom?: boolean;
  /** the context was lost (true) or restored (false) */
  onlost?: (lost: boolean) => void;
  /** opt-in: the angles zoom 1 is fitted from (the embed: its default view); left out, the app's home angles */
  fitAngles?: { yaw: number; pitch: number };
  /** opt-in: no glides (prefers-reduced-motion): reset and key steps go straight to the camera */
  still?: () => boolean;
}

export interface Style {
  /** marker diameter, CSS px */
  size: number;
  theme: PlotTheme;
  /** names of the x, y, z axes on the gizmo */
  labels: [string, string, string];
  /** how far the back of the data fades toward the background (0–1) */
  cue: number;
}

export type Fit = 'snap' | 'ease' | 'keep';

export function webgl2Available(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export class Scatter3D {
  private cv: HTMLCanvasElement;
  private ov: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private gl!: WebGL2RenderingContext;
  private prog!: WebGLProgram;
  private vao: WebGLVertexArrayObject | null = null;
  private posBuf: WebGLBuffer | null = null;
  private attrBuf: WebGLBuffer | null = null;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private msaa = false;
  private maxPs = 64;
  /** the largest size factor in use (the pick window) */
  private maxFactor = 1;
  /** zoom 1 (fitView), kept while the data, the area, the inset and the dot size stay */
  private fitMemo: (Framing & { key: string }) | null = null;
  /** bumped by new positions (the fit's key) */
  private dataVer = 0;
  /** px kept free on the right (the app's legend): the fit uses the rest, and the view's centre is its centre */
  private right = 0;
  private lost = false;
  private dead = false;
  private opts: Scatter3DOptions;

  // data (CPU side kept for picking and context restore)
  private n = 0;
  private pos = new Float32Array(0);
  /** 8 bytes per point: rgba, size bucket, behind flag, 2 spare (keeps the stride aligned) */
  private attr = new Uint8Array(0);
  private posDirty = false;
  private attrDirty = false;
  private norm: Normalization | null = null;
  /** "Labels on plot": the categories' names at their medians (data units), floating, no collision handling */
  private cats: { k: number; text: string; count: number; x: number; y: number; z: number; dim: boolean }[] = [];
  private radius = 0.87;

  // view
  private w = 1;
  private h = 1;
  private dpr = 1;
  private cam: CameraState = homeCamera(0.87, 1);
  private emitted: CameraState | null = null;
  /** the camera still shows the framing of the data (the user hasn't moved it): a resize re-frames */
  private framed = true;
  private anim: { from: CameraState; to: CameraState; t0: number } | null = null;
  /** opt-in (turnIn): a turn onto the home camera; its clock starts at the first frame with points */
  private turn: { by: number; ms: number; t0: number | null; done?: (finished: boolean) => void } | null = null;
  private spin = 0;
  private style: Style | null = null;
  private hoverI = -1;
  private frame = 0;
  private last = 0;

  constructor(o: Scatter3DOptions) {
    this.opts = o;
    this.cv = o.canvas;
    this.ov = o.overlay;
    this.ctx = this.ov.getContext('2d')!;
    if (!this.initGL()) throw new Error('WebGL2 is not available');
    this.cv.addEventListener('webglcontextlost', this.onLost);
    this.cv.addEventListener('webglcontextrestored', this.onRestored);
    this.cv.addEventListener('pointerdown', this.onDown);
    this.cv.addEventListener('pointermove', this.onMove);
    this.cv.addEventListener('pointerup', this.onUp);
    this.cv.addEventListener('pointercancel', this.onUp);
    this.cv.addEventListener('pointerleave', this.onLeave);
    this.cv.addEventListener('dblclick', this.onDbl);
    this.cv.addEventListener('contextmenu', this.onCtx);
    this.cv.addEventListener('wheel', this.onWheel, { passive: false });
  }

  // ---- gl setup

  private initGL(): boolean {
    const gl = this.cv.getContext('webgl2', { antialias: true, alpha: false, depth: true, powerPreference: 'high-performance' });
    if (!gl) return false;
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    const vs = sh(gl.VERTEX_SHADER, VS);
    const fs = sh(gl.FRAGMENT_SHADER, FS);
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    // linked: the shaders go with the program
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
    this.u = {};
    for (const k of ['u_vp', 'u_fwd', 'u_size', 'u_near', 'u_span', 'u_cue', 'u_maxPs', 'u_minPs', 'u_push', 'u_bg', 'u_f', 'u_cut']) this.u[k] = gl.getUniformLocation(p, k);
    this.maxPs = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64;
    // multisampled canvas: antialias the sprite edges with alpha-to-coverage (depth stays exact, no blending order);
    // without samples fall back to blending with a cut so the faded corners of a near sprite don't hide a far one
    this.msaa = (gl.getParameter(gl.SAMPLES) as number) > 1;

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    this.attrBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.attrBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 8, 0);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.UNSIGNED_BYTE, false, 8, 4);
    gl.bindVertexArray(null);
    // a new context has nothing uploaded
    this.posDirty = this.attrDirty = true;
    return true;
  }

  private onLost = (e: Event) => {
    e.preventDefault();
    if (this.dead) return;
    this.lost = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.clearHover();
    this.opts.onlost?.(true);
  };

  private onRestored = () => {
    if (this.dead) return;
    if (!this.initGL()) return;
    this.lost = false;
    this.resize(this.w, this.h, this.dpr);
    this.opts.onlost?.(false);
  };

  // ---- data

  /**
   * Set the points. Their robust bounds (0.5–99.5 percentiles) are fitted to the unit box: `aspect` 'equal' keeps
   * the axes' proportions, 'cube' stretches each to the box. `fit`: what the camera does (the first data always
   * snaps) — 'ease' glides to the framing of the new data keeping the angles, 'keep' leaves it.
   */
  setPoints(x: Float32Array, y: Float32Array, z: Float32Array, o: { aspect?: 'equal' | 'cube'; fit?: Fit } = {}) {
    const n = Math.min(x.length, y.length, z.length);
    const first = this.n === 0;
    if (this.pos.length !== 3 * n) this.pos = new Float32Array(3 * n);
    this.norm = normalize(x.subarray(0, n), y.subarray(0, n), z.subarray(0, n), this.pos, o.aspect ?? 'equal');
    this.radius = radiusOf(this.norm.half);
    this.dataVer++;
    if (this.n !== n) {
      // new length: the old style no longer matches (a plain gray until setColors)
      this.attr = new Uint8Array(8 * n);
      for (let i = 0; i < n; i++) {
        this.attr[8 * i] = this.attr[8 * i + 1] = this.attr[8 * i + 2] = 133;
        this.attr[8 * i + 3] = 255;
        this.attr[8 * i + 4] = PLAIN;
      }
      this.attrDirty = true;
    }
    this.n = n;
    this.posDirty = true;
    this.clearHover();
    const fit = first ? 'snap' : (o.fit ?? 'ease');
    if (fit !== 'keep') {
      const home = this.homeCam();
      this.go(first ? home : { ...this.cam, dist: home.dist, target: home.target }, fit === 'ease');
    }
    this.render();
  }

  /** The category labels (data units; [] for none): drawn over the points at their projected medians. */
  setLabels(list: { k: number; text: string; count: number; x: number; y: number; z?: number; dim?: boolean }[]) {
    this.cats = list.filter((l) => l.z !== undefined).map((l) => ({ k: l.k, text: l.text, count: l.count, x: l.x, y: l.y, z: l.z!, dim: !!l.dim }));
    this.render();
  }

  /** The number of points set. */
  get count(): number {
    return this.n;
  }

  /** Colors (rgba, 4 per point), size buckets (index into SIZE_FACTORS) and the "behind" flags; only these are re-uploaded. */
  setColors(rgba: Uint8Array, size: Uint8Array | null = null, behind: Uint8Array | null = null) {
    const n = this.n;
    if (rgba.length !== 4 * n) return; // for other data than the positions: wait for the matching colors
    const a = this.attr;
    let maxF = 1;
    for (let i = 0; i < n; i++) {
      const j = 8 * i;
      if (size) maxF = Math.max(maxF, FACTORS[size[i]] ?? 1);
      const k = 4 * i;
      a[j] = rgba[k];
      a[j + 1] = rgba[k + 1];
      a[j + 2] = rgba[k + 2];
      a[j + 3] = rgba[k + 3];
      a[j + 4] = size ? size[i] : PLAIN;
      a[j + 5] = behind ? behind[i] : 0;
    }
    this.maxFactor = maxF;
    this.attrDirty = true;
    this.render();
  }

  setStyle(s: Style) {
    const before = this.opts.keepZoom && !this.framed && this.n ? this.fitDistance() : 0;
    this.style = s;
    // the dot's size is part of the framing (no dot touches an edge)
    this.refit(before);
  }

  /** Auto-rotation in rad/s (0 = off); keeps drawing continuously while on. */
  setSpin(radPerSec: number) {
    this.spin = radPerSec;
    this.render();
  }

  resize(w: number, h: number, dpr: number) {
    // opt-in: the distance follows the framing, so the zoom relative to it stays (the embed: Enlarge keeps the view)
    const before = this.opts.keepZoom && !this.framed && this.n ? this.fitDistance() : 0;
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = dpr || 1;
    const W = Math.round(this.w * this.dpr);
    const H = Math.round(this.h * this.dpr);
    if (this.cv.width !== W) this.cv.width = W;
    if (this.cv.height !== H) this.cv.height = H;
    if (this.ov.width !== W) this.ov.width = W;
    if (this.ov.height !== H) this.ov.height = H;
    this.refit(before);
  }

  /** Keep `right` px free on the right (the app's legend, as its 2D plot does): the data is framed in the rest. */
  setInset(right: number) {
    const r = Math.max(0, Math.min(right || 0, this.w - 1));
    if (r === this.right) return;
    const before = this.opts.keepZoom && !this.framed && this.n ? this.fitDistance() : 0;
    this.right = r;
    this.refit(before);
  }

  /** The framing changed (size, inset, dot size): home again when framed; with keepZoom, the zoom kept (`before`: the
   *  fit's distance before the change, 0 when the camera keeps its distance). */
  private refit(before: number) {
    if (this.framed && !this.anim && this.n) {
      const home = this.homeCam();
      this.cam = { ...this.cam, dist: home.dist, target: home.target };
    } else if (before > 0) {
      const k = this.fitDistance() / before;
      this.cam = { ...this.cam, dist: Math.min(DIST_MAX, Math.max(DIST_MIN, this.cam.dist * k)) };
      if (this.anim) this.anim = { ...this.anim, to: { ...this.anim.to, dist: Math.min(DIST_MAX, Math.max(DIST_MIN, this.anim.to.dist * k)) } };
    }
    this.render();
  }

  /** Zoom 1 (camera3d fitView): the data centred in the usable area, its percentile box at most 85% of the short side
   *  and every dot a pad inside, clear of the gizmo, seen from the reference angles (`fitAngles`, else the home
   *  angles). Kept until the data, the area, the dot size or the gizmo's labels change. */
  private fit(): Framing {
    const dot = Math.max(MIN_DOT_PX, (this.style?.size ?? 2) * this.maxFactor * DEPTH_NEAR);
    const gz = this.gizmoPlace();
    const key = `${this.dataVer}|${this.w}|${this.h}|${this.right}|${dot.toFixed(3)}|${gz ? `${gz.fs}|${gz.widths.join(',')}` : ''}`;
    if (this.fitMemo?.key !== key) {
      const fa = this.opts.fitAngles ?? HOME_ANGLES;
      // the gizmo as drawn at those angles
      const avoid = gz ? gizmoBox({ ...fa, dist: 1, target: [0, 0, 0] }, gz.widths, gz.x, gz.y, GIZMO_LEN, gz.fs) : undefined;
      const f = this.n ? fitView(this.pos.subarray(0, 3 * this.n), fa.yaw, fa.pitch, { w: this.w, h: this.h, right: this.right, dot, avoid }) : null;
      this.fitMemo = { key, ...(f ?? { dist: homeCamera(this.radius, this.w / this.h).dist, target: [0, 0, 0], left: 0, bottom: 0 }) };
    }
    return this.fitMemo;
  }

  /** Where the gizmo sits (its origin leaves room for a label on any side: the axis plus the widest label) and its
   *  labels' widths, CSS px; null before a style (no gizmo). */
  private gizmoPlace(): { x: number; y: number; widths: number[]; fs: number } | null {
    const st = this.style;
    if (!st) return null;
    const fs = st.theme.fsSm;
    this.ctx.font = `${fs}px ${st.theme.font}`;
    const widths = [0, 1, 2].map((i) => (st.labels[i] ? this.ctx.measureText(st.labels[i]).width : 0));
    const room = GIZMO_LEN + 10 + Math.max(0, ...widths);
    return { x: room, y: this.h - room, widths, fs };
  }

  /** The distance of zoom 1 (fit). */
  fitDistance(): number {
    return this.fit().dist;
  }

  /** The usable area at zoom 1 (CSS px): the view less the legend's inset and the gizmo's strip. */
  usableArea(): FitBox {
    const { left, bottom } = this.fit();
    return { x0: left, y0: 0, x1: this.w - this.right, y1: this.h - bottom };
  }

  /** The box the gizmo covers now (CSS px); null before a style. */
  gizmoRect(): FitBox | null {
    const gz = this.gizmoPlace();
    return gz ? gizmoBox(this.cam, gz.widths, gz.x, gz.y, GIZMO_LEN, gz.fs) : null;
  }

  /** The home camera: the data's framing from the default angles, or what the `home` option makes of it (`fit` carries
   *  the distance of zoom 1 and the centred target). */
  private homeCam(): CameraState {
    const f = this.fit();
    const fit: CameraState = { ...HOME_ANGLES, dist: f.dist, target: [...f.target] as Vec3 };
    return this.opts.home ? this.opts.home(fit) : fit;
  }

  /** The view-projection matrix, its centre moved to the middle of the usable area (the view less the legend's inset
   *  and the gizmo's strip; a lens shift: the camera turns about the target, which stays in that middle). */
  private vp(c: CameraState = this.cam): Float32Array {
    const m = viewProj(c, this.w, this.h);
    const { left, bottom } = this.fit();
    // NDC: x across 2 per w px; the centre moves up by bottom / 2 px
    const sx = (left - this.right) / this.w;
    const sy = bottom / this.h;
    for (const [s, row] of [[sx, 0], [sy, 1]]) {
      if (!s) continue;
      m[row] += s * m[3];
      m[4 + row] += s * m[7];
      m[8 + row] += s * m[11];
      m[12 + row] += s * m[15];
    }
    return m;
  }

  /** Whether the camera still shows the home view (the user hasn't moved it, or reset it). */
  get atHome(): boolean {
    return this.framed;
  }

  // ---- camera

  getCamera(): CameraState {
    return { ...this.cam, target: [...this.cam.target] as Vec3 };
  }

  /** Set the camera (clamped); `animate` glides there. */
  setCamera(c: CameraState, animate = false) {
    this.go(c, animate);
    this.framed = false;
  }

  private go(c: CameraState, animate: boolean) {
    this.stopTurn();
    this.framed = true;
    const to: CameraState = { ...c, dist: Math.min(DIST_MAX, Math.max(DIST_MIN, c.dist)), target: [...c.target] as Vec3 };
    if (animate && !this.opts.still?.() && !sameCamera(this.cam, to)) this.anim = { from: this.cam, to, t0: performance.now() };
    else {
      this.anim = null;
      this.cam = to;
    }
    this.render();
  }

  /** The framing of the data from the default angle (the `home` option's camera, when given). */
  reset(animate = true) {
    this.go(this.homeCam(), animate);
  }

  /** Opt-in (the embed's intro, SPEC §2.11): turn onto the home camera, starting `by` radians of yaw before it and easing
   *  out over `ms` from the first frame with points. Pitch and zoom stay the home camera's, and so does the end after a
   *  resize. Any input stops it where it is (`done(false)`); its end lands exactly on home (`done(true)`). */
  turnIn(by: number, ms: number, done?: (finished: boolean) => void) {
    this.anim = null;
    this.turn = { by, ms: Math.max(1, ms), t0: null, done };
    this.framed = true;
    this.clearHover();
    this.render();
  }

  /** Whether a turnIn is running. */
  get turning(): boolean {
    return !!this.turn;
  }

  /** Stop a turnIn where it is: the camera has left home (`done(false)`). */
  stopTurn() {
    const t = this.turn;
    if (!t) return;
    this.turn = null;
    this.framed = false;
    this.render();
    t.done?.(false);
  }

  /** End a turnIn now: the camera on home (`done(true)`). */
  finishTurn() {
    const t = this.turn;
    if (!t) return;
    this.turn = null;
    this.cam = this.homeCam();
    this.framed = true;
    this.render();
    t.done?.(true);
  }

  // ---- picking

  /** Drawn diameter (CSS px) of point `i` at view depth `depth`, as the vertex shader sizes it: the base size, the
   *  point's size bucket (`u_f`), the depth factor, clamped to 1 device px and the device's largest point. */
  drawnSize(i: number, depth: number): number {
    const k = Math.round(this.w * this.dpr) / this.w || 1;
    const cue = this.attr[8 * i + 5] ? 1 : depthScale(depth, this.cam.dist, this.radius);
    const ps = (this.style?.size ?? 2) * k * (FACTORS[this.attr[8 * i + 4]] ?? 1) * cue;
    return Math.min(Math.max(ps, MIN_DOT_PX * k), this.maxPs) / k;
  }

  /** pick radius (CSS px) of point `i` at view depth `depth`: its drawn radius plus slack, at least 3.5 */
  private radiusAt = (depth: number, i: number) => Math.max(3.5, (this.drawnSize(i, depth) * 1.1) / 2 + 2);

  /** The point under (x, y) in CSS px, -1 if none: CPU projection of all points, nearest to the eye within its
   *  drawn radius + a few px. Cheaper to keep than an id buffer (no second pass or readback) and as accurate here. */
  pick(x: number, y: number): number {
    if (!this.n) return -1;
    // the window: the largest dot drawn (the largest size bucket in use, the largest depth factor)
    const d = Math.max(MIN_DOT_PX, (this.style?.size ?? 2) * this.maxFactor * DEPTH_NEAR);
    return pickPoint(this.pos, this.vp(), this.w, this.h, x, y, this.radiusAt, Math.max(3.5, (d * 1.1) / 2 + 2) + 1, nearOf(this.cam.dist));
  }

  /** Position of point `i` on screen (CSS px), null if it is off. */
  screenOf(i: number): { x: number; y: number } | null {
    if (i < 0 || i >= this.n) return null;
    const p = project(this.vp(), [this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]], this.w, this.h, nearOf(this.cam.dist));
    return p && Number.isFinite(p.x) && p.depth < FAR ? { x: p.x, y: p.y } : null;
  }

  setHover(i: number) {
    if (i === this.hoverI) return;
    this.hoverI = i;
    this.render();
  }

  // ---- drawing

  /** Draw on the next frame. */
  render() {
    if (this.frame || this.lost || this.dead) return;
    this.frame = requestAnimationFrame(this.draw);
  }

  private draw = (now: number) => {
    this.frame = 0;
    if (this.lost || this.dead) return;
    const dt = this.last ? now - this.last : 0;
    this.last = now;
    let more = false;
    const tw = this.turn;
    if (tw && this.n) {
      tw.t0 ??= now;
      const t = Math.min(1, Math.max(0, (now - tw.t0) / tw.ms));
      const home = this.homeCam();
      // ease-out (cubic), onto home exactly at the end
      this.cam = t >= 1 ? home : { ...home, yaw: home.yaw - tw.by * Math.pow(1 - t, 3) };
      if (t >= 1) {
        this.turn = null;
        this.framed = true;
        tw.done?.(true);
      } else more = true;
    }
    if (this.anim) {
      const t = Math.min(1, (now - this.anim.t0) / EASE_MS);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.cam = lerpCamera(this.anim.from, this.anim.to, e);
      if (t >= 1) this.anim = null;
      else more = true;
    }
    if (this.spin) {
      this.cam = { ...this.cam, yaw: this.cam.yaw + (this.spin * Math.min(dt, 100)) / 1000 };
      more = true;
    }
    this.drawGL();
    this.drawOverlay();
    // points on screen (a frame before the data is none)
    if (this.n) plotDrawn.mark();
    if (!this.emitted || !sameCamera(this.emitted, this.cam, 1e-6)) {
      this.emitted = this.getCamera();
      this.opts.oncamera?.(this.emitted, this.framed);
    }
    this.opts.onframe?.(dt);
    if (more) this.render();
    else this.last = 0;
  };

  private drawGL() {
    const gl = this.gl;
    const st = this.style;
    const bg = st ? cssRGB(st.theme.bg) : [255, 255, 255];
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    gl.viewport(0, 0, W, H);
    gl.clearColor(bg[0] / 255, bg[1] / 255, bg[2] / 255, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.n) return;
    if (this.posDirty) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.pos, gl.STATIC_DRAW);
      this.posDirty = false;
    }
    if (this.attrDirty) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.attrBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.attr, gl.DYNAMIC_DRAW);
      this.attrDirty = false;
    }
    if (this.msaa) {
      gl.disable(gl.BLEND);
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    } else {
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    const c = this.cam;
    const vp = this.vp(c);
    const e = eyeOf(c);
    const fwd = [0, 1, 2].map((k) => (c.target[k] - e[k]) / c.dist);
    const u = this.u;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(u.u_vp, false, vp);
    gl.uniform3f(u.u_fwd, fwd[0], fwd[1], fwd[2]);
    gl.uniform1f(u.u_size, (st?.size ?? 2) * (W / this.w));
    gl.uniform1f(u.u_near, c.dist - this.radius);
    gl.uniform1f(u.u_span, 2 * this.radius);
    gl.uniform1f(u.u_cue, st?.cue ?? 0.4);
    gl.uniform1f(u.u_maxPs, this.maxPs);
    gl.uniform1f(u.u_minPs, Math.min(this.maxPs, MIN_DOT_PX * (W / this.w)));
    gl.uniform1f(u.u_push, BEHIND_PUSH);
    gl.uniform3f(u.u_bg, bg[0] / 255, bg[1] / 255, bg[2] / 255);
    gl.uniform1fv(u.u_f, FACTORS);
    gl.uniform1f(u.u_cut, this.msaa ? 0 : 0.3);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.POINTS, 0, this.n);
    gl.bindVertexArray(null);
  }

  private drawOverlay() {
    const ctx = this.ctx;
    const st = this.style;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.ov.width, this.ov.height);
    if (!st) return;
    ctx.setTransform(this.ov.width / this.w, 0, 0, this.ov.height / this.h, 0, 0);
    const p = this.hoverI >= 0 ? this.screenOf(this.hoverI) : null;
    if (p) {
      const depth = project(this.vp(), [this.pos[3 * this.hoverI], this.pos[3 * this.hoverI + 1], this.pos[3 * this.hoverI + 2]], this.w, this.h)?.depth ?? this.cam.dist;
      const r = Math.max(3, this.drawnSize(this.hoverI, depth) / 2 + 2);
      for (const [color, width] of [[st.theme.halo, 4], [st.theme.overlay, 1.5]] as const) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      }
    }
    if (this.cats.length && this.norm) {
      // category labels float at their medians: no collision handling in 3D
      const { center: c, scale: k } = this.norm;
      const vp = this.vp();
      ctx.font = labelFont(st.theme.font);
      const placed: Placed[] = [];
      for (const l of this.cats) {
        const q = project(vp, [(l.x - c[0]) * k[0], (l.y - c[1]) * k[1], (l.z - c[2]) * k[2]], this.w, this.h, nearOf(this.cam.dist));
        if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
        placed.push({ k: l.k, text: l.text, count: l.count, x: q.x, y: q.y, w: ctx.measureText(l.text).width, h: LABEL_BOX_H, dim: l.dim, shown: true });
      }
      drawLabels(ctx, placed, st.theme);
    }
    const gz = this.gizmoPlace();
    if (gz) drawGizmo(ctx, this.cam, st.labels, st.theme, gz.x, gz.y, GIZMO_LEN);
  }

  /** The view drawn now at `scale` device px per CSS px (the PNG export): the points and the gizmo on the background,
   *  as a 2D canvas of the view's CSS size × scale. Null without a context. */
  capture(scale: number): HTMLCanvasElement | null {
    if (this.lost || this.dead) return null;
    const { w, h, dpr } = this;
    const out = document.createElement('canvas');
    out.width = Math.round(w * scale);
    out.height = Math.round(h * scale);
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    const max = (this.gl.getParameter(this.gl.MAX_RENDERBUFFER_SIZE) as number) || 4096;
    const sc = Math.min(scale, max / Math.max(w, h));
    const hover = this.hoverI;
    this.hoverI = -1;
    this.resize(w, h, sc);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    // drawn and read in the same task: the drawing buffer is still there
    this.drawGL();
    this.drawOverlay();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.cv, 0, 0, out.width, out.height);
    ctx.drawImage(this.ov, 0, 0, out.width, out.height);
    this.hoverI = hover;
    this.resize(w, h, dpr);
    return out;
  }

  // ---- pointer

  private pointers = new Map<number, { x: number; y: number }>();
  private dragging = false;
  private moved = false;
  private mode: 'orbit' | 'pan' | 'zoom' = 'orbit';
  private pinch = 0;
  /** how long the last hover pick took (ms) */
  lastPickMs = 0;
  /** hover picking on or off */
  hoverEnabled = true;
  private hoverWant: { x: number; y: number } | null = null;
  private hoverFrame = 0;

  private local(e: MouseEvent) {
    const r = this.cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private stopAnim() {
    this.anim = null;
    this.spin = 0;
    this.stopTurn();
  }

  /** a touch pointer while one finger is left to the page (gestures.touch 'two'): where it went down */
  private downAt = new Map<number, { x: number; y: number }>();

  private twoFingerTouch(e: PointerEvent): boolean {
    return e.pointerType === 'touch' && this.opts.gestures?.touch?.() === 'two';
  }

  private onDown = (e: PointerEvent) => {
    if (this.twoFingerTouch(e)) {
      // one finger is the page's (it scrolls); a second makes it a turn
      const p = this.local(e);
      this.pointers.set(e.pointerId, p);
      this.downAt.set(e.pointerId, p);
      this.moved = false;
      if (this.pointers.size < 2) return;
      for (const id of this.pointers.keys()) {
        try {
          this.cv.setPointerCapture(id);
        } catch {
          /* a pointer the browser already took */
        }
      }
      this.mode = 'orbit';
      this.dragging = true;
      this.pinch = this.spread();
      this.stopAnim();
      this.clearHover();
      return;
    }
    this.cv.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, this.local(e));
    // middle-drag zooms (drag up: closer), right- or Shift+drag pans (no Mod+drag zoom: the wheel and a pinch zoom)
    this.mode = dragMode(e);
    if (e.button === 1) e.preventDefault();
    this.dragging = true;
    this.moved = false;
    if (this.pointers.size === 2) this.pinch = this.spread();
    this.stopAnim();
    // the app counts a press as a move; with gestures (the embed) only a drag moves the camera
    if (!this.opts.gestures) this.framed = false;
    this.clearHover();
  };

  private onMove = (e: PointerEvent) => {
    const p = this.local(e);
    const prev = this.pointers.get(e.pointerId);
    if (!prev) {
      this.hoverMove(p.x, p.y);
      return;
    }
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    if (this.twoFingerTouch(e)) {
      if (this.pointers.size < 2) {
        // one finger: left to the page; a drag across the plot says how to turn it
        const d = this.downAt.get(e.pointerId);
        // (not the finger left after a two-finger turn)
        if (d && !this.moved && Math.hypot(p.x - d.x, p.y - d.y) > 8) this.opts.gestures?.onOneFinger?.();
        return;
      }
      // two fingers: their midpoint turns the plot, a pinch zooms
      this.pointers.set(e.pointerId, p);
      const s = this.spread();
      if (this.pinch > 0 && s > 0) this.cam = zoom(this.cam, this.pinch / s);
      this.pinch = s;
      this.cam = orbit(this.cam, dx / 2, dy / 2);
      this.moved = true;
      this.framed = false;
      this.render();
      return;
    }
    this.pointers.set(e.pointerId, p);
    if (!this.moved && Math.hypot(dx, dy) < DRAG_PX && this.pointers.size === 1) {
      // not a drag yet: keep the old position so a slow drag still adds up
      this.pointers.set(e.pointerId, prev);
      return;
    }
    this.moved = true;
    // the camera moved (the app marks it on the press already)
    this.framed = false;
    if (this.pointers.size >= 2) {
      // two fingers: pinch zooms, their midpoint's movement pans
      const s = this.spread();
      if (this.pinch > 0 && s > 0) this.cam = zoom(this.cam, this.pinch / s);
      this.pinch = s;
      this.cam = pan(this.cam, dx / 2, dy / 2, this.w, this.h);
    } else if (this.mode === 'zoom') this.cam = zoom(this.cam, Math.exp(Math.max(-0.5, Math.min(0.5, dy * 0.006))));
    else if (this.mode === 'pan') this.cam = pan(this.cam, dx, dy, this.w, this.h);
    else this.cam = orbit(this.cam, dx, dy);
    this.render();
  };

  private onUp = (e: PointerEvent) => {
    const had = this.pointers.has(e.pointerId);
    this.pointers.delete(e.pointerId);
    this.downAt.delete(e.pointerId);
    if (this.pointers.size === 1) this.pinch = 0;
    if (!this.pointers.size) this.dragging = false;
    // opt-in: a tap of a finger (no drag, no other finger) shows the cell under it
    if (had && e.type === 'pointerup' && e.pointerType === 'touch' && this.opts.gestures?.tap && !this.moved && !this.pointers.size) {
      const q = this.local(e);
      const i = this.pick(q.x, q.y);
      const at = i >= 0 ? this.screenOf(i) : null;
      const shown = at ? i : -1;
      if (shown !== this.hoverI) {
        this.hoverI = shown;
        this.render();
        this.opts.onhover?.(shown, at);
      }
    }
  };

  private onLeave = () => this.clearHover();

  private onDbl = () => this.reset(true);

  private onCtx = (e: Event) => e.preventDefault();

  private onWheel = (e: WheelEvent) => {
    // opt-in: a wheel the rules leave to the page scrolls it
    if (this.opts.gestures?.wheel && !this.opts.gestures.wheel(e)) return;
    e.preventDefault();
    // the wheel, or a trackpad pinch (a wheel event with ctrlKey)
    const f = wheelZoom(e);
    if (f == null) return;
    this.stopAnim();
    this.framed = false;
    this.cam = zoom(this.cam, f);
    this.clearHover();
    this.render();
  };

  private clearHover() {
    this.hoverWant = null;
    if (this.hoverI >= 0) {
      this.hoverI = -1;
      this.opts.onhover?.(-1, null);
      this.render();
    }
  }

  /** Hover is picked at most once per frame, and not while a drag or an animation moves the points. */
  private hoverMove(x: number, y: number) {
    if (!this.hoverEnabled) return;
    this.hoverWant = { x, y };
    if (this.hoverFrame) return;
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = 0;
      const q = this.hoverWant;
      if (!q || this.dragging || this.anim || this.turn || this.spin || this.lost || this.dead) return;
      const t0 = performance.now();
      const i = this.pick(q.x, q.y);
      this.lastPickMs = performance.now() - t0;
      const at = i >= 0 ? this.screenOf(i) : null;
      const shown = at ? i : -1;
      if (shown !== this.hoverI) {
        this.hoverI = shown;
        this.render();
        this.opts.onhover?.(shown, at);
      }
    });
  }

  // ---- teardown

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.hoverFrame);
    const cv = this.cv;
    cv.removeEventListener('webglcontextlost', this.onLost);
    cv.removeEventListener('webglcontextrestored', this.onRestored);
    cv.removeEventListener('pointerdown', this.onDown);
    cv.removeEventListener('pointermove', this.onMove);
    cv.removeEventListener('pointerup', this.onUp);
    cv.removeEventListener('pointercancel', this.onUp);
    cv.removeEventListener('pointerleave', this.onLeave);
    cv.removeEventListener('dblclick', this.onDbl);
    cv.removeEventListener('contextmenu', this.onCtx);
    cv.removeEventListener('wheel', this.onWheel);
    // the buffers and the program freed, then the context: browsers cap live contexts (~16), give it back now
    const gl = this.gl;
    if (!this.lost) {
      gl.deleteBuffer(this.posBuf);
      gl.deleteBuffer(this.attrBuf);
      gl.deleteVertexArray(this.vao);
      gl.deleteProgram(this.prog);
    }
    this.posBuf = this.attrBuf = this.vao = null;
    this.n = 0;
    this.pos = new Float32Array(0);
    this.attr = new Uint8Array(0);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** the gizmo's axes, px at most */
const GIZMO_LEN = 30;

/** The gizmo's axes from (x, y) CSS px, each `len` px at most: tips, and the labels' centres (past the tip; an axis
 *  pointing at the viewer has no direction, so its label goes up-right) for labels `widths` px wide. */
function gizmoLayout(cam: CameraState, widths: number[], x: number, y: number, len: number) {
  return gizmoAxes(cam).map((a, i) => {
    const ex = x + a.x * len;
    const ey = y + a.y * len;
    const m = Math.hypot(a.x, a.y);
    const ux = m > 0.15 ? a.x / m : 0.7;
    const uy = m > 0.15 ? a.y / m : -0.7;
    const half = (widths[i] ?? 0) / 2;
    return { ...a, i, ex, ey, half, lx: ex + ux * 5 + ux * half, ly: ey + uy * 5 + uy * 6 };
  });
}

/** The box the gizmo covers (its axes with their halo, its labels with theirs), CSS px; labels of `fs` px. */
export function gizmoBox(cam: CameraState, widths: number[], x: number, y: number, len: number, fs: number): FitBox {
  const b = { x0: x, y0: y, x1: x, y1: y };
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    b.x0 = Math.min(b.x0, x0);
    b.y0 = Math.min(b.y0, y0);
    b.x1 = Math.max(b.x1, x1);
    b.y1 = Math.max(b.y1, y1);
  };
  for (const a of gizmoLayout(cam, widths, x, y, len)) {
    add(Math.min(x, a.ex) - 2.25, Math.min(y, a.ey) - 2.25, Math.max(x, a.ex) + 2.25, Math.max(y, a.ey) + 2.25);
    if (a.half > 0) add(a.lx - a.half - 1.5, a.ly - fs / 2 - 1.5, a.lx + a.half + 1.5, a.ly + fs / 2 + 1.5);
  }
  return b;
}

/** The orientation gizmo: the three axes as the camera sees them, from (x, y) CSS px, each `len` px at most. Axes
 *  pointing away are fainter and drawn first. */
export function drawGizmo(ctx: CanvasRenderingContext2D, cam: CameraState, labels: string[], theme: PlotTheme, x: number, y: number, len: number) {
  ctx.save();
  ctx.font = `${theme.fsSm}px ${theme.font}`;
  const widths = [0, 1, 2].map((i) => (labels[i] ? ctx.measureText(labels[i]).width : 0));
  const axes = gizmoLayout(cam, widths, x, y, len).sort((a, b) => b.depth - a.depth);
  ctx.lineCap = 'round';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (const a of axes) {
    const { ex, ey } = a;
    ctx.globalAlpha = a.depth > 0.2 ? 0.45 : 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(ex, ey);
    ctx.strokeStyle = theme.halo;
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = AXIS_COLORS[a.i];
    ctx.lineWidth = 2;
    ctx.stroke();
    if (labels[a.i]) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.halo;
      ctx.strokeText(labels[a.i], a.lx, a.ly);
      ctx.fillStyle = theme.muted;
      ctx.fillText(labels[a.i], a.lx, a.ly);
    }
  }
  ctx.restore();
}
