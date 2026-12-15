// Where axis tick labels sit, so the hover readout can hide the ones its value pills cover (designer 2026-12-15 #5).
// The canvases draw the labels; they record each label's box here, and HoverReadout covers the boxes a pill overlaps
// with the plot background while the pill shows. Pure: no DOM.

/** A label's box (CSS px, the plot's own coordinates). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The box of a label `w` px wide drawn at (x, y) with a canvas' textAlign and textBaseline, at font size `fs`. */
export function textBox(w: number, x: number, y: number, align: CanvasTextAlign, baseline: CanvasTextBaseline, fs: number): Box {
  const x0 = align === 'center' ? x - w / 2 : align === 'right' || align === 'end' ? x - w : x;
  const y0 = baseline === 'middle' ? y - fs / 2 : baseline === 'top' || baseline === 'hanging' ? y : y - fs;
  return { x: x0, y: y0, w, h: fs };
}

/** The labels a pill covers along its axis: an x pill spans [a, b] across, a y pill [a, b] down. */
export function covered(boxes: readonly Box[], axis: 'x' | 'y', a: number, b: number): Box[] {
  return axis === 'x' ? boxes.filter((r) => r.x < b && r.x + r.w > a) : boxes.filter((r) => r.y < b && r.y + r.h > a);
}

/** The labels of both axes, as the canvases record them. */
export interface AxisLabels {
  x: Box[];
  y: Box[];
}

export const NO_LABELS: AxisLabels = { x: [], y: [] };
