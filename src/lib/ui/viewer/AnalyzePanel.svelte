<!-- The viewer tier's Analyze tab (sclab-web-mockups/embed-viewer/SPEC.md §3.3, §3.4, §3.10; viewer/analyze.svelte.ts):
     the tag and "Results stay in this page · never saved"; DE | Gene list score, one form at a time; the estimate above
     Run ("· Python starts first, about 20 s" while Python isn't running); Run queued as "Starting Python…" (a second
     click cancels it); Python failed: Run off with "Needs Python · it didn't start" (a dropped queued run: that line
     with Retry), the estimate without "Python starts first". While a run goes: its strip,
     "Running · 1:23" and Close (§3.4), with "Close this analysis?". Opening the tab is a hint: Python starts. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { selection } from '../../state/selection.svelte';
  import { ALL, analyze as A, DE_METHODS, estimateSecs, estimateText, LONG_RUN_SECS, parseGenes, REST } from '../../viewer/analyze.svelte';
  import { python, needsPython } from '../../viewer/python.svelte';
  import { VIEWER_TEXT as T } from '../../viewer/text';
  import Icon from '../Icon.svelte';
  import ViewerDialog from './ViewerDialog.svelte';

  // opening Analyze is a hint (SPEC §3.10)
  onMount(() => python.hint());

  const s = $derived(dataset.summary);
  const cats = $derived((s?.obs ?? []).filter((c) => c.kind === 'categorical'));
  const layers = $derived(['X', ...(s?.layers ?? []).filter((l) => l !== 'X')]);
  const selCount = $derived(selection.current?.count ?? 0);

  // Group by's groups (the reader answers at once)
  let groups = $state<string[]>([]);
  $effect(() => {
    const col = A.groupBy;
    groups = [];
    if (!col) return;
    let live = true;
    runtime.backend
      .call('columns.categories', { axis: 'obs', column: col })
      .then((r) => live && (groups = r.categories.map((c) => c.name)))
      .catch(() => {});
    return () => (live = false);
  });
  $effect(() => {
    if (!A.groupBy && cats.length) A.groupBy = cats[0].name;
  });

  // the genes found (var names; case ignored when not exact)
  let varNames = $state.raw<string[] | null>(null);
  $effect(() => {
    const js = python.lazy?.js;
    if (!js || varNames) return;
    void js.varNames().then((v) => (varNames = v)).catch(() => {});
  });
  const asked = $derived(parseGenes(A.genesText));
  const match = $derived.by(() => {
    if (!varNames || !asked.length) return null;
    const exact = new Set(varNames);
    const lower = new Map(varNames.map((g) => [g.toLowerCase(), g]));
    const found: string[] = [];
    const missing: string[] = [];
    for (const g of asked) {
      const hit = exact.has(g) ? g : lower.get(g.toLowerCase());
      if (hit) found.push(hit);
      else missing.push(g);
    }
    return { found, missing };
  });

  const cells = $derived(s?.n_obs ?? 0);
  const genes = $derived(s?.n_vars ?? 0);
  const off = $derived(A.offReason(s ?? null, match ? match.found.length : asked.length ? 1 : 0));
  const secs = $derived(estimateSecs(A.form, cells, genes, !!s?.lazy));
  const long = $derived(secs > LONG_RUN_SECS);
  /** over the memory cap: the estimate line says the refusal (no time for a run that can't happen) */
  const tooBig = $derived(off === T.tooLargeAnalyze);
  // "· Python starts first" only while it may still start
  const estimate = $derived(tooBig ? T.tooLargeAnalyze : estimateText(secs) + (long ? T.longRun : '') + (python.ready || python.failed ? '' : T.pyFirst));
  /** Python didn't start: Run is off with its reason (SPEC §3.10); a dropped queued run shows the line and Retry */
  const pyOff = $derived(python.failed && !A.queued);
  const offWhy = $derived(pyOff ? T.needsPy : off);

  const run = () => A.run(groups.length, match?.found);

  // the close dialog: Esc is Keep running (ViewerDialog's onclose); the focus goes back to Close (ViewerDialog)
