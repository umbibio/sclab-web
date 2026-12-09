// A canvas-like drawing context that writes SVG: the subset of CanvasRenderingContext2D the Genes figure uses (paths, rects,
// circles, text, save/restore, translate/rotate/scale, one rectangular or path clip, globalAlpha), so genesDraw.ts draws
// the same figure to a canvas (PNG) and to a vector file (SVG). Paths and rects are written in figure coordinates (the
// transform baked in: translate, uniform scale); text under a rotation keeps a matrix. Not general: arcs are circles (a
// partial arc becomes a polyline) and a rotation is only meant for text.

interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

interface State {
  m: Matrix;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  globalAlpha: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  clips: number;
}

const num = (v: number) => String(Math.round(v * 100) / 100);
export const xmlEsc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "600 12px Inter, sans-serif" -> weight, px, family. */
function parseFont(font: string): { weight: string; px: number; family: string } {
  const m = /^(?:(\d{3}|bold|normal)\s+)?([\d.]+)px\s+(.*)$/.exec(font.trim());
  if (!m) return { weight: '400', px: 12, family: font };
  return { weight: m[1] === 'bold' ? '700' : m[1] && m[1] !== 'normal' ? m[1] : '400', px: parseFloat(m[2]), family: m[3] };
}

/** Text width without a browser: the estimate the tests and a canvas-less run use. */
export const estimateWidth = (font: string, text: string) => {
  const { weight, px } = parseFont(font);
  return text.length * px * (+weight >= 600 ? 0.6 : 0.56);
};

export class SvgCanvas {
  fillStyle = '#000000';
  strokeStyle = '#000000';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  globalAlpha = 1;
  font = '10px sans-serif';
  textAlign = 'start';
  textBaseline = 'alphabetic';

  private m: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  private stack: State[] = [];
  private clips = 0;
  private nClip = 0;
  private body: string[] = [];
  private defs: string[] = [];
  private d = '';
  private segs = 0;
  private circle: { cx: number; cy: number; r: number } | null = null;
  private cx = 0;
  private cy = 0;
  private run: { attrs: string; items: string[] } | null = null;

  /** `measure`: the text width in px for a CSS font (a canvas' measureText in the browser, so the labels cut to the same
   *  length as in the PNG); an estimate by default. */
  constructor(private measure: (font: string, text: string) => number = estimateWidth) {}

  // ---------------------------------------------------------------- state
  save() {
    this.stack.push({ m: { ...this.m }, fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, lineCap: this.lineCap, lineJoin: this.lineJoin, globalAlpha: this.globalAlpha, font: this.font, textAlign: this.textAlign, textBaseline: this.textBaseline, clips: this.clips });
  }
  restore() {
    const s = this.stack.pop();
    if (!s) return;
    this.m = s.m;
    this.fillStyle = s.fillStyle;
    this.strokeStyle = s.strokeStyle;
    this.lineWidth = s.lineWidth;
    this.lineCap = s.lineCap;
    this.lineJoin = s.lineJoin;
    this.globalAlpha = s.globalAlpha;
    this.font = s.font;
    this.textAlign = s.textAlign;
    this.textBaseline = s.textBaseline;
    while (this.clips > s.clips) {
      this.flush();
      this.body.push('</g>');
      this.clips--;
    }
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.m = { a, b, c, d, e, f };
  }
  translate(x: number, y: number) {
    const m = this.m;
    this.m = { ...m, e: m.a * x + m.c * y + m.e, f: m.b * x + m.d * y + m.f };
  }
  scale(x: number, y: number) {
    const m = this.m;
    this.m = { a: m.a * x, b: m.b * x, c: m.c * y, d: m.d * y, e: m.e, f: m.f };
  }
  rotate(t: number) {
    const m = this.m;
    const cs = Math.cos(t);
    const sn = Math.sin(t);
    this.m = { a: m.a * cs + m.c * sn, b: m.b * cs + m.d * sn, c: -m.a * sn + m.c * cs, d: -m.b * sn + m.d * cs, e: m.e, f: m.f };
  }
  private pt(x: number, y: number): [number, number] {
    const m = this.m;
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  }
  private get k() {
    return Math.sqrt(Math.abs(this.m.a * this.m.d - this.m.b * this.m.c)) || 1;
  }

