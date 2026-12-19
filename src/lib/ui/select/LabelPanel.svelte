<!-- Label… (LayoutB.dc.html sxLab, inline under the actions, no dialog): Key (the categorical and boolean obs columns,
     then "New key…" with a name field), Label (free text, with the key's existing labels in a list under the chevron).
     Errors: "Key already exists · choose it from the list", "'is_doublet' is boolean · label must be True, False or
     empty"; an empty label clears to missing (muted hint). Apply runs the job "Label"; Cancel or Escape closes. -->
<script lang="ts">
  import { NEW_KEY, selectRun } from '../../state/selectRun.svelte';
  import Icon from '../Icon.svelte';

  let { disabled = false }: { disabled?: boolean } = $props();

  const f = $derived(selectRun.label);
  const chk = $derived(selectRun.check);
  const labels = $derived(selectRun.labels);
  const hasKey = $derived(!!f && !!f.key && f.key !== NEW_KEY);
</script>

{#if f && chk}
  <div class="lab" role="group" aria-label="Label cells">
    <label class="fl">
      Key
      <select name="select-label-key" class="field" data-sc="field" value={f.key} onchange={(e) => selectRun.setLabel({ key: e.currentTarget.value, label: '', menu: false })} {disabled}>
        <option value="">Choose a key</option>
        {#each selectRun.keys as k (k)}<option value={k}>{k}</option>{/each}
        <option value={NEW_KEY}>New key…</option>
      </select>
    </label>
    {#if chk.isNew}
      <label class="fl">
        New key name
        <input
          name="select-label-new-key"
          class="field"
          class:bad={chk.errOn === 'key'}
          data-sc="field"
          type="text"
          value={f.newKey}
          oninput={(e) => selectRun.setLabel({ newKey: e.currentTarget.value })}
          placeholder="Column name"
          spellcheck="false"
          autocomplete="off"
          {disabled}
        />
        {#if chk.errOn === 'key'}<span class="err" role="alert"><Icon name="circle-alert" size={14} /><span>{chk.err}</span></span>{/if}
      </label>
    {/if}
    <div class="fl">
      <label for="sx-label">Label</label>
      <span class="combo">
        <input
          id="sx-label"
          class="field"
          class:bad={chk.errOn === 'label'}
          data-sc="field"
          type="text"
          value={f.label}
          oninput={(e) => selectRun.setLabel({ label: e.currentTarget.value })}
          placeholder="Label"
          spellcheck="false"
          autocomplete="off"
          {disabled}
        />
        {#if hasKey}
          <button
            type="button"
            data-sc="btn-icon"
            class="chev"
            aria-expanded={f.menu}
            aria-label="Existing labels"
            title="Existing labels"
            onclick={() => selectRun.setLabel({ menu: !f.menu })}
            {disabled}
          >
            <Icon name="chevron-down" size={16} />
          </button>
        {/if}
      </span>
      {#if f.menu && labels.length}
        <div class="menu" role="listbox" aria-label="Existing labels">
          {#each labels as l (l)}
            <button type="button" data-sc="row" role="option" aria-selected={l === f.label} onclick={() => selectRun.setLabel({ label: l, menu: false })}>{l}</button>
          {/each}
        </div>
      {/if}
      {#if chk.errOn === 'label'}<span class="err" role="alert"><Icon name="circle-alert" size={14} /><span>{chk.err}</span></span>{/if}
      {#if chk.hint}<span class="hint">{chk.hint}</span>{/if}
    </div>
    <div class="btns">
      <button type="button" class="btn" data-sc="btn-primary" disabled={disabled || !chk.canApply} onclick={() => void selectRun.applyLabel()}>Apply</button>
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => selectRun.toggleLabel()}>Cancel</button>
    </div>
  </div>
{/if}

<style>
  .lab {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-insp-data-bg, transparent);
  }
  .fl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .fl .field {
    font-weight: var(--sc-fw-regular);
  }
  .field.bad {
    border-color: var(--sc-danger);
  }
  .combo {
    position: relative;
    display: block;
  }
  .combo .field {
    padding-right: var(--sc-h-md);
  }
  .chev {
    position: absolute;
    right: 0;
    top: 0;
    width: var(--sc-h-md);
    height: var(--sc-h-md);
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .menu {
    max-height: 112px;
    overflow: auto;
    scrollbar-gutter: stable;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
  }
  .menu button {
    display: block;
    width: 100%;
    box-sizing: border-box;
    min-height: 28px;
    padding: 0 var(--sc-s-2);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    text-align: left;
    cursor: pointer;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
  .err {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    line-height: var(--sc-lh-snug);
    color: var(--sc-danger-ink);
  }
  .err :global(svg) {
    margin-top: 1px;
    flex: 0 0 auto;
  }
  .hint {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .btns {
    display: flex;
    gap: var(--sc-s-2);
  }
</style>
