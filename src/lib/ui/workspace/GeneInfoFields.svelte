<!-- Attach gene info's fields (specs gene-aliases.md §1-§3, §6, §11; docs/contracts/gene-info.md §1; StepPanel renders
     them instead of the generic ones): "Genomes", one block per genome (title, "Aligned to", the "Gene info" select with
     Hosted / In Files / File… / None and its lines; File…: Release, VEuPathDB's links, the dropped files with their
     roles, the match line, the drop zone); "Match on"; "Columns" (every chosen source's columns, "exists" tags, "Also
     adds gene_id_current, gene_id_status"); "More options" (If a column exists); "Gene IDs", the last runs' counts per
     genome with links to the Genes table. State: state/geneInfoPanel.svelte.ts; strings: GI_TEXT (geneInfoStep.ts). -->
<script lang="ts">
  import type { PanelState } from '../../backend';
  import { descColumn, FILES_TEXT } from '../../files';
  import { isNumberText } from '../../nb';
  import { datasets } from '../../state/datasets.svelte';
  import { datasetsPage } from '../../state/datasetsPage.svelte';
  import { files } from '../../state/files.svelte';
  import { geneInfoUi } from '../../state/geneInfo.svelte';
  import { geneInfoPanel as gp, type Block, type DropFile } from '../../state/geneInfoPanel.svelte';
  import { ID_STATUSES, type IdStatus } from '../../state/geneInfoRecords';
  import { GI_TEXT as T } from '../../state/geneInfoStep';
  import { runtime } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import { GENE_OFFER_TEXT } from '../../geneCatalog';
  import ParamField from './ParamField.svelte';
  import TableDialog from './TableDialog.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';
  import SplitGenomes from './SplitGenomes.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { splitGenomes as sg } from '../../state/splitGenomes.svelte';
  import { GENE_ID_COL, SPLIT_TEXT } from '../../splitGenomes';
  import type { TableChoice } from '../../state/tablebrowser.svelte';

  let { key, panel, values, locked }: { key: string; panel: PanelState; values: Record<string, unknown>; locked: boolean } = $props();

  $effect(() => gp.ensure());

  const schema = $derived(steps.schema(key));
  const ps = $derived(panel.params);
  const info = $derived(panel.gene_info ?? null);
  const blocks = $derived(gp.blocks);
  const heading = $derived(gp.heading);
  const idx = $derived(gp.index);
  const cols = $derived(gp.columns);
  const exists = $derived(gp.exists);
  const ifExists = $derived(String(ps.on_conflict?.value ?? 'replace'));
  // without gene info's own output columns (gene_id_status, biotype, …)
  // the split's gene_id stays listed, even where it equals the var names
  const held = $derived(gp.held);
  const matchOpts = $derived.by(() => {
    const opts = gp.matchOptions(ps.key?.options ?? []);
    const listed = opts.some((o: unknown) => (Array.isArray(o) ? o[1] : o) === GENE_ID_COL);
    return held && !listed ? [...opts, [GENE_ID_COL, GENE_ID_COL] as [string, string]] : opts;
  });
  let change = $state<HTMLButtonElement>();
  let quiet = $state(false);
  $effect(() => {
    if (sg.focus === 'change' && change) {
      quiet = sg.quiet;
      change.focus();
      sg.focus = null;
    }
  });
  const rows = $derived(gp.summaryRows);
  const kernel = $derived(runtime.backend.kind === 'kernel');
  let over = $state<string | null>(null);
  const inputs = $state<Record<string, HTMLInputElement | undefined>>({});
  const chooseBtns = $state<Record<string, HTMLButtonElement | undefined>>({});

  const fmt = (x: number) => x.toLocaleString('en-US');

  function pick(b: Block, files: FileList | null) {
    if (files?.length) void gp.addFiles(b, [...files]);
  }
  function onDrop(b: Block, e: DragEvent) {
    e.preventDefault();
    over = null;
    if (!locked) pick(b, e.dataTransfer?.files ?? null);
  }
  function remove(b: Block, f: DropFile) {
    gp.removeFile(b, f.role);
    chooseBtns[b.key]?.focus();
  }
  function fromGff(b: Block) {
    geneInfoUi.openMake(null, true, (path) => {
      const lf = files.list.find((x) => x.path === path);
      if (lf) void gp.takeFile(b, lf);
    });
  }
  function setInInfo() {
    datasetsPage.openInfo(datasets.current);
  }
  /** a custom table: its ID column and Preview come from the step's panel (the table is the step's path) */
  const isCustom = (f: DropFile | null) => !!f && f.format === 'table' && !/\.genes\.tsv(\.gz)?$/i.test(f.name);
  /** Server files…: the Choose a table dialog, for the block it was opened from */
  let browsing = $state<Block | null>(null);
  function useSource(c: TableChoice) {
    const b = browsing;
    browsing = null;
    if (b) void gp.addSource(b, c);
  }
  const statusWord = (s: IdStatus) => s;
</script>

<div class="gi">
  {#if gp.stale}<p class="sub warn" role="status" data-gi="stale">{gp.stale}</p>{/if}
  <SplitGenomes id="p-{key}" {locked} />
  <div class="param">
    <div class="gh">
      <span class="lbl" id="p-{key}-gi-genomes">{T.genomes}</span>
      {#if sg.changing}
        <span class="from whole">{SPLIT_TEXT.byPrefix} · <button type="button" class="link" class:quiet onblur={() => (quiet = false)} data-sc="link" data-gi="change-split" aria-label={SPLIT_TEXT.changeName} aria-expanded={sg.open} bind:this={change} onclick={() => sg.toggle()}>{SPLIT_TEXT.change}</button></span>
      {:else if heading.text}<span class="from" title={heading.full}>{heading.text}</span>{/if}
    </div>
    {#if idx.line}
      <p class="idx" role="status" data-gi="index-line">
        <span>{idx.line}</span>
        <button type="button" class="link" data-sc="link" onclick={() => gp.retry()}>{T.retry}</button>
      </p>
    {/if}
    <div class="blocks" role="group" aria-labelledby="p-{key}-gi-genomes">
      {#each blocks as b (b.key)}
        {@const v = gp.value(b)}
        {@const d = gp.drop(b)}
        {@const lines = gp.lines(b)}
        {@const links = v === 'file' ? gp.links(b) : null}
        {@const match = gp.matchLine(b)}
        {@const genesLine = gp.genesLine(b)}
        {@const noGenes = gp.noGenes(b)}
        <section
          class="blk"
          class:over={over === b.key}
          data-gi-block={b.key || 'all'}
          aria-label={b.title}
          ondragover={(e) => {
            if (v === 'file' && !locked) {
              e.preventDefault();
              over = b.key;
            }
          }}
          ondragleave={() => (over = over === b.key ? null : over)}
          ondrop={(e) => (v === 'file' ? onDrop(b, e) : undefined)}
        >
          <div class="bt">
            <span class="title">{b.title}</span>
            {#if genesLine}<span class="muted num" data-gi="genes">{genesLine}</span>{/if}
          </div>
          {#if noGenes}<p class="sub warn" data-gi="no-genes">{noGenes}</p>{/if}
          {#if b.aligned !== null}
            <div class="row">
              <span class="rl">{T.alignedTo}</span>
              {#if b.aligned}<span data-gi="aligned">{b.aligned}</span>{:else}<span class="val"><span class="muted">{T.notSet}</span><span class="muted" aria-hidden="true">&nbsp;·&nbsp;</span><button type="button" class="link" data-sc="link" data-gi="set-in-info" onclick={setInInfo}>{T.setInInfo}</button></span>{/if}
            </div>
          {/if}
          <div class="row src">
            <label class="rl" for="p-{key}-gi-src-{b.key}">{T.geneInfo}</label>
            <select id="p-{key}-gi-src-{b.key}" class="field" data-sc="field" data-gi="source" title={gp.optionLabel(b, v) || undefined} disabled={locked || idx.st === 'loading'} value={idx.st === 'loading' ? '' : v} onchange={(e) => gp.set(b, e.currentTarget.value)}>
              {#if idx.st === 'loading'}
                <option value="">{GENE_OFFER_TEXT.loading}</option>
              {:else}
                {#each gp.options(b) as g, i (i)}
                  {#if g.label}
                    <optgroup label={g.label}>
                      {#each g.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
                    </optgroup>
                  {:else}
                    {#each g.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
                  {/if}
                {/each}
              {/if}
            </select>
          </div>
          {#each lines as l, i (i)}<p class="sub" class:warn={l.warn} data-gi="line">{l.text}</p>{/each}
          {#if held && match}<p class="sub" class:warn={match.warn} data-gi="match">{match.text}</p>{/if}

          {#if v === 'file'}
            <div class="row">
              <label class="rl" for="p-{key}-gi-rel-{b.key}">{T.release}</label>
              <input id="p-{key}-gi-rel-{b.key}" class="field" data-sc="field" data-gi="release" list="p-{key}-gi-rels-{b.key}" disabled={locked} value={gp.releaseText(b)} oninput={(e) => gp.setRelease(b, e.currentTarget.value)} />
              <datalist id="p-{key}-gi-rels-{b.key}">{#each gp.releaseChoices(b) as r (r)}<option value={r}></option>{/each}</datalist>
            </div>
            {#if links}
              <div class="links" data-gi="links">
                <p class="sub">{T.downloadFrom(links.site)}</p>
                {#each links.files as f (f.url)}
                  <a class="mono lk" href={f.url} target="_blank" rel="noopener" aria-label="{f.name}, {T.opens(new URL(f.url).host)}">{f.name} ↗</a>
                {/each}
                {#if links.downloads}<a class="lk" href={links.downloads} target="_blank" rel="noopener" aria-label="{T.siteDownloads(links.site)}, {T.opens(new URL(links.downloads).host)}">{T.siteDownloads(links.site)}</a>{/if}
              </div>
            {/if}
            {#each [d.gene, d.aliases].filter((x): x is DropFile => !!x) as f (f.role)}
              <div class="frow" data-gi="file" data-role={f.role}>
                <span class="ok" aria-hidden="true">✓</span>
                <span class="mono fname" title={f.name}>{f.name}</span>
                <button type="button" class="x" data-sc="btn-icon" aria-label={T.remove(f.name)} disabled={locked} onclick={() => remove(b, f)}>×</button>
                <span class="sub role">{f.role === 'gene_info' ? T.roleGene(f.n) : T.roleAliases(f.n)}</span>
              </div>
              {#if f.role === 'gene_info' && isCustom(f) && info && !info.error && values.path === f.path}
                {@const idP = schema?.params.find((p) => p.name === 'id_column')}
                {#if idP && ps.id_column}
                  <ParamField step={key} p={idP} ps={{ ...ps.id_column, label: T.idColumn }} value={values.id_column} {locked} onchange={(x) => steps.setValue(key, 'id_column', x)} />
                {/if}
                {@const pv = info.preview}
                {#if pv && pv.columns.length && pv.rows.length}
                  {@const desc = ((i) => (i > 0 ? i : -1))(descColumn(pv.columns))}
                  <div class="pvwrap">
                    <table class="pv" class:fit={desc > 0} data-gi="preview">
                      <thead><tr>{#each pv.columns as c, i (i)}<th scope="col" class:desc={i === desc}>{c}</th>{/each}</tr></thead>
                      <tbody>
                        {#each pv.rows as r, i (i)}
                          <tr>{#each r as x, j (j)}{#if j === desc}<td class="desc" title={x || undefined}><span class="clip">{x ?? ''}</span></td>{:else}<td class:mono={j === 0} class:sc-num={j > 0 && isNumberText(x)}>{x ?? ''}</td>{/if}{/each}</tr>
                        {/each}
                      </tbody>
                    </table>
                  </div>
                {/if}
              {/if}
            {/each}
            {#if d.gene && !d.aliases}<p class="sub" data-gi="no-aliases">{T.noAliases}</p>{/if}
            {#if d.reading}<p class="sub" data-gi="reading">{d.reading}</p>{/if}
            {#if match && !held}<p class="sub" class:warn={match.warn} data-gi="match">{match.text}</p>{/if}
            {#if d.error}
              <p class="err" role="alert" data-gi="error">
                <span>{d.error.text}</span>
                {#if d.error.useFor}
                  {@const to = blocks.find((x) => x.key === d.error?.useFor)}
                  {#if to}<button type="button" class="link" data-sc="link" onclick={() => gp.useFor(b, to.key)}>{T.useFor(to.short)}</button>{/if}
                {/if}
              </p>
            {/if}
            <span class="sr" role="status">{d.status}</span>
            <div class="zone" data-gi="zone">
              <span class="muted">{T.dropHere}</span>
              <span class="acts">
                <button type="button" class="link" data-sc="link" bind:this={chooseBtns[b.key]} disabled={locked} onclick={() => inputs[b.key]?.click()}>{T.chooseFile}</button>
                <span class="muted">·</span>
                <button type="button" class="link" data-sc="link" data-gi="from-gff" disabled={locked} onclick={() => fromGff(b)}>{T.fromGff}</button>
                {#if kernel}
                  <span class="muted">·</span>
                  <button type="button" class="link" data-sc="link" data-gi="server-files" disabled={locked} onclick={() => (browsing = b)}>{T.serverFiles}</button>
                {/if}
              </span>
              <input type="file" name="p-{key}-gi-file-{b.key}" multiple hidden bind:this={inputs[b.key]} onchange={(e) => {
                pick(b, e.currentTarget.files);
                e.currentTarget.value = '';
              }} />
            </div>
            <p class="sub" data-gi="hint">{b.veupath ? T.hint : b.genome?.source_kind === 'user' ? T.hintCustom : T.hint}</p>
          {/if}
        </section>
      {/each}
      {#if gp.extra || gp.noGenome || gp.multi}
        <section class="blk">
          {#if gp.extra}<p class="sub" data-gi="extra" title={gp.extra.ids}><GlossaryText text={gp.extra.text} /></p>{/if}
          {#if gp.noGenome}<p class="sub" data-gi="no-genome" title={gp.noGenome.ids}>{gp.noGenome.text}</p>{/if}
          {#if gp.multi}<p class="sub" data-gi="multi" title={gp.multi.ids}>{gp.multi.text}</p>{/if}
        </section>
      {/if}
    </div>
  </div>

  {#if matchOpts.length > 1 && schema?.params.find((p) => p.name === 'key')}
    {@const onP = schema.params.find((p) => p.name === 'key')!}
    <ParamField step={key} p={onP} ps={{ ...ps.key, options: matchOpts, label: T.matchOn }} value={gp.matchKey} {locked} onchange={(x) => gp.setMatchKey(key, x)} />
  {/if}

  {#if cols.length}
    <div class="param" role="group" aria-labelledby="p-{key}-gi-columns">
      <div class="gh">
        <span class="lbl" id="p-{key}-gi-columns">{T.columns}</span>
        {#if cols.length >= 4}
          <span class="allnone"><button type="button" class="link" data-sc="link" disabled={locked} onclick={() => gp.setAll(true)}>All</button> · <button type="button" class="link" data-sc="link" disabled={locked} onclick={() => gp.setAll(false)}>None</button></span>
        {/if}
      </div>
      <ul class="cols">
        {#each cols as c (c)}
          <li>
            <label class="chk">
              <input type="checkbox" name="p-{key}-columns-{c}" data-sc="check" checked={gp.ticked(c)} disabled={locked} onchange={(e) => gp.tick(c, e.currentTarget.checked)} />
              <span class="cn">{c}</span>
              {#if exists.has(c)}<span class="exists" data-gi="exists">{T.exists}</span>{/if}
            </label>
          </li>
        {/each}
      </ul>
      <p class="sub" data-gi="also">{T.alsoAdds}</p>
    </div>
  {/if}

  <details class="more">
    <summary>{T.moreOptions}</summary>
    <div class="param">
      <span class="lbl" id="p-{key}-gi-if-exists">{T.ifExists}</span>
      <div class="seg" role="radiogroup" aria-labelledby="p-{key}-gi-if-exists" data-gi="if-exists">
        {#each T.ifExistsOptions as [l, v] (v)}
          <button type="button" role="radio" data-sc="seg" class:on={ifExists === v} aria-checked={ifExists === v} disabled={locked} onclick={() => steps.setValue(key, 'on_conflict', v)}>{l}</button>
        {/each}
      </div>
    </div>
  </details>

  {#if rows.length}
    <div class="param" data-gi="ids">
      <span class="lbl" id="p-{key}-gi-ids">{T.idsHeading}</span>
      <table class="ids" aria-labelledby="p-{key}-gi-ids">
        <thead>
          <tr><td></td>{#each T.statusHeads as h (h)}<th scope="col" class="sc-num" data-glossary={h}>{h}</th>{/each}</tr>
        </thead>
        <tbody>
          {#each rows as r (r.key)}
            <tr>
              <th scope="row" title={r.label}>{r.label}</th>
              {#each ID_STATUSES as s (s)}
                {@const k = r.counts[s]}
                <td class="sc-num" class:zero={!k}>
                  {#if s !== 'same' && k > 0}
                    <button type="button" class="link num" data-sc="link" aria-label={T.countLink(k, statusWord(s), rows.length > 1 ? r.label : '')} onclick={() => gp.showStatus(s as Exclude<IdStatus, 'same'>, rows.length > 1 ? r.label : null)}>{fmt(k)}</button>
                  {:else}{fmt(k)}{/if}
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
      {#each rows.filter((r) => r.low) as r (r.key)}<p class="sub warn">{r.low}</p>{/each}
    </div>
  {/if}
</div>

{#if browsing}
  <TableDialog origin={dataset.s3Dir} serverDir={dataset.serverDir} accept={() => true} title={FILES_TEXT.serverTitle} useLabel={FILES_TEXT.useFile} noneLabel={FILES_TEXT.noneOfKind} onuse={useSource} onclose={() => (browsing = null)} />
{/if}

<style>
  .gi {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .gh {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .from {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  /* not clipped: overflow hidden leaves one edge of Change's focus ring, a bar before it */
  .from.whole {
    overflow: visible;
  }
  .link.quiet:focus-visible {
    outline-color: transparent !important;
  }
  .idx {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .blocks {
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-3);
  }
  .blk + .blk {
    border-top: 1px solid var(--sc-line-soft);
  }
  .blk.over {
    background: var(--sc-accent-soft);
  }
  .bt {
    display: flex;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  .title {
    font-weight: var(--sc-fw-medium);
  }
  .row {
    display: grid;
    grid-template-columns: 88px minmax(0, 1fr);
    align-items: center;
    gap: var(--sc-s-2);
  }
  .rl {
    color: var(--sc-ink-2);
  }
  .val {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    min-width: 0;
  }
  /* a link button (the app's: StepPanel's .link) */
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .link:hover {
    color: var(--sc-link-hover);
  }
  .link:disabled {
    color: var(--sc-faint);
    text-decoration: none;
    cursor: not-allowed;
  }
  /* a narrow block (the docked inspector): the Gene info select under its label, full width, so "ToxoDB 68 · latest ·
     in Files" isn't cut */
  .blk {
    container-type: inline-size;
  }
  @container (max-width: 359.98px) {
    .row.src {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--sc-s-half);
    }
    /* the genes count on its own muted line under the genome name, not wrapped beside it */
    .bt {
      flex-direction: column;
      gap: 0;
    }
  }
  .muted,
  .sub {
    color: var(--sc-muted);
  }
  .sub {
    margin: 0;
    font-size: var(--sc-fs-sm);
  }
  .sub.warn {
    color: var(--sc-warn-ink);
  }
  .num {
    font-variant-numeric: tabular-nums;
  }
  .links {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .lk {
    font-size: var(--sc-fs-sm);
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .frow {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr) auto;
    align-items: center;
    column-gap: var(--sc-s-1);
  }
  .frow .role {
    grid-column: 2 / 4;
  }
  .ok {
    color: var(--sc-ok-ink, var(--sc-accent));
  }
  .fname {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
  }
  .x {
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--sc-muted);
  }
  .err {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink, var(--sc-warn-ink));
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .zone {
    border: 1px dashed var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    padding: var(--sc-s-2) var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .acts {
    display: flex;
    gap: var(--sc-s-1);
    flex-wrap: wrap;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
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
  .allnone {
    font-size: var(--sc-fs-sm);
  }
  .exists {
    padding: 0 4px;
    border-radius: var(--sc-r-sm);
    font-size: 11px;
    color: var(--sc-warn-ink);
    background: var(--sc-warn-soft);
    border: 1px solid var(--sc-warn-line);
  }
  .more summary {
    cursor: pointer;
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .more[open] summary {
    margin-bottom: var(--sc-s-1);
  }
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
  /* as wide as the panel, never wider: the genome column shrinks first (cut, the full name in its title) */
  .ids {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--sc-fs-sm);
  }
  .ids th,
  .ids td {
    padding: var(--sc-s-half) var(--sc-s-2);
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  /* the blocks' inner padding at both ends, so Unknown keeps off the right edge */
  .ids tr > :first-child {
    padding-left: var(--sc-s-3);
  }
  .ids tr > :last-child {
    padding-right: var(--sc-s-3);
  }
  .ids th[scope='row'] {
    width: 100%;
    min-width: 0;
    max-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: left;
    font-weight: var(--sc-fw-medium);
  }
  .ids thead th {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .ids td.zero {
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
</style>
