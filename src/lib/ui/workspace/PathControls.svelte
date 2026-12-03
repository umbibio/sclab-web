<!-- Guided Pseudotime's path, at the top of its panel (StepPanel.dc.html `pseudotime` draw row; design owner: "Path:
     Draw / Auto" first). Draw: Start drawing on the main plot (it switches to "Use representation"), a line naming the
     path drawn; Auto: a closed path fitted around the cells, no drawing. Locked while a step runs and in view only. -->
<script lang="ts">
  import { componentName } from '../../state/plots.svelte';
  import { parsePath, pseudotime } from '../../state/pseudotime.svelte';
  import Icon from '../Icon.svelte';

  let { key }: { key: string } = $props();

  const mode = $derived(pseudotime.mode(key));
  const guide = $derived(pseudotime.guide(key));
  const lock = $derived(pseudotime.lockReason());
  const drawingHere = $derived(pseudotime.drawing?.key === key);
  const busyElsewhere = $derived(!!pseudotime.drawing && !drawingHere);
  const basisWhy = $derived(pseudotime.basisProblem(key));
  const startWhy = $derived(lock || basisWhy || (busyElsewhere ? 'Drawing a path' : ''));
  const axes = (basis: string, dims: [number, number]) => `${componentName(basis, dims[0])} × ${componentName(basis, dims[1])}`;
  const line = $derived.by(() => {
    if (drawingHere) return 'Drawing on the plot';
    if (!guide) return '';
    const where = axes(guide.basis, guide.dims);
    if (guide.path === 'auto') return `Closed path around the cells · ${where}`;
    const pts = parsePath(guide.path).flat();
    // a stroke that ended near its start was snapped onto it: the path is closed
    const closed = pts.length > 3 && pts[0][0] === pts.at(-1)![0] && pts[0][1] === pts.at(-1)![1];
    return `Drawn · ${closed ? 'closed · ' : ''}${pts.length} points · ${where}`;
  });
</script>

<div class="path">
  <div class="head">
    <span class="lab" id="path-{key}">Path</span>
    <div class="seg" role="radiogroup" aria-labelledby="path-{key}">
      {#each [['draw', 'Draw'], ['auto', 'Auto']] as [m, label] (m)}
        <button
          type="button"
          role="radio"
          data-sc="seg"
          class:on={mode === m}
          aria-checked={mode === m}
          disabled={!!lock}
          title={lock || undefined}
          onclick={() => pseudotime.setMode(key, m as 'draw' | 'auto')}>{label}</button
        >
      {/each}
    </div>
  </div>
  {#if mode === 'draw' && !drawingHere}
    <div class="row">
      <button type="button" class="btn" data-sc="btn-secondary" disabled={!!startWhy} title={startWhy || undefined} onclick={() => pseudotime.start(key)}>
        <Icon name={startWhy ? 'lock' : 'pen'} size={16} />
        Start drawing
      </button>
    </div>
  {/if}
  {#if line}
    <p class="cap">
      {#if mode === 'auto'}<Icon name="route" size={14} />{/if}
      <span>{line}</span>
    </p>
  {/if}
</div>

<style>
  .path {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding-bottom: var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .lab {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(64px, 1fr));
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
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
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button:disabled {
    cursor: not-allowed;
    color: var(--sc-faint);
  }
  .seg button.on:disabled {
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
  }
  .row {
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .cap {
    margin: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
