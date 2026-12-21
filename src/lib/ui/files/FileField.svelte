<!-- A step's file field (Files spec 2026-12-15): the label, the picker (FilePicker: the library's files of `kind`,
     Upload…, Server file… with a kernel, Manage files; missing and changed states) and a "Preview" disclosure, closed by
     default (a table's first 5 rows × 6 columns, a .gmt's set count and first names). The value is the library path
     (src/lib/files.ts) set on the step's param. Server file… (kernel) / URL or S3… (browser): the file dialog, the files
     of the field's kind selectable and the rest greyed out (KIND_FILES), copied into Files as that kind, then chosen.
     StepPanel renders it for any File param (sclab dev74 schema.File, a plugin's too): `kind` and `accept` from the
     param (fileParamField); `takes` limits the picker's files and the dialog's to its suffixes. Attach Metadata uses
     TableField instead (its match line, no rows). The value is the library path, or null before a file is chosen.
     A param with built-in resources (sclab dev76 `resources`): the picker's "Built-in" section; a chosen one's cached
     file is the value. A gene table, gene set or markers file whose genes are mostly not in the dataset: the amber
     gene-overlap line (GeneOverlapLine). Attach gene info's Table: sections "Gene info" then "Other tables", uploads as
     gene tables (`sections`, `uploadKind`). -->
<script lang="ts">
  import type { ResourceChoice } from '../../backend';
  import { FILES_TEXT as T, kindAccepts, kindFor, type FileKind } from '../../files';
  import { dataset } from '../../state/dataset.svelte';
  import { files, FileFieldState } from '../../state/files.svelte';
  import { runtime, toErrorInfo } from '../../state/runtime.svelte';
  import type { TableChoice } from '../../state/tablebrowser.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import Icon from '../Icon.svelte';
  import TableDialog from '../workspace/TableDialog.svelte';
  import FilePicker from './FilePicker.svelte';
  import GeneOverlapLine from './GeneOverlapLine.svelte';
  import PreviewView from './PreviewView.svelte';

  let {
    step,
    param,
    label,
    kind,
    value,
    locked = false,
    accept = '',
    takes = undefined,
    resources = [],
    sections = null,
    uploadKind = null,
    onchange,
  }: {
    step: string;
    param: string;
    label: string;
    kind: FileKind | FileKind[];
    value: unknown;
    locked?: boolean;
    accept?: string;
    takes?: (name: string) => boolean;
    /** the param's built-in resources (sclab dev76) */
    resources?: ResourceChoice[];
    /** the picker's sections, a heading per kind (Attach gene info: "Gene info", "Other tables") */
    sections?: string[] | null;
    /** Upload…'s kind, whatever the name says (Attach gene info: a gene table) */
    uploadKind?: FileKind | null;
    onchange: (path: string) => void;
  } = $props();

  const uid = $derived(`p-${step}-${param}`.replace(/\s+/g, '_'));
  /** gene tables, gene sets and markers: the gene-overlap line */
  const geneKeyed = $derived((Array.isArray(kind) ? kind : [kind]).some((k) => k === 'gene_table' || k === 'gene_sets' || k === 'markers'));
  const path = $derived(typeof value === 'string' ? value : '');
  // svelte-ignore state_referenced_locally
  const st = new FileFieldState(kind, (f) => onchange(f.path), takes);
  st.onResource = (p) => onchange(p);
  // svelte-ignore state_referenced_locally
  st.sections = sections;
  // svelte-ignore state_referenced_locally
  st.uploadKind = uploadKind;
  // the value, or the library, changed: what it names here
  $effect(() => {
    void files.list;
    void st.resolve(path);
  });

  let browsing = $state(false);
  let busy = $state(false);
  /** a file from the dialog: a server file copied in by the kernel, or a URL downloaded, as the field's kind */
  async function useSource(c: TableChoice) {
    browsing = false;
    busy = true;
    try {
      // of several kinds (scType's Markers): the one the file's name says
      const k = uploadKind ?? (Array.isArray(kind) ? kindFor(kind, c.name || (c.kind === 'url' ? c.url : c.path)) : kind);
      const f = c.kind === 'server' ? await files.addServer(c.path, c.name, k) : (await runtime.backend.call('files.add', { url: c.url, ...(c.name ? { name: c.name } : {}), kind: k })).file;
      if (f) {
        void files.load();
        onchange(f.path);
      }
    } catch (e) {
      toasts.push('error', T.cantAdd(c.name || (c.kind === 'url' ? c.url : ''), toErrorInfo(e).message.split('\n')[0]));
    } finally {
      busy = false;
    }
  }
</script>

<div class="param">
  <label for={uid} class="lbl">{label}</label>
  <FilePicker {st} id={uid} {locked} {busy} {accept} {resources} onserver={() => (browsing = true)} onother={() => (browsing = true)} />
  {#if geneKeyed && st.status === 'ok'}<GeneOverlapLine file={st.file} />{/if}
  {#if st.status === 'ok'}
    <button type="button" class="disc" data-sc="btn-quiet" aria-expanded={st.previewOpen} onclick={() => void st.togglePreview()}>
      <Icon name={st.previewOpen ? 'chevron-down' : 'chevron-right'} size={16} />{T.preview}
    </button>
    {#if st.previewOpen}
      {#if st.previewError}<span class="err" role="alert">{st.previewError}</span>{:else if st.preview}<PreviewView pv={st.preview} />{/if}
    {/if}
  {/if}
</div>

{#if browsing}
  <TableDialog
    origin={dataset.s3Dir}
    serverDir={dataset.serverDir}
    accept={takes ?? kindAccepts(kind)}
    title={T.serverTitle}
    useLabel={T.useFile}
    noneLabel={T.noneOfKind}
    onuse={(c) => void useSource(c)}
    onclose={() => (browsing = false)}
  />
{/if}

<style>
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .disc {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-1);
    margin-left: calc(-1 * var(--sc-s-1));
    border: 0;
    background: none;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
</style>
