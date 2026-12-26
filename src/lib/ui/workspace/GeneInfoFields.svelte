<!-- Attach gene info's fields (docs/contracts/gene-info.md §1; StepPanel renders them instead of the generic ones):
     "Table", the Files picker with the "Gene info" tables first, then the other tables (an upload is a gene table), and
     the link "From GFF/GTF…" (Make gene table; Save and attach picks the new table here); "ID column", each option with
     its overlap ("gene_id · 18,204 matched"); "Match on" (Gene IDs, or a names column of the dataset: shown when it has
     one); the match line ("18,204 of 20,113 genes matched", amber below half with "· check the ID column"; none matched:
     Run's reason says so); "Columns", every column but the ID, a column the dataset has already tagged amber "exists";
     "If a column exists" Replace | Keep both | Skip; "Preview", the first 5 matched rows with the chosen columns (a Description column fills the width left, 120-320 px,
     cut, its text in a tooltip). The
     table read and matched by Python (panel_state's `gene_info`, sclab_web.gene_info); strings: state/geneInfoStep.ts. -->
<script lang="ts">
  import type { PanelState, ParamSchema } from '../../backend';
  import { descColumn, fileParamField } from '../../files';
  import { isNumberText } from '../../nb';
  import { geneInfoUi } from '../../state/geneInfo.svelte';
  import { GI_TEXT as T, matchLine } from '../../state/geneInfoStep';
  import { steps } from '../../state/steps.svelte';
  import FileField from '../files/FileField.svelte';
  import ParamField from './ParamField.svelte';

  const GFF = /\.(gff3?|gtf)(\.gz)?$/i;
  let { key, panel, values, locked }: { key: string; panel: PanelState; values: Record<string, unknown>; locked: boolean } = $props();

  const schema = $derived(steps.schema(key));
  const param = (n: string): ParamSchema | undefined => schema?.params.find((p) => p.name === n);
  const pathP = $derived(param('path'));
  const ff = $derived(pathP ? fileParamField(pathP) : null);
  const info = $derived(panel.gene_info ?? null);
  const ok = $derived(!!info && !info.error && typeof info.total === 'number');
  const ps = $derived(panel.params);
  const line = $derived(ok ? matchLine(info?.matched, info?.total) : null);
  const matchOpts = $derived(ps.key?.options ?? []);
  const colOpts = $derived((ps.columns?.options ?? []).map(([l, v]) => [l, String(v)] as [string, string]));
  const chosen = $derived(new Set(Array.isArray(ps.columns?.value) ? (ps.columns.value as unknown[]).map(String) : []));
  const exists = $derived(new Set(info?.exists ?? []));
  const ifExists = $derived(String(ps.on_conflict?.value ?? 'replace'));
  const pv = $derived(info?.preview ?? null);
  /** the preview's Description column (not the ID column): fills the width left, cut, its text in a tooltip */
  const desc = $derived(pv ? ((i) => (i > 0 ? i : -1))(descColumn(pv.columns)) : -1);

  /** a table chosen: the ID column and columns back to their defaults (a hosted table's citation is found by its
   *  file's fingerprint, Citations) */
  function pick(path: string) {
    geneInfoUi.pickTable(path);
  }
  /** the picker takes tables here: a GFF / GTF goes through "From GFF/GTF…" (Make gene table) */
  const takes = (name: string) => !GFF.test(name) && (ff?.takes(name) ?? true);
  function toggle(c: string, on: boolean) {
    steps.setValue(key, 'columns', colOpts.map(([, v]) => v).filter((v) => (v === c ? on : chosen.has(v))));
  }
</script>

<div class="gi">
  {#if pathP && ff}
    <div class="tbl">
      {#key key}
        <FileField
          step={key}
          param="path"
          label={T.table}
          kind={['gene_table', 'table']}
          sections={[T.groupGeneInfo, T.groupTables]}
          uploadKind="gene_table"
          accept={ff.accept.split(',').filter((a) => !GFF.test(a)).join(',')}
          {takes}
          value={values.path}
          {locked}
          onchange={pick}
        />
      {/key}
      <button type="button" class="link from" data-sc="link" data-gi="from-gff" disabled={locked} onclick={() => geneInfoUi.openMake(null, true)}>{T.fromGff}</button>
    </div>
  {/if}

  {#if ok}
    {@const idP = param('id_column')}
    {@const onP = param('key')}
    {#if idP && ps.id_column}
      <ParamField step={key} p={idP} ps={{ ...ps.id_column, label: T.idColumn }} value={values.id_column} {locked} onchange={(v) => steps.setValue(key, 'id_column', v)} />
    {/if}
    {#if onP && ps.key && matchOpts.length > 1}
      <ParamField step={key} p={onP} ps={{ ...ps.key, label: T.matchOn }} value={values.key ?? null} {locked} onchange={(v) => steps.setValue(key, 'key', v)} />
    {/if}
    {#if line}<p class="match" class:warn={line.warn} data-gi="match">{line.text}</p>{/if}

    <div class="param" role="group" aria-labelledby="p-{key}-gi-columns">
      <span class="lbl" id="p-{key}-gi-columns">{T.columns}</span>
      <ul class="cols">
        {#each colOpts as [l, c] (c)}
          <li>
            <label class="chk">
              <input type="checkbox" name="p-{key}-columns-{c}" data-sc="check" checked={chosen.has(c)} disabled={locked} onchange={(e) => toggle(c, e.currentTarget.checked)} />
              <span class="cn">{l}</span>
              {#if exists.has(c)}<span class="exists" data-gi="exists">{T.exists}</span>{/if}
            </label>
          </li>
        {/each}
      </ul>
    </div>

    <div class="param">
      <span class="lbl" id="p-{key}-gi-if-exists">{T.ifExists}</span>
      <div class="seg" role="radiogroup" aria-labelledby="p-{key}-gi-if-exists" data-gi="if-exists">
        {#each T.ifExistsOptions as [l, v] (v)}
          <button type="button" role="radio" data-sc="seg" class:on={ifExists === v} aria-checked={ifExists === v} disabled={locked} onclick={() => steps.setValue(key, 'on_conflict', v)}>{l}</button>
        {/each}
      </div>
    </div>

    {#if pv && pv.columns.length}
      <div class="param">
        <span class="lbl">{T.preview}</span>
        {#if pv.rows.length}
          <div class="pvwrap">
            <table class="pv" class:fit={desc > 0} data-gi="preview">
              <thead><tr>{#each pv.columns as c, i (i)}<th scope="col" class:desc={i === desc}>{c}</th>{/each}</tr></thead>
              <tbody>
                {#each pv.rows as r, i (i)}
                  <tr
                    >{#each r as x, j (j)}{#if j === desc}<td class="desc" title={x || undefined}><span class="clip">{x ?? ''}</span></td>{:else}<td class:mono={j === 0} class:sc-num={j > 0 && isNumberText(x)}>{x ?? ''}</td>{/if}{/each}</tr
                  >
                {/each}
              </tbody>
            </table>
          </div>
        {:else}
          <p class="cap">{T.noRows}</p>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .gi {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .tbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .from {
    align-self: flex-start;
    font-size: var(--sc-fs-sm);
  }
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .match {
    margin: calc(-1 * var(--sc-s-2)) 0 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .match.warn {
    color: var(--sc-warn-ink);
  }
  .cols {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    cursor: pointer;
  }
  .cn {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    overflow-wrap: anywhere;
  }
  .exists {
    padding: 0 4px;
    border-radius: var(--sc-r-sm);
    font-size: 11px;
    color: var(--sc-warn-ink);
    background: var(--sc-warn-soft);
    border: 1px solid var(--sc-warn-line);
  }
  /* as scType's Annotate by (StepPanel), three options */
  .seg {
    display: grid;
    grid-template-columns: repeat(3, minmax(64px, auto));
    width: max-content;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button:disabled {
    cursor: not-allowed;
    color: var(--sc-faint);
  }
  .seg button.on:disabled {
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
  }
  .pvwrap {
    overflow-x: auto;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
  }
  .pv {
    border-collapse: collapse;
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .pv th,
  .pv td {
    padding: 2px var(--sc-s-2);
    text-align: left;
    border-bottom: 1px solid var(--sc-line);
    max-width: 16em;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pv th {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
    background: var(--sc-surface-sunk);
  }
  .pv tr:last-child td {
    border-bottom: 0;
  }
  /* the Description column: the width the other columns leave (the table fills its box; the column's own width
     120 px, so it never widens the table), its text one line of at most 320 px, cut with an ellipsis */
  .fit {
    width: 100%;
  }
  .pv .desc {
    width: 100%;
    min-width: 120px;
    max-width: 120px;
  }
  .clip {
    display: block;
    max-width: 320px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .cap {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
