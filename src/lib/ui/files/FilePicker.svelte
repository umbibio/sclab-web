<!-- The file field's control (Files spec 2026-12-15): a select-style button "markers.csv · 24 KB" ("Choose a file" when
     empty); its popover lists the library's files of the field's kind (name, size, date; the newest first; a search above
     8), then a divider, "Upload…" and, with a kernel, "Server file…" (`onserver`; the browser: `onother`, the table
     dialog's S3 and URL sources), and the footer link "Manage files" (Settings → Files). Under it, a path History
     recorded that isn't here: amber "markers.csv · missing" with "Upload it again or choose another", or "markers.csv ·
     changed since this step ran" with Use current / Choose another. A file dropped on the field goes to Add file.
     State: FileFieldState (state/files.svelte.ts). -->
<script lang="ts">
  import { fmtAdded, FILES_TEXT as T } from '../../files';
  import { fmtSize } from '../../state/clock.svelte';
  import type { FileFieldState } from '../../state/files.svelte';
  import { files } from '../../state/files.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import Icon from '../Icon.svelte';

  let {
    st,
    id,
    locked = false,
    busy = false,
    accept = '',
    onserver,
    onother,
  }: {
    st: FileFieldState;
    id: string;
    locked?: boolean;
    busy?: boolean;
    accept?: string;
    onserver?: () => void;
    onother?: () => void;
  } = $props();

  let input = $state<HTMLInputElement>();
  let root = $state<HTMLDivElement>();
  let over = $state(false);
  const kernel = $derived(runtime.isKernel);
  const warn = $derived(st.status === 'missing' || st.status === 'changed');

  function picked(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (f) st.upload(f);
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    over = false;
    const f = e.dataTransfer?.files?.[0];
    if (f && !locked) st.upload(f);
  }
  function winDown(e: PointerEvent) {
    if (st.open && root && !root.contains(e.target as Node)) st.open = false;
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && st.open) {
      e.preventDefault();
      e.stopPropagation();
      st.open = false;
    }
  }
  function upload() {
    st.open = false;
    input?.click();
  }
</script>

<svelte:window onpointerdown={winDown} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="fp"
  class:over
  bind:this={root}
  onkeydown={key}
  ondragover={(e) => {
    e.preventDefault();
    if (!locked) over = true;
  }}
  ondragleave={() => (over = false)}
  ondrop={drop}
>
  <button {id} type="button" class="sel" class:warn class:empty={st.status === 'empty'} disabled={locked || busy} aria-haspopup="listbox" aria-expanded={st.open} onclick={() => st.toggle()}>
    {#if busy}<Icon name="loader-circle" size={16} spin />{:else if locked}<Icon name="lock" size={16} />{:else if warn}<Icon name="triangle-alert" size={16} />{:else}<Icon name="file-text" size={16} />{/if}
    <span class="txt">{st.label}</span>
    <Icon name="chevron-down" size={16} />
  </button>
  <input bind:this={input} type="file" name="{id}-upload" {accept} hidden onchange={picked} />
  {#if st.open}
    <div class="pop" role="dialog" aria-label={T.choose}>
      {#if st.searchable}
        <!-- svelte-ignore a11y_autofocus -->
        <input class="q" name="{id}-search" data-sc="field" type="search" placeholder={T.filter} bind:value={st.query} autofocus />
      {/if}
      {#if st.options.length}
        <ul role="listbox" aria-label={T.choose}>
          {#each st.options as f (f.sha256)}
            <li role="option" aria-selected={st.file?.sha256 === f.sha256}>
              <button type="button" class="opt" onclick={() => st.choose(f)}>
                <span class="nm">{f.name}</span>
                <span class="meta">{fmtSize(f.size)} · {fmtAdded(f.added)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="div" role="separator"></div>
      <button type="button" class="opt act" onclick={upload}><Icon name="upload" size={16} />{T.upload}</button>
      {#if kernel && onserver}
        <button
          type="button"
          class="opt act"
          onclick={() => {
            st.open = false;
            onserver();
          }}><Icon name="folder-open" size={16} />{T.serverFile}</button
        >
      {:else if !kernel && onother}
        <button
          type="button"
          class="opt act"
          onclick={() => {
            st.open = false;
            onother();
          }}><Icon name="folder-open" size={16} />{T.otherSource}</button
        >
      {/if}
      <div class="foot">
        <button
          type="button"
          class="link"
          data-sc="link"
          onclick={() => {
            st.open = false;
            files.manage();
          }}>{T.manage}</button
        >
      </div>
    </div>
  {/if}
</div>
{#if st.status === 'missing'}
  <span class="note">{T.missingNext}</span>
{:else if st.status === 'changed'}
  <div class="acts">
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={locked} onclick={() => st.useCurrent()}>{T.useCurrent}</button>
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={locked} onclick={() => st.toggle()}>{T.chooseAnother}</button>
  </div>
{/if}

<style>
  .fp {
    position: relative;
    border-radius: var(--sc-r-md);
  }
  .fp.over {
    outline: 2px dashed var(--sc-accent);
    outline-offset: 2px;
  }
  .sel {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-md);
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-md);
    text-align: left;
    cursor: pointer;
  }
  .sel:disabled {
    cursor: default;
    opacity: 0.7;
  }
  .sel :global(svg) {
    flex: 0 0 auto;
    color: var(--sc-muted);
  }
  .sel.empty .txt {
    color: var(--sc-ink-2);
  }
  .sel.warn {
    border-color: var(--sc-warn-line);
    background: var(--sc-warn-soft);
  }
  .sel.warn .txt,
  .sel.warn :global(svg:first-child) {
    color: var(--sc-warn-ink);
  }
  .txt {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pop {
    position: absolute;
    z-index: 30;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    box-shadow: var(--sc-shadow-2);
  }
  .q {
    margin: var(--sc-s-1);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 240px;
    overflow: auto;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-md);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-md);
    text-align: left;
    cursor: pointer;
  }
  .opt:hover,
  .opt:focus-visible {
    background: var(--sc-surface-2);
  }
  li[aria-selected='true'] .opt {
    background: var(--sc-accent-soft);
  }
  .nm {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--sc-font-mono);
    overflow-wrap: anywhere;
  }
  .meta {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .act :global(svg) {
    color: var(--sc-muted);
  }
  .div {
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    padding: var(--sc-s-1) var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
    margin-top: var(--sc-s-1);
  }
  .link {
    border: 0;
    background: none;
    padding: var(--sc-s-1) 0;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-accent-ink);
    cursor: pointer;
  }
  .note {
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
</style>
