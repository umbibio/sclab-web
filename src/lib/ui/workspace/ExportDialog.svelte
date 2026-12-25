<!-- Export <dataset> (LayoutB.dc.html export dialog, 520 px): Destination Download | S3. Download: the file name and
     ".h5ad (gzip)". S3: Bucket (writable connections; the others disabled "Read only", a lost one "· Reconnect"; then
     "Connect with credentials…"; none writable: "No writable bucket" and Connect with credentials), the folder browser
     (folders only, breadcrumb, New folder with an inline name and Create), File name, Format ".h5ad (gzip) | .zarr"
     (zarr: "Folder · opens view only"; the open dataset only), the s3:// path, and the overwrite warning when the
     name exists (Save turns into a danger Replace that asks first: "Replace <name>?"). The size isn't guessed: the job
     card shows it once the file is written. With a kernel: Destination "Server files | Download | S3", Server files first
     and the default: the same folder browser on the Jupyter server's folders (breadcrumb from "Server", New folder made
     on the server), File name, Format, the path under the Jupyter root with "about N" on the right, the same overwrite
     warning and Replace confirm (state/serverSave.svelte.ts). Last, a muted line "Dataset info · 6 of 15 · Review"
     (docs/contracts/dataset-info.md §5; the current dataset's checklist, or another one's when last current; Review
     opens its Info page). State: state/s3save.svelte.ts. -->
