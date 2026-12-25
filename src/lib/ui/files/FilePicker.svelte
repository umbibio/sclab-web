<!-- The file field's control (Files spec 2026-12-15): a select-style button "markers.csv · 24 KB" ("Choose a file" when
     empty); its popover lists the library's files of the field's kind (name, size, date; the newest first; a search above
     8), then a divider, "Upload…" and, with a kernel, "Server file…" (`onserver`; the browser: `onother`, the table
     dialog's URL and S3 sources), and the footer link "Show in Files" (the left panel's Files, the file flashed). The active organisms hide files tagged
     only others ("3 hidden" at the list's end shows them dimmed; "Hide 3"). Under it, a path History
     recorded that isn't here: amber "markers.csv · missing" with "Upload it again or choose another", or "markers.csv ·
     changed since this step ran" with Use current / Choose another. A file dropped on the field goes to Add file.
     Built-in resources (sclab dev76, `resources` of the param; docs/contracts/sclab-dev76-ui.md §4): a "Built-in"
     section first, each row its name, the muted description, the size and "License: …" in small text (the citation as
     its tooltip; a muted "Downloaded" once cached). Choosing one: the field reads "Downloading <name> · 1.2 of 3.4 MB"
     over a thin bar, then the name with a "Built-in" tag; a failed download "Can't download <name> · <detail>" with
     Retry. A field of several kinds can list them in sections, each under its heading (Attach gene info: "Gene info",
     then "Other tables"; FileFieldState `sections`). State: FileFieldState (state/files.svelte.ts), resources
     (state/resources.svelte.ts). -->
<script lang="ts">
  import type { ResourceChoice } from '../../backend';
  import { fmtAdded, FILES_TEXT as T, resourceSize } from '../../files';
  import { fmtSize } from '../../state/clock.svelte';
  import type { FileFieldState } from '../../state/files.svelte';
  import { fileTags } from '../../state/files.svelte';
  import { filesPage } from '../../state/filesPage.svelte';
  import { PANEL_TEXT } from '../../files';
  import { tagText } from '../../organisms';
  import { tagNames } from '../../state/genomes.svelte';
  import { resources as resStore } from '../../state/resources.svelte';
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
    resources = [],
  }: {
    st: FileFieldState;
    id: string;
    locked?: boolean;
    busy?: boolean;
    accept?: string;
    onserver?: () => void;
    onother?: () => void;
    /** the param's built-in resources (sclab dev76): the "Built-in" section */
    resources?: ResourceChoice[];
  } = $props();

  let input = $state<HTMLInputElement>();
  let root = $state<HTMLDivElement>();
  let over = $state(false);
  const kernel = $derived(runtime.isKernel);
  const warn = $derived(st.status === 'missing' || st.status === 'changed');
  /** a built-in resource downloading (the field's line and bar) or failed (its error and Retry) */
  const dl = $derived(st.download);
  const dlPct = $derived(dl?.status === 'downloading' && dl.total ? Math.min(100, (100 * dl.done) / dl.total) : null);
  /** a resource row's small line: "License: CC BY 4.0", "Downloaded" once cached */
  function resSmall(r: ResourceChoice): string {
    const cached = resStore.state(r.name, r).status === 'cached';
    return [r.license ? T.license(r.license) : '', cached ? T.downloaded : ''].filter(Boolean).join(' · ');
  }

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
  <button
    {id}
    type="button"
    class="sel"
    class:warn
    class:empty={st.status === 'empty' && dl?.status !== 'downloading'}
    disabled={locked || busy || dl?.status === 'downloading'}
    aria-haspopup="listbox"
    aria-expanded={st.open}
    onclick={() => st.toggle()}
  >
    {#if busy || dl?.status === 'downloading'}<Icon name="loader-circle" size={16} spin />{:else if locked}<Icon name="lock" size={16} />{:else if warn}<Icon name="triangle-alert" size={16} />{:else}<Icon name="file-text" size={16} />{/if}
    {#if dl?.status === 'downloading'}
      <span class="txt" role="status">{dl.line}</span>
    {:else}
      <span class="txt">{st.label}</span>
      {#if st.builtIn}<span class="bitag" data-builtin-tag>{T.builtIn}</span>{/if}
    {/if}
    <Icon name="chevron-down" size={16} />
    {#if dl?.status === 'downloading'}
      <span class="dlbar" aria-hidden="true"><span class="dlfill" class:sweep={dlPct == null} style={dlPct != null ? `width:${dlPct}%` : undefined}></span></span>
    {/if}
  </button>
  <input bind:this={input} type="file" name="{id}-upload" {accept} hidden onchange={picked} />
  {#if st.open}
    <div class="pop" role="dialog" aria-label={T.choose}>
      {#if st.searchable}
        <!-- svelte-ignore a11y_autofocus -->
        <input class="q" name="{id}-search" data-sc="field" type="search" placeholder={T.filter} bind:value={st.query} autofocus />
      {/if}
      {#if resources.length}
        <div class="sect" id="{id}-builtin">{T.builtIn}</div>
        <ul role="listbox" aria-labelledby="{id}-builtin" data-builtin>
          {#each resources as r (r.name)}
            {@const small = resSmall(r)}
            <li role="option" aria-selected={st.builtIn === r.name}>
              <button type="button" class="opt res" title={r.citation ?? undefined} onclick={() => void st.useResource(r.name)}>
                <span class="rtop">
                  <span class="rnm">{r.name}</span>
                  {#if r.size != null}<span class="meta sc-num">{resourceSize(r.size)}</span>{/if}
                </span>
                {#if r.description}<span class="rdesc">{r.description}</span>{/if}
                {#if small}<span class="rsmall">{small}</span>{/if}
              </button>
            </li>
          {/each}
        </ul>
        {#if st.options.length}<div class="div" role="separator"></div>{/if}
      {/if}
      {#each st.groups as g, gi (gi)}
        {#if g.files.length}
          {#if g.label}<div class="sect" id="{id}-group-{gi}">{g.label}</div>{/if}
          <ul role="listbox" aria-label={g.label ? undefined : T.choose} aria-labelledby={g.label ? `${id}-group-${gi}` : undefined} data-group={g.label || undefined}>
            {#each g.files as f (f.sha256)}
              {@const tags = fileTags(f)}
              <li role="option" aria-selected={st.file?.sha256 === f.sha256}>
                <button type="button" class="opt" class:dim={st.isHidden(f)} onclick={() => st.choose(f)}>
                  <span class="nm">{f.name}</span>
                  {#if tags.length}<span class="tag">{tagText(tagNames(tags))}</span>{/if}
                  <span class="meta sc-num">{fmtSize(f.size)} · {fmtAdded(f.added)}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {/each}
      {#if st.hidden.length}
        <button type="button" class="hid link" data-sc="link" data-hidden-link onclick={() => (st.showHidden = !st.showHidden)}>{st.showHidden ? PANEL_TEXT.hide(st.hidden.length) : PANEL_TEXT.hidden(st.hidden.length)}</button>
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
            void filesPage.reveal({ sha256: st.file?.sha256 ?? null });
          }}>{T.manage}</button
        >
      </div>
    </div>
  {/if}
</div>
{#if dl?.status === 'error'}
  <div class="rerr">
    <span class="errline" role="alert">{dl.line}</span>
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={locked} onclick={() => void st.retryResource()}>{T.retry}</button>
  </div>
{/if}
{#if st.status === 'missing'}
  <span class="note">{T.missingNext}</span>
{:else if st.status === 'changed'}
  <div class="acts">
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={locked} onclick={() => st.useCurrent()}>{T.useCurrent}</button>
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={locked} onclick={() => st.toggle()}>{T.chooseAnother}</button>
  </div>
{/if}

<style>
  .opt.dim {
    opacity: 0.55;
  }
  .tag {
    flex: 0 0 auto;
    padding: 0 4px;
    border: 1px solid var(--sc-line-soft);
    border-radius: 3px;
    color: var(--sc-muted);
    font-size: 11px;
  }
  .hid {
    margin: 2px var(--sc-s-2);
    font-size: 12px;
  }
  .fp {
    position: relative;
    border-radius: var(--sc-r-md);
  }
  .fp.over {
    outline: 2px dashed var(--sc-accent);
    outline-offset: 2px;
  }
  .sel {
    position: relative;
    overflow: hidden;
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
  .bitag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    font-size: 11px;
    line-height: 16px;
    color: var(--sc-muted);
    white-space: nowrap;
  }
  /* the download's thin bar along the field's bottom edge */
  .dlbar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--sc-run-track);
  }
  .dlfill {
    display: block;
    height: 2px;
    background: var(--sc-run);
    transition: width var(--sc-dur-2) linear;
  }
  .dlfill.sweep {
    width: 30%;
    animation: sc-sweep var(--sc-dur-sweep) linear infinite;
  }
  .sect {
    padding: var(--sc-s-1) var(--sc-s-2) 2px;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  .opt.res {
    flex-direction: column;
    align-items: stretch;
    gap: 2px;
  }
  .rtop {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .rnm {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .rdesc {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .rsmall {
    font-size: 11px;
    color: var(--sc-muted);
  }
  .rerr {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .errline {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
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
    scrollbar-gutter: stable;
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
