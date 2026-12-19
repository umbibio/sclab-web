<!-- Workflows page (WorkflowEditor.dc.html, HANDOFF "Workflow editor"): the workflow list (built-ins read-only with a
     lock, "Default" on Standard, a dot for unsaved changes; the Custom group always shown, even empty, with a quiet "+ New"
     right of its header (user, 2026-12-17; was a primary "New workflow" right of the title); Import… below; none at all: "No workflows yet" with the same button
     centred), and the open workflow: name and
     description, Discard changes, Delete (custom, not in use), Export .toml, Duplicate to edit (built-in), the error
     count and Save; Edit (slot strip and slot panel) or TOML (preview, Copy). Alt+←/→ moves the selected slot from
     anywhere on the page outside text fields (a focused chip: that chip). Python runs one call at a time, so the page
     is locked while a step runs. -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { untrack } from 'svelte';
  import { editor } from '../../state/editor.svelte';
  import { NEW_WF_TEXT, tomlFileName, WF_TEXT } from '../../state/workflows.svelte';
  import Icon from '../Icon.svelte';
  import SlotPanel from './SlotPanel.svelte';
  import SlotStrip from './SlotStrip.svelte';

  let strip = $state<ReturnType<typeof SlotStrip>>();
  let file: HTMLInputElement;
  let copied = $state('');

  // open the workflow in use (or keep the last one) when the page shows, and again when the list changes
  $effect(() => {
    void editor.rows.map((r) => `${r.id}\u0000${r.info.toml}`).join('\u0001');
    untrack(() => void editor.ensureOpen());
  });

  const groups = $derived(
    [
      { label: WF_TEXT.builtin, rows: editor.rows.filter((r) => r.builtin && !r.info.plugin) },
      { label: WF_TEXT.plugins, rows: editor.rows.filter((r) => r.builtin && !!r.info.plugin) },
      { label: WF_TEXT.custom, rows: editor.rows.filter((r) => !r.builtin) },
    ].filter((g) => g.rows.length || g.label === WF_TEXT.custom),
  );

  const d = $derived(editor.draft);
  const ro = $derived(editor.readOnly);
  const editable = $derived(!!d && !ro);
  const off = $derived(ro || editor.locked);
  const nErr = $derived(editor.errors);
  const errText = $derived(nErr ? `${nErr} ${nErr === 1 ? 'error' : 'errors'}` : '');
  const nameErr = $derived(editor.issues.find((q) => q.slot === null && q.field === 'name' && q.level === 'error')?.message ?? '');
  const stripNotes = $derived(editor.issues.filter((q) => q.slot === null && q.field !== 'name'));
  const sel = $derived(d ? Math.max(0, Math.min(editor.sel, d.steps.length - 1)) : 0);
  const saveTip = $derived(editor.locked ? editor.lockText : nErr ? errText : !editor.dirty ? 'No changes' : '');
  const toml = $derived(editor.current?.toml ?? '');

  const plural = (n: number, one: string) => fmtCount(n, one);

  // the name commits while typing (debounced), so the dirty dot and Save follow; the field keeps what is typed until
  // it loses focus (a round trip never overwrites newer keystrokes)
  const NAME_MS = 250;
  let nameText = $state('');
  let nameFocus = false;
  let nameTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const n = d?.name ?? '';
    if (!nameFocus) nameText = n;
  });
  function nameInput(v: string) {
    nameText = v;
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => editor.setMeta('name', v), NAME_MS);
  }
  function nameFlush() {
    clearTimeout(nameTimer);
    nameTimer = undefined;
    if (d && nameText !== d.name) editor.setMeta('name', nameText);
  }
  async function nameBlur() {
    nameFlush();
    nameFocus = false;
    await editor.settled();
    if (!nameFocus) nameText = editor.draft?.name ?? '';
  }
  // another workflow opened: drop a pending name edit of the last one
  $effect(() => {
    void editor.editId;
    return () => clearTimeout(nameTimer);
  });

  function pickFile() {
    file.value = '';
    file.click();
  }
  function picked() {
    const f = file.files?.[0];
    if (f) void editor.importFile(f);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(toml);
      copied = toml;
    } catch {
      copied = '';
    }
  }

  // ---- Alt+←/→: move the selected slot (a focused chip: that one); text fields keep their own arrow keys ----
  const NON_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'range']);
  function textLike(t: EventTarget | null) {
    const el = t as HTMLElement | null;
    if (!el?.tagName) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName.toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return tag === 'INPUT' && !NON_TEXT.has(((el as HTMLInputElement).type || 'text').toLowerCase());
  }
  async function onKey(e: KeyboardEvent) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.defaultPrevented || textLike(e.target) || !d || ro || editor.locked || d.steps.length < 2) return;
    e.preventDefault();
    const chip = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-slot]');
    const i = chip ? Number(chip.dataset.slot) : sel;
    const j = i + (e.key === 'ArrowLeft' ? -1 : 1);
    if (await editor.move(i, j)) void strip?.focusChip(j);
  }