<script lang="ts">
  import { baseName } from '../../download';
  import { datasets } from '../../state/datasets.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { s3connect } from '../../state/s3connect.svelte';
  import { s3save, type ExportForm } from '../../state/s3save.svelte';
  import Icon from '../Icon.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';
  import { glossaryScope } from '../../state/glossary.svelte';
  import { INFO_TEXT as IT } from '../../datasetInfo';
  import { datasetsPage } from '../../state/datasetsPage.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';

  // glossary terms underlined once in this dialog (file types)
  glossaryScope();

  let { form: f }: { form: ExportForm } = $props();

  const d = $derived(datasets.rec(f.id));
  const block = $derived(s3save.block(f.id));
  const current = $derived(s3save.isCurrent(f.id));
  const s3 = $derived(f.dest === 's3');
  /** the Server files destination (kernel only) */
  const sv = $derived(f.dest === 'server' ? f.sv : null);
  const crumbs = $derived.by(() => {
    if (sv) return sv.crumbs;
    const segs = f.path.split('/').filter(Boolean);
    return [{ label: f.conn?.bucket ?? 'bucket', path: '' }, ...segs.map((s, i) => ({ label: s, path: segs.slice(0, i + 1).join('/') + '/' }))];
  });
  /** the folder browser's state, S3's or the server's */
  const br = $derived(sv ?? f);
  const hit = $derived(sv ? sv.hit : f.hit);
  const canSave = $derived(!block && (sv ? sv.ready : f.writable) && !f.nameError);
  const saveTitle = $derived(block || (sv ? (!sv.ready ? 'Choose a folder' : f.nameError) : !f.writable ? 'Choose a writable bucket' : f.nameError) || undefined);

  // the dataset info checklist's line: the current dataset's (read if not yet), another one's from its record
  $effect(() => {
    if (current) void dsInfo.ensure();
  });
  const info = $derived(d ? datasetsPage.infoOf(d) : null);
  function review() {
    s3save.close();
    void dsInfo.openPage(f.id);
  }

  let dlg = $state<HTMLDivElement | null>(null);
  $effect(() => dlg?.focus());

  function winKey(e: KeyboardEvent) {
    if (s3connect.form || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (f.confirm) f.confirm = false;
    else s3save.close();
  }
  function newKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void br.newCommit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      br.newCancel();
    }
  }
  function go() {
    if (f.dest === 'download') s3save.download(f.id);
    else s3save.saveForm(f);
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="scrim">
  {#if !f.confirm}
    <div bind:this={dlg} class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-ex-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-ex-title">Export {d?.name ?? ''}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => s3save.close()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <div class="body">
        <div role="radiogroup" aria-label="Destination" class="row">
          <span class="rlabel">Destination</span>
          <div class="seg">
            {#if f.sv}
              <button type="button" role="radio" data-sc="seg" aria-checked={!!sv} class:on={!!sv} onclick={() => f.setDest('server')}>Server files</button>
            {/if}
            <button type="button" role="radio" data-sc="seg" aria-checked={f.dest === 'download'} class:on={f.dest === 'download'} onclick={() => f.setDest('download')}>Download</button>
            <button type="button" role="radio" data-sc="seg" aria-checked={s3} class:on={s3} onclick={() => f.setDest('s3')}>S3</button>
          </div>
        </div>
        {#if s3 && runtime.isKernel}<p class="hint">Written and uploaded by the kernel</p>{/if}

        {#if f.dest === 'download'}
          <div class="dl">
            <span class="mono strong">{baseName(d?.name)}.h5ad</span>
            <span class="hint"><GlossaryText text=".h5ad (gzip)" /></span>
          </div>
        {:else}
          {#if s3}
          <label class="lbl">
            Bucket
            <select
              name="export-bucket"
              class="field"
              data-sc="field"
              aria-label="Bucket"
              value={f.bucket}
              onchange={(e) => {
                const v = e.currentTarget.value;
                e.currentTarget.value = f.bucket;
                f.pickBucket(v);
              }}
            >
              {#each f.options as o (o.value)}<option value={o.value} disabled={o.disabled}>{o.label}</option>{/each}
            </select>
          </label>
          {#if !f.anyWritable}
            <div role="status" class="nowrite">
              <span>No writable bucket</span>
              <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => f.pickBucket('__connect')}>Connect with credentials</button>
            </div>
          {/if}
          {/if}

          {#if sv || f.writable}
            <div role="group" aria-label="Folder" class="browser">
              <div class="bhead">
                <nav aria-label="Folder path" class="crumbs">
                  <ol>
                    {#each crumbs as c, i (c.path)}
                      {@const cur = i === crumbs.length - 1}
                      <li>
                        {#if i > 0}<span class="sep" aria-hidden="true">/</span>{/if}
                        <button type="button" class="btn crumb" class:cur data-sc="btn-quiet" aria-current={cur ? 'page' : undefined} disabled={cur} onclick={() => br.go(c.path)}>{c.label}</button>
                      </li>
                    {/each}
                  </ol>
                </nav>
                {#if !br.newOn}
                  <button type="button" class="btn btn-sm newbtn" data-sc="btn-ghost" onclick={() => br.newStart()}><Icon name="folder-plus" size={16} />New folder</button>
                {/if}
              </div>
              {#if br.newOn}
                <div class="newrow">
                  <!-- svelte-ignore a11y_autofocus -->
                  <input
                    name={sv ? 'export-server-new-folder' : 'export-new-folder'}
                    class="field mono"
                    data-sc="field"
                    type="text"
                    placeholder="Folder name"
                    aria-label="New folder name"
                    spellcheck="false"
                    autofocus
                    bind:value={br.newName}
                    oninput={() => (br.newErr = '')}
                    onkeydown={newKey}
                  />
                  <button type="button" class="btn btn-sm" data-sc={br.newName.trim() ? 'btn-secondary' : undefined} disabled={!br.newName.trim()} onclick={() => void br.newCommit()}>Create</button>
                  <button type="button" class="icon-btn" data-sc="btn-icon" aria-label="Cancel new folder" title="Cancel" onclick={() => br.newCancel()}><Icon name="x" size={16} /></button>
                  {#if br.newErr}<span role="alert" class="newerr">{br.newErr}</span>{/if}
                </div>
              {/if}
              <div class="blist">
                {#each br.folders as name (name)}
                  <button type="button" class="frow" data-sc="row" aria-label="Open folder {name}" onclick={() => (sv ? sv.go(sv.folder ? `${sv.folder}/${name}` : name) : f.go(`${f.path}${name}/`))}>
                    <Icon name="folder" size={16} style="color:var(--sc-muted)" /><span>{name}/</span>
                  </button>
                {/each}
                {#if br.listing}
                  <p class="empty"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />Listing…</p>
                {:else if br.listErr}
                  <p class="empty">{br.listErr}</p>
                {:else if !br.folders.length}
                  <p class="empty">{br.emptyText}</p>
                {/if}
              </div>
            </div>
          {/if}

          <label class="lbl">
            File name
            <input name="export-name" class="field mono" data-sc="field" type="text" spellcheck="false" value={f.name} oninput={(e) => f.setName(e.currentTarget.value)} />
          </label>
          <div class="row wrap">
            <span class="rlabel">Format</span>
            <div role="radiogroup" aria-label="Format" class="seg">
              <button type="button" role="radio" data-sc="seg" aria-checked={f.fmt === 'h5ad'} class:on={f.fmt === 'h5ad'} onclick={() => f.setFmt('h5ad')}>.h5ad (gzip)</button>
              <button
                type="button"
                role="radio"
                data-sc="seg"
                aria-checked={f.fmt === 'zarr'}
                class:on={f.fmt === 'zarr'}
                disabled={!current}
                title={current ? undefined : 'Open dataset only'}
                onclick={() => f.setFmt('zarr')}>.zarr</button
              >
            </div>
            {#if f.fmt === 'zarr'}<span class="hint">Folder · opens view only</span>{/if}
          </div>
          {#if sv ? sv.preview : f.preview}
            <div class="preview">
              <span>{sv ? sv.preview : f.preview}</span>
              {#if sv?.sizeText}<span class="size sc-num">{sv.sizeText}</span>{/if}
            </div>
          {/if}
          {#if hit}
            <div role="alert" class="warn">
              <Icon name="triangle-alert" size={16} style="margin-top:2px" />
              <span>{sv ? sv.hitText : f.hitText}</span>
            </div>
          {/if}
        {/if}
        {#if info}
          <p class="infoline" data-export-info>
            {IT.exportLine(info.done, info.total)} · <button type="button" class="lnk" data-sc="link" data-export-review onclick={review}>{IT.review}</button>
          </p>
        {/if}
      </div>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => s3save.close()}>Cancel</button>
        {#if f.dest === 'download'}
          <button type="button" class="btn" data-sc={block ? undefined : 'btn-primary'} disabled={!!block} title={block || undefined} onclick={go}>Download</button>
        {:else if hit}
          <button type="button" class="btn" data-sc={canSave ? 'btn-danger' : undefined} disabled={!canSave} title={saveTitle} onclick={go}>Replace</button>
        {:else}
          <button type="button" class="btn" data-sc={canSave ? 'btn-primary' : undefined} disabled={!canSave} title={saveTitle} onclick={go}>Save</button>
        {/if}
      </div>
    </div>
  {:else}
    <div bind:this={dlg} class="dlg narrow" role="dialog" aria-modal="true" aria-labelledby="sc-exr-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-exr-title">Replace {f.file}?</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => (f.confirm = false)}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="line">{sv ? sv.overwriteText : f.overwriteText}</p>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (f.confirm = false)}>Cancel</button>
        <button type="button" class="btn" data-sc="btn-danger" onclick={() => s3save.saveForm(f)}>Replace</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .infoline {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .lnk {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link, var(--sc-accent-ink));
    font: inherit;
    cursor: pointer;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 72px 0 var(--sc-s-6);
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 520px;
    max-width: calc(100% - 32px);
    flex: 0 0 auto;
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
  .dlg.narrow {
    width: 480px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .line {
    margin: 0;
    padding: var(--sc-s-4);
    overflow-wrap: anywhere;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .row.wrap {
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-3);
  }
  .rlabel {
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
  .seg button:disabled {
    background: var(--sc-surface-2);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .dl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .strong {
    font-weight: var(--sc-fw-semibold);
  }
  .hint {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .lbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .lbl .field {
    width: 100%;
    box-sizing: border-box;
  }
  select.field {
    padding-right: 24px;
  }
  .nowrite {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-3);
    color: var(--sc-muted);
  }
  .browser {
    box-sizing: border-box;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .bhead {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    min-height: 36px;
    padding: var(--sc-s-1) var(--sc-s-2) var(--sc-s-1) var(--sc-s-3);
    background: var(--sc-surface-2);
  }
  .crumbs {
    flex: 0 1 auto;
    min-width: 0;
  }
  .crumbs ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .crumbs li {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .sep {
    color: var(--sc-faint);
  }
  .crumb {
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-1);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-link);
  }
  .crumb.cur {
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    cursor: default;
  }
  .newbtn {
    margin-left: auto;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    color: var(--sc-ink);
  }
  .newrow {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .newrow .field {
    flex: 1 1 160px;
    width: auto;
  }
  .newerr {
    flex: 1 0 100%;
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
  .blist {
    max-height: 132px;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .frow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-3);
    border: 0;
    border-top: 1px solid var(--sc-line-soft);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .empty {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-2);
    margin: 0;
    padding: var(--sc-s-3);
    color: var(--sc-muted);
    border-top: 1px solid var(--sc-line-soft);
  }
  .preview {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sc-s-1) var(--sc-s-3);
    box-sizing: border-box;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .size {
    margin-left: auto;
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .warn {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    border: 1px solid var(--sc-warn-line);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
    line-height: var(--sc-lh-body);
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
</style>
