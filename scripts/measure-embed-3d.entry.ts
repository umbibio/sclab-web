// Page entry for scripts/measure-embed-3d.mjs: the embed's 3D path in a browser (the app's Scatter3D renderer, gl3d.ts),
// on arrays the reader read from a synthetic store (served as raw files by the script). window.measure() answers the
// timings: the color encoding and style, the points set (normalized), the first frame, the turning frames, a recolor
// by a gene, the hover pick. Every frame is timed to its end (a 1-pixel readPixels waits for the GPU).
import { Scatter3D, styleOf } from '../src/lib/plot/gl3d';
import { encode } from '../src/lib/plot/encode';
import { readTheme } from '../src/lib/plot/colormaps';
import { autoMarkerSize } from '../src/lib/plot/render';
import { toPlotColor, numberColor } from '../src/embed/color';
import { toCamera, CAM_DEFAULT } from '../src/embed/cam';

const get = async (f: string) => (await fetch(f)).arrayBuffer();
const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
const r1 = (v: number) => Math.round(v * 10) / 10;

async function size(w: number, h: number, dpr: number, data: { x: Float32Array; y: Float32Array; z: Float32Array; codes: Int32Array; cats: string[]; gene: Float32Array }) {
  document.body.replaceChildren();
  const cv = document.createElement('canvas');
  const ov = document.createElement('canvas');
  for (const c of [cv, ov]) Object.assign(c.style, { position: 'absolute', left: '0', top: '0', width: `${w}px`, height: `${h}px` });
  document.body.append(cv, ov);
  const out: Record<string, number | string> = { frame: `${w} × ${h} @${dpr}x` };
  // every frame timed from the start of its callback to the GPU's end
  const times: number[] = [];
  const raf = window.requestAnimationFrame.bind(window);
  let gl: WebGL2RenderingContext | null = null;
  const px = new Uint8Array(4);
  window.requestAnimationFrame = (f) =>
    raf((ts) => {
      const t0 = performance.now();
      f(ts);
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - t0);
    });
  const settle = () => new Promise<void>((res) => setTimeout(res, 300));
  try {
    const n = data.x.length;
    const theme = readTheme(cv);
    let t = performance.now();
    const color = toPlotColor({ kind: 'category', codes: data.codes, categories: data.cats }, 'cell_type');
    const enc = encode(n, color, { highlight: [], colorscale: 'viridis', emphasize: true, gene: false, highOnTop: true });
    out.encodeMs = r1(performance.now() - t);
    t = performance.now();
    const st = styleOf(enc, theme);
    out.styleMs = r1(performance.now() - t);
    const r = new Scatter3D({ canvas: cv, overlay: ov, home: (fit) => toCamera(CAM_DEFAULT, fit.dist, fit.target), keepZoom: true });
    gl = cv.getContext('webgl2');
    out.renderer = (() => {
      const e = gl?.getExtension('WEBGL_debug_renderer_info');
      return e ? String(gl!.getParameter(e.UNMASKED_RENDERER_WEBGL)) : String(gl?.getParameter(gl.RENDERER));
    })();
    r.resize(w, h, dpr);
    r.setStyle({ size: autoMarkerSize(n, w, h), theme, labels: ['1', '2', '3'], cue: 0.4 });
    t = performance.now();
    r.setPoints(data.x, data.y, data.z);
    out.setPointsMs = r1(performance.now() - t);
    t = performance.now();
    r.setColors(st.rgba, st.size, st.behind);
    out.setColorsMs = r1(performance.now() - t);
    times.length = 0;
    await settle();
    // the first frame: both buffers uploaded, then drawn
    out.firstFrameMs = r1(times[0] ?? NaN);
    // turning: 90 frames, each a new camera (as a drag gives)
    times.length = 0;
    const fit = r.fitDistance();
    for (let i = 0; i < 90; i++) {
      r.setCamera(toCamera({ az: 30 + i * 2, el: 20 + Math.sin(i / 10) * 10, zoom: 1 }, fit));
      await new Promise((res) => raf(() => res(null)));
    }
    await settle();
    const turn = times.slice(0, 90);
    out.turnMedianMs = r1(med(turn));
    out.turnP95Ms = r1(p95(turn));
    out.turnFps = r1(1000 / Math.max(16.7, med(turn)));
    // a gene: the app's Oryel, dots larger by rank, zeros grey (only the style buffer is uploaded again)
    t = performance.now();
    const genc = encode(n, numberColor(data.gene, 'gene1', true), { highlight: [], colorscale: 'Oryel', emphasize: true, gene: true, highOnTop: true });
    const gst = styleOf(genc, theme);
    r.setColors(gst.rgba, gst.size, gst.behind);
    out.geneRecolorMs = r1(performance.now() - t);
    times.length = 0;
    await settle();
    out.geneFrameMs = r1(times[0] ?? NaN);
    // hover: the CPU pick over every point
    const picks: number[] = [];
    for (let i = 0; i < 20; i++) {
      t = performance.now();
      r.pick((w * (i + 1)) / 22, h / 2);
      picks.push(performance.now() - t);
    }
    out.pickMs = r1(med(picks));
    r.destroy();
  } finally {
    window.requestAnimationFrame = raf;
  }
  return out;
}

async function measure() {
  const [x, y, z, codes, gene, cats] = await Promise.all([get('x.f32'), get('y.f32'), get('z.f32'), get('codes.i32'), get('gene.f32'), fetch('cats.json').then((r) => r.json())]);
  const data = { x: new Float32Array(x), y: new Float32Array(y), z: new Float32Array(z), codes: new Int32Array(codes), cats: cats as string[], gene: new Float32Array(gene) };
  // the first k cells (the store's order is random): how the cost grows with the cells
  const first = (k: number) => ({ ...data, x: data.x.subarray(0, k), y: data.y.subarray(0, k), z: data.z.subarray(0, k), codes: data.codes.subarray(0, k), gene: data.gene.subarray(0, k) });
  const n = data.x.length;
  const rows = [];
  for (const k of [100_000, 250_000, 500_000, n].filter((k) => k <= n)) rows.push({ cells: k, ...(await size(720, 480, 1, first(k))) });
  rows.push({ cells: n, ...(await size(1200, 800, 2, data)) });
  return { n, rows };
}

(window as unknown as { measure: typeof measure }).measure = measure;
