<!-- Add file (Files spec and review 2026-12-15; Upload… in Settings → Files or in a step's field, Add server file… in
     Settings): Name (prefilled), Kind (detected, editable; preset and locked from a field), a short preview of the
     file's first bytes, Add. The same fingerprint already in Files: nothing added, the toast "Already in Files as
     markers.csv", that file selected. Never a silent replace: the file's own name taken by other contents prefills a
     free one ("markers (2).csv") with the muted "A different markers.csv exists"; the taken name typed back shows the
     amber "Replaces markers.csv · 2 steps will show it changed" and Add becomes a danger "Replace". State: files.adding
     (state/files.svelte.ts). -->
<script lang="ts">
  import { FILES_TEXT as T, KIND_LABEL } from '../../files';
  import { sizePair } from '../../nb';
  import { files } from '../../state/files.svelte';
  import Icon from '../Icon.svelte';
  import PreviewView from './PreviewView.svelte';

  const a = $derived(files.adding);
  let nameEl = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (nameEl) {
      nameEl.focus();
      nameEl.select();
    }
  });
  const progress = $derived(a?.progress ? (a.progress.total ? `${a.progress.label} · ${sizePair(a.progress.done ?? 0, a.progress.total)}` : a.progress.label) : '');

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && a && !a.busy) {
      e.preventDefault();
      e.stopPropagation();
      a.close();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if a}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-addfile-title" tabindex="-1">
      <div class="dhead">
        <h2 id="sc-addfile-title">{T.addTitle}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" disabled={a.busy} onclick={() => a.close()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <div class="dbody">
        <label class="lbl">
          {T.addName}
          <input
            bind:this={nameEl}
            name="addfile-name"
            class="field mono"
            data-sc="field"
            type="text"
            spellcheck="false"
            bind:value={a.name}
            oninput={() => (a.error = '')}
            onkeydown={(e) => e.key === 'Enter' && void a.add()}
          />
        </label>
        {#if a.replaces}<span class="warn" role="status">{a.replaces}</span>{:else if a.differs}<span class="mut">{a.differs}</span>{/if}
        <label class="lbl">
          {T.addKind}
          <select name="addfile-kind" class="field" data-sc="field" bind:value={a.kind} disabled={!!a.locked}>
            {#each files.kinds.includes(a.kind) ? files.kinds : [...files.kinds, a.kind] as k (k)}<option value={k}>{KIND_LABEL[k]}</option>{/each}
          </select>
        </label>
        {#if a.preview && a.preview.kind !== 'none'}<PreviewView pv={a.preview} />{/if}
        {#if progress}<span class="mut" role="status">{progress}</span>{/if}
        {#if a.error}<span class="err" role="alert">{a.error}</span>{/if}
      </div>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" disabled={a.busy} onclick={() => a.close()}>{T.cancel}</button>
        <button type="button" class="btn" data-sc={a.replacing ? 'btn-danger' : 'btn-primary'} disabled={a.busy || !a.name.trim()} onclick={() => void a.add()}>
          {#if a.busy}<Icon name="loader-circle" size={16} spin />{/if}{a.replacing ? T.replace : T.add}
        </button>
      </div>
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
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 520px;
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
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .dbody {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    min-width: 0;
  }
  .lbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .mut {
    margin-top: calc(-1 * var(--sc-s-2));
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .warn {
    margin-top: calc(-1 * var(--sc-s-2));
    align-self: flex-start;
    padding: 2px var(--sc-s-2);
    border: 1px solid var(--sc-warn-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-warn-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
