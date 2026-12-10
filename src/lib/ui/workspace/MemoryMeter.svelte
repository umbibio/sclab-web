<!-- Memory meter (TopBar.dc.html): "1.2 / 4 GB", from the backend's `memory` events. Amber at 75 % of the limit,
     red at 90 %. Exact numbers in the tooltip. A Jupyter kernel: its memory against the cgroup limit, else against the
     host's memory ("shared host"); the tooltip lists the datasets in its memory ("pbmc-12k 1.1 GB · Bladder 2.0 GB"). -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { GB, MB } from '../../nb';
  import { datasets } from '../../state/datasets.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { gb as size } from '../../sizing';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';

  /** "1.2", "4" */
  const gb = (b: number) => (b / GB).toFixed(1).replace(/\.0$/, '');
  const mem = $derived(runtime.memory);
  const kernel = $derived(runtime.backend.kind === 'kernel');
  const host = $derived(kernel && mem?.source === 'host');
  const pct = $derived(mem && mem.limit > 0 ? Math.min(100, (mem.used / mem.limit) * 100) : 0);
  const level = $derived(pct >= 90 ? 'danger' : pct >= 75 ? 'warn' : 'ok');
  const text = $derived(mem ? `${gb(mem.used)} / ${gb(mem.limit)}\u00a0GB` : '– / –\u00a0GB');
  /** the datasets live in the kernel: "pbmc-12k 1.1 GB · Bladder 2.0 GB" */
  const live = $derived(kernel ? datasets.liveRecs.map((d) => `${d.name} ${size(d.bytes)}`).join(' · ') : '');
  const tip = $derived(
    !mem
      ? 'Not reported yet'
      : kernel
        ? `Kernel memory · ${text} · ${host ? 'host memory, shared' : 'cgroup limit'}${live ? ` · ${live}` : ''}`
        : `Browser memory · ${fmtInt(Math.round(mem.used / MB))} of ${fmtInt(Math.round(mem.limit / MB))}\u00a0MB · ${Math.round(pct)}% · WebAssembly limit`,
  );
</script>

<span class="mem {level}" class:narrow={ui.narrow} title={tip}>
  <Icon name="memory-stick" size={16} />
  <span class="track" role="meter" aria-label={kernel ? 'Kernel memory' : 'Memory'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
    <span class="bar" style="width:{pct}%"></span>
  </span>
  <span class="text">{text}</span>
  {#if host}<span class="host">shared host</span>{/if}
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
    background: var(--sc-top-track, var(--sc-run-track));
    overflow: hidden;
  }
  .narrow .track {
    width: 48px;
  }
  .bar {
    display: block;
    height: 4px;
    background: var(--sc-top-ok);
  }
  .text {
    color: var(--sc-top-ink);
  }
  .host {
    color: var(--sc-top-muted);
  }
  /* warn and danger use the bar's own amber and red (light on a dark bar) */
  .warn .bar {
    background: var(--sc-top-warn, var(--sc-warn));
  }
  .warn .text,
  .warn :global(svg) {
    color: var(--sc-top-warn, var(--sc-warn-ink));
  }
  .danger .bar {
    background: var(--sc-top-danger, var(--sc-danger));
  }
  .danger .text,
  .danger :global(svg) {
    color: var(--sc-top-danger, var(--sc-danger-ink));
  }
</style>
