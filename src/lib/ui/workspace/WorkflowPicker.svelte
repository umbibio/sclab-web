<!-- Workflow picker (LayoutB.dc.html, left end of the step row): the active workflow's name (a plugin's: "Droplet QC
     · scbamqc", the plugin muted); the menu lists the built-in workflows, those plugins registered ("From plugins",
     each with its plugin's name muted on the right) and the custom ones ("N steps": slots whose condition holds),
     Import… (a .toml file), Save current as
     workflow… (SaveWorkflowDialog) and Edit workflows… (the Workflows page). Switching keeps the values the user
     changed. Hidden in view-only mode (the row hides it). -->
<script lang="ts">
  import type { WorkflowInfo } from '../../backend';
  import { editor } from '../../state/editor.svelte';
  import { steps } from '../../state/steps.svelte';
  import { NEW_WF_TEXT, workflowGroups, workflows, workflowTitle } from '../../state/workflows.svelte';
  import Icon from '../Icon.svelte';
  import SaveWorkflowDialog from './SaveWorkflowDialog.svelte';

  /** the menu is open (bindable: a test renders it open) */
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let file: HTMLInputElement;
  let trigger: HTMLButtonElement;

  const title = $derived(workflowTitle(workflows.active));
  const name = $derived(title.name);
  const locked = $derived(steps.busy || workflows.switching);
  const groups = $derived(workflowGroups(workflows.builtin, workflows.custom));

  function choose(w: WorkflowInfo) {
    open = false;
    workflows.pick(w);
  }

  function importClick() {
    open = false;
    file.value = '';
    file.click();
  }

  function saveClick() {
    open = false;
    workflows.saveOpen = true;
  }
  function saveClose() {
    workflows.saveOpen = false;
    trigger?.focus();
  }

  function newClick() {
    open = false;
    void editor.openNew();
  }

  function editClick() {
    open = false;
    editor.open();
  }

  function picked() {
    const f = file.files?.[0];
    if (f) workflows.importFile(f);
  }

  function docDown(e: PointerEvent) {
    if (open && !(e.target as HTMLElement | null)?.closest?.('[data-wf-menu]')) open = false;
  }
  // capture phase on window: runs before the floating inspector's Escape, and stops it there
  function docKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      open = false;
      trigger?.focus();
    }
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={docKey} />

<span class="wf" data-wf-menu="1">
  <button
    bind:this={trigger}
    type="button"
    class="btn pick"
    class:open
    data-sc="btn-ghost"
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label="Workflow: {title.text}"
    title={workflows.active?.description || title.text}
    onclick={() => (open = !open)}
  >
    <span class="name">{name}{#if title.plugin}<span class="plug">{` · ${title.plugin}`}</span>{/if}</span>
    <Icon name="chevron-down" size={14} />
  </button>
  {#if open}
    <div class="menu" role="menu" aria-label="Workflows">
      <button type="button" data-sc="row" role="menuitem" class="item" disabled={editor.locked} title={editor.locked ? editor.lockText : undefined} onclick={newClick}>{NEW_WF_TEXT.item}</button>
      <span class="sep" role="separator"></span>
      {#each groups as g (g.label)}
        <span class="head" role="presentation">{g.label}</span>
        {#each g.items as w (w.key ?? `custom:${w.name}`)}
          {@const on = workflows.isActive(w)}
          <button
            type="button"
            data-sc="row"
            role="menuitemradio"
            aria-checked={on}
            class="item"
            class:on
            title={w.description || undefined}
            disabled={locked && !on}
            onclick={() => choose(w)}
          >
            <span class="iname">{w.name}</span>
            <span class="meta">{w.plugin ? w.plugin : `${w.n_steps} ${w.n_steps === 1 ? 'step' : 'steps'}`}</span>
          </button>
        {/each}
      {/each}
      <span class="sep" role="separator"></span>
      <button type="button" data-sc="row" role="menuitem" class="item" disabled={locked} onclick={importClick}>Import…</button>
      <button type="button" data-sc="row" role="menuitem" class="item" disabled={locked} onclick={saveClick}>Save current as workflow…</button>
      <button type="button" data-sc="row" role="menuitem" class="item" onclick={editClick}>Edit workflows…</button>
    </div>
  {/if}
  {#if workflows.saveOpen}<SaveWorkflowDialog onclose={saveClose} />{/if}
  <input name="workflow-picker-file" bind:this={file} type="file" accept=".toml,application/toml,text/plain" hidden onchange={picked} />
</span>

<style>
  .wf {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
  }
  .pick {
    height: var(--sc-h-sm);
    max-width: 200px;
    padding: 0 6px 0 var(--sc-s-2);
    gap: var(--sc-s-1);
    background: transparent;
    color: var(--sc-steprow-ink, var(--sc-ink));
  }
  .pick:hover,
  .pick.open {
    background: var(--sc-steprow-hover, var(--sc-surface-sunk));
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-semibold);
  }
  .plug {
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .menu {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-2));
    left: 0;
    width: 280px;
    max-height: 420px;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    cursor: default;
  }
  .head {
    display: block;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    min-height: var(--sc-h-row);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .item:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .item.on {
    background: var(--sc-accent-soft);
  }
  .iname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .on .iname {
    font-weight: var(--sc-fw-semibold);
  }
  .meta {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .sep {
    display: block;
    flex: 0 0 auto;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
</style>
