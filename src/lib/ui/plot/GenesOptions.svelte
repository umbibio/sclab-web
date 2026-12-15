<!-- Inspector Plot tab while a Genes tab is active (GenePlot.dc.html, mode "options"): the display options, so the plot
     keeps the full width. By a category: Marks (Violins | Strip); for violins Box, Points, Width (% expressing | Equal),
     Whiskers (1.5 × IQR | 5–95%, off without Box). Along a number: Cells (Points | Density), Bins (Number 5–100; Equal
     width | Quantile), Fit (None | LOESS | Spline; one Smoothness slider, higher = smoother: LOESS's frac, the spline's
     roughness inverted on a log scale; Cyclic with its Period, off under LOESS; the 95% band). Spline and Cyclic as agreed
     with the design session 2026-12-09 (HANDOFF "Genes plot tab"; sclab 0.5.0.dev61). Expression scale (Linear | Log |
     Log (x+1)) for violins, box plots and trends (Mockups 2026-12-15). -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { LOESS_CYCLIC, smoothRough, splineSmooth, xKind, type GenesFit, type GenesOpts } from '../../state/genes';
  import { plots, type GenesTab } from '../../state/plots.svelte';
  import { SCALES, type AxisScale } from '../../plot/scale';
  import { SCALE_FIELD, SCALE_LABEL } from '../../plot/scaleText';

  let { tab }: { tab: GenesTab } = $props();

  const kind = $derived(xKind(dataset.summary, tab.x));
  const o = $derived(tab.o);
  const set = (p: Partial<GenesOpts>) => plots.genesSet(tab.id, { o: p });

  type Seg<T> = [T, string][];
  const MARKS: Seg<GenesOpts['mark']> = [
    ['violin', 'Violins'],
    ['strip', 'Strip'],
  ];
  const WIDTHS: Seg<GenesOpts['width']> = [
    ['pct', '% expressing'],
    ['equal', 'Equal'],
  ];
  const WHISKS: Seg<GenesOpts['whisk']> = [
    ['tukey', '1.5 × IQR'],
    ['pct', '5–95%'],
  ];
  const CELLS: Seg<GenesOpts['cellsAs']> = [
    ['points', 'Points'],
    ['density', 'Density'],
  ];
  const BINMODES: Seg<GenesOpts['binMode']> = [
    ['width', 'Equal width'],
    ['quantile', 'Quantile'],
  ];
  const YSCALES: Seg<AxisScale> = SCALES.map((v) => [v, SCALE_LABEL[v]]);
  const FITS: Seg<GenesFit> = [
    ['none', 'None'],
    ['loess', 'LOESS'],
    ['spline', 'Spline'],
  ];

  let binsText = $state('');
  $effect(() => {
    binsText = String(tab.o.bins);
  });
  function bins(v: string) {
    const n = parseInt(v, 10);
    if (Number.isNaN(n)) {
      binsText = String(o.bins);
      return;
    }
    const b = Math.min(100, Math.max(5, n));
    binsText = String(b);
    if (b !== o.bins) set({ bins: b });
  }

  // one Smoothness for both fits (higher = smoother): LOESS's frac (0.05–1); the spline's roughness inverted on a log
  // scale (0–1, roughness 1 in the middle)
  const spline = $derived(o.fit === 'spline');
  const smoothVal = $derived(spline ? splineSmooth(o.roughness) : o.smooth);
  const smoothText = $derived(smoothVal.toFixed(2).replace(/0$/, ''));
  function smooth(v: string) {
    const n = Number(v);
    if (spline) set({ roughness: smoothRough(n) });
    else set({ smooth: n });
  }
  /** Cyclic in effect: a period, not under LOESS */
  const cyclic = $derived(o.period != null && o.fit !== 'loess');

  let periodText = $state('');
  $effect(() => {
    periodText = tab.o.period == null ? '' : String(tab.o.period);
  });
  function period(v: string) {
    const n = Number(v);
    if (!v.trim() || !(n > 0)) {
      periodText = o.period == null ? '' : String(o.period);
      return;
    }
    if (n !== o.period) set({ period: n });
  }
</script>

