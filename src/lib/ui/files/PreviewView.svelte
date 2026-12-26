<!-- A file's short preview (Files spec): a table's first rows × columns, then "1,204 rows · 8 columns"; a .gmt's
     "48 gene sets · median 32 genes" and its first 3 set names. Used by the field's disclosure (Files, a release's gene
     table in Genomes) and the Add file dialog (where a cut text has no row count). A gene table's Description column
     (descColumn; the backend puts it last) is one line up to 320 px, cut with an ellipsis, its full text in a tooltip. -->
<script lang="ts">
  import { descColumn, FILES_TEXT as T, type FilePreview } from '../../files';
  import { isNumberText } from '../../nb';

  let { pv }: { pv: FilePreview } = $props();
  const desc = $derived(pv.kind === 'table' ? descColumn(pv.columns) : -1);
</script>

{#if pv.kind === 'table'}
  <div class="tbl">
    <table>
      <thead><tr>{#each pv.columns as c, i (i)}<th class:desc={i === desc}>{c}</th>{/each}</tr></thead>
      <tbody>
        {#each pv.rows as r, i (i)}<tr
            >{#each r as v, j (j)}{#if j === desc}<td class="desc" title={v || undefined}>{v}</td>{:else}<td class:sc-num={j > 0 && isNumberText(v)}>{v}</td>{/if}{/each}</tr
          >{/each}
      </tbody>
    </table>
  </div>
  {#if pv.n_rows !== null}<span class="cap sc-num">{T.tableSize(pv.n_rows, pv.n_cols)}</span>{/if}
{:else if pv.kind === 'gene_sets'}
  <span class="cap">{T.geneSets(pv.n_sets, pv.median_genes)}</span>
  <ul>{#each pv.names as n, i (i)}<li>{n}</li>{/each}</ul>
{/if}

<style>
  .tbl {
    max-width: 100%;
    overflow: auto;
    scrollbar-gutter: stable;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  table {
    border-collapse: collapse;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  th,
  td {
    padding: 2px var(--sc-s-2);
    text-align: left;
    white-space: nowrap;
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .desc {
    max-width: 320px;
  }
  th {
    font-weight: var(--sc-fw-semibold);
    border-bottom: 1px solid var(--sc-line-soft);
    background: var(--sc-surface-2);
  }
  .cap {
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  ul {
    margin: 0;
    padding-left: var(--sc-s-4);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
</style>
