<!-- Doublet detection's Methods (docs/contracts/doublet-multi.md): a checkbox per method with its muted note, "Install…" on
     one that isn't installed (its checkbox disabled), then one collapsible "<method> options" section per checked method
     (open with one method checked, collapsed with several; "· 2 changed" when some options differ from the defaults).
     Each checked method is one run of the job (steps.run); the panel's Run reads its reason with none checked. -->
<script lang="ts">
  import type { ParamSchema } from '../../backend';
  import { detMethods } from '../../state/detMethods.svelte';
  import { DET_TEXT } from '../../state/doubletMulti';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';
  import ParamField from './ParamField.svelte';

  /** `name`: the step's item key; `locked`: fields are off (a job runs, view only) */
  let { name, locked }: { name: string; locked: boolean } = $props();

  const loaded = $derived(detMethods.loaded(name));
  const views = $derived(detMethods.views(name));
  const checked = $derived(steps.detChecked(name));
  const options = $derived((steps.schema(name)?.params ?? []).filter((q) => q.name !== 'flavor') as ParamSchema[]);

  function toggle(m: string, on: boolean) {
    steps.setDetChecked(name, on ? [...checked, m] : checked.filter((x) => x !== m));
  }
</script>

<div class="methods" role="group" aria-labelledby="det-{name}-label" data-det-methods>
  <span id="det-{name}-label" class="lbl">{DET_TEXT.label}</span>
  {#if !loaded}
    <p class="muted">Loading…</p>
  {:else}
    {#each views as v (v.method)}
      <div class="m" data-method={v.method}>
        <label class="row" class:off={!v.available}>
          <input type="checkbox" class="cb" name="det-{name}-{v.method}" value={v.method} checked={checked.includes(v.method)} disabled={locked || !v.available} onchange={(e) => toggle(v.method, e.currentTarget.checked)} />
          <span class="text"><span class="name">{v.method}</span><span class="note" data-det-note>{v.note.slice(v.method.length)}</span></span>
        </label>
        {#if !v.available && v.install}
          <button type="button" class="link" data-sc="link" data-det-install={v.method} disabled={locked || steps.busy} onclick={() => void steps.installMethod(name, v.method)}>{DET_TEXT.install}</button>
        {/if}
      </div>
    {/each}
  {/if}
</div>

{#each checked as m (m)}
  {@const ps = detMethods.panel(name, m)}
  {@const open = detMethods.isOpen(name, m, checked.length)}
  {@const changed = detMethods.changed(name, m)}
  {@const set = detMethods.options(name, m)}
  {#if ps}
    <div class="sect" role="group" aria-label={DET_TEXT.options(m)} data-det-section={m}>
      <button type="button" class="morebtn" aria-expanded={open} onclick={() => detMethods.toggle(name, m, checked.length)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
        {DET_TEXT.options(m)}{DET_TEXT.changed(changed)}
      </button>
      {#if open}
        {#each options as p (p.name)}
          {#if ps.params[p.name]}
            <ParamField step="{name}-{m}" {p} ps={ps.params[p.name]} value={p.name in set ? set[p.name] : ps.params[p.name].value} {locked} onchange={(v) => steps.setDetOption(name, m, p.name, v)} />
          {/if}
        {/each}
      {/if}
    </div>
  {/if}
{/each}

<style>
  .methods {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
  }
  .m {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .row {
    display: inline-flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    cursor: pointer;
  }
  .row.off {
    cursor: default;
  }
  .cb {
    flex: 0 0 auto;
    align-self: center;
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--sc-ink);
    cursor: inherit;
  }
  .name {
    color: var(--sc-ink);
  }
  .off .name {
    color: var(--sc-muted);
  }
  .note {
    color: var(--sc-muted);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .link:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .sect {
    display: flex;
    flex-direction: column;
    gap: var(--sc-field-gap);
  }
  .morebtn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .morebtn:hover {
    color: var(--sc-ink);
  }
</style>