{#snippet seg<T extends string>(label: string, opts: Seg<T>, cur: T, pick: (v: T) => void, off = false, offWhy = '')}
  <div class="seg" class:three={opts.length === 3} role="radiogroup" aria-label={label} title={off ? offWhy : undefined}>
    {#each opts as [v, l] (v)}
      <button type="button" role="radio" data-sc="seg" aria-checked={cur === v} class:on={cur === v} class:off disabled={off} onclick={() => cur !== v && pick(v)}>{l}</button>
    {/each}
  </div>
{/snippet}

<form class="pc" aria-label="Plot controls" onsubmit={(e) => e.preventDefault()}>
  <div class="headcol">
    <strong class="head">Plot</strong>
    <span class="sub">{plots.label(tab)}</span>
  </div>
  {#if kind}
    <div class="lab" role="group" aria-label={SCALE_FIELD.genes}>
      {SCALE_FIELD.genes}
      {@render seg(SCALE_FIELD.genes, YSCALES, o.yscale ?? 'linear', (v) => set({ yscale: v }))}
    </div>
  {/if}
  {#if kind === 'cat'}
    <fieldset>
      <legend>Marks</legend>
      {@render seg('Marks', MARKS, o.mark, (v) => set({ mark: v }))}
      {#if o.mark === 'violin'}
        <label class="check"><input name="genes-box" type="checkbox" checked={o.box} onchange={(e) => set({ box: e.currentTarget.checked })} /> Box</label>
        <label class="check"><input name="genes-points" type="checkbox" checked={o.points} onchange={(e) => set({ points: e.currentTarget.checked })} /> Points</label>
        <div class="lab" role="group" aria-label="Width">
          Width
          {@render seg('Width', WIDTHS, o.width, (v) => set({ width: v }))}
        </div>
        <div class="lab" role="group" aria-label="Whiskers">
          Whiskers
          {@render seg('Whiskers', WHISKS, o.whisk, (v) => set({ whisk: v }), !o.box)}
        </div>
      {/if}
    </fieldset>
  {:else if kind === 'num'}
    <fieldset>
      <legend>Cells</legend>
      {@render seg('Cells as', CELLS, o.cellsAs, (v) => set({ cellsAs: v }))}
    </fieldset>
    <fieldset>
      <legend>Bins</legend>
      <label class="lab"
        >Number
        <input name="genes-bins" class="field num" data-sc="field" type="number" min="5" max="100" step="1" value={binsText} onchange={(e) => bins(e.currentTarget.value)} />
      </label>
      {@render seg('Bin edges', BINMODES, o.binMode, (v) => set({ binMode: v }))}
    </fieldset>
    <fieldset>
      <legend>Fit</legend>
      {@render seg('Fit', FITS, o.fit, (v) => set({ fit: v }))}
      <label class="row"
        ><span class="rl">Smoothness</span>
        <input
          name="genes-smoothness"
          type="range"
          min={spline ? 0 : 0.05}
          max="1"
          step="0.05"
          value={smoothVal}
          disabled={o.fit === 'none'}
          aria-label="Smoothness"
          onchange={(e) => smooth(e.currentTarget.value)}
        />
        <span class="val mono">{smoothText}</span></label
      >
      <label class="check" title={o.fit === 'loess' ? LOESS_CYCLIC : undefined}
        ><input
          name="genes-cyclic"
          type="checkbox"
          checked={cyclic}
          disabled={o.fit === 'loess'}
          onchange={(e) => set({ period: e.currentTarget.checked ? (o.period ?? plots.periodOf(tab.x) ?? 1) : null })}
        /> Cyclic</label
      >
      {#if o.fit === 'loess'}<p class="why">{LOESS_CYCLIC}</p>{/if}
      {#if cyclic}
        <label class="row"
          ><span class="rl">Period</span>
          <input name="genes-period" class="field num" data-sc="field" type="number" min="0" step="any" value={periodText} onchange={(e) => period(e.currentTarget.value)} />
        </label>
      {/if}
      <label class="check"><input name="genes-band" type="checkbox" checked={o.band} disabled={o.fit === 'none'} onchange={(e) => set({ band: e.currentTarget.checked })} /> 95% band</label>
    </fieldset>
  {:else}
    <p class="none">Choose X</p>
  {/if}
</form>

<style>
  .pc {
    box-sizing: border-box;
    width: 100%;
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
    line-height: var(--sc-lh-snug);
  }
  .headcol {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .head {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
  }
  .sub {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .none {
    margin: 0;
    color: var(--sc-muted);
  }
  .why {
    margin: calc(-1 * var(--sc-s-2)) 0 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  legend {
    padding: 0 0 var(--sc-s-1);
    font-weight: var(--sc-fw-semibold);
  }
  .lab {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .num {
    width: 96px;
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg.three {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 0;
    padding: 0 var(--sc-s-1);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button.off {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    color: var(--sc-ink-2);
  }
  .rl {
    width: 88px;
    flex: 0 0 auto;
  }
  .row input[type='range'] {
    flex: 1 1 auto;
    min-width: 0;
    accent-color: var(--sc-ink);
  }
  .val {
    min-width: 36px;
    text-align: right;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .check {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    color: var(--sc-ink-2);
  }
  .check input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--sc-ink);
  }
</style>
