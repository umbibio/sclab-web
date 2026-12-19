<!-- Code tab (Secondary.dc.html): the script that reproduces the analysis (`session.code`), with Copy and Download .py.
     Cancelled and failed runs are not in it (sclab's generator skips them). -->
<script lang="ts">
  import { baseName, saveText } from '../../download';
  import { code } from '../../state/code.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { steps } from '../../state/steps.svelte';
  import { toasts } from '../../state/toasts.svelte';

  // load when the tab opens and after each change of the data; a step running holds the Python worker, so wait
  $effect(() => {
    void dataset.summary;
    if (!steps.busy) code.load();
  });

  const lines = $derived((code.text ?? '').replace(/\n$/, '').split('\n'));

  async function copy() {
    if (code.text === null) return;
    try {
      await navigator.clipboard.writeText(code.text);
      toasts.push('info', 'Code copied');
    } catch {
      toasts.push('error', "Can't copy · clipboard blocked");
    }
  }

  function download() {
    if (code.text !== null) saveText(`${baseName(dataset.summary?.name)}.py`, code.text, 'text/x-python');
  }
</script>

<div class="bar">
  <button type="button" class="btn" data-sc="btn-secondary" disabled={code.text === null} onclick={copy}>Copy</button>
  <button type="button" class="btn" data-sc="btn-secondary" disabled={code.text === null} onclick={download}>Download .py</button>
  <span class="cap">Runs unchanged in a notebook</span>
</div>

{#if code.error}
  <p class="state danger">{code.error}</p>
{:else if code.text === null}
  <p class="state">Loading</p>
{:else}
  <pre class="code" aria-busy={code.loading}>{#each lines as l, i (i)}<span class:cm={l.trimStart().startsWith('#')}>{l}</span>{'\n'}{/each}</pre>
{/if}

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3) 0;
  }
  .code {
    margin: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
    padding: var(--sc-s-3);
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    line-height: var(--sc-lh-code);
    color: var(--sc-ink);
    white-space: pre;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .cm {
    color: var(--sc-muted);
  }
  .state {
    padding: var(--sc-s-4) var(--sc-s-3);
    color: var(--sc-muted);
  }
  .state.danger {
    color: var(--sc-danger-ink);
  }
</style>
