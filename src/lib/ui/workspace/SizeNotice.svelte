<!-- Size check after QC (StepPanel.dc.html "hasSize", LayoutB sizeAct): an inline warning on the QC panel and the next
     step's panel, never a modal. Subsample to 20k runs sclab's Subsample step (History entry, off-row chip),
     Keep only HVGs turns on Preprocess's option and estimates again, Continue anyway dismisses it, Use a kernel opens
     Settings → Backend with the kernel form. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { sizeCheck,SUBSAMPLE_N, SUBSAMPLE_STEP } from '../../state/sizecheck.svelte';
  import { steps } from '../../state/steps.svelte';
  import { kernelUi } from '../../state/kernel.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';

  const sub = $derived(steps.items.find((i) => i.step.name === SUBSAMPLE_STEP && i.step.available));
  const off = $derived(steps.busy || ui.viewOnly);

  function subsample() {
    if (!sub || off) return;
    steps.offId = sub.key; // its chip right of All steps; the panel stays where it is
    steps.run(sub.key, '', { n: SUBSAMPLE_N });
  }

  /** Preprocess's "Keep only HVGs" (a value the user set), then the check again: the notice stays if still near. */
  async function keepHvgs() {
    if (off || !(await steps.keepOnlyHvgs())) return;
    toasts.push('info', 'Preprocess · keep only HVGs on');
    // the notice may go: a muted line stays in its place until Preprocess has run (StepPanel)
    sizeCheck.markHvg(dataset.summary?.history.length ?? 0, steps.schema(steps.hvgKey)?.description ?? 'Preprocess');
    await sizeCheck.recheck();
  }
</script>

<div class="notice" role="status">
  <div class="head">
    <Icon name="triangle-alert" size={16} style="flex:0 0 auto;margin-top:1px;color:var(--sc-warn)" />
    <span>{sizeCheck.notice}</span>
  </div>
  <div class="acts">
    {#if sub}
      <button type="button" class="btn btn-sm" data-sc={off ? undefined : 'btn-secondary'} disabled={off} title={steps.busy ? 'Locked while running' : undefined} onclick={subsample}>
        Subsample to 20k
      </button>
    {/if}
    {#if steps.canKeepHvgs}
      <button
        type="button"
        class="btn btn-sm"
        data-sc={off ? undefined : 'btn-secondary'}
        disabled={off}
        title={steps.busy ? 'Locked while running' : 'Other genes are dropped for this session · DE and gene plots see only kept genes'}
        onclick={keepHvgs}
      >
        Keep only HVGs
      </button>
    {/if}
    <button type="button" class="btn btn-sm ghost" data-sc="btn-ghost" onclick={() => sizeCheck.continue()}>Continue anyway</button>
    <button type="button" class="link" data-sc="link" onclick={() => kernelUi.useKernel()}>Use a kernel</button>
  </div>
</div>

<style>
  .notice {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-warn-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-snug);
  }
  .head {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .ghost {
    background: transparent;
    color: var(--sc-ink);
  }
  .link {
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    font: inherit;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
</style>
