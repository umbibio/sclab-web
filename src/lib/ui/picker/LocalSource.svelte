<!-- Local file tab (Picker.dc.html): drop zone or the chosen file, and where the file goes. A .zarr is a folder: chosen
     with "Choose a .zarr folder" or dropped; it is read in place (view only), not copied. -->
<script lang="ts">
  import { fmtSize } from '../../state/clock.svelte';
  import { FMT_LONG, dirFromEntry, dirFromInput, formatOf, picker } from '../../state/picker.svelte';
  import Icon from '../Icon.svelte';

  let input: HTMLInputElement;
  let folder: HTMLInputElement;
  let over = $state(false);

  const picked = $derived(picker.dir ? { name: picker.dir.name, bytes: picker.dir.bytes } : picker.file ? { name: picker.file.name, bytes: picker.file.size } : null);
  const fmt = $derived(picked ? formatOf(picked.name) : '');
  /** a file named .zarr is not a store; a folder must be one */
  const bad = $derived(!picked ? '' : picker.dir ? (fmt === 'zarr' ? '' : 'Unsupported folder · use a .zarr folder') : !fmt || fmt === 'zarr' ? 'Unsupported file type · use .h5ad, .h5 or a .zarr folder' : '');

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

<input bind:this={input} class="visually-hidden" type="file" accept=".h5ad,.h5" tabindex="-1" onchange={(e) => take(e.currentTarget.files)} />
<input
  bind:this={folder}
  class="visually-hidden"
  type="file"
  webkitdirectory
  aria-label="Choose a .zarr folder"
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
    <strong>Drop an .h5ad, .h5 or .zarr here</strong>
    <span class="or">or</span>
    <span class="choose">
      <button type="button" class="btn" data-sc="btn-primary" onclick={() => input.click()}>Choose a file</button>
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => folder.click()}>Choose a .zarr folder</button>
    </span>
  </div>
{:else}
  <div class="file">
    <Icon name={picker.dir ? 'folder' : 'file-text'} size={20} style="color:var(--sc-muted)" />
    <div class="meta">
      <strong class="mono">{picked.name}</strong>
      <span class="cap">{fmtSize(picked.bytes)}{fmt ? `, ${FMT_LONG[fmt]}` : ''}</span>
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
    >{picker.dir ? 'Read in place · opens view only · load to compute · not uploaded' : 'Loaded into browser memory · counts against the 4 GB limit · not uploaded'}</span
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
  .or {
    color: var(--sc-muted);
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
</style>
