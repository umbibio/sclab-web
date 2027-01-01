// The viewer tier's Layers pick as the app's defaults read it (viewer/layers.svelte.ts sets it): the layer gene plots
// read when a plot has none of its own. Null (the full app, or no pick): the app's own default. No imports, so the
// plot state can ask without loading the viewer's.
export const layerPick: {
  current: (() => string | null) | null;
  used: ((layer: string) => void) | null;
  /** a plot's Layer choices (null: the app's own) */
  options: (() => { v: string; label: string }[] | null) | null;
  /** the pick when a link or a pin must say it (it isn't the dataset's own default), else null */
  link: (() => string | null) | null;
} = { current: null, used: null, options: null, link: null };

/** `layer`, else the viewer's pick, else null (the backend's default). */
export const pickedLayer = (layer: string | null | undefined): string | null => layer ?? layerPick.current?.() ?? null;

/** The layer a link or a pin writes for a plot's own `layer`. */
export const linkLayer = (layer: string | null | undefined): string | null => layer ?? layerPick.link?.() ?? null;

/** Plot controls as a link or a pin keeps them: each gene read with no layer of its own names the viewer's pick, when
 *  that isn't the dataset's own default (the view opens the same elsewhere). */
export function linkedControls<T extends { gene?: { layer: string | null } | null; dist?: { v: string; layer: string | null; color?: string; color_layer?: string | null } | null }>(c: T): T {
  if (!layerPick.link?.()) return c;
  const out = { ...c };
  if (out.gene) out.gene = { ...out.gene, layer: linkLayer(out.gene.layer) };
  const d = out.dist;
  if (d && (d.v.startsWith('gene:') || d.color?.startsWith('gene:')))
    out.dist = { ...d, ...(d.v.startsWith('gene:') ? { layer: linkLayer(d.layer) } : {}), ...(d.color?.startsWith('gene:') ? { color_layer: linkLayer(d.color_layer) } : {}) };
  return out;
}
