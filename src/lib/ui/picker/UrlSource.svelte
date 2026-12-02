<!-- URL tab (Picker.dc.html): field and Check URL, the four checks, then format, data path and size. -->
<script lang="ts">
  import { FMT_LONG, picker } from '../../state/picker.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';

  const checks = $derived(picker.checks);
  const facts = $derived(
    picker.urlOk && picker.parts.fmt
      ? [
          { label: 'Detected format', value: FMT_LONG[picker.parts.fmt] },
          { label: 'Data path', value: picker.parts.fmt === 'zarr' ? 'View only · read in place · load to compute' : 'Compute (all steps)' },
          { label: 'Size', value: picker.urlSize },
        ]
      : [],
  );

  // check a well-formed URL shortly after typing stops
  $effect(() => {
    void picker.urlText;
    picker.autoCheck();
  });

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') picker.checkUrl();
  }
</script>

<label class="lbl">
  Dataset URL
  <span class="row">
    <input
      class="field mono"
      data-sc="field"
      type="url"
      placeholder="https://host/path/data.h5ad"
      spellcheck="false"
      bind:value={picker.urlText}
      onkeydown={onKey}
    />
    <button type="button" class="btn" data-sc="btn-secondary" disabled={!picker.parts.ok || picker.busy} onclick={() => picker.checkUrl()}>
      Check URL
    </button>
  </span>
  <span class="hint">https:// link to .h5ad, 10x .h5 or .zarr</span>
</label>

<ul class="checks" aria-label="URL checks">
  {#each checks as c (c.name)}
    <li class:failed={c.st === 'failed'}>
      <span class="ico"><StatusIcon st={c.st} /></span>
      <strong>{c.name}</strong>
      <span class="msg">{c.msg}</span>
    </li>
  {/each}
</ul>

{#if facts.length}
  <dl class="facts">
    {#each facts as f (f.label)}
      <div>
        <dt>{f.label}</dt>
        <dd>{f.value}</dd>
      </div>
    {/each}
  </dl>
{/if}

<style>
  .lbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .row input {
    flex: 1 1 320px;
    width: auto;
  }
  .hint {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .checks {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .checks li {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-1) var(--sc-s-2);
    border-radius: var(--sc-r-md);
  }
  .checks li.failed {
    background: var(--sc-danger-soft);
  }
  .ico {
    display: flex;
    flex: 0 0 auto;
    padding-top: 2px;
  }
  strong {
    flex: 0 0 82px;
    font-weight: var(--sc-fw-semibold);
  }
  .msg {
    flex: 1 1 240px;
    min-width: 0;
    color: var(--sc-ink-2);
    line-height: var(--sc-lh-body);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 0 var(--sc-s-4);
  }
  .facts div {
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  dt {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  dd {
    margin-top: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
  }
</style>
