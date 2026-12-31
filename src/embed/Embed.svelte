<script lang="ts">
  // The embed (SPEC.md §2): control row, band, plot, attribution row; the load checks and states (§2.6); Enlarge,
  // Fullscreen and Explore (§2.5); phones (§2.7); parameters (§2.8) and messages (§2.9); keyboard (§2.10).
  // Every dataset string (columns, categories, genes, hosts, the title) is rendered as text.
  import { onMount, tick } from 'svelte';
  import type { Column, Dataset, Summary } from '../../packages/anndata-zarr/src/index';
  import { DEFAULT_LIMITS } from '../../packages/anndata-zarr/src/index';
  import { EMBED_TEXT as T } from './text';
  import { EMBED_ICONS as I, type EmbedIcon } from './icons';
  import { BLOCKED_HOSTS, VIEWER_URL, SITE_URL, httpsOrEmpty, STILL_LOADING_MS, LAZY_MARGIN_PX, HELLO_WAIT_MS, PHONE_SHORT_SIDE, LEGEND_MIN_H, PICKER_GENES, GENES_MAX, DOTS_FRESH, LEGEND_COL_PX, LEGEND_COL_WIDE_PX } from './config';
  import { readParams, serialize, shownParams, linkFragment, shortSays, changeOf, hasDimsSwitch, dimsParam, drawnDims, DRAWN, type Params, type Plot, type Shown, type Key } from './params';
  import { titleDiffers } from '../lib/urlArgs';
  import { besideSrc } from '../lib/state/viewLink';
  import { resolve, genesAsked, plotsOf, plotsOff, needsFresh, numbers, categories, findBasis, defaultBasis, type Resolved } from './resolve';
  import { checkSrc, openDataset, readFailure, failureOf, exploreSource, Arrays, TooMany, type Failure, type ReadFailure } from './session';
  import { readGroups } from './bounds';
  import { parseHostMessage, fromParent, post } from './messages';
  import { toPlotColor, numberColor } from './color';
  import { scatterModel, scatter3Model, distData, dotsData, type ScatterModel, type Scatter3Model, type DistData, type GenesData, type DotsData } from './draw';
  import { parseCam, fmtCam, introPlays, CAM_DEFAULT, type Cam } from './cam';
  import { webgl2Available } from '../lib/plot/gl3d';
  import type { Encoded } from '../lib/plot/encode';
  import { byGroup, trend, groupSummary, type Cats } from './genes';
  import { logByDefault, PTS_MAX } from '../lib/state/genes';
  import type { PlotColor } from '../lib/backend';
  import { PALETTE_SIZE } from '../lib/plot/colormaps';
  import { baseName } from '../lib/download';
  import Picker, { type Row } from './Picker.svelte';
  import Plot2 from './Plot.svelte';
  import Plot3D from './Plot3D.svelte';
  import Legend, { type LegendData } from './Legend.svelte';

  let { fetchImpl = undefined }: { fetchImpl?: (input: string, init: RequestInit) => Promise<Response> } = $props();

  // ---- environment ----
  const framed = typeof window !== 'undefined' && window.parent !== window;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const phone = coarse && typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < PHONE_SHORT_SIDE;
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  const viewerBase = httpsOrEmpty(VIEWER_URL);
  const siteUrl = httpsOrEmpty(SITE_URL);

  let root: HTMLDivElement | undefined = $state();
  let width = $state(typeof innerWidth === 'number' ? innerWidth : 1000);
  let height = $state(typeof innerHeight === 'number' ? innerHeight : 600);
  let hostModal = $state(false);
  let frameState = $state<'inline' | 'modal'>('inline');
  let fullscreen = $state(false);

  // ---- parameters and data ----
  const first = readParams(typeof location === 'undefined' ? '' : location.hash, typeof location === 'undefined' ? '' : location.search);
  let params: Params = $state(first.params);
  let link = first.link;
  frameState = first.params.frame === 'modal' ? 'modal' : 'inline';

  type Phase = 'waiting' | 'loading' | 'failed' | 'ready';
  let phase = $state<Phase>('waiting');
  let fail = $state<Failure | null>(null);
  let slow = $state(false);
  let host = $state('');
  let ds = $state.raw<Dataset | null>(null);
  let arrays: Arrays | null = null;
  let summary = $state.raw<Summary | null>(null);
  let res = $state.raw<Resolved | null>(null);
  /** the last view drawn (Dismiss goes back to it) */
  let good: Params | null = null;
  let scatter = $state.raw<ScatterModel | null>(null);
  /** a 3D embedding (SPEC §2.11) */
  let scatter3 = $state.raw<Scatter3Model | null>(null);
  /** the 2D plot (components 1 and 2) shown while the 3D one's context is lost */
  let lost2 = $state.raw<ScatterModel | null>(null);
  let dist = $state.raw<DistData | null>(null);
  let genesPlot = $state.raw<GenesData | null>(null);
  let dots = $state.raw<DotsData | null>(null);
  let colorName = $state('');
  let legend = $state.raw<LegendData | null>(null);
  /** the dot plot's full dot radius as drawn (the legend's sizes follow it) */
  let dotR = $state(0);
  /** a split drawn unsplit at this width (Plot reports it on each layout) */
  let narrowSplit = $state(false);
  /** the legend as drawn: none for a split drawn unsplit */
  const legendShown = $derived(genesPlot?.split && narrowSplit ? null : legend);
  let busy = $state(false);
  let readFail = $state<ReadFailure | null>(null);
  let dismissed = $state<string[]>([]);
  let readyPosted = false;
  let gen = 0;

  // ---- 3D (§2.11) ----
  /** WebGL2 here: checked when a basis of 3 or more components is first shown; off for good when a context can't be made */
  let gl3d = $state(true);
  let glChecked = false;
  /** the 3D plot's context is lost (it may come back): components 1 and 2 drawn in 2D meanwhile */
  let glLost = $state(false);
  /** the starting camera: the link's `cam`, else the default; set again when a link or the host sets `cam` */
  let startCam = $state<Cam>(parseCam(first.params.cam ?? '') ?? { ...CAM_DEFAULT });
  let camKey = $state(0);
  /** the camera as it is now (written back as `cam`, after the plot settles) */
  let liveCam: Cam | null = null;
  /** the intro turn (§2.11): decided once, at the first plot drawn; never again (Enlarge, a field change, 2D to 3D) */
  let introSpent = false;
  let introNow = $state(false);
  let camT: ReturnType<typeof setTimeout> | undefined;
  /** whether 3D can be drawn now */
  const can3d = $derived(gl3d && !glLost);
  /** the view asks for 3D (three components) */
  const asks3d = $derived(!!res?.shown && res.shown.plot === 'embedding' && res.shown.dims.length === 3);

  // ---- tiers (§2.2) ----
  const tier = $derived(width < 400 ? 'narrow' : width < 600 ? 'compact' : width < 900 ? 'medium' : 'large');
  const nInRow = $derived(tier === 'large' ? 4 : tier === 'medium' ? 2 : 1);
  const legendCol = $derived(width >= 600 && height >= LEGEND_MIN_H);
  const free = $derived(frameState === 'modal' || fullscreen);

  // ---- the shown view's fields ----
  type Field = { k: 'plot' | 'color' | 'basis' | 'dims' | 'x' | 'y' | 'value' | 'gene' | 'genes' | 'group' | 'split' | 'fit' | 'layer'; label: string; value: string; mono: boolean };
  const shown: Shown | null = $derived(res?.shown ?? null);
  /** the view asked for when its read failed: the fields keep its values under the error band (§2.6) */
  let asked = $state.raw<Shown | null>(null);
  const fields: Field[] = $derived.by(() => (readFail ? fieldsOf(asked, params) : fieldsOf(shown, params)));

  function fieldsOf(s: Shown | null, p: Params): Field[] {
    const plot = (s?.plot ?? p.plot ?? 'embedding') as Plot;
    const gene = s ? s.gene : (p.gene ?? null);
    const v = (x: string | null | undefined, none: string = T.none) => x ?? none;
    const layer: Field = { k: 'layer', label: T.fields.layer, value: v(s?.layer ?? p.layer, 'X'), mono: true };
    const hasLayers = !!summary?.layers.length;
    const col: Field = { k: 'color', label: T.fields.color, value: v(gene ?? (s ? s.color : p.color)), mono: !!(gene ?? (s ? s.color : p.color)) };
    const grp: Field = { k: 'group', label: T.fields.group, value: v(s ? s.group : p.group), mono: !!(s ? s.group : p.group) };
    const val: Field = { k: 'value', label: T.fields.value, value: v(gene ?? (s ? s.x : p.x), ''), mono: true };
    const g = gene && hasLayers ? [layer] : [];
    const split: Field = { k: 'split', label: T.fields.split, value: v(s ? s.split : p.split), mono: !!(s ? s.split : p.split) };
    const geneF: Field = { k: 'gene', label: T.fields.gene, value: v(gene, ''), mono: true };
    const lay = hasLayers ? [layer] : [];
    switch (plot) {
      case 'violins':
        return [geneF, grp, split, ...lay];
      case 'trend':
        return [geneF, { k: 'x', label: T.fields.x, value: v(s ? s.x : p.x, ''), mono: true }, { k: 'fit', label: T.fields.fit, value: (s ? s.fit : p.fit) === 'none' ? T.none : T.loess, mono: false }, ...lay];
      case 'dots': {
        const list = s ? s.genes : (p.genes ?? p.gene ?? '').split(',').filter(Boolean);
        // one gene: its name (the spec's "4 genes" is for several)
        return [{ k: 'genes', label: T.fields.genes, value: list.length === 1 ? list[0] : list.length ? T.nGenes(list.length) : '', mono: list.length === 1 }, grp, ...lay];
      }
      case 'scatter':
        return [{ k: 'x', label: T.fields.x, value: v(s ? s.x : p.x, ''), mono: true }, { k: 'y', label: T.fields.y, value: v(s ? s.y : p.y, ''), mono: true }, col, ...g];
      case 'hist':
        return [val];
      case 'density':
        return [val, grp];
      case 'violin':
      case 'strip':
        return [val, grp, ...(gene ? [split] : []), ...g];
      default:
        // before the store is read: the basis asked for, else the one the embed takes first
        return [col, { k: 'basis', label: T.fields.basis, value: v(s ? s.basis : (p.basis ?? (summary ? defaultBasis(summary) : DEFAULT_BASIS)), ''), mono: true }, ...g];
    }
  }
  const DEFAULT_BASIS = 'X_umap';
  const inRow = $derived(fields.slice(0, nInRow));
  /** the 2D | 3D switch (§2.11): an embedding of a basis with 3 or more components; it goes with Basis (after it in the
   *  row, or after it in Options) and is not one of the row's fields */
  const dimsSwitch = $derived(!readFail && hasDimsSwitch(shown));
  const shows3d = $derived(asks3d && can3d);
  const dimsField: Field = $derived({ k: 'dims', label: T.dimensions, value: shows3d ? T.dims3 : T.dims2, mono: false });
  const inOptions = $derived.by(() => {
    const rest = fields.slice(nInRow);
    const b = rest.findIndex((f) => f.k === 'basis');
    return dimsSwitch && b >= 0 ? [...rest.slice(0, b + 1), dimsField, ...rest.slice(b + 1)] : rest;
  });

  // ---- messages, notes ----
  const notes = $derived.by(() => {
    const out: string[] = [];
    if (res?.missing.length) out.push(T.notIn(res.missing));
    if (res?.noGenes) out.push(T.noGenes);
    if (params.fit === 'spline' && shown?.plot === 'trend') out.push(T.spline);
    if (genesPlot && 'fit_note' in genesPlot.res && genesPlot.res.fit_note) out.push(T.fitFew);
    if (genesPlot?.split && narrowSplit) out.push(T.tooNarrow(genesPlot.split));
    if (asks3d && !can3d) out.push(T.no3d);
    return out.filter((n) => !dismissed.includes(n));
  });

  // ---- explore ----
  const name = $derived(storeName(params.full ?? params.src ?? ''));
  /** a view link's dataset name (`d.n`): the app's name for it, without .zarr / .h5ad (the record's, view-links.md) */
  const linkName = $derived(baseName(name));
  function storeName(a: string): string {
    try {
      return decodeURIComponent(new URL(a).pathname.replace(/\/+$/, '').split('/').pop() ?? '') || a;
    } catch {
      return a;
    }
  }
  const exploreHref = $derived.by(() => {
    if (!viewerBase || phone) return '';
    // built from an address that passed the same check as src (full, else src)
    const src = exploreSource(params.src, params.full, BLOCKED_HOSTS);
    if (!src) return '';
    // the link's title goes along when it says more than the linked address's file name
    const title = params.title && titleDiffers(params.title, storeName(src)) ? params.title : undefined;
    if (!shown) return `${viewerBase}#${serialize({ src, title })}`;
    const short = shownParams(shown, params);
    delete short.full;
    delete short.title;
    if (title) short.title = title;
    short.src = src;
    // the payload has no camera (view-links.md): `cam` beside it, read over it
    return shortSays(link) ? `${viewerBase}#${serialize(short)}` : `${viewerBase}#${besideSrc(serialize({ src, cam: short.cam, title }), linkFragment(shown, linkName, link, params.title))}`;
  });
  const exploreOffered = $derived(
    !!exploreHref && (phase === 'ready' || phase === 'loading' || phase === 'waiting' || fail?.code === 'too-large' || (fail?.code === 'not-zarr' && !!fail.h5ad)),
  );

  // ---- loading (§2.6) ----
  let slowT: ReturnType<typeof setTimeout> | undefined;
  async function start() {
    const my = ++gen;
    arrays?.stop();
    arrays = null;
    readyPosted = false;
    fail = null;
    ds = null;
    summary = null;
    res = null;
    scatter = null;
    scatter3 = null;
    lost2 = null;
    dist = null;
    genesPlot = null;
    dots = null;
    legend = null;
    readFail = null;
    geneIndex = null;
    geneIndexP = null;
    const c = checkSrc(params.src, BLOCKED_HOSTS);
    host = c.ok ? c.host : c.fail.host;
    if (!c.ok) return failed(c.fail);
    phase = 'loading';
    slow = false;
    clearTimeout(slowT);
    slowT = setTimeout(() => my === gen && (slow = true), STILL_LOADING_MS);
    const o = await openDataset(c.url, c.host, { blocked: BLOCKED_HOSTS, fetch: fetchImpl });
    if (my !== gen) return;
    if (!o.ok) return failed(o.fail);
    ds = o.ds;
    summary = o.ds.summary;
    arrays = new Arrays(o.ds);
    await show(params, true);
    clearTimeout(slowT);
  }
  function failed(f: Failure) {
    clearTimeout(slowT);
    phase = 'failed';
    fail = f;
    post(window, { type: 'error', code: f.code, ...(f.status ? { status: f.status } : {}) });
  }

  /** Resolve and draw `p`; on a read failure the last good plot stays and the band says why. */
  async function show(p: Params, firstDraw = false) {
    if (!arrays || !summary) return;
    const my = gen;
    const mine = ++shows;
    const a = arrays;
    // a view of its own: its byte budget, and the last view's requests aborted
    a.view();
    busy = true;
    readFail = null;
    asked = null;
    try {
      const genes = new Map<string, number | null>();
      if (summary.genes !== 'none') for (const g of genesAsked(p)) genes.set(g, await a.findGene(g));
      // a gene plot without a gene the data has: the store's first genes (a fresh plot's)
      let fresh: string[] = [];
      if (needsFresh(summary, p, genes)) {
        failedName = T.pickerGenes;
        const gi = await loadGenes();
        if (gi) {
          const n = Math.min(DOTS_FRESH, gi.ids.length);
          for (let j = 0; j < n; j++) {
            const nm = nameOf(gi, j);
            fresh.push(nm);
            if (!genes.has(nm)) genes.set(nm, j);
          }
        }
      }
      const r = resolve(summary, p, genes, fresh);
      if (my !== gen || mine !== shows) return;
      asked = r.shown;
      // WebGL2, checked once, when a basis that can be 3D is shown (its switch says whether 3D is there)
      if (!glChecked && hasDimsSwitch(r.shown)) {
        glChecked = true;
        gl3d = webgl2Available();
      }
      if (r.noEmbedding || r.geneCopy) {
        res = r;
        scatter = null;
        scatter3 = null;
        lost2 = null;
        dist = null;
        genesPlot = null;
        dots = null;
        legend = null;
        done(p, firstDraw);
        return;
      }
      const built = await build(a, r.shown, genes);
      if (my !== gen || mine !== shows) return;
      res = r;
      introNow = !introSpent && !!built.scatter3 && introPlays(p.intro, reducedMotion(), typeof document !== 'undefined' && document.visibilityState === 'hidden');
      introSpent = true;
      scatter = built.scatter;
      scatter3 = built.scatter3 ?? null;
      lost2 = built.lost2 ?? null;
      dist = built.dist;
      genesPlot = built.genes ?? null;
      dots = built.dots ?? null;
      legend = built.legend;
      colorName = built.colorName;
      done(p, firstDraw);
    } catch (e) {
      if (my !== gen || mine !== shows) return;
      if (firstDraw && !scatter && !scatter3 && !dist && !genesPlot && !dots) {
        // the first draw: nothing to keep; a network failure or a refused redirect is the reach state
        const k = readFailure(e, '').kind;
        if (k === 'network' || k === 'redirect') return failed(failureOf(e, host));
      }
      readFail = readFailure(e, failedName);
      phase = 'ready';
    } finally {
      if (my === gen && mine === shows) busy = false;
    }
  }
  const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let failedName = '';
  /** shows started: only the last one draws (an earlier one is aborted) */
  let shows = 0;
  function done(p: Params, firstDraw: boolean) {
    phase = 'ready';
    good = p;
    clearTimeout(slowT);
    if (!readyPosted && summary) {
      readyPosted = true;
      post(window, { type: 'ready', host, cells: summary.nObs, genes: summary.genes === 'none' ? null : summary.nVars, copy: summary.genes === 'none' ? 'labels' : 'genes', plots: plotsOf(summary) });
    }
    postView();
    void firstDraw;
  }
  /** `height`: the frame height the current plot would use without scrolling (a 1D plot with many groups); sent when
   *  it changes. A host may grow the frame; embed.js leaves it as it is. */
  let lastHeight = 0;
  function postHeight(extra: number) {
    const hh = Math.round(height + extra);
    if (hh === lastHeight) return;
    lastHeight = hh;
    post(window, { type: 'height', height: hh });
  }
  function postView() {
    if (!shown) return;
    post(window, { type: 'view', params: shownParams(shown, params), view: linkFragment(shown, linkName, link, params.title) });
  }

  type Built = { scatter: ScatterModel | null; scatter3?: Scatter3Model; lost2?: ScatterModel; dist: DistData | null; genes?: GenesData; dots?: DotsData; legend: LegendData | null; colorName: string };
  async function build(a: Arrays, s: Shown, genes: Map<string, number | null>): Promise<Built> {
    let color: PlotColor | null = null;
    let cname = '';
    const geneVals = async (g: string) => {
      failedName = g;
      return a.gene(genes.get(g)!, s.layer);
    };
    const col = async (n: string) => {
      failedName = n;
      return a.column(n);
    };
    if (s.plot === 'embedding' && s.dims.length === 3 && gl3d) {
      // 3D: three components through the same reader and budget, the app's Scatter3D (Plot3D.svelte)
      failedName = s.basis!;
      const e = await a.embedding3(s.basis!, s.dims);
      if (s.gene) {
        color = numberColor(await geneVals(s.gene), s.gene, true);
        cname = s.gene;
      } else if (s.color) {
        color = toPlotColor(await col(s.color), s.color);
        cname = s.color;
      }
      const m = scatter3Model(e.x, e.y, e.z, color, !!s.gene, s.basis!, s.dims);
      // the context is lost (it may come back): components 1 and 2 in 2D meanwhile, the 3D plot kept
      let two: ScatterModel | undefined;
      if (glLost) {
        const e2 = s.dims[0] === 1 && s.dims[1] === 2 ? e : await a.embedding(s.basis!, [1, 2]);
        const short = s.basis!.replace(/^X_/i, '').toUpperCase();
        two = scatterModel(e2.x, e2.y, color, !!s.gene, `${short} 1`, `${short} 2`, false);
      }
      return { scatter: null, scatter3: m, lost2: two, dist: null, legend: legendOf(m.enc, cname), colorName: cname };
    }
    if (s.plot === 'embedding' || s.plot === 'scatter') {
      let x: Float32Array;
      let y: Float32Array;
      let xl: string;
      let yl: string;
      if (s.plot === 'embedding') {
        failedName = s.basis!;
        // 3D asked where it can't be drawn: components 1 and 2 (the note)
        const d2 = drawnDims(s, false) as [number, number];
        const e = await a.embedding(s.basis!, d2);
        x = e.x;
        y = e.y;
        const short = s.basis!.replace(/^X_/i, '').toUpperCase();
        xl = `${short} ${d2[0]}`;
        yl = `${short} ${d2[1]}`;
      } else {
        const [cx, cy] = await Promise.all([col(s.x!), col(s.y!)]);
        if (cx.kind !== 'number' || cy.kind !== 'number') throw new Error('not numbers');
        x = cx.values;
        y = cy.values;
        xl = s.x!;
        yl = s.y!;
      }
      if (s.gene) {
        color = numberColor(await geneVals(s.gene), s.gene, true);
        cname = s.gene;
      } else if (s.color) {
        color = toPlotColor(await col(s.color), s.color);
        cname = s.color;
      }
      const m = scatterModel(x, y, color, !!s.gene, xl, yl, s.plot === 'scatter');
      return { scatter: m, dist: null, legend: legendOf(m.enc, cname), colorName: cname };
    }
    const cat = async (n: string | null): Promise<Cats | null> => {
      if (!n) return null;
      const c = await col(n);
      return c.kind === 'category' ? { codes: c.codes, categories: c.categories } : null;
    };
    if (s.plot === 'violins' || s.plot === 'trend' || s.plot === 'dots') return buildGenes(s, geneVals, col, cat);
    // 1D
    const vname = s.gene ?? s.x!;
    // the groups first, bounded whatever the columns' kind (bounds.ts), then the values
    const [group, split] = await readGroups(s, cat);
    const values = s.gene ? await geneVals(s.gene) : await col(s.x!).then((c) => (c.kind === 'number' ? c.values : new Float32Array(0)));
    const hist = s.plot === 'density' ? 'density' : 'hist';
    const d = distData(values, s.plot === 'hist' ? null : group, split, hist, s.plot === 'strip' ? 'strip' : 'violin', vname, s.group ?? '');
    // a legend only for what the axis doesn't name: the split levels, or a density's groups
    const lg = group && (split || s.plot === 'density') ? { kind: 'cat' as const, items: (split ?? group).categories.map((label, k) => ({ label, slot: k % PALETTE_SIZE, count: 0 })), na: 0 } : null;
    return { scatter: null, dist: d, legend: lg, colorName: vname };
  }

  /** Violins by group, Trend, Dot plot: the group and split columns read and bounded first (bounds.ts: no gene read, nothing
   *  computed when over), then the genes (each read through the view's budget) and genes.ts's numbers, drawn by the
   *  app's Genes tab and dot plot code. */
  async function buildGenes(
    s: Shown,
    geneVals: (g: string) => Promise<Float32Array>,
    col: (n: string) => Promise<Column>,
    cat: (n: string | null) => Promise<Cats | null>,
  ): Promise<Built> {
    const layer = s.layer ?? 'X';
    if (s.plot === 'trend') {
      const gene = s.gene!;
      const [values, xc] = await Promise.all([geneVals(gene), col(s.x!)]);
      if (xc.kind !== 'number') throw new Error('not a number column');
      const r = trend(values, xc.values, { gene, xKey: s.x!, layer, fit: s.fit === 'none' ? null : 'loess', nPoints: PTS_MAX });
      failedName = s.x!;
      if (!r.n) throw new TooMany(T.noCells);
      const d: GenesData = { res: r, title: `${gene} · ${layer}`, xName: s.x!, split: '', log: logByDefault(s.x!) };
      return { scatter: null, dist: null, genes: d, legend: null, colorName: gene };
    }
    // by a category column: its groups (and split values) bounded before a gene is read
    const [group, split] = await readGroups(s, cat);
    if (!group) throw new Error('not a category column');
    if (s.plot === 'dots') {
      const vals = await Promise.all(s.genes.map((g) => geneVals(g)));
      const data = groupSummary(
        s.genes.map((name, i) => ({ name, values: vals[i] })),
        group,
        s.group!,
        layer,
      );
      const dd = dotsData(data);
      return { scatter: null, dist: null, dots: dd, legend: { kind: 'dots', name: layer, min: dd.M.vmin, max: dd.M.vmax }, colorName: '' };
    }
    const gene = s.gene!;
    const values = await geneVals(gene);
    failedName = s.group!;
    const r = byGroup(values, group, split, { gene, groupby: s.group!, split_by: s.split, layer });
    if (!r.groups.length) throw new TooMany(T.noCells);
    // with a split, the gene by the group alone too: drawn when the split's violins would be too narrow (draw.ts)
    const unsplit = split ? byGroup(values, group, null, { gene, groupby: s.group!, layer }) : undefined;
    const d: GenesData = { res: r, title: `${gene} · ${layer}`, xName: s.group!, split: s.split ?? '', log: false, unsplit };
    // Split by's values (the axis names the groups)
    const lg: LegendData | null =
      split && r.splits?.length
        ? { kind: 'cat', items: r.splits.map((label) => ({ label, slot: (r.groups.find((g) => g.split === label)?.split_cat ?? 0) % PALETTE_SIZE, count: 0 })), na: 0 }
        : null;
    return { scatter: null, dist: null, genes: d, legend: lg, colorName: gene };
  }

  function legendOf(enc: Encoded, cname: string): LegendData | null {
    const l = enc.legend;
    if (l.kind === 'categorical') return { kind: 'cat', items: l.items.map((it) => ({ label: it.label, slot: it.slot, count: it.count })), na: l.na };
    if (l.kind === 'continuous') return { kind: 'num', name: cname, min: l.min, max: l.max, scale: l.scale === 'Oryel' ? 'Oryel' : 'viridis' };
    return null;
  }

  // ---- changes ----
  function apply(next: Params, write = true, outside = false) {
    const change = changeOf(next, params);
    // the view shown already (a host echoing `view` back as `set`): no answer, so the two can't loop; a failed view
    // is tried again
    if (change === 'none' && phase !== 'failed') return;
    const srcChanged = change === 'src';
    const camOnly = change === 'cam';
    // a camera from a link or the host: the plot goes there (it becomes the start, as on load)
    // (not the camera the plot already shows: a host echoing the `view` message back)
    if (outside && next.cam !== params.cam && !(liveCam && next.cam === fmtCam(liveCam))) {
      startCam = parseCam(next.cam ?? '') ?? { ...CAM_DEFAULT };
      liveCam = null;
      clearTimeout(camT);
      camKey++;
    }
    if (camOnly && phase === 'ready') {
      const moved = next.cam !== params.cam;
      params = next;
      if (write) writeHash(next);
      if (moved) postView();
      return;
    }
    params = next;
    dismissed = [];
    if (write) writeHash(next);
    if (srcChanged || phase === 'failed') {
      link = null;
      void start();
    } else if (phase === 'ready') void show(next);
  }
  function writeHash(p: Params) {
    if (typeof history === 'undefined') return;
    try {
      history.replaceState(null, '', `#${serialize(p)}`);
    } catch {
      /* a sandboxed frame: the view still changes */
    }
  }
  /** The 3D plot's camera moved: written back as `cam` once it settles (the address, the `view` message, Explore). */
  function onCam(c: Cam) {
    liveCam = c;
    clearTimeout(camT);
    camT = setTimeout(writeCam, 300);
  }
  function writeCam() {
    if (!liveCam || !asks3d) return;
    const v = fmtCam(liveCam);
    const next: Params = { ...params };
    if (v === fmtCam(CAM_DEFAULT)) delete next.cam;
    else next.cam = v;
    if (next.cam === params.cam) return;
    params = next;
    if (good) good = { ...good, cam: next.cam };
    writeHash(next);
    postView();
  }
  /** The 3D plot's context lost (true) or back (false): components 1 and 2 in 2D meanwhile (§2.11). */
  function onGlLost(lost: boolean) {
    glLost = lost;
    if (!lost) lost2 = null;
    else if (phase === 'ready') void show(params);
  }
  /** No context could be made: 2D from now on. */
  function onGlFail() {
    gl3d = false;
    if (phase === 'ready') void show(params);
  }
  /** The Dimensions switch: 3D is components 1, 2, 3; 2D is 1, 2 (other components stay a link parameter). */
  function setDims(d: '2D' | '3D') {
    if (!shown || (d === '3D' && !can3d) || (d === '3D') === shows3d) return;
    const p: Params = { ...params };
    const v = dimsParam(shown, d);
    if (v) p.dims = v;
    else delete p.dims;
    link = null;
    apply(p);
  }

  function setField(k: Field['k'], value: string | null) {
    if (k === 'dims') return setDims(value === '3D' ? '3D' : '2D');
    const p: Params = { ...params };
    const raw = value;
    let v = value;
    const put = (key: Key, val: string | null) => {
      if (val === null || val === '') delete p[key];
      else p[key] = val;
    };
    // Color and Value rows: 'c:<column>' or 'g:<gene>' ('' is None)
    const isGene = (x: string | null) => !!x && x.startsWith('g:');
    if ((k === 'color' || k === 'value') && v) v = v.slice(2);
    const gene = isGene(raw);
    if (k === 'plot') {
      put('plot', v);
    } else if (k === 'color') {
      if (gene) {
        put('gene', v);
        delete p.color;
      } else {
        put('color', v);
        delete p.gene;
        delete p.layer;
      }
    } else if (k === 'value') {
      if (gene) {
        put('gene', v);
        delete p.x;
      } else {
        put('x', v);
        delete p.gene;
        delete p.split;
        delete p.layer;
      }
    } else if (k === 'basis') {
      put('basis', v);
      delete p.dims;
    } else if (k === 'genes') {
      // a toggle: one gene stays at least, GENES_MAX at most
      if (!v) return;
      const cur = curGenes();
      const next = cur.includes(v) ? cur.filter((g) => g !== v) : cur.length < GENES_MAX ? [...cur, v] : cur;
      if (!next.length || next.join(',') === cur.join(',')) return;
      p.genes = next.join(',');
      delete p.gene;
    } else if (k === 'gene') {
      put('gene', v);
      delete p.genes;
    } else put(k as Key, v);
    link = null;
    apply(p);
  }

  // ---- hash, messages, lazy start ----
  onMount(() => {
    const resize = () => {
      width = innerWidth;
      height = innerHeight;
    };
    addEventListener('resize', resize);
    const hash = () => {
      const r = readParams(location.hash, location.search);
      link = r.link;
      if (serialize(r.params) !== serialize(params)) apply(r.params, false, true);
    };
    addEventListener('hashchange', hash);
    const msg = (ev: MessageEvent) => {
      if (!fromParent(ev, window)) return;
      const m = parseHostMessage(ev.data);
      if (!m) return;
      if (m.type === 'host') hostModal = true;
      else if (m.type === 'frame') {
        frameState = m.state;
        if (m.state === 'modal' && phase === 'waiting') void start();
        if (m.focus) tick().then(() => (m.state === 'modal' ? btnClose : btnEnlarge)?.focus());
      } else if (m.type === 'set') {
        link = null;
        apply({ ...params, ...m.params }, true, true);
      } else if (m.type === 'get') postView();
    };
    addEventListener('message', msg);
    const fs = () => {
      const was = fullscreen;
      fullscreen = document.fullscreenElement === root;
      if (was && !fullscreen) tick().then(() => (btnFull ?? btnMore)?.focus());
    };
    document.addEventListener('fullscreenchange', fs);
    if (framed) post(window, { type: 'hello' });
    void HELLO_WAIT_MS;
    // lazy start: nothing is requested until the frame is near the viewport
    let io: IntersectionObserver | null = null;
    if (params.start === 'now' || frameState === 'modal' || typeof IntersectionObserver !== 'function') void start();
    else {
      io = new IntersectionObserver(
        (es) => {
          if (es.some((e) => e.isIntersecting) && phase === 'waiting') {
            io?.disconnect();
            void start();
          }
        },
        { rootMargin: `${LAZY_MARGIN_PX}px` },
      );
      if (root) io.observe(root);
    }
    return () => {
      removeEventListener('resize', resize);
      removeEventListener('hashchange', hash);
      removeEventListener('message', msg);
      document.removeEventListener('fullscreenchange', fs);
      io?.disconnect();
      clearTimeout(slowT);
      clearTimeout(camT);
    };
  });

  // ---- buttons ----
  let btnEnlarge: HTMLButtonElement | undefined = $state();
  let btnClose: HTMLButtonElement | undefined = $state();
  let btnFull: HTMLButtonElement | undefined = $state();
  let btnMore: HTMLButtonElement | undefined = $state();
  let btnOptions: HTMLButtonElement | undefined = $state();
  let btnLegend: HTMLButtonElement | undefined = $state();
  const fieldBtn: Record<string, HTMLButtonElement | undefined> = $state({});

  function enlarge() {
    post(window, { type: 'enlarge' });
  }
  function close() {
    post(window, { type: 'close' });
  }
  function toggleFullscreen() {
    if (fullscreen) void document.exitFullscreen();
    else void root?.requestFullscreen().catch(() => {});
  }
  function retry() {
    if (phase === 'failed') void start();
    else if (good || params) void show(params);
  }
  function dismissBand() {
    if (readFail && good) {
      readFail = null;
      asked = null;
      params = good;
      writeHash(good);
    }
  }

  // ---- pickers, Options, More, Legend ----
  type Open = { k: Field['k'] | 'options' | 'more'; from: HTMLElement; viaOptions: boolean } | null;
  let open = $state<Open>(null);
  let legendOpen = $state(false);
  let query = $state('');
  type GeneIndex = { ids: string[]; sym: (string | null)[] | null; count: Map<string, number> };
  let geneIndex = $state.raw<GeneIndex | null>(null);
  let geneIndexP: Promise<GeneIndex | null> | null = null;

  /** The gene names, read once per dataset (the pickers, a fresh gene plot's genes); null without genes. */
  function loadGenes(): Promise<GeneIndex | null> {
    if (!ds || summary?.genes === 'none' || summary?.genes === 'over-cap') return Promise.resolve(null);
    if (geneIndex) return Promise.resolve(geneIndex);
    const d = ds;
    geneIndexP ??= (async () => {
      const ids = await d.varNames();
      const col = d.summary.symbolColumns[0];
      const sym = col ? await d.symbols(col) : null;
      const count = new Map<string, number>();
      if (sym) for (const s of sym) if (s) count.set(s, (count.get(s) ?? 0) + 1);
      const gi = { ids, sym, count };
      if (d === ds) geneIndex = gi;
      return gi;
    })();
    const p = geneIndexP;
    // a failed read is forgotten (the picker asks again)
    p.catch(() => geneIndexP === p && (geneIndexP = null));
    return p;
  }
  /** Gene `j` as the pickers name it: its symbol when unique, else its ID. */
  function nameOf(gi: GeneIndex, j: number): string {
    const s = gi.sym?.[j] ?? null;
    return s && gi.count.get(s) === 1 ? s : gi.ids[j];
  }

  function openPicker(k: Exclude<NonNullable<Open>['k'], 'options' | 'more'>, from: HTMLElement, viaOptions = false) {
    query = '';
    open = { k, from, viaOptions };
    if (k === 'color' || k === 'value' || k === 'gene' || k === 'genes') void loadGenes().catch(() => {});
  }
  function closePicker() {
    const o = open;
    open = null;
    if (o) tick().then(() => (o.viaOptions ? btnOptions : o.from)?.focus());
  }
  function anchorOf(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    const rr = root!.getBoundingClientRect();
    return { left: r.left - rr.left, top: r.top - rr.top, bottom: r.bottom - rr.top, width: r.width, frameH: rr.height, bottomBar: 24 };
  }

  const PLOT_LABEL: Record<Plot, string> = T.plots;
  function plotRows(): Row[] {
    const avail = summary ? plotsOf(summary) : DRAWN.slice();
    const cur = shown?.plot ?? params.plot ?? 'embedding';
    // a store by cell over the gene cap: the gene plots listed, off (SPEC §2.3)
    const off = summary ? plotsOff(summary) : [];
    const groups: [string, Plot[]][] = [
      [T.groups.cells, ['embedding', 'scatter']],
      [T.groups.dist, ['hist', 'density', 'violin', 'violins', 'strip']],
      [T.groups.genes, ['trend', 'dots']],
    ];
    const out: Row[] = [];
    for (const [h, list] of groups) {
      const ok = list.filter((p) => avail.includes(p) || off.includes(p));
      if (!ok.length) continue;
      out.push({ kind: 'head', text: h });
      for (const p of ok) out.push(off.includes(p) ? { kind: 'opt', value: p, label: PLOT_LABEL[p], off: true, title: T.needsGeneCopy } : { kind: 'opt', value: p, label: PLOT_LABEL[p], on: p === cur });
    }
    return out;
  }
  /** The gene rows of a picker. Color and Value: under a `Genes` heading, values `g:<name>`. Gene and Genes (`own`):
   *  no heading, the gene's name as the value, the genes in use listed before typing (Genes: any of them can be
   *  unpicked; at GENES_MAX the others are off). */
  function geneRows(q: string, own: 'gene' | 'genes' | null = null): Row[] {
    if (!summary || summary.genes === 'none') return [];
    const head: Row[] = own ? [] : [{ kind: 'head', text: T.pickerGenes }];
    if (summary.genes === 'over-cap') return [...head, { kind: 'note', text: T.genesNeedCopy }];
    const ql = q.trim().toLowerCase();
    const inUse = own === 'genes' ? curGenes() : own === 'gene' && shown?.gene ? [shown.gene] : [];
    const full = own === 'genes' && inUse.length >= GENES_MAX;
    const ownRow = (name: string, label: string, sub: string | undefined, mono: boolean): Row => {
      const on = inUse.includes(name);
      return { kind: 'opt', value: name, label, sub, mono, on, ...(full && !on ? { off: true, title: T.genesMax(GENES_MAX) } : {}) };
    };
    const tail: Row[] = own === 'genes' ? [{ kind: 'note', text: T.genesMax(GENES_MAX) }] : [];
    // before typing: the genes in use (Gene, Genes), then how many genes the search covers
    if (!ql) return [...head, ...inUse.map((g) => ownRow(g, g, undefined, true)), { kind: 'note', text: T.typeToSearch(summary.nVars) }, ...tail];
    // the names still loading: say so (not "No match")
    if (!geneIndex) return [...head, { kind: 'note', text: T.loading.replace(/\s*·$/, '') }];
    const { ids, sym, count } = geneIndex;
    const hits: { rank: number; j: number }[] = [];
    for (let j = 0; j < ids.length && hits.length < 4 * PICKER_GENES; j++) {
      const id = ids[j].toLowerCase();
      const s = sym?.[j]?.toLowerCase() ?? '';
      const r = id.startsWith(ql) ? 0 : s.startsWith(ql) ? 1 : id.includes(ql) ? 2 : s.includes(ql) ? 3 : -1;
      if (r >= 0) hits.push({ rank: r, j });
    }
    hits.sort((a, b) => a.rank - b.rank || a.j - b.j);
    const rows: Row[] = hits.slice(0, PICKER_GENES).map(({ j }) => {
      const id = ids[j];
      const s = sym?.[j] ?? null;
      const name = s && count.get(s) === 1 ? s : id;
      if (own) {
        // a gene asked by its ID shows as picked under its symbol too
        const r = ownRow(name, s ?? id, s && s !== id ? id : undefined, !s);
        if (r.kind === 'opt' && !r.on && name !== id && inUse.includes(id)) return { ...r, on: true, value: id, off: undefined, title: undefined };
        return r;
      }
      const on = shown?.gene === name || shown?.gene === id;
      return s ? { kind: 'opt', value: `g:${name}`, label: s, sub: s !== id ? id : undefined, on } : { kind: 'opt', value: `g:${id}`, label: id, mono: true, on };
    });
    return rows.length ? [...head, ...rows, ...tail] : [];
  }
  /** The dot plot's genes: as asked, else as shown (a fresh plot's). */
  function curGenes(): string[] {
    if (params.genes) return params.genes.split(',').filter(Boolean);
    if (shown?.plot === 'dots') return shown.genes;
    return params.gene ? [params.gene] : [];
  }
  function rowsFor(k: Field['k'], q: string): Row[] {
    if (!summary) return [];
    const ql = q.trim().toLowerCase();
    const match = (n: string) => !ql || n.toLowerCase().includes(ql);
    const cur = (v: string | null | undefined) => (n: string) => n === v;
    const colRows = (list: string[], on: (n: string) => boolean, pre = ''): Row[] => list.filter(match).map((n) => ({ kind: 'opt', value: pre + n, label: n, mono: true, on: on(n) }));
    switch (k) {
      case 'plot':
        return plotRows();
      case 'color': {
        const cols = colRows(summary.obs.map((c) => c.name), cur(shown?.gene ? null : shown?.color), 'c:');
        const none: Row[] = !ql || T.none.toLowerCase().includes(ql) ? [{ kind: 'opt', value: '', label: T.none, on: !shown?.color && !shown?.gene }] : [];
        return [...none, ...(cols.length ? [{ kind: 'head', text: T.pickerColumns } as Row, ...cols] : []), ...geneRows(q)];
      }
      case 'value': {
        const cols = colRows(numbers(summary), cur(shown?.gene ? null : shown?.x), 'c:');
        const genes = shown?.plot === 'hist' || shown?.plot === 'density' ? [] : geneRows(q);
        return [...(cols.length ? [{ kind: 'head', text: T.pickerColumns } as Row, ...cols] : []), ...genes];
      }
      case 'x':
        return colRows(numbers(summary), cur(shown?.x));
      case 'y':
        return colRows(numbers(summary), cur(shown?.y));
      case 'basis':
        return summary.embeddings.map((e) => ({ kind: 'opt', value: e.key, label: e.key, mono: true, on: e.key === shown?.basis }));
      case 'group':
      case 'split': {
        const v = k === 'group' ? shown?.group : shown?.split;
        const none: Row[] = k === 'split' || shown?.plot === 'density' ? [{ kind: 'opt', value: '', label: T.none, on: !v }] : [];
        return [...none, ...categories(summary).map((n) => ({ kind: 'opt', value: n, label: n, mono: true, on: n === v }) as Row)];
      }
      case 'layer':
        return ['X', ...summary.layers].map((l) => ({ kind: 'opt', value: l === 'X' ? '' : l, label: l, mono: true, on: (shown?.layer ?? 'X') === l }));
      case 'gene':
      case 'genes':
        return geneRows(q, k);
      case 'dims':
        return [
          { kind: 'opt', value: '2D', label: T.dims2, on: !shows3d },
          can3d ? { kind: 'opt', value: '3D', label: T.dims3, on: shows3d } : { kind: 'opt', value: '3D', label: T.dims3, off: true, title: T.no3d },
        ];
      case 'fit':
        return [
          { kind: 'opt', value: 'loess', label: T.loess, on: shown?.fit !== 'none' },
          { kind: 'opt', value: 'none', label: T.none, on: shown?.fit === 'none' },
          { kind: 'note', text: T.splineLine },
        ];
    }
  }
  const searchOf = (k: Field['k']) =>
    k === 'gene' || k === 'genes'
      ? T.searchGenes
      : k === 'color' || k === 'value'
        ? summary?.genes === 'none' || (k === 'value' && (shown?.plot === 'hist' || shown?.plot === 'density'))
          ? T.searchColumns
          : T.searchAll
        : null;
  const labelOf = (k: Field['k']) => (k === 'plot' ? T.plotType : k === 'dims' ? T.dimensions : (fields.find((f) => f.k === k)?.label ?? ''));

  function keyOnField(e: KeyboardEvent, k: Field['k']) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      openPicker(k as never, e.currentTarget as HTMLElement);
    }
  }
  function onRootKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (open) return closePicker();
    if (legendOpen) {
      legendOpen = false;
      return btnLegend?.focus();
    }
    if (frameState === 'modal' && !fullscreen) close();
  }
  // the legend panel: a click outside closes it
  function outsideLegend(e: PointerEvent) {
    if (!legendOpen || legendCol) return;
    const t = e.target as Element | null;
    if (t?.closest?.('.lg') || (btnLegend && btnLegend.contains(t)) || (btnMore && btnMore.contains(t))) return;
    legendOpen = false;
  }
  // Tab stays inside the embed in the modal (§2.10)
  function trap(e: KeyboardEvent) {
    if (e.key !== 'Tab' || frameState !== 'modal' || !root) return;
    const f = [...root.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],[tabindex="0"]')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      f[f.length - 1].focus();
    } else if (!e.shiftKey && i === f.length - 1) {
      e.preventDefault();
      f[0].focus();
    }
  }

  const failedState = $derived(phase === 'failed');
  const rowLive = $derived(phase === 'ready' && !!summary);
  const plotIcon = (p: Plot): EmbedIcon => (p === 'embedding' || p === 'scatter' ? 'cells' : 'dist');
  const curPlot = $derived((shown?.plot ?? params.plot ?? 'embedding') as Plot);
  const titleText = $derived(params.title ?? name);
  const meta = $derived(summary ? T.meta(titleText, summary.nObs, summary.genes === 'none' ? null : summary.nVars) : '');
  const lead = (s: string) => s.trimEnd();
  /** "Can't load <name> ·" around the name (the name in monospace) */
  const loadParts = T.cantLoad('\u0000').split('\u0000');
  const errMessage = $derived.by((): [string, string] | null => {
    if (!fail) return null;
    switch (fail.code) {
      case 'no-src':
        return [T.noSrc[0], T.noSrc[1]];
      case 'not-https':
        return [T.notHttps, ''];
      // the host follows the lead in monospace (errHost)
      case 'blocked':
        return [lead(T.blocked('')[0]), T.blocked(fail.host)[1]];
      case 'unreachable':
        return [lead(T.cantReach('')), fail.redirect ?? T.unreachable];
      case 'timeout':
        return [lead(T.cantReach('')), T.timeout(DEFAULT_LIMITS.timeoutMs / 1000)];
      case 'http':
        return [lead(T.cantReach('')), T.http(fail.status ?? 0)];
      case 'not-zarr':
        return [T.notZarr, fail.h5ad ? T.notZarrH5ad : fail.consolidated === false ? T.notConsolidated : T.notZarrWhy];
      case 'not-anndata':
        return [T.notAnnData[0], T.notAnnData[1]];
      case 'too-large':
        return [T.tooLarge, T.tooLargeWhy(fail.cells ?? 0, DEFAULT_LIMITS.maxCells)];
    }
  });
  const errHost = $derived(fail && (fail.code === 'blocked' || fail.code === 'unreachable' || fail.code === 'timeout' || fail.code === 'http') ? fail.host : '');
  const retryable = $derived(!!fail && !fail.redirect && (fail.code === 'unreachable' || fail.code === 'timeout' || fail.code === 'http'));
  const plotLabel = $derived(T.plotLabel(fields.map((f) => f.value).filter(Boolean).join(' · ')) + (shows3d ? T.label3d : ''));
  void findBasis;