  // ---------------------------------------------------------------- paths
  beginPath() {
    this.d = '';
    this.segs = 0;
    this.circle = null;
  }
  moveTo(x: number, y: number) {
    const [px, py] = this.pt(x, y);
    this.d += `M${num(px)} ${num(py)}`;
    this.segs++;
    this.cx = x;
    this.cy = y;
  }
  lineTo(x: number, y: number) {
    if (!this.segs) return this.moveTo(x, y);
    const [px, py] = this.pt(x, y);
    this.d += `L${num(px)} ${num(py)}`;
    this.segs++;
    this.cx = x;
    this.cy = y;
  }
  closePath() {
    if (this.segs) this.d += 'Z';
  }
  rect(x: number, y: number, w: number, h: number) {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }
  roundRect(x: number, y: number, w: number, h: number, r: number) {
    const rr = Math.min(r, w / 2, h / 2);
    const R = num(rr * this.k);
    const p = (px: number, py: number) => {
      const [qx, qy] = this.pt(px, py);
      return `${num(qx)} ${num(qy)}`;
    };
    this.d += `M${p(x + rr, y)}L${p(x + w - rr, y)}A${R} ${R} 0 0 1 ${p(x + w, y + rr)}L${p(x + w, y + h - rr)}A${R} ${R} 0 0 1 ${p(x + w - rr, y + h)}L${p(x + rr, y + h)}A${R} ${R} 0 0 1 ${p(x, y + h - rr)}L${p(x, y + rr)}A${R} ${R} 0 0 1 ${p(x + rr, y)}Z`;
    this.segs += 8;
  }
  arc(x: number, y: number, r: number, a0: number, a1: number) {
    if (Math.abs(a1 - a0) >= 6.28) {
      // a full circle: two half arcs (a lone circle is written as <circle>)
      const [x0, y0] = this.pt(x - r, y);
      const [x1, y1] = this.pt(x + r, y);
      const R = num(r * this.k);
      this.d += `M${num(x0)} ${num(y0)}A${R} ${R} 0 1 0 ${num(x1)} ${num(y1)}A${R} ${R} 0 1 0 ${num(x0)} ${num(y0)}Z`;
      if (!this.segs) {
        const [cx, cy] = this.pt(x, y);
        this.circle = { cx, cy, r: r * this.k };
      } else this.circle = null;
      this.segs += 3;
      return;
    }
    this.circle = null;
    const n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.4));
    for (let i = 0; i <= n; i++) {
      const t = a0 + ((a1 - a0) * i) / n;
      this.lineTo(x + r * Math.cos(t), y + r * Math.sin(t));
    }
  }
  /** a rectangular or any path as the clip of everything drawn until the matching restore() */
  clip() {
    const id = `c${++this.nClip}`;
    this.flush();
    this.defs.push(`<clipPath id="${id}"><path d="${this.d}"/></clipPath>`);
    this.body.push(`<g clip-path="url(#${id})">`);
    this.clips++;
  }

  // ---------------------------------------------------------------- painting
  private opacity(name: string) {
    return this.globalAlpha < 1 ? ` ${name}="${+this.globalAlpha.toFixed(2)}"` : '';
  }
  private flush() {
    const r = this.run;
    if (!r) return;
    this.run = null;
    if (r.items.length === 1) this.body.push(`<circle${r.items[0]}${r.attrs}/>`);
    else this.body.push(`<g${r.attrs}>${r.items.map((i) => `<circle${i}/>`).join('')}</g>`);
  }
  private emit(s: string) {
    this.flush();
    this.body.push(s);
  }
  fill() {
    if (!this.segs) return;
    const attrs = ` fill="${xmlEsc(String(this.fillStyle))}"${this.opacity('fill-opacity')}`;
    if (this.circle) {
      // consecutive circles of one style (the strip's points) share a group
      const c = this.circle;
      const item = ` cx="${num(c.cx)}" cy="${num(c.cy)}" r="${num(c.r)}"`;
      if (this.run && this.run.attrs === attrs) this.run.items.push(item);
      else {
        this.flush();
        this.run = { attrs, items: [item] };
      }
      return;
    }
    this.emit(`<path d="${this.d}"${attrs}/>`);
  }
  stroke() {
    if (!this.segs) return;
    const cap = this.lineCap !== 'butt' ? ` stroke-linecap="${this.lineCap}"` : '';
    const join = this.lineJoin !== 'miter' ? ` stroke-linejoin="${this.lineJoin}"` : '';
    this.emit(`<path d="${this.d}" fill="none" stroke="${xmlEsc(String(this.strokeStyle))}" stroke-width="${num(this.lineWidth * this.k)}"${this.opacity('stroke-opacity')}${cap}${join}/>`);
  }
  fillRect(x: number, y: number, w: number, h: number) {
    const [px, py] = this.pt(x, y);
    const [qx, qy] = this.pt(x + w, y + h);
    this.emit(`<rect x="${num(Math.min(px, qx))}" y="${num(Math.min(py, qy))}" width="${num(Math.abs(qx - px))}" height="${num(Math.abs(qy - py))}" fill="${xmlEsc(String(this.fillStyle))}"${this.opacity('fill-opacity')}/>`);
  }
  strokeRect(x: number, y: number, w: number, h: number) {
    this.beginPath();
    this.rect(x, y, w, h);
    this.stroke();
  }

  // ---------------------------------------------------------------- text
  measureText(text: string) {
    return { width: this.measure(this.font, text) };
  }
  fillText(text: string, x: number, y: number) {
    const f = parseFont(this.font);
    const dy = this.textBaseline === 'top' || this.textBaseline === 'hanging' ? 0.8 : this.textBaseline === 'middle' ? 0.32 : this.textBaseline === 'bottom' ? -0.2 : 0;
    const anchor = this.textAlign === 'center' ? ' text-anchor="middle"' : this.textAlign === 'right' || this.textAlign === 'end' ? ' text-anchor="end"' : '';
    const m = this.m;
    const plain = Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.a - m.d) < 1e-9;
    const style = ` font-family="${xmlEsc(f.family)}" font-size="${num(f.px * (plain ? m.a : 1))}"${f.weight === '400' ? '' : ` font-weight="${f.weight}"`}${anchor} fill="${xmlEsc(String(this.fillStyle))}"${this.opacity('fill-opacity')}`;
    const ty = y + dy * f.px;
    const pos = plain ? `x="${num(m.a * x + m.e)}" y="${num(m.a * ty + m.f)}"` : `transform="matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map((v) => +v.toFixed(4)).join(' ')})" x="${num(x)}" y="${num(ty)}"`;
    this.emit(`<text ${pos}${style}>${xmlEsc(text)}</text>`);
  }

  /** The finished document (`w` x `h` CSS px). */
  svg(w: number, h: number): string {
    this.flush();
    while (this.clips > 0) {
      this.body.push('</g>');
      this.clips--;
    }
    const defs = this.defs.length ? `<defs>${this.defs.join('')}</defs>\n` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}" height="${num(h)}" viewBox="0 0 ${num(w)} ${num(h)}">\n${defs}${this.body.join('\n')}\n</svg>\n`;
  }
}
