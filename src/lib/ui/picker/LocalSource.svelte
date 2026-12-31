<!-- Single dataset tab (Picker.dc.html; was "Local file", spec open-folders.md): drop zone or the chosen file or folder, and where it goes. A .zarr is a folder: chosen
     with "Choose a folder" or dropped; it is read in place (view only), not copied. A folder of 10x mtx files is one
     dataset (badge, "N files · size"); its roles are chosen in Selected data, and it is copied into browser memory.
     With a Jupyter kernel (the same tab, was "This computer"): files only, uploaded to the kernel; a folder is refused (Server files). -->
<script lang="ts">
  import { fmtSize } from '../../state/clock.svelte';
  import { gb, WASM_LIMIT } from '../../sizing';
  import { runtime } from '../../state/runtime.svelte';
  import { datasetReaders, dirFromEntry, dirFromInput, fmtLong, formatOf, isZarrDir, picker } from '../../state/picker.svelte';
  import Icon from '../Icon.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';

  let input: HTMLInputElement;
  let folder: HTMLInputElement;
  let over = $state(false);

  /** a Jupyter kernel: a file is uploaded to it; folders don't open there */
  const kernel = $derived(runtime.backend.kind === 'kernel');
  const mtx = $derived(picker.localMtx);
  const picked = $derived(
    mtx
      ? { name: `${mtx.name}/`, bytes: mtx.files.reduce((s, f) => s + f.size, 0) }
      : picker.dir
        ? { name: picker.dir.name, bytes: picker.dir.bytes }
        : picker.file
          ? { name: picker.file.name, bytes: picker.file.size }
          : null,
  );
  // a folder: a Zarr store by its name or its root metadata (isZarrDir)
  const fmt = $derived(mtx ? 'mtx' : picker.dir ? (isZarrDir(picker.dir) ? 'zarr' : '') : picked ? formatOf(picked.name) : '');
  /** a file named .zarr is not a store; a folder must be one (or hold 10x mtx files) */
  const bad = $derived(
    !picked
      ? ''
      : kernel && (mtx || picker.dir)
        ? "Folders from this computer don't open on a kernel · use Server files"
        : mtx
          ? ''
          : picker.dir
            ? fmt === 'zarr'
              ? ''
              : 'Unsupported folder · use a .zarr or 10x mtx folder'
            : !fmt || fmt === 'zarr'
              ? kernel
                ? 'Unsupported file type · use .h5ad or .h5'
                : 'Unsupported file type · use .h5ad, .h5 or a folder'
              : '',
  );

  /** the plugins' dataset types after sclab's own (sclab dev77): ", .loom" */
  // plugin file types after the built-in ones: up to 2 listed, more as "+ n more" with all of them in the tooltip
  const pluginSuffixes = $derived(datasetReaders.formats.map((f) => f.suffix));
  const pluginTypes = $derived(
    pluginSuffixes.length > 2 ? `, ${pluginSuffixes.slice(0, 2).join(', ')} + ${pluginSuffixes.length - 2} more` : pluginSuffixes.map((x) => `, ${x}`).join(''),
  );
  const pluginTitle = $derived(pluginSuffixes.length > 2 ? pluginSuffixes.join(', ') : undefined);

  function take(files: FileList | null | undefined) {
    const f = files?.[0];
    if (f) picker.setFile(f);
  }
  async function onDrop(e: DragEvent) {
    e.preventDefault();
    over = false;
    const entry = e.dataTransfer?.items?.[0]?.webkitGetAsEntry?.();
    if (entry?.isDirectory) {
      picker.setDir(await dirFromEntry(entry as FileSystemDirectoryEntry));
      return;
    }
    take(e.dataTransfer?.files);
  }
</script>

<input name="picker-local-file" bind:this={input} class="visually-hidden" type="file" accept={['.h5ad,.h5', datasetReaders.accept].filter(Boolean).join(',')} tabindex="-1" onchange={(e) => take(e.currentTarget.files)} />
<input
  name="picker-local-folder"
  bind:this={folder}
  class="visually-hidden"
  type="file"
  webkitdirectory
  aria-label="Choose a folder"
  tabindex="-1"
  onchange={(e) => picker.setDir(dirFromInput(e.currentTarget.files))}
/>

{#if !picked}
  <div
    class="drop"
    class:over
    role="region"
    aria-label="Drop zone"
    ondragover={(e) => {
      e.preventDefault();
      over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={onDrop}
  >
    <Icon name="upload" size={24} style="color:var(--sc-muted)" />
    <strong>{kernel ? 'Drop a file here' : 'Drop a file or folder here'}</strong>
    <span class="cap" title={pluginTitle}><GlossaryText text={kernel ? `Files: .h5ad, 10x .h5${pluginTypes}` : `Files: .h5ad, 10x .h5${pluginTypes} · folders: .zarr, 10x mtx`} /></span>
    <span class="choose">
      <button type="button" class="btn" data-sc="btn-primary" onclick={() => input.click()}>Choose a file</button>
      {#if !kernel}<button type="button" class="btn" data-sc="btn-secondary" onclick={() => folder.click()}>Choose a folder</button>{/if}
    </span>
  </div>
{:else}
  <div class="file">
    <Icon name={picker.dir || mtx ? 'folder' : 'file-text'} size={20} style="color:var(--sc-muted)" />
    <div class="meta">
      <span class="namerow">
        <strong class="mono">{picked.name}</strong>
        {#if mtx}<span class="badge" class:maybe={mtx.det.status === 'maybe'}>{mtx.det.status === 'mtx' ? '10x mtx' : 'Maybe 10x mtx'}</span>{/if}
      </span>
      <span class="cap">{mtx ? `${mtx.files.length} files · ${fmtSize(picked.bytes)}` : `${fmtSize(picked.bytes)}${fmt ? `, ${fmtLong(fmt, picked.name)}` : ''}`}</span>
    </div>
    <button type="button" class="btn btn-sm" data-sc="btn-quiet" onclick={() => picker.setFile(null)}>Remove</button>
  </div>
  {#if bad}
    <p class="notice danger">
      <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:2px" />
      <span>{bad}</span>
    </p>
  {/if}
{/if}

<p class="notice">
  <Icon name="info" size={16} style="color:var(--sc-muted);margin-top:2px" />
  <span
    >{kernel
      ? 'Uploaded to the kernel · size check first, against kernel memory'
      : picker.dir && fmt === 'zarr'
        ? 'Read in place · opens view only · load to compute · not uploaded'
        : 'Loaded into browser memory · counts against the ' + gb(WASM_LIMIT) + ' limit · not uploaded'}</span
  >
</p>

<style>
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-2);
    min-height: 180px;
    padding: var(--sc-s-6) var(--sc-s-4);
    text-align: center;
    border: 1px dashed var(--sc-field);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface-2);
  }
  .drop.over {
    border-color: var(--sc-accent);
    background: var(--sc-accent-soft);
  }
  .drop strong {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .choose {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--sc-s-2);
  }
  .file {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
  }
  .meta {
    flex: 1 1 200px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .meta strong {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .notice {
    line-height: var(--sc-lh-body);
  }
  .namerow {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .badge {
    display: inline-block;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 16px;
    padding: 1px 6px;
    border-radius: var(--sc-r-sm);
    white-space: nowrap;
    border: 1px solid var(--sc-line);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
  }
  .badge.maybe {
    border-style: dashed;
    border-color: var(--sc-field);
    background: var(--sc-surface);
  }
</style>
