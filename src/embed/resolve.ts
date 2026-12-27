// The parameters against the data (SPEC.md §2.3, §2.4, §2.6 check 6): what is drawn, the fresh plot's value for
// anything the data lacks (named in the note), and the states that come from the content (no embedding, gene copy).
// Pure: tested by scripts/test-embed.mjs.
import type { Summary } from '../../packages/anndata-zarr/src/index';
import { DRAWN, GENE_PLOTS, type Params, type Plot, type Shown } from './params';

/** Step 1 draws six plot types; a view asking for one of the others gets this stand-in (and the field values it has). */
export const STAND_IN: Partial<Record<Plot, Plot>> = { box: 'violin', trend: 'embedding', dots: 'violin' };

export interface Resolved {
  shown: Shown;
  /** names the data lacks (the note `Not in this dataset: …`) */
  missing: string[];
  /** the note for a labels-only copy asked for a gene */
  noGenes: boolean;
  /** the view asks for a gene the store can't read (by cell, over the gene cap) */
  geneCopy: boolean;
  /** no embedding and the plot needs one: the no-embedding state */
  noEmbedding: boolean;
}

/** Which genes a view names, so the caller can look them up (the ID, then a unique symbol) before resolving. */
export function genesAsked(p: Params): string[] {
  const out = new Set<string>();
  if (p.gene) out.add(p.gene);
  if (p.genes) for (const g of p.genes.split(',')) if (g) out.add(g);
  return [...out];
}

const PREFER_X = ['total_counts', 'n_counts', 'nCount_RNA'];
const PREFER_Y = ['n_genes_by_counts', 'n_genes', 'nFeature_RNA'];
const PREFER_GROUP = ['cell_type', 'celltype', 'leiden', 'louvain', 'cluster', 'clusters'];

export const numbers = (s: Summary) => s.obs.filter((c) => c.kind === 'number').map((c) => c.name);
export const categories = (s: Summary) => s.obs.filter((c) => c.kind !== 'number').map((c) => c.name);
const pick = (list: string[], prefer: string[], not?: string | null) => prefer.find((n) => list.includes(n) && n !== not) ?? list.find((n) => n !== not) ?? list[0] ?? null;

/** An embedding key as given (`X_` may be left out, any case of it). */
export function findBasis(s: Summary, v: string | undefined): string | null {
  if (!v) return null;
  const keys = s.embeddings.map((e) => e.key);
  return keys.find((k) => k === v) ?? keys.find((k) => k === `X_${v}`) ?? keys.find((k) => k.toLowerCase() === v.toLowerCase() || k.toLowerCase() === `x_${v.toLowerCase()}`) ?? null;
}

export function defaultBasis(s: Summary): string | null {
  return findBasis(s, 'X_umap') ?? s.embeddings[0]?.key ?? null;
}

/**
 * `p` against `s`. `genes`: each asked gene's index (null: not in the data). Plot types past step 1 are drawn by
 * their stand-in. Gene names stay as asked (the field shows what was asked for).
 */
