<!-- Settings → Files (Files spec 2026-12-15), after Storage: the library steps read files from. The muted intro (where
     the files are kept), the usage line "12 files · 84 MB", a toolbar (Upload…, with a kernel Add server file…, a
     "Filter files" search and the kind select "All kinds"), then Name, Kind, Size, Added, Used by (step chips, or "Not
     used") and the row menu ⋯ (Rename inline, Download, Delete). The row's tooltip is its fingerprint. Delete of an
     unused file is at once (toast with Undo); a used one asks first. Add server file…: any file of the server's
     (inside its root), then Add file (kind detected, never a silent replace). State: files (state/files.svelte.ts). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { anyFile, detectKind, fmtAdded, FILES_TEXT as T, KIND_LABEL, type LibraryFile } from '../../files';
  import { fmtSize } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { files } from '../../state/files.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import type { TableChoice } from '../../state/tablebrowser.svelte';
  import Icon from '../Icon.svelte';
  import TableDialog from '../workspace/TableDialog.svelte';

  const kernel = $derived(runtime.isKernel);
  // the list follows the backend in use (a kernel's library is on its server)
  $effect(() => {
    void runtime.backend;
    void files.load();
  });
  onMount(() => () => {
    files.selected = null;
    files.cancelRename();
  });

  let input = $state<HTMLInputElement>();
  let menu = $state<string | null>(null);
  let browsing = $state(false);
  let confirmBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => confirmBtn?.focus());
  let renameEl = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (renameEl) {
      renameEl.focus();
      renameEl.select();
    }
  });

  function picked(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (f) files.openAdd(f);
  }
  function useServer(c: TableChoice) {
    browsing = false;
    if (c.kind === 'server') files.openAdd({ server: c.path, name: c.name });
    else void runtime.backend.call('files.add', { url: c.url, kind: detectKind(c.name || c.url) }).then(() => files.load());
  }
  function act(f: LibraryFile, what: 'rename' | 'download' | 'delete') {
    menu = null;
    if (what === 'rename') files.startRename(f);
    else if (what === 'download') void files.download(f);
    else void files.remove(f);
  }
  function renameKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void files.commitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      files.cancelRename();
    }
  }
  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (files.confirm) {
      e.preventDefault();
      e.stopPropagation();
      files.confirm = null;
    } else if (menu) menu = null;
  }
  function winDown(e: PointerEvent) {
    if (menu && !(e.target as Element)?.closest?.('.menu-wrap')) menu = null;
  }
</script>

<svelte:window onkeydowncapture={winKey} onpointerdown={winDown} />

