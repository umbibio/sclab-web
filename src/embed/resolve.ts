// The parameters against the data (SPEC.md §2.3, §2.4, §2.6 check 6): what is drawn, the fresh plot's value for
// anything the data lacks (named in the note), and the states that come from the content (no embedding, gene copy).
// Pure: tested by scripts/test-embed.mjs.
import type { Summary } from '../../packages/anndata-zarr/src/index';
import { GENE_PLOTS, defaultDims, type Params, type Plot, type Shown } from './params';
import { DOTS_FRESH } from './config';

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
/** a Trend's X: a pseudotime first (the mock's default), else the first number column as Scatter's X */
const PREFER_T = ['pseudotime', 'dpt_pseudotime', 'latent_time', 'velocity_pseudotime', 'palantir_pseudotime', 'monocle_pseudotime'];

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

/** Whether a view of `p` needs the fresh plot's genes (a gene plot that names no gene the data has, `genes` the asked
 *  ones looked up): the caller reads the gene names for `fresh` only then. */
export const needsFresh = (s: Summary, p: Params, genes: ReadonlyMap<string, number | null>) =>
  (s.genes === 'gene-major' || s.genes === 'cell-ordered') &&
  GENE_PLOTS.includes((p.plot ?? 'embedding') as Plot) &&
  ![p.gene, ...(p.genes?.split(',') ?? [])].some((g) => !!g && genes.get(g) != null);

/**
 * `p` against `s`. `genes`: each asked gene's index (null: not in the data). `fresh`: a fresh gene plot's genes, the
 * first of the store's (in `genes` too), for a Violins by group, Trend or Dot plot that names none the data has (the unknown ones
 * named in the note). Gene names stay as asked (the field shows what was asked for).
 */