export function resolve(s: Summary, p: Params, genes: ReadonlyMap<string, number | null>): Resolved {
  const missing: string[] = [];
  const nums = numbers(s);
  const cats = categories(s);
  const cols = s.obs.map((c) => c.name);
  const labelsOnly = s.genes === 'none';
  let noGenes = false;
  let geneCopy = false;

  let plot: Plot = (p.plot as Plot) ?? 'embedding';
  // genes: known, and readable
  const known = (g: string) => {
    const ok = genes.get(g);
    if (ok === null || ok === undefined) {
      if (!labelsOnly) missing.push(g);
      return false;
    }
    return true;
  };
  let gene: string | null = p.gene && !labelsOnly ? (known(p.gene) ? p.gene : null) : null;
  let geneList = p.genes && !labelsOnly ? p.genes.split(',').filter(known) : [];
  if (labelsOnly && (p.gene || p.genes || GENE_PLOTS.includes(plot))) {
    noGenes = true;
    if (GENE_PLOTS.includes(plot)) plot = 'embedding';
  }
  if (!labelsOnly && s.genes === 'over-cap' && (gene || geneList.length || GENE_PLOTS.includes(plot))) geneCopy = true;
  if (plot === 'dots' && !gene) gene = geneList[0] ?? null;
  if (plot === 'trend' && !gene) gene = geneList[0] ?? null;
  const asked = plot;
  if (!DRAWN.includes(plot)) plot = STAND_IN[plot] ?? 'embedding';

  // a column of the right kind, else the fresh plot's value (named when it was asked for)
  const col = (v: string | undefined, list: string[], fresh: string | null): string | null => {
    if (v === undefined) return fresh;
    if (list.includes(v)) return v;
    missing.push(v);
    return fresh;
  };

  const basisAsked = p.basis;
  let basis: string | null = null;
  let dims: [number, number] = [1, 2];
  let noEmbedding = false;
  if (plot === 'embedding') {
    basis = findBasis(s, basisAsked);
    if (basisAsked && !basis) missing.push(basisAsked);
    basis ??= defaultBasis(s);
    if (!basis) noEmbedding = true;
    const nd = s.embeddings.find((e) => e.key === basis)?.dims ?? 2;
    if (p.dims) {
      const [a, b] = p.dims.split(',').map(Number);
      if (a <= nd && b <= nd) dims = [a, b];
    }
  }

  let x: string | null = null;
  let y: string | null = null;
  let group: string | null = null;
  let split: string | null = null;
  let color: string | null = null;
  const gx = pick(nums, PREFER_X);
  if (plot === 'scatter') {
    x = col(p.x, nums, gx);
    y = col(p.y, nums, pick(nums, PREFER_Y, x));
  } else if (plot === 'hist' || plot === 'density') {
    x = col(p.x, nums, gx);
    if (p.gene) gene = null;
  } else if (plot === 'violin' || plot === 'strip') {
    if (!gene) x = col(p.x, nums, gx);
  }
  if (asked === 'trend' && p.x !== undefined && !nums.includes(p.x)) missing.push(p.x);
  if (plot === 'violin' || plot === 'strip') group = col(p.group, cats, pick(cats, PREFER_GROUP));
  else if (plot === 'density' && p.group) group = col(p.group, cats, null);
  if (p.split && gene && (plot === 'violin' || plot === 'strip')) split = col(p.split, cats, null);
  if (split && split === group) split = null;
  if ((plot === 'embedding' || plot === 'scatter') && !gene && p.color) color = col(p.color, cols, null);
  if (plot === 'hist' || plot === 'density' || ((plot === 'violin' || plot === 'strip') && !gene)) gene = null;

  let layer: string | null = null;
  if (gene && p.layer && p.layer !== 'X') {
    if (s.layers.includes(p.layer)) layer = p.layer;
    else missing.push(p.layer);
  }
  if (geneCopy) {
    gene = null;
    geneList = [];
  }
  const fit: 'loess' | 'none' = p.fit === 'none' ? 'none' : 'loess';
  return {
    shown: { plot, basis, dims, color, gene, genes: plot === 'violin' && asked === 'dots' ? geneList : [], x, y, group, split, fit, layer },
    missing: [...new Set(missing)],
    noGenes,
    geneCopy,
    noEmbedding,
  };
}

/** The plot types a dataset offers (the menu, and `ready`'s `plots`): embedding only with an embedding, the 1D plots
 *  with a number column (or genes), scatter with two numbers. */
export function plotsOf(s: Summary): Plot[] {
  const nums = numbers(s).length;
  const genes = s.genes === 'gene-major' || s.genes === 'cell-ordered';
  const out: Plot[] = [];
  if (s.embeddings.length) out.push('embedding');
  if (nums >= 2) out.push('scatter');
  if (nums) out.push('hist', 'density');
  if (nums || genes) out.push('violin', 'strip');
  return out;
}