<section aria-labelledby="set-files">
  <h3 id="set-files">{T.section}</h3>
  <p class="muted">{files.intro}</p>
  {#if files.list.length}<p class="usage">{files.usage}</p>{/if}
  <div class="bar" role="toolbar" aria-label={T.section}>
    <button type="button" class="btn" data-sc="btn-secondary" onclick={() => input?.click()}><Icon name="upload" size={16} />{T.upload}</button>
    {#if kernel}<button type="button" class="btn" data-sc="btn-secondary" onclick={() => (browsing = true)}>{T.addServer}</button>{/if}
    <input bind:this={input} type="file" name="files-upload" hidden onchange={picked} />
    <span class="grow"></span>
    <input class="q" name="files-filter" data-sc="field" type="search" placeholder={T.filter} aria-label={T.filter} bind:value={files.query} />
    <select name="files-kind" data-sc="field" aria-label={T.colKind} bind:value={files.kind}>
      <option value="">{T.allKinds}</option>
      {#each files.kinds as k (k)}<option value={k}>{KIND_LABEL[k]}</option>{/each}
    </select>
  </div>
  {#if files.error}<span class="err" role="alert">{files.error}</span>{/if}
  {#if !files.list.length}
    {#if files.loaded}<div role="status" class="empty">{T.empty}</div>{/if}
  {:else}
    <table>
      <thead>
        <tr><th>{T.colName}</th><th>{T.colKind}</th><th class="r">{T.colSize}</th><th>{T.colAdded}</th><th>{T.colUsed}</th><th><span class="vh">{T.rowMenu}</span></th></tr>
      </thead>
      <tbody>
        {#each files.shown as f (f.sha256)}
          <tr title={T.shaTip(f.sha256)} class:sel={files.selected === f.sha256}>
            <td class="name">
              {#if files.renaming === f.sha256}
                <input
                  bind:this={renameEl}
                  name="files-rename"
                  class="field mono"
                  data-sc="field"
                  type="text"
                  spellcheck="false"
                  aria-label={T.rename}
                  aria-invalid={!!files.renameError}
                  bind:value={files.renameText}
                  oninput={() => (files.renameError = '')}
                  onkeydown={renameKey}
                  onblur={() => void files.commitRename()}
                />
                {#if files.renameError}<span class="err" role="alert">{files.renameError}</span>{/if}
              {:else}{f.name}{/if}
            </td>
            <td>{KIND_LABEL[f.kind]}</td>
            <td class="r">{fmtSize(f.size)}</td>
            <td class="nowrap">{fmtAdded(f.added)}</td>
            <td>
              {#if f.used_by.length}
                <span class="chips">{#each f.used_by as u, i (i)}<span class="chip" title={u.dataset}>{u.label || u.step}</span>{/each}</span>
              {:else}<span class="mut">{T.notUsed}</span>{/if}
            </td>
            <td class="r menu-wrap">
              <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="{T.rowMenu} · {f.name}" aria-haspopup="menu" aria-expanded={menu === f.sha256} onclick={() => (menu = menu === f.sha256 ? null : f.sha256)}>
                <Icon name="ellipsis" size={16} />
              </button>
              {#if menu === f.sha256}
                <div class="menu" role="menu">
                  <button type="button" role="menuitem" onclick={() => act(f, 'rename')}>{T.rename}</button>
                  <button type="button" role="menuitem" onclick={() => act(f, 'download')}>{T.download}</button>
                  <button type="button" role="menuitem" class="danger" onclick={() => act(f, 'delete')}>{T.delete}</button>
                </div>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>

{#if browsing}<TableDialog origin={dataset.s3Dir} serverDir={dataset.serverDir} accept={anyFile} title={T.serverTitle} useLabel={T.useFile} onuse={useServer} onclose={() => (browsing = false)} />{/if}

{#if files.confirm}
  {@const c = files.confirm}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-filedel-title" tabindex="-1">
      <div class="dhead">
        <h2 id="sc-filedel-title">{T.confirmTitle(c.name)}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => (files.confirm = null)}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="dbody">{T.confirmLine(c.used_by.length)}</p>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (files.confirm = null)}>{T.cancel}</button>
        <button type="button" class="btn" data-sc="btn-danger" bind:this={confirmBtn} onclick={() => void files.doRemove(c, true)}>{T.delete}</button>
      </div>
    </div>
  </div>
{/if}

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
  .muted,
  .usage {
    margin: 0;
    line-height: var(--sc-lh-body);
  }
  .muted,
  .mut {
    color: var(--sc-muted);
  }
  .usage {
    font-weight: var(--sc-fw-medium);
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .bar .btn {
    gap: var(--sc-s-1);
  }
  .grow {
    flex: 1 1 auto;
  }
  .q {
    width: 200px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--sc-fs-md);
  }
  th {
    text-align: left;
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink-2);
    padding: var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line);
  }
  td {
    padding: var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line-soft);
    vertical-align: middle;
  }
  tr.sel td {
    background: var(--sc-accent-soft);
  }
  .r {
    text-align: right;
  }
  .nowrap {
    white-space: nowrap;
  }
  .name {
    font-family: var(--sc-font-mono);
    overflow-wrap: anywhere;
  }
  .name .err {
    display: block;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
  }
  .chip {
    padding: 0 var(--sc-s-2);
    border-radius: 999px;
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .menu-wrap {
    position: relative;
    width: 32px;
  }
  .menu {
    position: absolute;
    z-index: 20;
    right: var(--sc-s-2);
    top: calc(100% - 4px);
    display: flex;
    flex-direction: column;
    min-width: 140px;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    box-shadow: var(--sc-shadow-2);
  }
  .menu button {
    border: 0;
    background: none;
    padding: var(--sc-s-1) var(--sc-s-2);
    border-radius: var(--sc-r-md);
    font: inherit;
    text-align: left;
    color: var(--sc-ink);
    cursor: pointer;
  }
  .menu button:hover,
  .menu button:focus-visible {
    background: var(--sc-surface-2);
  }
  .menu .danger {
    color: var(--sc-danger-ink);
  }
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .empty {
    box-sizing: border-box;
    padding: var(--sc-s-4);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface-2);
    color: var(--sc-muted);
  }
  .err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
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
  }
  .dlg {
    width: 440px;
    max-width: calc(100% - 32px);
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
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .dhead h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow-wrap: anywhere;
  }
  .dbody {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
