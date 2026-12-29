<!-- A checklist field of the Gene sets and Enrichment panels (enrichment-mock.md): the label with its muted count on the
     right ("3 of 3"), group heads ("Human · GRCh38"), rows of a checkbox, the name and a muted meta on the right
     ("Names start with MT- · 37 genes"), long text cut with its tooltip; or, with nothing to list, the grey note and its
     link ("Open Genomes"); a muted hint under it. A group of 4 or more rows has "3 of 12" after its heading (the label,
     when it has no head) and "All · None" at that line's right; disabled rows keep their state. -->
<script lang="ts">
  import { CHECK_ALL_FROM, CHECK_ALL_TEXT } from '../../checkAll';
  import AllNone from './AllNone.svelte';

  export interface CheckRow {
    id: string;
    name: string;
    meta?: string;
    on: boolean;
    disabled?: boolean;
  }
  export interface CheckGroup {
    head: string | null;
    rows: CheckRow[];
  }
  let {
    id,
    label,
    count = '',
    groups,
    locked = false,
    ontoggle,
    onset,
    note = null,
    hint = '',
  }: {
    id: string;
    label: string;
    count?: string;
    groups: CheckGroup[];
    locked?: boolean;
    ontoggle: (id: string) => void;
    /** All / None of one group: its enabled rows, in order */
    onset: (ids: string[], on: boolean) => void;
    note?: { text: string; link: string; onlink: () => void } | null;
    hint?: string;
  } = $props();
  const any = $derived(groups.some((g) => g.rows.length));
  /** the one group without a head: the label line is its heading (its count replaces `count`) */
  const solo = $derived(groups.length === 1 && !groups[0].head ? groups[0] : null);
</script>

<div class="fld" role="group" aria-labelledby="{id}-lbl">
  <div class="lrow">
    <span class="lbl" class:solo id="{id}-lbl">{label}</span>
    {#if solo}
      {@render bulk(label, solo.rows)}
    {:else if count && any}
      <span class="lmeta sc-num">{count}</span>
    {/if}
  </div>
  {#if any}
    <div class="list">
      {#each groups as g, gi (gi)}
        {#if g.head}
          <div class="head"><span class="htext" title={g.head}>{g.head}</span>{@render bulk(g.head, g.rows)}</div>
        {/if}
        {#each g.rows as r (r.id)}
          <label class="row" title={[r.name, r.meta].filter(Boolean).join(' · ')}>
            <input type="checkbox" name="{id}-{r.id}" data-sc="check" checked={r.on} disabled={locked || r.disabled} onchange={() => ontoggle(r.id)} />
            <span class="name">{r.name}</span>
            {#if r.meta}<span class="meta sc-num">{r.meta}</span>{/if}
          </label>
        {/each}
      {/each}
    </div>
  {/if}
  {#if note}
    <div class="note" role="note">
      <span>{note.text}</span>
      <button type="button" class="lnk" data-sc="link" onclick={note.onlink}>{note.link}</button>
    </div>
  {/if}
  {#if hint}<span class="hint">{hint}</span>{/if}
</div>

{#snippet bulk(name: string, rows: CheckRow[])}
  {#if rows.length >= CHECK_ALL_FROM}
    <span class="lmeta sc-num">{CHECK_ALL_TEXT.count(rows.filter((r) => r.on).length, rows.length)}</span>
    <AllNone
      label={name}
      checks={rows.map((r) => ({ on: r.on, disabled: locked || r.disabled }))}
      onset={(on) => onset(rows.filter((r) => !r.disabled).map((r) => r.id), on)}
    />
  {/if}
{/snippet}

<style>
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lrow {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .lbl {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .lbl.solo {
    flex: 0 1 auto;
  }
  .lmeta {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) 0 var(--sc-s-half);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .htext {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-sm);
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    cursor: pointer;
    min-width: 0;
  }
  .row input {
    flex: 0 0 auto;
    margin: 0;
    accent-color: var(--sc-ink);
  }
  .name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    text-align: right;
  }
  .note {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .lnk {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  .hint {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
</style>
