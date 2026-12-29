<!-- Size check before opening (SizeCheck.dc.html): what the file headers say, the
     verdict against the backend's limit (4 GB in the browser, the kernel's with a Jupyter kernel), a barcode cap for raw 10x files, then the opening phases, or an error.
     Not built: "Open on the kernel instead", the view-only (Zarr) path except its disabled button, re-check after reading.
     `embedded` (SizeCheck.dc.html): the dialog over the workspace's loader only (Workspace places it in the loader's box),
     not over the whole page. -->
<script lang="ts">
  import { clock, fmtDuration, fmtInt, fmtSize } from '../../state/clock.svelte';
  import { dataset, sourceName, sourceWhere } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { cancelReading, openPending, openView } from '../../state/session';
  import { runtime } from '../../state/runtime.svelte';
  import { estimate, gb, WASM_LIMIT } from '../../sizing';
  import { sizePair } from '../../nb';
  import { RESTART_SECONDS, aboutTime } from '../../timings';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';
  import { count, verdict, type HvgOption } from './verdict';
  import { INTRO, openLabel, SECTION_TITLE } from '../../state/expression';
  import RolesTable from '../common/RolesTable.svelte';
  import { barcodeCap, type CapKey } from './barcodeCap.svelte';
  import { MIN_STOP } from './barcodes';
  import { tick } from 'svelte';

  let { embedded = false }: { embedded?: boolean } = $props();

  const p = $derived(dataset.pending!);
  /** a Jupyter kernel downloads and reads it: "Downloading to the kernel", "Reading on the kernel" */
  const kernel = $derived(runtime.backend.kind === 'kernel');
  const info = $derived(p.info);
  const raw10x = $derived(info.format === '10x-h5');
  const canCap = $derived(raw10x && info.can_cap_barcodes && info.n_obs != null);

  /** Barcodes: "Top by counts" (slider and field) | "All", remembered per file for this page session */
  const cap = $derived(canCap ? barcodeCap(`${sourceName(p.source)}|${info.bytes}`, info.n_obs!) : null);
  /** max_barcodes to send: the committed Top value when the file has more barcodes; All: null */
  const maxBarcodes = $derived(cap?.maxBarcodes ?? null);
  const CAP_KEYS: Record<string, CapKey> = { ArrowRight: 'next', ArrowUp: 'next', PageUp: 'next', ArrowLeft: 'prev', ArrowDown: 'prev', PageDown: 'prev', Home: 'first', End: 'last' };
  let allBtn = $state<HTMLButtonElement>();
  function capKey(e: KeyboardEvent) {
    const to = CAP_KEYS[e.key];
    if (!to || !cap) return;
    e.preventDefault();
    if (cap.key(to)) void tick().then(() => allBtn?.focus()); // the last stop: All, the slider row goes
  }
  /** the value bubble over the thumb (a 16 px thumb: its centre runs from 8 px in to 8 px short of the end) */
  const bubbleLeft = $derived(cap ? `calc(${(cap.pos * 100).toFixed(2)}% + ${((0.5 - cap.pos) * 16).toFixed(1)}px)` : '0');

  // Keep only HVGs: what it saves comes from sclab's estimate of Preprocess on the file's shape (nothing is read yet)
  let hvgOption = $state<HvgOption | null>(null);
  let keepHvg = $state(false);
  let shapeSeq = 0;
  $effect(() => {
    const e = estimate(info, maxBarcodes);
    const n = ++shapeSeq;
    if (info.format === 'zarr' || e.level === 'ok' || e.cells == null || e.nnz == null || info.n_vars == null) {
      hvgOption = null;
      return;
    }
    runtime.backend
      .call('estimate.shape', { n_obs: e.cells, n_vars: info.n_vars, nnz: e.nnz })
      .then((r) => {
        if (n !== shapeSeq || r.memory_bytes == null || r.hvg_memory_bytes == null) return;
        hvgOption = { saved: r.memory_bytes - r.hvg_memory_bytes, nTop: r.n_top_genes, nMethods: r.n_methods ?? null };
      })
      .catch(() => {}); // no estimate (older sclab): no row
  });
  // a Jupyter kernel: judged against its limit minus the datasets live in it, with what it uses now
  const live = $derived(datasets.liveRecs);
  const v = $derived(
    verdict(
      info,
      maxBarcodes,
      hvgOption,
      keepHvg,
      runtime.backend.kind === 'kernel' ? { used: runtime.memory?.used ?? null, ...(live.length ? { live: live.reduce((a, d) => a + d.bytes, 0), n: live.length } : {}) } : null,
    ),
  );
  /** sent with Open: only while the row shows */
  const hvgOn = $derived(v.hvgChecked);

  const x = $derived(info.matrices.find((m) => m.name === 'X') ?? info.matrices[0]);
  const facts = $derived([
    p.deferred
      ? { label: 'Download size', value: info.bytes > 0 ? fmtSize(info.bytes) : 'unknown', note: 'not downloaded yet', known: info.bytes > 0 }
      : { label: 'File size', value: fmtSize(info.bytes), note: p.source.kind === 'server' ? 'on the server' : kernel ? 'on the server' : 'in browser memory', known: true },
    {
      label: raw10x ? 'Barcodes' : 'Cells',
      value: info.n_obs != null ? fmtInt(info.n_obs) : 'unknown',
      note: info.n_obs != null ? (raw10x ? 'in file' : 'from the file headers') : 'until the file is read',
      known: info.n_obs != null,
    },
    {
      label: 'Genes',
      value: info.n_vars != null ? fmtInt(info.n_vars) : 'unknown',
      note: info.n_vars != null ? 'from the file headers' : 'until the file is read',
      known: info.n_vars != null,
    },
    { label: 'Non-zero values', value: x ? count(x.nnz) : 'unknown', note: x ? `in ${x.name}` : 'until the file is read', known: !!x },
  ]);

  const LEVEL_ICON: Record<string, [IconName, string]> = {
    ok: ['check', 'var(--sc-ok)'],
    warn: ['triangle-alert', 'var(--sc-warn)'],
    over: ['x', 'var(--sc-danger)'],
  };

  const stageLabel = $derived(
    p.phase === 'error' ? "Can't open" : p.phase === 'check' ? 'Size check before opening' : `Opening ${p.staged.name}`,
  );
  const elapsed = $derived(clock.since(p.startedAt));
  const shown = (label: string) => (!kernel ? label : label === 'Downloading' ? 'Downloading to the kernel' : label === 'Reading' ? 'Reading on the kernel' : label);
  const copyLabel = $derived(p.source.kind === 'url' ? shown('Downloading') : 'Copying file');
  // reading phases as the backend reports them; "Reading" until the first progress label arrives
  const readStages = $derived(
    (p.stages.length ? p.stages : [{ label: 'Reading', at: p.startedAt, secs: p.phase === 'reading' ? null : p.readSecs }]).map((s) => ({ ...s, label: shown(s.label) })),
  );
  /** the remote mtx download in progress: "Downloading · 142 / 172 MB", or "Downloading · 142 MB" when the total is unknown
   *  (a kernel: "Downloading to the kernel · 1.2 of 3.4 GB") */
  const dl = $derived(p.phase === 'reading' ? p.dl : null);
  const dlPct = $derived(dl?.total ? Math.min(100, (dl.done / dl.total) * 100) : null);
  const current = $derived(
    p.phase === 'preparing'
      ? 'Preparing the workspace'
      : dl
        ? kernel
          ? `${shown('Downloading')}${dl.total ? ` · ${sizePair(dl.done, dl.total)}` : ` · ${fmtSize(dl.done)}`}`
          : `Downloading · ${dl.total ? `${fmtSize(dl.done)} / ${fmtSize(dl.total)}` : fmtSize(dl.done)}`
        : (readStages[readStages.length - 1]?.label ?? shown('Reading')),
  );
  /** "From matrix header · 11,834 × 18,210 · 24.1M non-zeros" over the facts of a remote mtx folder */
  const headerLine = $derived(
    p.deferred && info.n_obs != null && info.n_vars != null && x
      ? `From matrix header · ${fmtInt(info.n_obs)} × ${fmtInt(info.n_vars)} · ${count(x.nnz)} non-zero values`
      : 'Known from the file headers',
  );
  /** a Zarr: nothing copied, no size check; it opens in view only */
  const zarr = $derived(info.format === 'zarr');
  const phases = $derived([
    ...(zarr || p.deferred || p.source.kind === 'server' ? [] : [{ st: 'done', label: copyLabel, detail: `${fmtSize(p.staged.bytes)} in ${fmtDuration(p.stageSecs)}` }]),
    ...readStages.map((r) => ({
      st: r.secs == null && p.phase === 'reading' ? 'now' : 'done',
      label: r.label,
      detail: fmtDuration(r.secs ?? clock.since(r.at)),
    })),
    { st: p.phase === 'preparing' ? 'now' : 'todo', label: 'Preparing the workspace', detail: '' },
  ]);

  /** Layer roles (a file not saved by sclab whose X isn't raw counts, or has none): each matrix's role and Analyze with;
   *  the form lives on the pending open (dataset.openPending sends it). Decide later: Open reads "Open view-only". */
  const expr = $derived(info.expression?.show ? info.expression : null);
  const form = $derived(p.expression ?? null);

  const err = $derived(p.error);
  const oom = $derived(!!err && /MemoryError|out of memory/i.test(`${err.type} ${err.message}`));

  let dialog: HTMLElement;
  $effect(() => {
    dialog?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  });

  function close() {
    dataset.pending = null;
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && (p.phase === 'check' || p.phase === 'error')) {
      e.preventDefault();
      close();
    }
  }
