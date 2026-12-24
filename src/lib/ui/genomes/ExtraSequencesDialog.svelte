<!-- Add extra sequences (layouts/genomes-library-mock.md; 480 px): FASTA file ("tdTomato.fa · 1 sequence"), GTF file
     (optional), Name, Construct or marker with its hint; Cancel, Add (a FASTA and a name). The files go to Files; the
     extra's genes are the GTF's gene ids, else the FASTA's sequence names. State: ExtraDraft in
     state/genomesPage.svelte.ts. -->
<script lang="ts">
  import { REF_TEXT as T } from '../../references';
  import { genomesPage as pg, type ExtraDraft } from '../../state/genomesPage.svelte';
  import Icon from '../Icon.svelte';

  let { d }: { d: ExtraDraft } = $props();
  let faInput = $state<HTMLInputElement>();
  let gtfInput = $state<HTMLInputElement>();

  function pick(input: HTMLInputElement | undefined, then: (f: File) => void) {
    const f = input?.files?.[0];
    if (input) input.value = '';
    if (f) then(f);
  }
</script>

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="gn-ex-title" data-extra-dialog>
    <div class="dhead">
      <h2 id="gn-ex-title">{T.extraTitle}</h2>
      <button type="button" class="icon-btn" data-sc="btn-icon" aria-label={T.close} title={T.close} onclick={() => (pg.ex = null)}><Icon name="x" size={16} /></button>
    </div>
    <div class="dbody">
      <div class="lab"><span>{T.fasta}</span>
        <button type="button" class="field file" class:set={!!d.fasta} data-sc="field" data-ex-fasta onclick={() => faInput?.click()}>{d.fasta ? T.fastaLine(d.fasta.file.name, d.fasta.names.length) : T.chooseFile}</button>
      </div>
      <div class="lab"><span>{T.gtf} <span class="mut">{T.optional}</span></span>
        <button type="button" class="field file" class:set={!!d.gtf} data-sc="field" data-ex-gtf onclick={() => gtfInput?.click()}>{d.gtf ? d.gtf.file.name : T.chooseFile}</button>
      </div>
      <input bind:this={faInput} class="hidden" type="file" name="extra-fasta" accept=".fa,.fasta,.fna,.txt" onchange={() => pick(faInput, (f) => void d.pickFasta(f))} />
      <input bind:this={gtfInput} class="hidden" type="file" name="extra-gtf" accept=".gtf,.gff,.gff3" onchange={() => pick(gtfInput, (f) => void d.pickGtf(f))} />
      <label class="lab"><span>{T.name}</span>
        <input class="field" data-sc="field" type="text" name="extra-name" spellcheck="false" autocomplete="off" value={d.name} oninput={(e) => (d.name = e.currentTarget.value)} />
      </label>
      <div class="chk">
        <label class="ck"><input type="checkbox" name="extra-marker" checked={d.marker} onchange={() => (d.marker = !d.marker)} />{T.constructOrMarker}</label>
        <span class="mut hint">{T.markerHint}</span>
      </div>
      {#if d.error}<p class="err" role="alert" data-ex-error>{d.error}</p>{/if}
    </div>
    <div class="dfoot">
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.ex = null)}>{T.cancel}</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={!d.ok} data-ex-add onclick={() => void pg.addExtra()}>{T.add}</button>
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
  .chk {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .ck {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-weight: var(--sc-fw-medium);
    cursor: pointer;
  }
  .ck input {
    margin: 0;
    width: 16px;
    height: 16px;
    accent-color: var(--sc-ink);
  }
  .hint {
    padding-left: 24px;
  }
  .err {
    color: var(--sc-danger-ink);
    font-size: var(--sc-fs-sm);
  }
</style>