</script>

<svelte:window onkeydown={onKey} />

{#snippet newBtn()}
  <button type="button" class="btn btn-sm" data-sc="btn-primary" disabled={editor.locked} title={editor.locked ? editor.lockText : undefined} onclick={() => editor.newWorkflow()}>
    <Icon name="plus" size={14} />{NEW_WF_TEXT.button}
  </button>
{/snippet}

<div class="root">
  <nav class="list" aria-label="Workflows">
    <div class="lhead">
      <h2>Workflows</h2>
    </div>
    <div class="lbody">
      {#each groups as g (g.label)}
        <div class="group" role="group" aria-label={g.label}>
          {#if g.label === WF_TEXT.custom}
            <div class="ghead grow">
              <span>{g.label}</span>
              <button type="button" class="gnew" data-sc="btn-ghost" disabled={editor.locked} title={editor.locked ? editor.lockText : NEW_WF_TEXT.button} onclick={() => editor.newWorkflow()}>
                <Icon name="plus" size={12} />{NEW_WF_TEXT.short}
              </button>
            </div>
          {:else}
            <span class="ghead">{g.label}</span>
          {/if}
          {#each g.rows as w (w.id)}
            {@const on = w.id === editor.editId}
            <button
              type="button"
              data-sc="row"
              class="wrow"
              class:on
              aria-pressed={on}
              title={w.builtin ? `${w.name} · read-only` : w.name}
              onclick={() => !on && editor.pick(w.id)}
            >
              <span class="wline">
                {#if w.builtin}<span class="lock" role="img" aria-label="Built-in"><Icon name="lock" size={14} /></span>{/if}
                {#if w.name.trim()}<span class="wname">{w.name}</span>{:else}<span class="wname untitled">Untitled</span>{/if}
                {#if w.dirty}<span class="dot" role="img" aria-label="Unsaved changes"></span>{/if}
                {#if w.isDefault}<span class="tag">Default</span>{/if}
                {#if w.info.plugin}<span class="wplug">{w.info.plugin}</span>{/if}
              </span>
              <span class="wmeta">{plural(w.nSteps, 'step')}{w.inUse ? ' · in use' : ''}</span>
            </button>
          {/each}
        </div>
      {/each}
    </div>
    <div class="lfoot">
      <button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={editor.locked} title={editor.locked ? editor.lockText : undefined} onclick={pickFile}>
        <Icon name="upload" size={14} />Import…
      </button>
      <input name="workflow-import-file" bind:this={file} type="file" accept=".toml,application/toml,text/plain" hidden onchange={picked} />
    </div>
  </nav>

  {#if !editor.rows.length}
    <div class="empty none" role="status">
      <span>{NEW_WF_TEXT.none}</span>
      {@render newBtn()}
    </div>
  {:else if !d}
    <div class="empty">{editor.failed || (editor.row ? '' : 'No workflow selected')}</div>
  {:else}
    <section class="main" aria-label="Workflow {d.name}">
      <header class="head">
        <div class="hleft">
          <div class="nameline">
            {#key editor.editId}
              <input
                name="workflow-name"
                class="field name"
                class:bad={!!nameErr}
                data-sc="field"
                aria-label="Name"
                placeholder="Untitled"
                value={nameText}
                disabled={off}
                onfocus={() => (nameFocus = true)}
                oninput={(e) => nameInput(e.currentTarget.value)}
                onchange={nameFlush}
                onblur={nameBlur}
              />
            {/key}
            {#if editor.dirty && !ro}<span class="dot" role="img" aria-label="Unsaved changes" title="Unsaved changes"></span>{/if}
            {#if ro}<span class="rotag"><Icon name="lock" size={12} />Built-in · read-only</span>{/if}
          </div>
          {#if nameErr}<span class="errtext" role="alert">{nameErr}</span>{/if}
          {#key editor.editId}
            <input
              name="workflow-description"
              class="field desc"
              data-sc="field"
              aria-label="Description"
              placeholder="Description"
              value={d.description ?? ''}
              disabled={off}
              onchange={(e) => editor.setMeta('description', e.currentTarget.value)}
            />
          {/key}
        </div>
        <div class="acts">
          {#if editable}
            {#if editor.dirty}
              <button type="button" class="btn" data-sc="btn-ghost" disabled={editor.locked} onclick={() => editor.discard()}>Discard changes</button>
            {/if}
            <button
              type="button"
              class="btn del"
              data-sc="btn-ghost"
              disabled={!!editor.deleteTip || editor.locked}
              title={editor.deleteTip || (editor.locked ? editor.lockText : undefined)}
              onclick={() => editor.deleteWorkflow()}
            >
              <Icon name="trash-2" size={16} />Delete
            </button>
          {/if}
          <button type="button" class="btn" data-sc="btn-secondary" disabled={nErr > 0} title={errText || undefined} onclick={() => editor.exportToml()}>
            <Icon name="download" size={16} />Export .toml
          </button>
          {#if ro}
            <button type="button" class="btn" data-sc="btn-primary" disabled={editor.locked} title={editor.locked ? editor.lockText : undefined} onclick={() => editor.duplicateWorkflow()}>
              <Icon name="copy" size={16} />Duplicate to edit
            </button>
          {:else}
            {#if nErr}<span class="errcount" role="status"><Icon name="circle-x" size={16} />{errText}</span>{/if}
            <button
              type="button"
              class="btn"
              data-sc="btn-primary"
              disabled={!editor.dirty || nErr > 0 || editor.locked}
              title={saveTip || undefined}
              onclick={() => editor.save()}>Save</button
            >
          {/if}
        </div>
      </header>

      <div class="tabs" role="tablist" aria-label="Workflow view">
        {#each [['edit', 'Edit'], ['toml', 'TOML']] as const as [id, label] (id)}
          <button type="button" data-sc="tab" role="tab" aria-selected={editor.tab === id} class:on={editor.tab === id} onclick={() => (editor.tab = id)}>{label}</button>
        {/each}
      </div>

      {#if editor.tab === 'edit'}
        <div class="body">
          <div class="stripblock">
            <div class="striphead">
              <h3>Steps</h3>
              {#if editable}<span class="hint">{editor.locked ? editor.lockText : 'Drag or Alt+←/→ to reorder'}</span>{/if}
            </div>
            <SlotStrip bind:this={strip} />
            {#each stripNotes as q, k (k)}
              <span class="errtext" class:warn={q.level !== 'error'} role={q.level === 'error' ? 'alert' : 'status'}>{q.message}</span>
            {/each}
          </div>
          {#if d.steps.length}
            {#key editor.editId}<SlotPanel i={sel} />{/key}
          {:else}
            <p class="muted">No steps</p>
          {/if}
        </div>
      {:else}
        <div class="body">
          <div class="tomlbar">
            <span class="tomlmeta">{tomlFileName(d.name || 'workflow')} · preview</span>
            <span class="grow" aria-hidden="true"></span>
            {#if copied && copied === toml}<span class="muted" role="status">Copied</span>{/if}
            <button type="button" class="btn" data-sc="btn-secondary" onclick={copy}><Icon name="copy" size={16} />Copy</button>
          </div>
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <pre aria-label="Workflow TOML" tabindex="0">{toml}</pre>
        </div>
      {/if}
    </section>
  {/if}
</div>

<style>
  .root {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    background: var(--sc-surface);
    font-variant-numeric: tabular-nums;
  }
  /* ---- list ---- */
  .list {
    flex: 0 0 248px;
    width: 248px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface-2);
    border-right: 1px solid var(--sc-line-soft);
  }
  .lhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-2);
    padding: var(--sc-s-4) var(--sc-s-3) var(--sc-s-2) var(--sc-s-4);
  }
  .lhead h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    letter-spacing: -0.01em;
  }
  .lbody {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 0 var(--sc-s-2) var(--sc-s-2);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .ghead {
    display: block;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .ghead.grow {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .gnew {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm, 4px);
    background: none;
    color: var(--sc-muted);
    font: inherit;
    cursor: pointer;
  }
  .gnew:hover:not(:disabled) {
    color: var(--sc-text);
    background: var(--sc-hover, rgba(0, 0, 0, 0.05));
  }
  .gnew:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .wrow {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 2px;
    width: 100%;
    min-height: var(--sc-h-row);
    padding: 6px var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
  }
  .wrow.on {
    background: var(--sc-accent-soft);
  }
  .wline {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .lock {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--sc-muted);
  }
  .wname {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-medium);
  }
  .wrow.on .wname {
    font-weight: var(--sc-fw-semibold);
  }
  .wname.untitled {
    color: var(--sc-muted);
  }
  .dot {
    display: inline-block;
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--sc-ink-2);
  }
  .wplug {
    flex: 0 0 auto;
    margin-left: auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .tag {
    flex: 0 0 auto;
    margin-left: auto;
    padding: 0 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 18px;
  }
  .wmeta {
    display: block;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lfoot {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .empty {
    flex: 1 1 auto;
    padding: var(--sc-s-6);
    color: var(--sc-muted);
  }
  .empty.none {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-3);
  }
  /* ---- main ---- */
  .main {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-4);
    padding: var(--sc-s-4) var(--sc-s-6) var(--sc-s-3);
  }
  .hleft {
    flex: 1 1 auto;
    min-width: 0;
    max-width: 560px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .nameline {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .field.name {
    flex: 1 1 auto;
    width: auto;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .field.desc {
    color: var(--sc-ink-2);
  }
  .field:disabled {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    color: var(--sc-ink);
    cursor: not-allowed;
  }
  .field.bad {
    border-color: var(--sc-danger);
  }
  .rotag {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 20px;
    white-space: nowrap;
  }
  .errtext {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-danger-ink);
  }
  .errtext.warn {
    color: var(--sc-warn-ink);
  }
  .acts {
    flex: 0 0 auto;
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .del:not(:disabled) {
    color: var(--sc-danger-ink);
  }
  .del:disabled {
    background: transparent;
  }
  .errcount {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    color: var(--sc-danger-ink);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .tabs {
    flex: 0 0 auto;
    display: flex;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .tabs button {
    height: var(--sc-h-md);
    margin-bottom: -1px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
    cursor: pointer;
    white-space: nowrap;
  }
  .tabs button.on {
    border-bottom-color: var(--sc-accent);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4) var(--sc-s-6) var(--sc-s-6);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .stripblock {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding-bottom: var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .striphead {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .hint {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
  }
  .tomlbar {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .tomlmeta {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .grow {
    flex: 1 1 auto;
  }
  pre {
    margin: 0;
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-3);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 1.5;
    color: var(--sc-ink);
    white-space: pre;
    tab-size: 4;
  }
</style>