</script>

<svelte:window onkeydown={onRootKey} onpointerdown={outsideLegend} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="e" class:touch={coarse} class:modal={frameState === 'modal'} bind:this={root} onkeydown={trap}>

  <!-- control row -->
  {#if !failedState || free}
    <div class="bar" role="toolbar" aria-label={T.plotType}>
      {#if !failedState && !(res?.noEmbedding && !params.plot)}
        <button
          type="button"
          class="fld pt"
          class:ico={tier === 'narrow'}
          title={T.plotType}
          aria-label={`${T.plotType} · ${PLOT_LABEL[curPlot]}`}
          aria-haspopup="listbox"
          aria-expanded={open?.k === 'plot'}
          aria-disabled={!rowLive || undefined}
          bind:this={fieldBtn.plot}
          onclick={(e) => rowLive && openPicker('plot', e.currentTarget)}
          onkeydown={(e) => rowLive && keyOnField(e, 'plot')}
        >
          <svg class="pti" viewBox="0 0 24 24" aria-hidden="true">{@html I[plotIcon(curPlot)]}</svg>
          <span class="v">{PLOT_LABEL[curPlot]}</span>
          <svg class="chev" viewBox="0 0 24 24" aria-hidden="true">{@html I.chevron}</svg>
        </button>
        {#if !res?.noEmbedding}
          {#each inRow as f (f.k)}
            <button
              type="button"
              class="fld"
              title={`${f.label} · ${f.value}`}
              aria-haspopup="listbox"
              aria-expanded={open?.k === f.k}
              aria-disabled={!rowLive || undefined}
              bind:this={fieldBtn[f.k]}
              onclick={(e) => rowLive && openPicker(f.k, e.currentTarget)}
              onkeydown={(e) => rowLive && keyOnField(e, f.k)}
            >
              <span class="l">{f.label}</span>
              <span class="v" class:mono={f.mono} class:short={f.value.length <= 6}>{f.value}</span>
              <svg class="chev" viewBox="0 0 24 24" aria-hidden="true">{@html I.chevron}</svg>
            </button>
            {#if f.k === 'basis' && dimsSwitch}
              <div class="seg" role="radiogroup" aria-label={T.dimensions}>
                <button type="button" role="radio" aria-checked={!shows3d} aria-disabled={!rowLive || undefined} bind:this={fieldBtn.dims} onclick={() => rowLive && setDims('2D')}>{T.dims2}</button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={shows3d}
                  aria-disabled={!rowLive || !can3d || undefined}
                  title={can3d ? undefined : T.no3d}
                  onclick={() => rowLive && setDims('3D')}>{T.dims3}</button
                >
              </div>
            {/if}
          {/each}
          {#if inOptions.length}
            <button type="button" class="ib" title={T.options} aria-label={T.options} aria-haspopup="dialog" aria-disabled={!rowLive || undefined} bind:this={btnOptions} onclick={(e) => rowLive && (open = { k: 'options', from: e.currentTarget, viaOptions: false })}>
              <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.options}</svg>
            </button>
          {/if}
          {#if legendShown && !legendCol && tier !== 'narrow'}
            <button type="button" class="ib" title={T.legend} aria-label={T.legend} aria-expanded={legendOpen} bind:this={btnLegend} onclick={() => (legendOpen = !legendOpen)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.legend}</svg>
            </button>
          {/if}
        {/if}
      {/if}
      <span class="sp"></span>
      {#if frameState === 'modal' && !fullscreen}
        <button type="button" class="ib" title={T.close} aria-label={T.close} bind:this={btnClose} onclick={close}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.close}</svg>
        </button>
      {:else if hostModal && !fullscreen && !failedState}
        <button type="button" class="ib" title={T.enlarge} aria-label={T.enlarge} bind:this={btnEnlarge} onclick={enlarge}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.enlarge}</svg>
        </button>
      {/if}
      {#if tier === 'narrow' && !failedState}
        <button type="button" class="ib" title={T.more} aria-label={T.more} aria-haspopup="menu" bind:this={btnMore} onclick={(e) => (open = { k: 'more', from: e.currentTarget, viaOptions: false })}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.more}</svg>
        </button>
      {:else}
        {#if canFullscreen && (!failedState || fullscreen)}
          <button type="button" class="ib" title={fullscreen ? T.exitFullscreen : T.fullscreen} aria-label={fullscreen ? T.exitFullscreen : T.fullscreen} bind:this={btnFull} onclick={toggleFullscreen}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{@html fullscreen ? I.exitFullscreen : I.fullscreen}</svg>
          </button>
        {/if}
        {#if exploreOffered && !failedState}
          {#if tier === 'compact'}
            <a class="ib" href={exploreHref} target="_blank" rel="noopener noreferrer" title={T.exploreIcon} aria-label={T.exploreIcon}>
              <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.external}</svg>
            </a>
          {:else}
            <a class="ex" href={exploreHref} target="_blank" rel="noopener noreferrer">{T.explore}</a>
          {/if}
        {/if}
      {/if}
    </div>
  {/if}

  <!-- band: notes and the mid-session error -->
  {#if readFail}
    <div class="band err" role="alert">
      {#if readFail.kind === 'network'}
        <span class="t parts" title={`${T.cantLoad(readFail.name)} ${host} ${T.didntAnswer}`}>
          <span>{loadParts[0]}<span class="mono">{readFail.name}</span>{loadParts[1]}</span><span class="host mono">{host}</span><span>{T.didntAnswer}</span>
        </span>
        <button type="button" class="btn quiet" onclick={retry}>{T.retry}</button>
      {:else if readFail.kind === 'redirect'}
        <span class="t" title={`${T.cantLoad(readFail.name)} ${readFail.why}`}>{loadParts[0]}<span class="mono">{readFail.name}</span>{loadParts[1]} {readFail.why}</span>
      {:else if readFail.kind === 'limit'}
        <span class="t" title={readFail.text}>{#each readFail.parts as p, k (k)}{#if p.mono}<span class="mono">{p.t}</span>{:else}{p.t}{/if}{/each}</span>
      {:else}
        <span class="t" title={T.cantRead(readFail.name)}>{T.cantRead(readFail.name)}</span>
      {/if}
      <button type="button" class="ib sm" title={T.dismiss} aria-label={T.dismiss} onclick={dismissBand}>
        <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.close}</svg>
      </button>
    </div>
  {:else if notes.length && phase === 'ready'}
    <div class="band" role="status">
      <span class="t" title={notes[0]}>{notes[0]}</span>
      <button type="button" class="ib sm" title={T.dismiss} aria-label={T.dismiss} onclick={() => (dismissed = [...dismissed, notes[0]])}>
        <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.close}</svg>
      </button>
    </div>
  {/if}

  <!-- plot -->
  <div class="plot">
    {#if busy && phase === 'ready'}<div class="pl" aria-hidden="true"></div>{/if}
    {#if phase === 'waiting'}
      <div class="msg"></div>
    {:else if phase === 'loading'}
      <div class="pl" aria-hidden="true"></div>
      <div class="msg load" role="status">
        {#if slow}
          <span>{T.stillLoading(host)[0]} <span class="mono">{host}</span> {T.stillLoading(host)[2]}</span>
        {:else}
          <span>{T.loading} <span class="mono">{host}</span></span>
        {/if}
      </div>
    {:else if failedState && errMessage}
      <div class="msg" role="alert">
        <svg class="mi" viewBox="0 0 24 24" aria-hidden="true">{@html I.alert}</svg>
        <span class="a">{#if errHost}{errMessage[0]} <span class="mono">{errHost}</span>{:else}{errMessage[0]}{/if}</span>
        {#if errMessage[1]}<span class="b">{errMessage[1]}</span>{/if}
        {#if retryable || (exploreOffered && (fail?.code === 'too-large' || fail?.h5ad))}
          <div class="acts">
            {#if retryable}<button type="button" class="btn" onclick={retry}>{T.retry}</button>{/if}
            {#if exploreOffered && (fail?.code === 'too-large' || fail?.h5ad)}<a class="btn" href={exploreHref} target="_blank" rel="noopener noreferrer">{T.explore}</a>{/if}
          </div>
        {/if}
      </div>
    {:else if res?.noEmbedding}
      <div class="msg">
        <svg class="mi" viewBox="0 0 24 24" aria-hidden="true">{@html I.cells}</svg>
        <span class="a">{T.noEmbedding}</span>
        {#if summary && numbers(summary).length}
          <span class="b">{T.noEmbeddingWhy}</span>
          <div class="acts">
            {#each ['hist', 'density', 'violin', 'strip'] as const as p (p)}
              <button type="button" class="btn" onclick={() => setField('plot', p)}>{PLOT_LABEL[p]}</button>
            {/each}
          </div>
        {/if}
      </div>
    {:else if res?.geneCopy}
      <div class="msg">
        <span class="a">{T.geneCopy[0]}</span>
        <span class="b">{T.geneCopy[1]}</span>
        {#if exploreOffered}<div class="acts"><a class="btn" href={exploreHref} target="_blank" rel="noopener noreferrer">{T.explore}</a></div>{/if}
      </div>
    {:else if scatter3}
      <!-- 3D: kept while its context is lost (it may come back), components 1 and 2 in 2D meanwhile -->
      <Plot3D model={scatter3} cam={startCam} {camKey} {free} {mac} hidden={glLost} label={plotLabel} {colorName} oncam={onCam} onlost={onGlLost} onfail={onGlFail} intro={introNow} onintro={() => (introNow = false)} />
      {#if glLost && lost2}
        <Plot2 scatter={lost2} {free} touch={coarse} {mac} label={plotLabel} {colorName} />
      {/if}
      {#if legendShown && (legendCol || legendOpen)}
        <Legend legend={legendShown} {dotR} panel={!legendCol} wide={width >= 900} />
      {/if}
    {:else if scatter || dist || genesPlot || dots}
      <Plot2 {scatter} {dist} genes={genesPlot} {dots} {free} touch={coarse} {mac} label={plotLabel} {colorName} onheight={postHeight} ondots={(r) => (dotR = r)} onnarrow={(n) => (narrowSplit = n)} splitReserve={legend && legendCol && !legendShown ? (width >= 900 ? LEGEND_COL_WIDE_PX : LEGEND_COL_PX) : 0} />
      {#if legendShown && (legendCol || legendOpen)}
        <Legend legend={legendShown} {dotR} panel={!legendCol} wide={width >= 900} />
      {/if}
    {/if}
  </div>
  <div class="tiny" role="status">
    <span>{T.tooSmall}</span>
    {#if exploreOffered}<a href={exploreHref} target="_blank" rel="noopener noreferrer">{T.explore}</a>{/if}
  </div>

  <!-- attribution row -->
  <div class="attr">
    {#if siteUrl}
      <a class="badge" href={siteUrl} target="_blank" rel="noopener noreferrer">{@render mark()}<span>{T.badge}</span></a>
    {:else}
      <span class="badge">{@render mark()}<span>{T.badge}</span></span>
    {/if}
    {#if host}
      <span class="from" title={params.src ?? ''}><span class="fl">{T.dataFrom}</span><span class="host mono">{host}</span></span>
    {/if}
    <span class="sp"></span>
    {#if phone}
      <!-- nothing to open on a computer until a viewer is set (SPEC §2.5) -->
      {#if viewerBase}<span class="meta on">{T.phoneMeta}</span>{/if}
    {:else if meta}
      <span class="meta" title={meta}>{meta}</span>
    {/if}
  </div>

  {#snippet mark()}
    <svg class="mk" viewBox="0 0 22 22" aria-hidden="true"><circle cx="6" cy="7" r="2.6" class="a" /><circle cx="15" cy="5.5" r="2" class="r" /><circle cx="11" cy="14" r="3.2" class="o" /><circle cx="4.5" cy="16.5" r="1.6" class="a" /><circle cx="17.5" cy="15.5" r="1.8" class="r" /></svg>
  {/snippet}

  <!-- pickers, Options, More -->
  {#if open && root}
    {#if open.k === 'options'}
      <Picker
        label={T.options}
        rows={inOptions.map((f) => ({ kind: 'opt', value: f.k, label: f.label, sub: f.value, pair: true }))}
        anchor={anchorOf(open.from)}
        sheet={coarse}
        onpick={(k) => openPicker(k as never, btnOptions!, true)}
        onclose={() => closePicker()}
      />
    {:else if open.k === 'more'}
      <Picker
        label={T.more}
        rows={[
          ...(legendShown && !legendCol ? [{ kind: 'opt', value: 'legend', label: T.legend } as Row] : []),
          ...(canFullscreen ? [{ kind: 'opt', value: 'fullscreen', label: fullscreen ? T.exitFullscreen : T.fullscreen } as Row] : []),
          ...(exploreOffered ? [{ kind: 'opt', value: 'explore', label: T.explore } as Row] : []),
        ]}
        anchor={anchorOf(open.from)}
        sheet={coarse}
        onpick={(v) => {
          open = null;
          if (v === 'legend') legendOpen = !legendOpen;
          else if (v === 'fullscreen') toggleFullscreen();
          else if (v === 'explore') window.open(exploreHref, '_blank', 'noopener,noreferrer');
          tick().then(() => btnMore?.focus());
        }}
        onclose={() => closePicker()}
      />
    {:else}
      {@const k = open.k}
      <Picker
        label={labelOf(k)}
        rows={rowsFor(k, query)}
        search={searchOf(k)}
        bind:query
        anchor={anchorOf(open.from)}
        sheet={coarse}
        multi={k === 'genes'}
        onpick={(v) => {
          setField(k, v === '' ? null : v);
          // Genes stays open while genes are picked (SPEC §2.3): each pick redraws, the search text stays
          if (k !== 'genes') closePicker();
        }}
        onclose={() => closePicker()}
      />
    {/if}
  {/if}
</div>

<style>
  .e {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    border: 1px solid var(--sc-line-soft);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: var(--sc-font-ui);
    font-size: var(--sc-fs-sm);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .bar {
    flex: 0 0 36px;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
    padding: 0 var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .sp {
    flex: 1 1 auto;
  }
  .fld {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: 26px;
    min-width: 0;
    max-width: 200px;
    padding: 0 var(--sc-s-1) 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
  }
  .fld:hover {
    border-color: var(--sc-line-hover);
    background: var(--sc-surface-2);
  }
  .fld[aria-disabled='true'] {
    opacity: 0.5;
    cursor: default;
  }
  .fld .l {
    flex: none;
    color: var(--sc-muted);
  }
  .fld .v {
    min-width: 6ch;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: var(--sc-fw-medium);
  }
  .fld .v.short {
    flex: none;
    min-width: 0;
  }
  .fld .v.mono {
    font-size: 11px;
  }
  .fld.pt {
    flex: none;
  }
  .fld.pt .v {
    min-width: 0;
  }
  .fld.pt.ico .v {
    display: none;
  }
  .fld svg {
    flex: none;
    width: 14px;
    height: 14px;
    color: var(--sc-faint);
  }

  /* the Dimensions switch (§2.11): 2D | 3D, the field's height */
  .seg {
    flex: none;
    display: inline-flex;
    height: 26px;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    overflow: hidden;
  }
  .seg button {
    min-width: 30px;
    padding: 0 var(--sc-s-2);
    border: 0;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font: inherit;
    font-weight: var(--sc-fw-medium);
    cursor: pointer;
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line);
  }
  .seg button:hover {
    background: var(--sc-surface-2);
  }
  .seg button[aria-checked='true'] {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .seg button[aria-disabled='true'] {
    background: var(--sc-surface-2);
    color: var(--sc-faint);
    cursor: default;
  }
  .seg button:focus-visible {
    outline-offset: -2px;
  }

  .ib {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .ib:hover,
  .ex:hover {
    background: var(--sc-surface-sunk);
  }
  .ib svg {
    width: 16px;
    height: 16px;
  }
  .ib[aria-disabled='true'] {
    opacity: 0.5;
  }
  .ib.sm {
    width: 24px;
    height: 24px;
  }
  .ib.sm svg {
    width: 14px;
    height: 14px;
  }
  .ex {
    flex: none;
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-medium);
    text-decoration: none;
    white-space: nowrap;
  }
  .touch .bar {
    flex-basis: 44px;
  }
  .touch .fld,
  .touch .ex {
    height: 36px;
  }
  .touch .ib {
    width: 36px;
    height: 36px;
  }
  .band {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
    min-height: 30px;
    padding: var(--sc-s-half) var(--sc-s-1) var(--sc-s-half) var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line-soft);
    background: var(--sc-gray-2);
  }
  .band.err {
    box-shadow: inset 3px 0 0 var(--sc-danger);
  }
  .band .t {
    flex: 1 1 auto;
    min-width: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .band .t.parts {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--sc-s-1);
    max-height: 32px;
    overflow-wrap: normal;
    white-space: nowrap;
  }
  .band .t.parts > span {
    flex: none;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .band .t.parts > .host {
    flex: 1 1 12ch;
    max-width: max-content;
    direction: rtl;
  }
  .btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font: inherit;
    font-weight: var(--sc-fw-medium);
    text-decoration: none;
    cursor: pointer;
  }
  .btn:hover {
    border-color: var(--sc-line-hover);
    background: var(--sc-surface-2);
  }
  .btn.quiet {
    border-color: transparent;
    background: transparent;
  }
  .btn.quiet:hover {
    background: var(--sc-surface-sunk);
  }
  .plot {
    position: relative;
    flex: 1 1 auto;
    display: flex;
    min-height: 0;
  }
  .pl {
    position: absolute;
    z-index: 3;
    left: 0;
    right: 0;
    top: 0;
    height: 2px;
    overflow: hidden;
    background: var(--sc-gray-4);
  }
  .pl::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 30%;
    background: var(--sc-accent);
    animation: sweep 1.4s linear infinite;
  }
  @keyframes sweep {
    from {
      left: -30%;
    }
    to {
      left: 100%;
    }
  }
  .msg {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3) var(--sc-s-5);
    text-align: center;
  }
  .msg .a {
    font-size: 13px;
    font-weight: var(--sc-fw-semibold);
  }
  .msg .a .mono {
    font-size: var(--sc-fs-sm);
  }
  .msg .b,
  .msg.load {
    max-width: 44em;
    color: var(--sc-muted);
  }
  .msg .acts {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--sc-s-1);
    margin-top: var(--sc-s-2);
  }
  .mi {
    width: 20px;
    height: 20px;
    color: var(--sc-faint);
  }
  .attr {
    flex: 0 0 24px;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
    padding: 0 var(--sc-s-2);
    border-top: 1px solid var(--sc-line-soft);
    background: var(--sc-gray-2);
    white-space: nowrap;
  }
  .badge {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-semibold);
    text-decoration: none;
  }
  /* the mark in the light colors (the app's top bar may be dark and use paler ones) */
  .mk {
    width: 13px;
    height: 13px;
    stroke: none;
  }
  .mk .a {
    fill: var(--sc-accent);
  }
  .mk .r {
    fill: var(--sc-run-9);
  }
  .mk .o {
    fill: var(--sc-ok);
  }
  .from {
    display: flex;
    gap: var(--sc-s-1);
    min-width: 0;
    color: var(--sc-ink-2);
  }
  .fl {
    flex: none;
  }
  .from .host {
    min-width: 0;
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    direction: rtl;
    color: var(--sc-ink);
  }
  .meta {
    display: none;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--sc-muted);
  }
  .meta.on {
    display: block;
    flex: 0 1 auto;
  }
  .tiny {
    display: none;
  }
  @media (min-width: 600px) {
    .meta {
      display: block;
    }
  }
  @media (max-width: 319px), (max-height: 199px) {
    .bar,
    .band,
    .plot {
      display: none;
    }
    .tiny {
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--sc-s-half);
      padding: 0 var(--sc-s-2);
      text-align: center;
      color: var(--sc-muted);
    }
  }
</style>
