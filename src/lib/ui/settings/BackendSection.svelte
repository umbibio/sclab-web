<!-- Settings → Backend (LayoutB.dc.html "Backend"): where Python runs. Segment Browser (Pyodide) | Jupyter kernel; the
     browser's card while it is in use, "Browser in use until connected" above the kernel form until Connect; a kernel
     in use shows its status in KernelConnect (Disconnect: back to the browser through runtime.switchBackend). The local
     app (served by Jupyter) has no segment, a read-only card. -->
<script lang="ts">
  import { gbText, kernelUi } from '../../state/kernel.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import { WASM_LIMIT } from '../../sizing';
  import KernelConnect from './KernelConnect.svelte';
  import RunningKernels from './RunningKernels.svelte';

  const local = kernelUi.local;
  const kernel = $derived(runtime.backend.kind === 'kernel');
  const shown = $derived(kernel ? 'kernel' : kernelUi.seg);
  const SEGS = [
    ['pyodide', 'Browser (Pyodide)'],
    ['kernel', 'Jupyter kernel'],
  ] as const;

  /** "sclab 0.5.0.dev37 · Pyodide 314.0.7 · memory limit 4 GB" */
  const browserLine = $derived.by(() => {
    const env = runtime.env;
    if (!env || kernel) return '';
    return [`sclab ${env.sclab}`, env.pyodide ? `Pyodide ${env.pyodide}` : `Python ${env.python}`, `memory limit ${gbText(WASM_LIMIT)}`].join(' · ');
  });

  function pick(id: 'pyodide' | 'kernel') {
    if (id === 'pyodide') {
      if (kernel) void kernelUi.disconnect();
      else kernelUi.seg = 'pyodide';
      return;
    }
    if (!kernel) kernelUi.seg = 'kernel';
  }
</script>

<section aria-labelledby="set-backend">
  <h3 id="set-backend">Backend</h3>
  {#if !local}
    <div role="radiogroup" aria-label="Backend" class="seg">
      {#each SEGS as [id, label] (id)}
        <button type="button" data-sc="seg" role="radio" aria-checked={shown === id} class:on={shown === id} disabled={!!runtime.switching} onclick={() => pick(id)}
          >{label}</button
        >
      {/each}
    </div>
  {/if}
  {#if runtime.switching === 'pyodide'}
    <!-- with a dataset the job card ("Moving to the browser") is the one title -->
    {#if !steps.job.dataset}<p class="muted" role="status">Switching to the browser</p>{/if}
  {:else if !local && !kernel && shown !== 'kernel'}
    <div role="status" class="card-line">
      <span class="ok-i" aria-hidden="true">✓</span>
      <div class="lines">
        <strong>Browser (Pyodide) · in use</strong>
        {#if browserLine}<span class="ver">{browserLine}</span>{/if}
      </div>
    </div>
  {:else if !local && !kernel}
    <p class="muted">Browser in use until connected</p>
  {/if}
  {#if local || kernel || shown === 'kernel'}
    <KernelConnect />
  {/if}
  {#if kernel && runtime.switching !== 'pyodide'}
    <RunningKernels />
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .seg {
    display: inline-flex;
    align-self: flex-start;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-left: 1px solid var(--sc-line-strong);
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .seg button:first-child {
    border-left: 0;
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .seg button:disabled {
    cursor: not-allowed;
  }
  .card-line {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
    color: var(--sc-ink);
    line-height: var(--sc-lh-body);
  }
  .ok-i {
    color: var(--sc-ok);
  }
  .lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .lines strong {
    font-weight: var(--sc-fw-semibold);
  }
  .ver {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
</style>
