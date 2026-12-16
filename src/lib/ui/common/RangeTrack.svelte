<!-- The Select tab's number slider (LayoutB.dc.html sxVals): a rail over the column's range, the chosen span filled, and
     a handle per bound (drag, or arrow keys: 1% of the range, at least one step of the shown decimals). Two handles
     (`lo` and `hi`), or one: `lo` alone fills to the end (at least), `hi` alone from the start (at most). Used by the
     Select tab's number cards and the Keep / Drop slot panel. -->
<script lang="ts">
  import { fmtNum } from '../../plot/select';

  let {
    range,
    lo = null,
    hi = null,
    dp,
    name,
    disabled = false,
    onset,
  }: {
    /** the column's [min, max] */
    range: [number, number];
    /** the bounds shown; null: no handle */
    lo?: number | null;
    hi?: number | null;
    /** decimals shown (the column's precision) */
    dp: number;
    /** the column's name (the handles' labels: "Minimum total_counts") */
    name: string;
    disabled?: boolean;
    onset: (which: 'lo' | 'hi', value: number) => void;
  } = $props();

  let track = $state<HTMLDivElement>();
  const pct = (x: number) => ((x - range[0]) / (range[1] - range[0] || 1)) * 100;
  const step = $derived(10 ** -dp);
  const from = $derived(lo ?? range[0]);
  const to = $derived(hi ?? range[1]);

  function thumbDown(e: PointerEvent, which: 'lo' | 'hi') {
    if (disabled || e.button !== 0 || !track) return;
    e.preventDefault();
    const r = track.getBoundingClientRect();
    const [a, z] = range;
    const move = (ev: PointerEvent) => onset(which, a + Math.min(1, Math.max(0, (ev.clientX - r.left) / (r.width || 1))) * (z - a));
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }
  function thumbKey(e: KeyboardEvent, which: 'lo' | 'hi') {
    if (disabled) return;
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const d = Math.max((range[1] - range[0]) / 100, step);
    onset(which, (which === 'lo' ? from : to) + dir * d);
  }
</script>

<div class="track" bind:this={track}>
  <span class="rail" aria-hidden="true"></span>
  <span class="fill" aria-hidden="true" style="left:{pct(from).toFixed(2)}%;width:{Math.max(0, pct(to) - pct(from)).toFixed(2)}%"></span>
  {#each [['lo', lo, 'Minimum'], ['hi', hi, 'Maximum']] as const as [which, v, word] (which)}
    {#if v != null}
      <span
        class="thumb"
        role="slider"
        tabindex={disabled ? -1 : 0}
        aria-label="{word} {name}"
        aria-valuemin={range[0]}
        aria-valuemax={range[1]}
        aria-valuenow={v}
        aria-valuetext={fmtNum(v, dp)}
        aria-disabled={disabled}
        style="left:{pct(v).toFixed(2)}%"
        onpointerdown={(e) => thumbDown(e, which)}
        onkeydown={(e) => thumbKey(e, which)}
      ></span>
    {/if}
  {/each}
</div>

<style>
  .track {
    position: relative;
    height: 20px;
    margin: 0 var(--sc-s-2);
    touch-action: none;
  }
  .rail,
  .fill {
    position: absolute;
    top: 8px;
    height: 4px;
    border-radius: 2px;
  }
  .rail {
    left: 0;
    right: 0;
    background: var(--sc-gray-5);
  }
  .fill {
    background: var(--sc-ink);
  }
  .thumb {
    position: absolute;
    top: 2px;
    width: 16px;
    height: 16px;
    margin-left: -8px;
    box-sizing: border-box;
    border-radius: 50%;
    background: var(--sc-surface);
    border: 2px solid var(--sc-ink);
    cursor: grab;
    touch-action: none;
  }
  .thumb[aria-disabled='true'] {
    cursor: default;
    border-color: var(--sc-faint);
  }
</style>
