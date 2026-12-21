<!-- Genomes… (spec 2026-12-17, the genome decision): a file's genome tags as chips. The registry's genomes toggle,
     under their organisms (Homo sapiens: GRCh38, GRCh37; …; the user's from the Genomes page too), ending with "Add
     genome…" (the genome form as a dialog, docs/contracts/genomes.md §3); tags are entry ids, shown by their names;
     free text adds others (Enter or comma; a genome's name or alias: its id), each plain-text one with an optional
     organism (a select, remembered per browser); the guess shows as dashed chips until clicked (confirmed) or removed.
     Save writes them (filesPanel.setTags: the library's index, the server's sidecar). -->
<script lang="ts">
  import { ORGANISMS, ORG_TEXT as O, tagTip } from '../../organisms';
  import { GENOMES_TEXT } from '../../genomes';
  import { genomeForm, tagName } from '../../state/genomes.svelte';
  import type { OrgDialog } from '../../state/filesPanel.svelte';
  import Icon from '../Icon.svelte';

  let { d }: { d: OrgDialog } = $props();
  let field = $state<HTMLInputElement>();
  $effect(() => field?.focus());

  function key(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (d.text.trim()) d.addText();
      else if (e.key === 'Enter') void d.save();
    } else if (e.key === 'Backspace' && !d.text && d.chips.length) {
      d.remove(d.chips[d.chips.length - 1].tag);
    }
  }
  function esc(e: KeyboardEvent) {
    // the Add genome… dialog on top closes first
    if (e.key === 'Escape' && !genomeForm.draft) {
      e.preventDefault();
      e.stopPropagation();
      d.close();
    }
  }
</script>

<svelte:window onkeydowncapture={esc} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-org-title" tabindex="-1" data-org-dialog>
    <div class="head">
      <h2 id="sc-org-title">{O.dialogTitle} <span class="file mono">{d.item.name}</span></h2>
      <button type="button" data-sc="btn-icon" class="icon" aria-label="Close" title="Close" onclick={() => d.close()}><Icon name="x" size={16} /></button>
    </div>
    <div class="chips" data-sc="field">
      {#each d.chips as c (c.tag)}
        <span class="chip" class:guess={c.guessed}>
          {#if c.guessed}
            <button type="button" class="ct" title={tagTip([tagName(c.tag)], d.item.guess?.filter((g) => (g.genome_id ?? g.genome) === c.tag || g.genome === tagName(c.tag)) ?? null)} aria-label={O.confirm(tagName(c.tag))} onclick={() => d.confirm(c.tag)}>{tagName(c.tag)}</button>
          {:else}
            <span class="ct">{tagName(c.tag)}</span>
          {/if}
          <button type="button" class="x" aria-label={O.remove(tagName(c.tag))} title={O.remove(tagName(c.tag))} onclick={() => d.remove(c.tag)}><Icon name="x" size={10} /></button>
        </span>
      {/each}
      <input bind:this={field} name="organisms-add" aria-label={O.addPlaceholder} placeholder={O.addPlaceholder} spellcheck="false" autocomplete="off" bind:value={d.text} onkeydown={key} />
    </div>
    {#if d.custom.length}
      <div class="customs">
        {#each d.custom as g (g)}
          <label class="corg">
            <span class="cname mono">{g}</span>
            <select name="genome-organism" data-sc="field" aria-label={O.organismOf(g)} value={d.organismOf(g)} onchange={(e) => d.setOrganism(g, e.currentTarget.value)}>
              <option value="">{O.noOrganism}</option>
              {#each ORGANISMS as o (o)}<option value={o}>{o}</option>{/each}
              {#if d.organismOf(g) && !ORGANISMS.includes(d.organismOf(g))}<option value={d.organismOf(g)}>{d.organismOf(g)}</option>{/if}
            </select>
          </label>
        {/each}
      </div>
    {/if}
    <div class="presets">
      {#each d.presets as grp (grp.organism)}
        <div class="pgroup">
          <span class="porg">{grp.organism}</span>
          {#each grp.genomes as p (p)}
            <button type="button" class="pre" aria-pressed={d.has(p)} onclick={() => d.toggle(p)}>{tagName(p)}</button>
          {/each}
        </div>
      {/each}
      <button type="button" class="link add-genome" data-sc="link" data-org-add-genome onclick={() => d.addGenome()}>{GENOMES_TEXT.addGenomeEllipsis}</button>
    </div>
    <div class="foot">
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => d.close()}>{O.cancel}</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={d.busy} onclick={() => void d.save()}>{O.save}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim, rgba(0, 0, 0, 0.3));
  }
  .dlg {
    width: min(420px, calc(100vw - 32px));
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  h2 {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-lg);
  }
  .file {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: normal;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .icon {
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    min-height: 36px;
    padding: 4px 6px;
  }
  .chips input {
    flex: 1 1 80px;
    min-width: 80px;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 1px 4px 1px 8px;
    border: 1px solid var(--sc-line);
    border-radius: 999px;
    font-size: var(--sc-fs-sm);
  }
  .chip.guess {
    border-style: dashed;
    color: var(--sc-ink-2);
  }
  .ct {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  button.ct {
    cursor: pointer;
  }
  .x {
    display: inline-flex;
    padding: 2px;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .presets {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .pgroup {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .porg {
    width: 72px;
    color: var(--sc-muted);
    font-size: 12px;
  }
  .customs {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .corg {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
  }
  .cname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pre {
    padding: 2px 10px;
    border: 1px solid var(--sc-line-soft);
    border-radius: 999px;
    background: transparent;
    color: var(--sc-ink-2);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .pre[aria-pressed='true'] {
    border-color: var(--sc-accent);
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
</style>
