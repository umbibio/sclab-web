<!-- Memory meter (TopBar.dc.html): always visible, from the backend's `memory` events. -->
<script lang="ts">
  import { runtime } from '../../state/runtime.svelte';
  import Icon from '../Icon.svelte';

  const GB = 2 ** 30;
  /** "1.1", "4" */
  const gb = (b: number) => (b / GB).toFixed(1).replace(/\.0$/, '');
  const mem = $derived(runtime.memory);
  const pct = $derived(mem && mem.limit > 0 ? Math.min(100, (mem.used / mem.limit) * 100) : 0);
  const text = $derived(mem ? `${gb(mem.used)} / ${gb(mem.limit)} GB` : '– / – GB');
  const tip = $derived(mem ? `browser: ${text} (WebAssembly limit)` : 'Memory use not reported yet');
</script>

<span class="mem" title={tip}>
  <Icon name="memory-stick" size={16} />
  <span class="track" role="meter" aria-label="Memory" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
    <span class="bar" style="width:{pct}%"></span>
  </span>
  <span class="text">{text}</span>
</span>

<style>
  .mem {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-top-ink-2);
    white-space: nowrap;
  }
  .track {
    display: block;
    flex: 0 0 auto;
    width: 64px;
    height: 4px;
    border-radius: 2px;
    background: var(--sc-run-track);
    overflow: hidden;
  }
  .bar {
    display: block;
    height: 4px;
    background: var(--sc-top-ok);
  }
  .text {
    color: var(--sc-top-ink);
  }
</style>
