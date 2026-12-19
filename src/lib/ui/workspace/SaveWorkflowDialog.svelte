<!-- Save as workflow (LayoutB.dc.html dialog): Name, then the TOML preview — the active workflow (added slots
     included) with the values the user changed as its defaults; values whose options come from the data (columns,
     layers, groups) are left out. Copy, Download, Save: it joins the custom workflows and becomes the active one.
     Escape or the close button cancels. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { saveText } from '../../download';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { tomlFileName, workflows } from '../../state/workflows.svelte';
  import Icon from '../Icon.svelte';

  let { onclose }: { onclose: () => void } = $props();

  function firstName() {
    const base = `${workflows.active?.name ?? 'Workflow'} copy`;
    let name = base;
    for (let k = 2; workflows.nameTaken(name); k++) name = `${base} ${k}`;
    return name;
  }

  let name = $state(firstName());
  let toml = $state('');
  /** the name `toml` was built for */
  let builtFor = $state<string | null>(null);
  let problem = $state('');
  let msg = $state('');
  let input: HTMLInputElement;

  const trimmed = $derived(name.trim());
  const nameErr = $derived(trimmed && workflows.nameTaken(trimmed) ? 'Name in use' : '');
  const ready = $derived(!!toml && builtFor === trimmed && !problem);
  const canSave = $derived(!!trimmed && !nameErr && ready && !workflows.switching);

  let seq = 0;
  async function build(n: string) {
    const my = ++seq;
    try {
      const t = await workflows.exportToml(n || 'Workflow');
      if (my !== seq) return;
      toml = t;
      builtFor = n;
      problem = '';
    } catch (e) {
      if (my !== seq) return;
      toml = '';
      builtFor = null;
      problem = toErrorInfo(e).message.split('\n').map((l) => l.trim()).filter(Boolean).join(' · ');
    }
  }

  // the preview follows the name (debounced while typing)
  $effect(() => {
    const n = trimmed;
    const first = untrack(() => builtFor === null && !toml && !problem);
    const t = setTimeout(() => void build(n), first ? 0 : 250);
    return () => clearTimeout(t);
  });

  $effect(() => {
    input?.focus();
    input?.select();
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(toml);
      msg = 'Copied';
    } catch {
      toasts.push('error', "Can't copy · clipboard blocked");
    }
  }

  function download() {
    const file = tomlFileName(trimmed || 'workflow');
    saveText(file, toml, 'application/toml');
    msg = `Download started · ${file}`;
  }

  async function save() {
    if (!canSave) return;
    if (await workflows.save(trimmed, toml)) onclose();
  }

  // capture phase on window: runs before the floating inspector's Escape, and stops it there
  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-save-wf-title" tabindex="-1">
    <div class="head">
      <h2 id="sc-save-wf-title">Save as workflow</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="body">
      <label class="name">
        <span class="cap">Name</span>
        <input
          name="workflow-save-name"
          bind:this={input}
          data-sc="field"
          class="field"
          bind:value={name}
          oninput={() => (msg = '')}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void save();
            }
          }}
          aria-invalid={!!nameErr}
          autocomplete="off"
          spellcheck="false"
        />
        {#if nameErr}<span class="err">{nameErr}</span>{/if}
      </label>
      {#if problem}
        <p class="err" role="alert">{problem}</p>
      {:else}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <pre aria-label="Workflow TOML" tabindex="0" class:stale={builtFor !== trimmed}>{toml}</pre>
      {/if}
    </div>
    <div class="foot">
      {#if msg}<span class="msg" role="status">{msg}</span>{/if}
      <button type="button" class="btn" data-sc="btn-secondary" disabled={!ready} onclick={copy}>Copy</button>
      <button type="button" class="btn" data-sc="btn-secondary" disabled={!ready} onclick={download}>Download</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={!canSave} onclick={save}>Save</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 600px;
    max-width: calc(100% - 32px);
    max-height: calc(100% - 144px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-md);
  }
  .name {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .cap {
    font-weight: var(--sc-fw-medium);
  }
  .err {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
  pre {
    margin: 0;
    box-sizing: border-box;
    max-height: 320px;
    min-height: 120px;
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
  pre.stale {
    color: var(--sc-muted);
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .msg {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