</script>

<div class="az" data-analyze>
  <p class="mark" title={T.temporaryTip}><span class="tag" data-temp-tag>{T.temporary}</span>{T.stayInPage}</p>

  {#if A.running}
    <div class="strip" data-run-strip>
      <div class="row">
        <span class="spin" aria-hidden="true"><Icon name="loader-circle" size={14} /></span>
        <strong class="grow">{A.running.name}</strong>
        <span class="tag" title={T.temporaryTip}>{T.temporary}</span>
      </div>
      <div class="row">
        <span class="grow" data-run-time>{T.runningFor(A.secs)}</span>
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-run-close onclick={() => (A.asking = true)}>{T.close}</button>
      </div>
      <p class="muted">{T.cantStop}</p>
      <p class="muted">{T.plotsWait}</p>
    </div>
  {/if}

  <div class="seg" role="radiogroup" aria-label={T.analyze}>
    <button type="button" role="radio" data-sc="seg" aria-checked={A.form === 'de'} class:on={A.form === 'de'} onclick={() => (A.form = 'de')}>{T.de}</button>
    <button type="button" role="radio" data-sc="seg" aria-checked={A.form === 'score'} class:on={A.form === 'score'} onclick={() => (A.form = 'score')}>{T.score}</button>
  </div>

  {#if A.form === 'de'}
    <div class="lab">
      <span id="az-compare">{T.compare}</span>
      <div class="seg" role="radiogroup" aria-labelledby="az-compare">
        <button type="button" role="radio" data-sc="seg" aria-checked={A.compare === 'selection'} class:on={A.compare === 'selection'} onclick={() => (A.compare = 'selection')}>{T.selVsRest}</button>
        <button type="button" role="radio" data-sc="seg" aria-checked={A.compare === 'groups'} class:on={A.compare === 'groups'} onclick={() => (A.compare = 'groups')}>{T.groups}</button>
      </div>
    </div>
    {#if A.compare === 'selection'}
      {#if selCount}<p class="line" data-az-selection>{T.selection(selCount)}</p>{/if}
    {:else}
      <label class="lab"
        >{T.groupBy}
        <select class="field" data-sc="field" name="az-groupby" value={A.groupBy} onchange={(e) => ((A.groupBy = e.currentTarget.value), (A.group = ''), (A.reference = REST))}>
          {#each cats as c (c.name)}<option value={c.name}>{c.name}</option>{/each}
        </select>
      </label>
      <label class="lab"
        >{T.group}
        <select class="field" data-sc="field" name="az-group" value={A.group} onchange={(e) => (A.group = e.currentTarget.value)}>
          <option value="" disabled>{T.chooseGroup}</option>
          <option value={ALL}>{T.allGroups}</option>
          {#each groups as g (g)}<option value={g}>{g}</option>{/each}
        </select>
      </label>
      <label class="lab"
        >{T.reference}
        <select class="field" data-sc="field" name="az-reference" value={A.reference} onchange={(e) => (A.reference = e.currentTarget.value)}>
          <option value={REST}>{T.rest}</option>
          {#each groups.filter((g) => g !== A.group) as g (g)}<option value={g}>{g}</option>{/each}
        </select>
      </label>
    {/if}
    <div class="two">
      <label class="lab"
        >{T.method}
        <select class="field" data-sc="field" name="az-method" value={A.method} onchange={(e) => (A.method = e.currentTarget.value as typeof A.method)}>
          {#each DE_METHODS as m (m)}<option value={m}>{m}</option>{/each}
        </select>
      </label>
      <label class="lab"
        >{T.layer}
        <select class="field" data-sc="field" name="az-layer" value={A.layer} onchange={(e) => (A.layer = e.currentTarget.value)}>
          <option value="">{T.defaultLayer}</option>{#each layers as l (l)}<option value={l}>{l}</option>{/each}
        </select>
      </label>
    </div>
  {:else}
    <label class="lab"
      >{T.genes}
      <textarea class="field genes" data-sc="field" name="az-genes" rows="5" placeholder={T.genesPlaceholder} bind:value={A.genesText}></textarea>
    </label>
    {#if match}<p class="line" data-az-match>{T.genesFound(match.found.length, asked.length, match.missing)}</p>{/if}
    <div class="two">
      <label class="lab"
        >{T.name}
        <input class="field" data-sc="field" name="az-name" placeholder={A.autoScoreName} bind:value={A.scoreName} />
      </label>
      <label class="lab"
        >{T.layer}
        <select class="field" data-sc="field" name="az-layer" value={A.layer} onchange={(e) => (A.layer = e.currentTarget.value)}>
          <option value="">{T.defaultLayer}</option>{#each layers as l (l)}<option value={l}>{l}</option>{/each}
        </select>
      </label>
    </div>
  {/if}

  <p class="line est" class:long={long && !tooBig} data-az-estimate>{estimate}</p>
  {#if A.dropped}
    <div class="row" data-az-failed>
      <span class="grow fail">{T.needsPy}</span>
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => A.retry()}>{T.retry}</button>
    </div>
  {:else}
    <div class="run">
      <button
        type="button"
        class="btn"
        data-sc="btn-primary"
        data-az-run={A.queued ? 'queued' : 'run'}
        aria-disabled={!A.queued && !!offWhy}
        title={A.queued ? undefined : offWhy || undefined}
        use:needsPython
        onclick={() => !(offWhy && !A.queued) && run()}
      >
        {#if A.queued}<span class="spin" aria-hidden="true"><Icon name="loader-circle" size={14} /></span>{T.startingPy}{:else}{T.run}{/if}
      </button>
      {#if off && !tooBig && !pyOff && !A.queued}<span class="muted" data-az-off>{off}</span>{/if}
    </div>
  {/if}
</div>

{#if A.asking && A.running}
  <ViewerDialog id="vw-close-run" title={T.closeTitle} width={440} onclose={() => (A.asking = false)}>
    <p>{T.closeBody(A.running.name)}</p>
    <p class="muted">{T.closeLost}</p>
    <div class="foot">
      <button type="button" class="btn" data-sc="btn-secondary" data-close-keep onclick={() => (A.asking = false)}>{T.keepRunning}</button>
      <button type="button" class="btn" data-sc="btn-primary" data-close-restart onclick={() => void A.closeAndRestart()}>{T.closeRestart}</button>
    </div>
  </ViewerDialog>
{/if}

<style>
  .az {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3) var(--sc-s-4);
    font-size: var(--sc-fs-md);
  }
  .mark {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    margin: 0;
    color: var(--sc-muted);
  }
  .tag {
    padding: 0 var(--sc-s-1-5);
    border: 1px dashed var(--sc-line-strong);
    border-radius: var(--sc-r-sm);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .strip {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px dashed var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
  }
  .strip p {
    margin: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .grow {
    flex: 1 1 auto;
    min-width: 0;
  }
  .lab {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sc-s-2);
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    /* the app's segmented control: on = ink (tokens.css) */
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .genes {
    resize: vertical;
    font-family: inherit;
  }
  .line {
    margin: 0;
    color: var(--sc-muted);
  }
  .est.long {
    color: var(--sc-warn-ink);
  }
  .run {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .run [aria-disabled='true'] {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .muted {
    color: var(--sc-muted);
  }
  .fail {
    color: var(--sc-danger-ink);
  }
  .spin {
    display: inline-flex;
    animation: az-spin 1s linear infinite;
  }
  @keyframes az-spin {
    to {
      transform: rotate(360deg);
    }
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-3);
  }
</style>
