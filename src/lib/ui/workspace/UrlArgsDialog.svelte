<!-- The address's `?open=` and `?server=` dialogs (state/urlArgs.svelte.ts; docs/contracts/url-args-viewer-ui.md §1a,
     §1b), one at a time. "Open this dataset?": the link's title (body text, cut at 80 characters) over the file name
     (monospace, muted), or the file name alone (monospace), its size, "From <host>" (the full address in
     its tooltip), the link's roles muted ("Layer roles · X: log-normalized · raw: raw counts", layer names in monospace, the step's
     role names), more than one dataset in the link muted ("Only the first of 3 datasets opens for now"); Cancel / Open (off while a Zarr store is checked, after Open). A refused `?open`: why, Close only. "Connect to this server?": the host isn't on this
     site's list; Cancel / Continue, both secondary on purpose. Remote http: why, Close only. Escape, the close button,
     Cancel and Close drop the argument. Rendered at the end of <body>, its scrim over the visible viewport
     (window.visualViewport): on a phone the dialog centres on screen, not in the app's 1280 px layout. -->
<script lang="ts">
  import { urlArgs } from '../../state/urlArgs.svelte';
  import { ROLE_LABELS } from '../../state/expression';
  import { TITLE_SHOWN, URL_ARGS_TEXT as T } from '../../urlArgs';
  import Icon from '../Icon.svelte';
  import { portal, visualBoxStyle } from '../common/popover';

  const a = $derived(urlArgs.ask);
  const title = $derived(a ? (a.kind === 'open' || a.kind === 'open-refused' ? T.openTitle : T.serverTitle) : '');

  /** the link's title, cut at TITLE_SHOWN characters (the whole text in its tooltip); plain text, never markup */
  const shownTitle = (t: string) => ([...t].length > TITLE_SHOWN ? `${[...t].slice(0, TITLE_SHOWN - 1).join('')}…` : t);

  let first = $state<HTMLButtonElement | null>(null);
  $effect(() => first?.focus());

  // the scrim over the visible viewport, followed as it moves (a phone: the layout viewport is the app's 1280 px)
  let box = $state('');
  $effect(() => {
    const vv = a ? window.visualViewport : null;
    if (!vv) return;
    const set = () => (box = visualBoxStyle(vv));
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
    };
  });

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && a) {
      e.preventDefault();
      e.stopPropagation();
      urlArgs.dismiss();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if a}
  <div class="scrim" style={box || undefined} use:portal>
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-urlarg-title" tabindex="-1" data-url-arg={a.kind}>
      <div class="head">
        <h2 id="sc-urlarg-title">{title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.close} title={T.close} onclick={() => urlArgs.dismiss()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {#if a.kind === 'open'}
        <div class="body lines">
          {#if a.title}
            <span class="title" data-url-arg-title title={a.title.length > TITLE_SHOWN ? a.title : undefined}>{shownTitle(a.title)}</span>
            <span class="mono muted" data-url-arg-name>{a.name}</span>
          {:else}
            <span class="mono name" data-url-arg-name>{a.name}</span>
          {/if}
          <span data-url-arg-size>{a.size}</span>
          <span data-url-arg-from title={a.url}>{T.from}<span class="mono">{a.host}</span></span>
          {#if a.roles?.length}
            <span class="muted" data-url-arg-roles
              >{T.rolesLead}{#each a.roles as [layer, role] (layer)}{' · '}<span class="mono">{layer}</span>: {ROLE_LABELS[role].toLowerCase()}{/each}</span
            >
          {/if}
          {#if a.opens}
            <span class="muted" data-url-arg-opens>{T.onlyFirst(a.opens)}</span>
          {/if}
        </div>
        <div class="foot">
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => urlArgs.dismiss()}>{T.cancel}</button>
          <button type="button" class="btn" data-sc="btn-primary" data-url-arg-act="open" disabled={urlArgs.checking} aria-busy={urlArgs.checking} bind:this={first} onclick={() => void urlArgs.open()}>{T.open}</button>
        </div>
      {:else if a.kind === 'server'}
        <p class="body" data-url-arg-text><span class="mono">{a.host}</span>{T.notListed}</p>
        <div class="foot">
          <button type="button" class="btn" data-sc="btn-secondary" bind:this={first} onclick={() => urlArgs.dismiss()}>{T.cancel}</button>
          <button type="button" class="btn" data-sc="btn-secondary" data-url-arg-act="continue" onclick={() => urlArgs.continueServer()}>{T.continue}</button>
        </div>
      {:else}
        <p class="body" data-url-arg-text>
          {#if a.kind === 'open-refused' && a.mono && a.text.includes(a.host)}
            {a.text.slice(0, a.text.indexOf(a.host))}<span class="mono">{a.host}</span>{a.text.slice(a.text.indexOf(a.host) + a.host.length)}
          {:else}
            {a.text}
          {/if}
        </p>
        <div class="foot">
          <button type="button" class="btn" data-sc="btn-secondary" data-url-arg-act="close" bind:this={first} onclick={() => urlArgs.dismiss()}>{T.close}</button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    padding-inline: var(--sc-s-4);
    padding-bottom: var(--sc-s-4);
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    /* a phone (390 px): the whole dialog in the viewport, its long names and addresses wrapped */
    flex: 0 1 480px;
    width: 480px;
    min-width: 0;
    max-width: calc(var(--vv-w, 100vw) - 2 * var(--sc-s-4));
    max-height: calc(var(--vv-h, 100dvh) - 96px - var(--sc-s-4));
    overflow: auto;
    scrollbar-gutter: stable;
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
  }
  .body {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    overflow-wrap: anywhere;
    line-height: var(--sc-lh-body);
  }
  .lines {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lines > span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .name {
    font-weight: var(--sc-fw-medium);
  }
  .muted {
    color: var(--sc-muted);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
