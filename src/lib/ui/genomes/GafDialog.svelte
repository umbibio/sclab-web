<!-- GAF file… (the reference's Gene sets › Import… ▾; the board has the menu item only, docs/contracts/genomes.md):
     Component (the reference's genomes), GAF file and GO ontology (go.obo or go-basic.obo), both chosen on this computer
     (nothing is downloaded); Import reads them with sclab (read_obo, read_gaf, go_collections), the progress line while
     it does (go.obo takes a few seconds), then GO · biological process, molecular function and cellular component are
     Enrichment sets of the component. State: GafDraft in state/genomesPage.svelte.ts. -->
<script lang="ts">
  import { REF_TEXT as T } from '../../references';
  import { genomesPage as pg, type GafDraft } from '../../state/genomesPage.svelte';
  import ProgressBar from '../common/ProgressBar.svelte';
  import Icon from '../Icon.svelte';

  let { d }: { d: GafDraft } = $props();
  let gafInput = $state<HTMLInputElement>();
  let oboInput = $state<HTMLInputElement>();

  function pick(input: HTMLInputElement | undefined, then: (f: File) => void) {
    const f = input?.files?.[0];
    if (input) input.value = '';
    if (f) then(f);
  }
  function close() {
    if (!d.busy) pg.gafd = null;
  }
</script>

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="gn-gaf-title" data-gaf-dialog>
    <div class="dhead">
      <h2 id="gn-gaf-title">{T.gafTitle}</h2>
      <button type="button" class="icon-btn" data-sc="btn-icon" aria-label={T.close} title={T.close} disabled={d.busy} onclick={close}><Icon name="x" size={16} /></button>
    </div>
    <div class="dbody">
      <label class="lab"><span>{T.component}</span>
        <select class="field" data-sc="field" name="gaf-component" value={d.component} disabled={d.busy} onchange={(e) => (d.component = e.currentTarget.value)}>
          {#each pg.componentOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
        </select>
      </label>
      <div class="lab"><span>{T.gaf}</span>
        <button type="button" class="field file" class:set={!!d.gaf} data-sc="field" data-gaf-file disabled={d.busy} onclick={() => gafInput?.click()}>{d.gaf ? d.gaf.name : T.chooseFile}</button>
      </div>
      <div class="lab"><span>{T.obo}</span>
        <button type="button" class="field file" class:set={!!d.obo} data-sc="field" data-gaf-obo disabled={d.busy} onclick={() => oboInput?.click()}>{d.obo ? d.obo.name : T.chooseFile}</button>
        <span class="mut">{T.oboHint}</span>
      </div>
      <input bind:this={gafInput} class="hidden" type="file" name="gaf-file" accept=".gaf,.gaf.gz,.gz,.txt" onchange={() => pick(gafInput, (f) => ((d.gaf = f), (d.error = '')))} />
      <input bind:this={oboInput} class="hidden" type="file" name="gaf-obo" accept=".obo,.obo.gz,.gz" onchange={() => pick(oboInput, (f) => ((d.obo = f), (d.error = '')))} />
      {#if d.busy}
        <div class="reading" role="status" data-gaf-reading>
          <span class="mut">{d.line}</span>
          <ProgressBar pct={d.pct} label={T.reading} />
        </div>
      {/if}
      {#if d.error}<p class="err" role="alert" data-gaf-error>{d.error}</p>{/if}
    </div>
    <div class="dfoot">
      <button type="button" class="btn" data-sc="btn-secondary" disabled={d.busy} onclick={close}>{T.cancel}</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={!d.ok} data-gaf-import onclick={() => void pg.importGaf()}>{T.import}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 72px;
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 480px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 112px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .dbody {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .lab {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
  }
  .mut {
    color: var(--sc-muted);
    font-weight: var(--sc-fw-regular);
    font-size: var(--sc-fs-sm);
  }
  .hidden {
    display: none;
  }
  p {
    margin: 0;
  }
  .file {
    display: flex;
    align-items: center;
    text-align: left;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .file.set {
    color: var(--sc-ink);
    font-family: var(--sc-font-mono, monospace);
    font-size: var(--sc-fs-sm);
  }
  .reading {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .err {
    color: var(--sc-danger-ink);
    font-size: var(--sc-fs-sm);
  }
</style>
