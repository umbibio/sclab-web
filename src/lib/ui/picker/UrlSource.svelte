<!-- URL tab (Picker.dc.html): field and Check URL, the four checks, then format, data path and size. -->
<script lang="ts">
  import { MTX_ROLES, ROLE_LABEL, standardName } from '../../storage/mtx';
  import { fmtSize } from '../../state/clock.svelte';
  import { fmtLong, picker } from '../../state/picker.svelte';
  import Icon from '../Icon.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';

  const checks = $derived(picker.checks);
  const isMtx = $derived(picker.parts.fmt === 'mtx');
  const view = $derived(picker.mtxView);
  /** a folder URL after probing: the chosen files, for the Size fact */
  const mtxSize = $derived.by(() => {
    const m = view?.model;
    if (!m) return 'Known after checking';
    const found = m.roles.filter((r) => r.value).length;
    const known = m.bytes > 0 ? fmtSize(m.bytes) : 'Size not reported';
    return found < 3 ? `${known} (${found} of 3 files)` : known;
  });
  const facts = $derived(
    picker.urlOk && picker.parts.fmt
      ? [
          { label: 'Detected format', value: fmtLong(picker.parts.fmt, picker.parts.path) },
          {
            label: 'Data path',
            value: picker.parts.fmt === 'zarr' ? 'View only · read in place · load to compute' : isMtx ? 'Compute · loads into memory' : 'Compute (all steps)',
          },
          { label: 'Size', value: isMtx ? mtxSize : picker.urlSize },
        ]
      : [],
  );
  /** roles probing didn't find: plain https has no listing, so only standard names (or typed ones) are tried */
  const probed = $derived(isMtx && !!picker.urlMtx && !picker.urlMtx.error);
  const someMissing = $derived(probed && picker.urlMtx!.missing.length > 0);

  // check a well-formed URL shortly after typing stops (a folder URL: and after the file names change)
  $effect(() => {
    void picker.urlText;
    void picker.urlNames.matrix;
    void picker.urlNames.features;
    void picker.urlNames.barcodes;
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
      name="picker-url"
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
  <span class="hint"><GlossaryText text="https:// link to .h5ad (plain or gzip), 10x .h5, .zarr, or a 10x mtx folder" /></span>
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

{#if isMtx}
  <div class="names">
    {#if someMissing}
      <span class="hint">No listing over https · only standard file names</span>
    {/if}
    <button type="button" class="btn btn-sm disc" data-sc="btn-quiet" aria-expanded={picker.urlNamesOpen} onclick={() => (picker.urlNamesOpen = !picker.urlNamesOpen)}>
      <Icon name={picker.urlNamesOpen ? 'chevron-down' : 'chevron-right'} size={16} />
      Other file names
    </button>
    {#if picker.urlNamesOpen}
      <div class="namebox">
        <div class="namefields">
          {#each MTX_ROLES as r (r)}
            <label class="lbl">
              {ROLE_LABEL[r]}
              <input name="picker-url-name-{r}" class="field mono" data-sc="field" type="text" spellcheck="false" placeholder={standardName(r, {})} bind:value={picker.urlNames[r]} onkeydown={onKey} />
            </label>
          {/each}
        </div>
        <span class="hint">File names in this folder · empty uses the standard name</span>
      </div>
    {/if}
  </div>
{/if}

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
  .names {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .disc {
    align-self: flex-start;
    margin-left: calc(-1 * var(--sc-s-1));
    padding: 0 var(--sc-s-1);
    color: var(--sc-ink-2);
  }
  .namebox {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    background: var(--sc-surface-2);
    border-radius: var(--sc-r-md);
  }
  .namefields {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .namefields .lbl {
    flex: 1 1 180px;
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