</script>

<svelte:document onkeydown={onKey} />

<div class="scrim" class:embedded>
  <div bind:this={dialog} class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-dlg-title">
    <div class="head">
      <span class="stage">{stageLabel}</span>
      <h2 id="sc-dlg-title" class="mono">{sourceName(p.source)}</h2>
      <p class="meta">
        <span>Source <strong class="mono">{sourceWhere(p.source)}</strong></span>
        <span>Format <strong>{info.format_label}</strong></span>
        <span class="path">Detected path <span class="chip">{zarr ? 'View only' : 'Compute'}</span></span>
      </p>
    </div>

    {#if p.phase === 'check'}
      <div class="sec">
        <h3>{headerLine}</h3>
        <div class="facts">
          {#each facts as f (f.label)}
            <div class="fact">
              <span class="cap">{f.label}</span>
              <strong class="sc-num" class:unknown={!f.known}>{f.value}</strong>
              <span class="cap">{f.note}</span>
            </div>
          {/each}
        </div>
        {#if cap}
          <div class="bc" role="group" aria-labelledby="sc-bc-label">
            <div class="bc-head">
              <span id="sc-bc-label" class="bc-label">Barcodes</span>
              <div class="seg" role="radiogroup" aria-labelledby="sc-bc-label">
                <button type="button" role="radio" data-sc="seg" aria-checked={cap.mode === 'top'} class:on={cap.mode === 'top'} onclick={() => cap.setMode('top')}>Top by counts</button>
                <button bind:this={allBtn} type="button" role="radio" data-sc="seg" aria-checked={cap.mode === 'all'} class:on={cap.mode === 'all'} onclick={() => cap.setMode('all')}>All</button>
              </div>
            </div>
            {#if cap.mode === 'top'}
              <div class="bc-row">
                <div class="bc-slider">
                  {#if cap.dragging}<span class="bc-bubble" aria-hidden="true" style="left:{bubbleLeft}">{fmtInt(cap.value)}</span>{/if}
                  <input
                    name="size-cap-slider"
                    type="range"
                    min="0"
                    max="1000"
                    step="any"
                    value={cap.pos * 1000}
                    aria-label="Barcodes to keep"
                    aria-valuetext="{fmtInt(cap.value)} barcodes{cap.value < MIN_STOP ? ` · below ${fmtInt(MIN_STOP)}` : ''}"
                    oninput={(e) => cap.drag(Number(e.currentTarget.value) / 1000)}
                    onchange={() => cap.release()}
                    onpointerup={() => cap.release()}
                    onpointercancel={() => cap.release()}
                    onblur={() => cap.release()}
                    onkeydown={capKey}
                  />
                </div>
                <input
                  name="size-cap"
                  class="field mono bc-field"
                  data-sc="field"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  aria-label="Barcodes to keep"
                  value={cap.text}
                  oninput={(e) => cap.type(e.currentTarget.value)}
                  onchange={() => cap.flush()}
                />
              </div>
              <span class="cap">of {fmtInt(cap.total)} in file</span>
            {:else}
              <span class="cap">{fmtInt(cap.total)} barcodes · includes empty droplets</span>
            {/if}
          </div>
        {/if}
      </div>

      {#if expr && form}
        <section class="sec expr" aria-labelledby="sc-expr-title">
          <h3 id="sc-expr-title">{SECTION_TITLE}</h3>
          <p class="cap">{INTRO}</p>
          <RolesTable matrices={expr.layers} hasX={expr.has_x} {form} rawOther={expr.raw_other ?? null} refused={p.refused ?? {}} prefix="size-roles" onchange={(f) => (p.expression = f)} />
        </section>
      {/if}

      <div class="sec verdict-sec">
        <section aria-label="Verdict" class="verdict {v.level}">
          <div class="vhead">
            <Icon name={LEVEL_ICON[v.level][0]} size={16} style="color:{LEVEL_ICON[v.level][1]}" />
            <strong>{p.source.kind === 'server' ? v.head.replace('this browser', 'this kernel') : v.head}</strong>
          </div>
          <div class="vitems">
            {#each v.items as it (it.name)}
              <div class="vitem"><strong>{it.name}</strong><span>{it.text}</span></div>
            {/each}
          </div>
          <div class="vmem">
            <div class="vmem-line"><span>{v.memLabel}</span><strong>{v.memValue}</strong></div>
            <div class="vmem-track" role="img" aria-label="{v.memLabel}: {v.memValue}">
              <div class="vmem-fill" style="width:{v.memPct}%"></div>
            </div>
          </div>
        </section>
        {#if v.hvg}
          <div class="hvg">
            <label class:off={v.hvgDisabled} title={v.hvgTip}>
              <input name="size-keep-hvg" type="checkbox" checked={v.hvgChecked} disabled={v.hvgDisabled} onchange={(e) => (keepHvg = e.currentTarget.checked)} />
              <span class="hvg-body">
                <strong>Keep only HVGs</strong>
                <span class="cap">{v.hvgDetail}</span>
              </span>
            </label>
          </div>
        {/if}
      </div>

      <div class="foot">
        <p class="cap grow">{p.deferred && v.openOk ? (info.bytes > 0 ? `Open downloads ${fmtSize(info.bytes)} · then reads it` : 'Open downloads the folder · then reads it') : v.footNote}</p>
        <button type="button" class="btn" data-sc="btn-secondary" data-autofocus onclick={close}>Cancel</button>
        {#if !v.openOk}
          <button type="button" class="btn" data-sc="btn-secondary" disabled title="No view-only version of this dataset">Open view-only</button>
        {/if}
        <button
          type="button"
          class="btn"
          data-sc="btn-primary"
          disabled={!v.openOk}
          title={(p.source.kind === 'server' ? v.openTip.replace('this browser', 'this kernel') : v.openTip) || undefined}
          onclick={() => openPending(maxBarcodes, hvgOn)}>{openLabel(form, 'Open')}</button
        >
      </div>
    {:else if p.phase === 'reading' || p.phase === 'preparing'}
      <div class="sec progress">
        <ol aria-label="Opening phases">
          {#each phases as ph, i (i)}
            <li>
              {#if ph.st === 'done'}
                <Icon name="check" size={16} style="color:var(--sc-ok)" />
              {:else if ph.st === 'now'}
                <Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />
              {:else}
                <Icon name="circle" size={16} style="color:var(--sc-muted)" />
              {/if}
              <span class="ph-label {ph.st}">{ph.label}</span>
              <span class="cap ph-detail">{ph.detail}</span>
            </li>
          {/each}
        </ol>
        <section class="job" role="status" aria-live="polite">
          <div class="job-head">
            <Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />
            <strong>{current}</strong>
            <span class="job-el sc-num">{elapsed}&nbsp;s</span>
          </div>
          <div class="job-body">
            <div class="track" aria-hidden="true">
              {#if dlPct != null}<div class="fill" style="width:{dlPct}%"></div>{:else}<div class="sweep"></div>{/if}
            </div>
            {#if p.lastLine}<code>{p.lastLine}</code>{/if}
            <div class="job-act">
              {#if p.phase === 'reading'}
                <button type="button" class="btn" data-sc="btn-secondary" title="Restarts Python · {aboutTime(RESTART_SECONDS)}" onclick={cancelReading}>{dl ? 'Cancel · nothing loaded' : 'Cancel'}</button>
              {:else}
                <button type="button" class="btn" data-sc="btn-secondary" disabled title="Preparing · can't cancel">Cancel</button>
              {/if}
            </div>
          </div>
        </section>
      </div>
    {:else if err}
      <div class="sec">
        <div class="errbox" role="alert">
          <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:3px" />
          <div class="errtext">
            <strong>{oom ? 'Out of memory' : "Can't read this file"}</strong>
            <p>{oom ? `${gb(WASM_LIMIT)} limit reached · nothing opened` : err.message.split('\n')[0]}</p>
          </div>
        </div>
        <div class="errfacts">
          <span class="muted">Error</span><span class="mono">{err.type}</span>
          {#if oom}<span class="muted">Message</span><span class="mono">{err.message.split('\n')[0]}</span>{/if}
          <span class="muted">File</span><span class="mono">{p.staged.name} · {fmtSize(p.staged.bytes)}</span>
        </div>
        <div class="next">
          <h3>What to do</h3>
          <ul>
            {#if oom}
              {#if canCap}<li>Keep fewer barcodes</li>{/if}
              <li>Choose a smaller dataset</li>
            {:else}
              <li>Supported: .h5ad, 10x .h5, .zarr</li>
              <li>Choose another dataset</li>
            {/if}
          </ul>
        </div>
      </div>
      <div class="foot end">
        {#if oom && canCap}
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (p.phase = 'check')}>Back to size check</button>
        {/if}
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (zarr ? openView() : openPending(maxBarcodes, hvgOn))}>Retry</button>
        <button type="button" class="btn" data-sc="btn-primary" data-autofocus onclick={close}>Choose another dataset</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    overflow: auto;
    scrollbar-gutter: stable;
    background: var(--sc-scrim);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 40px var(--sc-s-4) 72px;
  }
  /* over the loader's box (position: relative), under the job's scrim */
  .scrim.embedded {
    position: absolute;
    z-index: 20;
    padding-bottom: var(--sc-s-4);
  }
  .dlg {
    width: 680px;
    max-width: 100%;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    overflow: hidden;
  }
  .head {
    padding: var(--sc-s-4) var(--sc-s-6) var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .stage {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  h2 {
    font-size: var(--sc-fs-xl);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
    line-height: var(--sc-lh-tight);
    overflow-wrap: anywhere;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: var(--sc-s-4);
    row-gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .meta strong {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .path {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .chip {
    font-weight: var(--sc-fw-semibold);
    padding: var(--sc-s-1) 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
  }
  .sec {
    padding: var(--sc-s-3) var(--sc-s-6);
    border-top: 1px solid var(--sc-line-soft);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .verdict-sec {
    gap: var(--sc-s-3);
  }
  h3 {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink-2);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: var(--sc-s-3);
  }
  .fact {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .fact strong {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: 1.2;
  }
  .fact strong.unknown {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .bc {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-1);
  }
  .bc-head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .bc-label {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .seg {
    display: inline-flex;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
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
  .bc-row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding-top: var(--sc-s-4); /* room for the value bubble */
  }
  .bc-slider {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
  }
  .bc-slider input {
    width: 100%;
    margin: 0;
    accent-color: var(--sc-ink);
  }
  .bc-bubble {
    position: absolute;
    bottom: calc(100% + 4px);
    transform: translateX(-50%);
    padding: 2px 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-size: var(--sc-fs-sm);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  .bc-field {
    flex: 0 0 auto;
    width: calc(9ch + 2 * var(--sc-s-2));
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .verdict {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-radius: var(--sc-r-md);
  }
  .verdict.ok {
    background: var(--sc-ok-soft);
    color: var(--sc-ok-ink);
    --v-line: var(--sc-ok-line);
    --v-fill: var(--sc-ok);
  }
  .verdict.warn {
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
    --v-line: var(--sc-warn-line);
    --v-fill: var(--sc-warn);
  }
  .verdict.over {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
    --v-line: var(--sc-danger-line);
    --v-fill: var(--sc-danger);
  }
  .vhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .vhead strong {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: 1.2;
  }
  .vitems {
    display: flex;
    flex-direction: column;
  }
  .vitem {
    display: grid;
    grid-template-columns: 110px minmax(0, 1fr);
    gap: var(--sc-s-2);
    padding: 6px 0;
    border-top: 1px solid var(--v-line);
    line-height: 1.35;
  }
  .vitem strong {
    font-weight: var(--sc-fw-semibold);
  }
  .vmem {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .vmem-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
    font-size: var(--sc-fs-sm);
  }
  .vmem-line strong {
    font-weight: var(--sc-fw-medium);
  }
  .vmem-track {
    height: 6px;
    border-radius: 2px;
    background: var(--sc-surface);
    overflow: hidden;
  }
  .vmem-fill {
    height: 6px;
    background: var(--v-fill);
  }
  .hvg {
    padding: var(--sc-s-3);
    background: var(--sc-surface-2);
    border-radius: var(--sc-r-md);
  }
  .hvg label {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    cursor: pointer;
    color: var(--sc-ink);
  }
  .hvg label.off {
    cursor: not-allowed;
    color: var(--sc-faint);
  }
  .hvg input {
    margin: 2px 0 0;
    flex: 0 0 auto;
    width: 16px;
    height: 16px;
    accent-color: var(--sc-ink);
  }
  .hvg-body {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .hvg-body strong {
    font-weight: var(--sc-fw-semibold);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
    padding: var(--sc-s-3) var(--sc-s-6);
    border-top: 1px solid var(--sc-line);
    background: var(--sc-surface-2);
  }
  .foot.end {
    justify-content: flex-end;
  }
  .grow {
    flex: 1 1 200px;
  }
  .progress {
    padding: var(--sc-s-4) var(--sc-s-6);
    gap: var(--sc-s-4);
  }
  .progress ol {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .progress li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .ph-label.now {
    font-weight: var(--sc-fw-semibold);
  }
  .ph-label.todo {
    color: var(--sc-muted);
  }
  .ph-detail {
    margin-left: auto;
    text-align: right;
  }
  .job {
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    overflow: hidden;
  }
  .job-head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .job-head strong {
    flex: 1 1 auto;
    font-weight: var(--sc-fw-semibold);
  }
  .job-el {
    color: var(--sc-run-ink);
  }
  .job-body {
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .track {
    height: 4px;
    border-radius: 2px;
    background: var(--sc-run-track);
    overflow: hidden;
  }
  .fill {
    height: 4px;
    border-radius: 2px;
    background: var(--sc-run);
    transition: width var(--sc-dur-1, 120ms) linear;
  }
  .sweep {
    height: 4px;
    width: 30%;
    border-radius: 2px;
    background: var(--sc-run);
    animation: sc-sweep var(--sc-dur-sweep) linear infinite;
  }
  code {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .job-act {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    flex-wrap: wrap;
  }
  .errbox {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    background: var(--sc-danger-soft);
    border-radius: var(--sc-r-md);
    color: var(--sc-danger-ink);
  }
  .errtext {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .errtext strong {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .errtext p {
    line-height: var(--sc-lh-body);
    overflow-wrap: anywhere;
  }
  .errfacts {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: var(--sc-s-1) var(--sc-s-4);
    font-size: var(--sc-fs-sm);
  }
  .errfacts .mono {
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--sc-muted);
  }
  .next {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .next ul {
    padding-left: var(--sc-s-4);
    list-style: disc;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    line-height: var(--sc-lh-body);
  }
</style>
