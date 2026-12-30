<!-- Label… (LayoutB.dc.html sxLab, inline under the actions, no dialog): Key (the categorical and boolean obs columns,
     then "New key…" with a name field). An existing key: Label (free text, with the key's labels in a list under the
     chevron, a categorical one's ending in "New category…"). A new key: Categories (one per row, Enter adds the next),
     Other cells and Apply to selection, with the line of counts (HANDOFF "Select tab: label categories and Invert").
     Errors: "Key already exists · choose it from the list", "'is_doublet' is boolean · label must be True, False or
     empty"; an empty label clears to missing (muted hint). Apply runs the job "Label"; Cancel or Escape closes. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { CAT_TEXT, countsLine, focusAfterRemove, MAX_CATS } from '../../state/labelCats';
  import { NEW_KEY, selectRun } from '../../state/selectRun.svelte';
  import { selection } from '../../state/selection.svelte';
  import Icon from '../Icon.svelte';

  let { disabled = false }: { disabled?: boolean } = $props();

  const f = $derived(selectRun.label);
  const chk = $derived(selectRun.check);
  const labels = $derived(selectRun.labels);
  const hasKey = $derived(!!f && !!f.key && f.key !== NEW_KEY);
  const cats = $derived(selectRun.cats);
  const sel = $derived(selection.current);
  /** a categorical key's list ends in "New category…" (a boolean one takes True and False only) */
  const canAdd = $derived(chk?.kind === 'categorical');

  let labelField = $state<HTMLInputElement>();
  let catList = $state<HTMLElement>();

  async function focusCat(id: number | undefined) {
    if (!id) return;
    await tick();
    catList?.querySelector<HTMLInputElement>(`input[data-cat="${id}"]`)?.focus();
  }

  /** A removed row's button had the focus: it goes to the next row, the previous one or Add category. */
  async function removeCat(id: number) {
    const next = focusAfterRemove(f?.rows ?? [], id);
    selectRun.removeCategory(id);
    if (next) return focusCat(next);
    await tick();
    catList?.querySelector<HTMLButtonElement>('.addcat')?.focus();
  }

  const enter = (e: KeyboardEvent) => e.key === 'Enter' && !e.isComposing && !e.repeat;

  async function newCategory() {
    selectRun.setLabel({ label: '', menu: false, newCat: true });
    await tick();
    labelField?.focus();
  }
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
          onkeydown={(e) => enter(e) && void focusCat(f.rows?.[0]?.id)}
          spellcheck="false"
          autocomplete="off"
          {disabled}
        />
        {#if chk.errOn === 'key'}<span class="err" role="alert"><Icon name="circle-alert" size={14} /><span>{chk.err}</span></span>{/if}
      </label>
    {/if}
    {#if chk.isNew && cats}
      <div class="fl" role="group" aria-label={CAT_TEXT.categories} bind:this={catList}>
        <span>{CAT_TEXT.categories}</span>
        {#each f.rows ?? [] as row (row.id)}
          <div class="cat">
            <input
              name="select-label-category"
              data-cat={row.id}
              class="field"
              class:bad={!!cats.errs[row.id]}
              data-sc="field"
              type="text"
              aria-label={CAT_TEXT.categories}
              value={row.name}
              oninput={(e) => selectRun.editCategory(row.id, { name: e.currentTarget.value })}
              onblur={() => selectRun.editCategory(row.id, { blurred: true })}
              onkeydown={(e) => enter(e) && void focusCat(selectRun.addCategory(row.id))}
              spellcheck="false"
              autocomplete="off"
              {disabled}
            />
            <button type="button" data-sc="btn-icon" class="rm" aria-label={CAT_TEXT.remove} title={CAT_TEXT.remove} onclick={() => void removeCat(row.id)} {disabled}>
              <Icon name="x" size={14} />
            </button>
          </div>
          {#if cats.errs[row.id]}<span class="err" role="alert"><Icon name="circle-alert" size={14} /><span>{cats.errs[row.id]}</span></span>{/if}
        {/each}
        <button
          type="button"
          data-sc="link"
          class="addcat"
          disabled={disabled || (f.rows?.length ?? 0) >= MAX_CATS}
          title={(f.rows?.length ?? 0) >= MAX_CATS ? CAT_TEXT.max : undefined}
          onclick={() => void focusCat(selectRun.addCategory())}>{CAT_TEXT.add}</button
        >
        {#if cats.noneShown}<span class="err" role="alert"><Icon name="circle-alert" size={14} /><span>{CAT_TEXT.none}</span></span>{/if}
      </div>
      <label class="fl">
        {CAT_TEXT.other}
        <select name="select-label-other" class="field" data-sc="field" value={String(cats.otherId ?? '')} onchange={(e) => selectRun.setLabel({ other: e.currentTarget.value ? Number(e.currentTarget.value) : null })} {disabled}>
          <option value="">{CAT_TEXT.na}</option>
          {#each cats.cats as c (c.id)}<option value={String(c.id)}>{c.name}</option>{/each}
        </select>
      </label>
      <label class="fl">
        {CAT_TEXT.applyTo}
        <select name="select-label-apply" class="field" data-sc="field" value={String(cats.applyId ?? '')} onchange={(e) => selectRun.setLabel({ applyTo: Number(e.currentTarget.value) })} disabled={disabled || !cats.cats.length}>
          {#if !cats.cats.length}<option value="">{CAT_TEXT.none}</option>{/if}
          {#each cats.cats as c (c.id)}<option value={String(c.id)}>{c.name}</option>{/each}
        </select>
      </label>
      {#if sel && cats.apply}<span class="hint">{countsLine(sel.count, sel.total, cats.apply, cats.other)}</span>{/if}
      {#if cats.warn}<span class="warn" role="status"><Icon name="triangle-alert" size={14} /><span>{cats.warn}</span></span>{/if}
    {:else}
      <div class="fl">
        <label for="sx-label">Label</label>
        <span class="combo">
          <input
            bind:this={labelField}
            id="sx-label"
            class="field"
            class:bad={chk.errOn === 'label'}
            data-sc="field"
            type="text"
            value={f.label}
            oninput={(e) => selectRun.setLabel({ label: e.currentTarget.value })}
            placeholder={f.newCat ? CAT_TEXT.newPlaceholder : 'Label'}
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
        {#if f.menu && (labels.length || canAdd)}
          <div class="menu" role="listbox" aria-label="Existing labels">
            {#each labels as l (l)}
              <button type="button" data-sc="row" role="option" aria-selected={l === f.label} onclick={() => selectRun.setLabel({ label: l, menu: false, newCat: false })}>{l}</button>
            {/each}
            {#if canAdd}
              <button type="button" data-sc="row" class="newcat" role="option" aria-selected={false} onclick={() => void newCategory()}>{CAT_TEXT.newItem}</button>
            {/if}
          </div>
        {/if}
        {#if chk.errOn === 'label'}<span class="err" role="alert"><Icon name="circle-alert" size={14} /><span>{chk.err}</span></span>{/if}
        {#if chk.hint}<span class="hint">{chk.hint}</span>{/if}
      </div>
    {/if}
    <div class="btns">
      <button type="button" class="btn" data-sc="btn-primary" disabled={disabled || !chk.canApply} title={chk.hint === CAT_TEXT.nameNew ? CAT_TEXT.nameNew : undefined} onclick={() => void selectRun.applyLabel()}>Apply</button>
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
  .menu button.newcat {
    font-family: inherit;
    color: var(--sc-link);
  }
  .cat {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .cat .field {
    flex: 1 1 auto;
    min-width: 0;
  }
  .rm {
    flex: 0 0 auto;
    box-sizing: border-box;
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
  .addcat {
    align-self: flex-start;
    margin-top: var(--sc-s-1);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-regular);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .addcat:disabled {
    color: var(--sc-faint);
    cursor: default;
  }
  .warn {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-warn-ink);
  }
  .warn :global(svg) {
    margin-top: 1px;
    flex: 0 0 auto;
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