export function resolve(s: Summary, p: Params, genes: ReadonlyMap<string, number | null>, fresh: readonly string[] = []): Resolved {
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
  // a gene plot: its genes as asked, else the other gene field's, else the fresh plot's
  if (GENE_PLOTS.includes(plot) && !geneCopy) {
    if (plot === 'dots') {
      if (!geneList.length && gene) geneList = [gene];
      if (!geneList.length) geneList = fresh.slice(0, DOTS_FRESH).filter((g) => genes.get(g) != null);
      gene = null;
    } else {
      gene ??= geneList[0] ?? (fresh[0] != null && genes.get(fresh[0]) != null ? fresh[0] : null);
      geneList = [];
    }
    // a Genes tab's link along a category column (or any Trend asked by one): a Violins by group by it
    if (plot === 'trend' && p.x !== undefined && !nums.includes(p.x) && cats.includes(p.x)) plot = 'violins';
  }

  // a column of the right kind, else the fresh plot's value (named when it was asked for)
  const col = (v: string | undefined, list: string[], fresh: string | null): string | null => {
    if (v === undefined) return fresh;
    if (list.includes(v)) return v;
    missing.push(v);
    return fresh;
  };

  const basisAsked = p.basis;
  let basis: string | null = null;
  let dims: [number, number] | [number, number, number] = [1, 2];
  let comps = 0;
  let noEmbedding = false;
  if (plot === 'embedding') {
    basis = findBasis(s, basisAsked);
    if (basisAsked && !basis) missing.push(basisAsked);
    basis ??= defaultBasis(s);
    if (!basis) noEmbedding = true;
    comps = s.embeddings.find((e) => e.key === basis)?.dims ?? 0;
    // two or three of the basis's components (3D: three, of a basis with 3 or more); else the basis's default
    dims = defaultDims(comps);
    if (p.dims) {
      const d = p.dims.split(',').map(Number);
      if (d.every((x) => x >= 1 && x <= comps)) dims = d as typeof dims;
    }
  }

  let x: string | null = null;
  let y: string | null = null;
  let group: string | null = null;
  let split: string | null = null;
  let color: string | null = null;
  const gx = pick(nums, PREFER_X);
  // a gene plot it can't draw (no gene, no column of the kind it needs): the fresh plot
  if (GENE_PLOTS.includes(plot) && !geneCopy) {
    const noGene = plot === 'dots' ? !geneList.length : !gene;
    const noCol = plot === 'trend' ? !nums.length : !cats.length;
    if (noGene || noCol) {
      plot = 'embedding';
      gene = null;
      geneList = [];
      basis = defaultBasis(s);
      if (!basis) noEmbedding = true;
      comps = s.embeddings.find((e) => e.key === basis)?.dims ?? 0;
      dims = defaultDims(comps);
    }
  }
  if (plot === 'scatter') {
    x = col(p.x, nums, gx);
    y = col(p.y, nums, pick(nums, PREFER_Y, x));
  } else if (plot === 'hist' || plot === 'density') {
    x = col(p.x, nums, gx);
    if (p.gene) gene = null;
  } else if (plot === 'violin' || plot === 'strip') {
    if (!gene) x = col(p.x, nums, gx);
  } else if (plot === 'trend') x = col(p.x, nums, pick(nums, PREFER_T));
  const byCat = plot === 'violin' || plot === 'strip' || plot === 'violins' || plot === 'dots';
  // a Violins by group from a Trend asked along a category column: that column is the group
  const groupAsked = plot === 'violins' && p.plot === 'trend' && p.group === undefined ? p.x : p.group;
  if (byCat) group = col(groupAsked, cats, pick(cats, PREFER_GROUP));
  else if (plot === 'density' && p.group) group = col(p.group, cats, null);
  if (p.split && gene && (plot === 'violin' || plot === 'strip' || plot === 'violins')) split = col(p.split, cats, null);
  if (split && split === group) split = null;
  if ((plot === 'embedding' || plot === 'scatter') && !gene && p.color) color = col(p.color, cols, null);
  if (plot === 'hist' || plot === 'density' || ((plot === 'violin' || plot === 'strip') && !gene)) gene = null;

  let layer: string | null = null;
  if ((gene || (plot === 'dots' && geneList.length)) && p.layer && p.layer !== 'X') {
    if (s.layers.includes(p.layer)) layer = p.layer;
    else missing.push(p.layer);
  }
  if (geneCopy) {
    gene = null;
    geneList = [];
  }
  const fit: 'loess' | 'none' = p.fit === 'none' ? 'none' : 'loess';
  return {
    shown: { plot, basis, dims, comps, color, gene, genes: plot === 'dots' ? geneList : [], x, y, group, split, fit, layer },
    missing: [...new Set(missing)],
    noGenes,
    geneCopy,
    noEmbedding,
  };
}

/** The plot types a dataset offers (the menu, and `ready`'s `plots`), in the menu's order: embedding only with an
 *  embedding, the 1D plots with a number column (or genes), scatter with two numbers; Violins by group and Dot plot with genes and
 *  a category column, Trend with genes and a number column. */
export function plotsOf(s: Summary): Plot[] {
  const nums = numbers(s).length;
  const cats = categories(s).length;
  const genes = s.genes === 'gene-major' || s.genes === 'cell-ordered';
  const out: Plot[] = [];
  if (s.embeddings.length) out.push('embedding');
  if (nums >= 2) out.push('scatter');
  if (nums) out.push('hist', 'density');
  if (nums || genes) out.push('violin');
  if (genes && cats) out.push('violins');
  if (nums || genes) out.push('strip');
  if (genes && nums) out.push('trend');
  if (genes && cats) out.push('dots');
  return out;
}

/** The gene plots listed but off (SPEC §2.3): a store by cell over the gene cap, with the columns they need. */
export function plotsOff(s: Summary): Plot[] {
  if (s.genes !== 'over-cap') return [];
  const out: Plot[] = [];
  if (categories(s).length) out.push('violins');
  if (numbers(s).length) out.push('trend');
  if (categories(s).length) out.push('dots');
  return out;
}
