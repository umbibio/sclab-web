<!-- Step tab (StepPanel.dc.html, States.dc.html "Step failed"): the form from step.panel_state, Run, result,
     reason, warning and the step's action buttons. Re-fetches panel_state when a value changes (steps.setValue).
     A step that can't run here, or needs an install first, shows a muted line under its title (HANDOFF "Steps
     needing an extra package"); a step with a size model shows its memory/time line above Run ("Per-step size check").
     After QC, the size check's notice sits on the QC panel and the next step's ("Size check after QC", SizeNotice).
     Guided Pseudotime: its three sections, Cells · Order · Fit with Start at its end (PseudotimeSections), instead of the
     generic fields; its actions (PseudotimeActions). Attach gene info: its fields (GeneInfoFields). Doublet Detection: its "Combine calls" area below the actions
     (CombineCalls). A Keep / Drop slot (sclab's filter_rows in a workflow): its filters to edit (KeepDropFilters; an
     older sclab without `columns`: muted lines), the count ("Keeps 71 of 300 cells", live while editing; once it ran
     "Kept 71 of 300 cells" until the next edit), Show on plot (keepDropPreview) and the button with sclab's run_label
     (Drop: danger). Under the title row, the step's strip (StepStrip, docs/contracts/progress-strip.md): its own state,
     the queue's lines and its error with Details; the job card is in the top bar's tray. QC with filters that would
     leave no cells: its reason "No cells left · loosen the filters" under Run (Run and "Run, then" off); a "Run, then"
     whose QC run failed so comes back to QC (state/qcGuard.ts). -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { clock } from '../../state/clock.svelte';
  import { DETECTION_STEP } from '../../state/combine';
  import { dataset } from '../../state/dataset.svelte';
  import type { ParamSchema, ParamState, ResourceChoice } from '../../backend';
  import { exportLockText, hasHvgMethod, mb, PREVIEWS, steps } from '../../state/steps.svelte';
  import { isMoreOption, moreIsSet, moreLabel, PREPROCESS_TEXT } from '../../state/preprocessPanel';
  import { packages } from '../../state/packages.svelte';
  import { keyAction, NAV_TEXT, navButtons, nextItem, thenButton } from '../../state/nextStep';
  import { chainBack } from '../../state/qcGuard';
  import { withKeys } from '../../util/shortcuts';
  import { isMac } from '../../util/keys';
  import { queue } from '../../state/queue.svelte';
  import { QUEUE_TEXT } from '../../state/queueModel';
  import { ranLine } from '../../state/ranmarks';
  import { BANNER, BANNER_BUTTON, ROLES_STEP, ROLES_TIP, TRANSFORM_STEP } from '../../state/expression';
  import RolesTable from '../common/RolesTable.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { urlArgs } from '../../state/urlArgs.svelte';
  import { sizeCheck, SUBSAMPLE_STEP } from '../../state/sizecheck.svelte';
  import { gbNum, memoryLimit } from '../../sizing';
  import { toasts } from '../../state/toasts.svelte';
  import { UMAP_DIMS } from '../../state/umapDims';
  import { umapPanel } from '../../state/umapPanel.svelte';
  import { UMAP_TEXT } from '../../state/umapPresets';
  import UmapFields from './UmapFields.svelte';
  import { ui } from '../../state/ui.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { hostLock } from '../../state/kernelLock.svelte';
  import { kernelUi } from '../../state/kernel.svelte';
  import Icon from '../Icon.svelte';
  import KernelInstallCard from '../settings/KernelInstallCard.svelte';
  import CombineCalls from './CombineCalls.svelte';
  import DetectionMethods from './DetectionMethods.svelte';
  import { detMethods } from '../../state/detMethods.svelte';
  import GeneField from './GeneField.svelte';
  import GeneXField from './GeneXField.svelte';
  import NeedsLoad from './NeedsLoad.svelte';
  import { pluginOf, pluginText } from '../../state/plugins';
  import ParamField from './ParamField.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';
  import { glossaryScope } from '../../state/glossary.svelte';
  import PseudotimeActions from './PseudotimeActions.svelte';
  import PseudotimeSections from './PseudotimeSections.svelte';
  import GeneInfoFields from './GeneInfoFields.svelte';
  import GeneSetsFields from './GeneSetsFields.svelte';
  import EnrichmentFields from './EnrichmentFields.svelte';
  import PeriodicFields from './PeriodicFields.svelte';
  import StepMatchOn from './StepMatchOn.svelte';
  import { MATCH_PARAM, MATCH_STEPS } from '../../matchOn';
  import PcStepNotes from './PcStepNotes.svelte';
  import { PERIODIC_STEP } from '../../periodic';
  import { genesChoice, genesRank } from '../../timeGenes';
  import QcFilters from './QcFilters.svelte';
  import { EN_STEP, GS_STEP, enrichUi } from '../../state/geneSetSteps.svelte';
  import { EN_TEXT, estimateLine } from '../../geneSetSteps';
  import { GENE_INFO_STEP } from '../../state/geneInfoStep';
  import { geneInfoPanel } from '../../state/geneInfoPanel.svelte';
  import { GP, pseudotime } from '../../state/pseudotime.svelte';
  import SizeNotice from './SizeNotice.svelte';
  import StepStrip from './StepStrip.svelte';
  import MakeCategoricalHint from '../history/MakeCategoricalHint.svelte';
  import TableField from './TableField.svelte';
  import FileField from '../files/FileField.svelte';
  import { ANNOTATE_BY, SCTYPE_NOTES, SCTYPE_STEP } from '../../state/sctype';
  import { fileParamField } from '../../files';
  import { filterLines, KD, KEEP_DROP_STEP, keepDropDone, keepDropView } from '../../state/keepDrop';
  import { keepDropPreview, panelOpen } from '../../state/keepDropPreview.svelte';
  import KeepDropFilters from './KeepDropFilters.svelte';
  import { basisName } from '../../state/plots.svelte';
  import { countsCheck, countsParts, COUNTS_TEXT } from '../../state/countsCheck.svelte';

  const name = $derived(steps.sel);
  // glossary terms (HVG, PCA, UMAP, ...) underlined at their first appearance in the step's panel (feedback-2026-12-17 1c)
  glossaryScope(() => name);
  const schema = $derived(steps.schema(name));
  // Doublet detection: the panel of the first checked method (its tool line, warnings and size model); Methods stand for Flavor
  const panel = $derived(steps.panelOf(name));
  const det = $derived(steps.isDetection(name));
  const detTools = $derived(det ? steps.detChecked(name).map((m) => detMethods.panel(name, m)?.tool).filter((t): t is string => !!t) : []);
  /** Attach Metadata: sclab keeps the parsed table (hundreds of MB for a big one) for the panel's refreshes and
   *  doesn't free it after a run; free it when this panel goes away (another step, another inspector tab, collapsed) */
  const attaching = $derived(schema?.name === 'attach_metadata');
  $effect(() => {
    if (!attaching) return;
    return () => void runtime.backend.call('table.release', {}).catch(() => {});
  });
  const vals = $derived(steps.values[name] ?? {});
  const st = $derived(steps.status(name));
  const run = $derived(steps.runs[name]);
  const job = $derived(steps.job);
  const busy = $derived(steps.busy);
  const mine = $derived(busy && job.step === name && job.phase !== 'restoring');
  const reasons = $derived(steps.reasons(name));
  /** "sclab-celltypist 0.1.0" for a plugin's step: the muted line under the title */
  const plugin = $derived(pluginOf(runtime.env?.plugins, schema?.name ?? ''));
  /** cells the step's last run saw, after a Keep / Drop (0: not marked) */
  const ranOn = $derived(steps.ranOn(name));
  /** ran before the layer roles changed */
  const exprMarked = $derived(steps.exprMarked(name));
  /** Layer roles: the table and Analyze with stand for its params (roles, analyze) */
  const rolesStep = $derived(schema?.name === ROLES_STEP);
  const rolesKey = $derived(steps.items.find((i) => i.step.name === ROLES_STEP)?.key);
  const roleMatrices = $derived(rolesStep ? (panel?.layer_roles?.matrices ?? []) : []);
  const rolesForm = $derived({
    roles: (vals.roles && typeof vals.roles === 'object' ? vals.roles : {}) as Record<string, 'counts' | 'lognorm' | 'scaled' | 'ignore'>,
    analyze: typeof vals.analyze === 'string' ? vals.analyze : null,
  });
  /** Transform layer: the note under Operation (Rebuild counts), the amber one under Target sum, the size line, and
   *  Rebuild counts held off for a source that isn't reversible */
  const tf = $derived(schema?.name === TRANSFORM_STEP ? (panel?.transform ?? null) : null);
  const tfOff = $derived<Record<string, string>>(tf?.rebuild_reason ? { rebuild: tf.rebuild_reason } : {});
  /** scType: the markers file's lines (rpc _adapt_sctype) and Annotate by (Clusters | Cells) before the cluster column */
  const sct = $derived(schema?.name === SCTYPE_STEP ? (panel?.sctype ?? {}) : null);
  const sctBy = $derived(sct ? steps.annotateBy(name) : 'cells');
  /** A Keep / Drop slot: its lines from the panel; once it ran, the main line is its last run's */
  const kd = $derived(schema?.name === KEEP_DROP_STEP && !!steps.item(name)?.slot);
  const kdView = $derived(kd && panel ? keepDropView(panel, basisName) : null);
  const kdDone = $derived(kd && st === 'ok' ? steps.lastEntry(name) : null);
  /** edited since the slot last ran: the live count, not the run's line */
  let kdLive = $state(false);
  $effect(() => {
    void kdDone;
    kdLive = false;
  });
  const kdLine = $derived(kdDone && !kdLive ? keepDropDone(kdDone) : (kdView?.count ?? ''));
  const kdCols = $derived(kd && Array.isArray(panel?.columns) && panel.columns.length > 0);
  const kdShape = $derived(kd && panel ? filterLines(null, panel.params.shape?.value, basisName, panel.params.not?.value) : []);
  const kdOn = $derived(kd && keepDropPreview.isOn(name));
  // Show on plot ends when the panel closes (another step, another tab, the inspector collapsed) or goes away
  $effect(() => {
    if (kdOn && !panelOpen(name)) keepDropPreview.off();
  });
  $effect(() => {
    const key = name;
    return () => {
      if (keepDropPreview.isOn(key)) keepDropPreview.off();
    };
  });
  /** the run Run started last (a "Run, then" waits on it for chainBack) */
  let started: Promise<boolean> | null = null;
  function runStep() {
    if (kd) keepDropPreview.off();
    started = steps.run(name);
  }
  /** Guided Pseudotime: its sections stand for its params; Run waits for a path, for drawing to end and for the
   *  sections' reasons */
  const gp = $derived(schema?.name === GP);
  const gpBlock = $derived(gp ? pseudotime.runBlock(name) : '');
  /** Drop doublets is hidden while a Zarr is in view only (sclab keeps or drops cells only once loaded). Guided
   *  Pseudotime's (Preview order, Preview fits) sit in its sections. */
  const shownActions = $derived(gp ? [] : (schema?.actions ?? []).filter((a) => steps.actionShown(a.name)));
  /** Guided Pseudotime: the first section's reason ("Fix Start above" for Start's) */
  const blockedLine = $derived(gp ? pseudotime.runLine(name) : reasons.blocked);
  /** a File param's built-in resources (sclab dev76): the panel's (with `cached`), else the schema's */
  function paramResources(p: ParamSchema): ResourceChoice[] {
    const r = panel?.params[p.name]?.resources ?? p.resources;
    return Array.isArray(r) ? (r as ResourceChoice[]) : [];
  }
  /** sclab dev76's counts caveat (QC, Preprocess, Doublet detection): its own amber line, the layer in monospace, with
   *  the Layer roles link; it doesn't block Run. sclab's other warnings stay on the "Warning:" line. */
  const countsW = $derived(panel?.counts_warning ?? null);
  const countsLine = $derived(countsW ? countsParts(countsW) : null);
  const warnRest = $derived(
    countsW ? (panel?.warning ?? '').split('; ').filter((w) => w.trim() && w !== countsW.text).join('; ') : (panel?.warning ?? ''),
  );
  const shown = $derived(schema && panel && !gp ? schema.params.filter((p) => panel.params[p.name]) : []);
  const panelParams = $derived(panel?.params ?? {});
  /** Preprocess (feedback-2026-12-17 4): "Group by" only with more than 1 batch (rpc n_batches; a value already set
   *  stays shown); the regress-out switches behind "More options", "More options · 1 set" when one is on */
  const pre = $derived(schema?.name === 'preprocess');
  const groupHidden = (p: ParamSchema) =>
    pre && p.name === 'group_by' && typeof panel?.n_batches === 'number' && panel.n_batches < 2 && vals.group_by == null;
  const mainShown = $derived(shown.filter((p) => !(pre && isMoreOption(p.name)) && !groupHidden(p)));
  const moreShown = $derived(pre ? shown.filter((p) => isMoreOption(p.name) && panel?.params[p.name]?.visible) : []);
  const moreSet = $derived(moreShown.filter((p) => moreIsSet(panel?.params[p.name]?.value)).length);
  let moreOpen = $state<Record<string, boolean>>({});
  const moreIsOpen = $derived(!!moreOpen[name]);
  const anyVisible = $derived(shown.some((p) => panel?.params[p.name]?.visible));
  /** Gene Expression is a plot action: its button opens a Genes tab (no job) */
  const genesStep = $derived(schema?.name === 'gene_expression');
  const canRun = $derived(genesStep ? steps.canOpenGenes(name) : steps.canRun(name));
  /** a kernel that can't run anything now ("Kernel disconnected", "Reopen the dataset first"): the running job's lock */
  const hostLocked = $derived(!busy && !ui.viewOnly ? hostLock() : '');
  /** a step runs and others can be queued: this panel's settings stay editable (read when it starts), not the running
   *  step's */
  const editable = $derived(queue.editable(name));
  /** fields locked: a job runs (not while the queue takes steps), view only, or the kernel can't run */
  const ctlOff = $derived((busy && !editable) || ui.viewOnly || !!hostLocked);
  /** The step queue: Run reads Queue while a step runs; a queued step's button reads Queued (disabled) */
  const queuedHere = $derived(queue.isQueued(name) || (queue.starting === name && !mine));
  const mode = $derived<'run' | 'queue' | 'queued'>(genesStep ? 'run' : queuedHere ? 'queued' : queue.open ? 'queue' : 'run');
  const canPrimary = $derived(mode === 'queue' ? queue.canQueue(name) : mode === 'run' ? canRun && !gpBlock : false);
  const mac = isMac();
  /** Run (or Queue) this step */
  function primary(): boolean {
    started = null;
    if (!canPrimary || mine) return false;
    if (mode === 'queue') queue.add(name);
    else runStep();
    return true;
  }
  /** Open `to` after this step's Run (or Queue): back to this step if its run fails with QC's "No cells left" */
  function advance(to: string) {
    const from = name;
    const run = started;
    steps.pick(to);
    void run?.then((ok) => {
      const back = chainBack({ ok, from, to, sel: steps.sel, run: steps.runs[from] });
      if (back) steps.pick(back);
    });
  }
  /** The row's slot after this one (none for the last step, a step outside the row, view only) and the button beside Run:
   *  "Run, then PCA" (or Queue, then), plain "Next · PCA" once this step is done with unchanged settings. Secondary;
   *  Run stays primary. */
  const next = $derived(nextItem(steps.row, name, ui.viewOnly));
  const then = $derived(
    mine || mode === 'queued' ? thenButton(next, { done: true, changed: false, queue: false, mac }) : thenButton(next, { done: st === 'ok' && !ranOn, changed: steps.settingsChanged(name), queue: mode !== 'run', mac }),
  );
  const thenOff = $derived(!!then?.run && !canPrimary);
  /** Ctrl/⌘+Shift+Enter: always run (or queue) this step, then open the next one, also when it already ran with these
   *  settings (a second pass through the workflow; the "Next · PCA" click only navigates). While this step runs or
   *  waits in the queue here, it only opens the next one. */
  function keyThen() {
    if (!next) return;
    const to = next.key;
    started = null;
    if (!mine && mode !== 'queued' && !primary()) return;
    advance(to);
  }
  function runThen() {
    if (!then || !next) return;
    const to = next.key;
    started = null;
    if (then.run && !primary()) return;
    advance(to);
  }
  /** Previous / Next in the header (the row's slots; none for a step outside it) */
  const nav = $derived(navButtons(steps.row, name));
  function inField(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    return !!el && (el.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName));
  }
  function onKey(e: KeyboardEvent) {
    if (!schema || e.defaultPrevented || e.isComposing) return;
    const a = keyAction(e, inField(e.target));
    if (!a) return;
    if (a === 'primary' || a === 'then') {
      e.preventDefault();
      if (a === 'primary') primary();
      else keyThen();
      return;
    }
    const to = a === 'prev' ? nav?.prev.item : nav?.next.item;
    if (!to) return;
    e.preventDefault();
    steps.pick(to.key);
  }
  const est = $derived(steps.estimate(name));
  const gb = gbNum;
  const LIMIT_GB = gb(memoryLimit());
  /** Integration: a long estimate shows under the Flavor select (tied to it), not in the run area. */
  const flavorSlow = $derived(schema?.name === 'integration' && est?.seconds != null ? est.seconds : null);
  const flavorHint = $derived(
    flavorSlow == null
      ? ''
      : flavorSlow > 30 * 60
        ? 'Very slow in the browser · over 30\u00a0min'
        : `Slow in the browser · about ${Math.max(1, Math.round(flavorSlow / 60))}\u00a0min`,
  );
  /** UMAP: Dimensions (2D, 3D) stand for sclab's N components; each checked one is a run (steps.estimate: the time hint doubles with both). */
  const umap = $derived(steps.isUmap(name));
  const dims = $derived(steps.dims(name));
  const dimsParam = { type: 'Choice', name: 'dims', label: 'Dimensions', help: '', multiple: true, visible: true, enabled: true, omit_hidden: false, default: ['2D'] } as unknown as ParamSchema;
  const dimsState = { value: null, visible: true, enabled: true, options: UMAP_DIMS.map((d): [string, unknown] => [d, d]) } satisfies ParamState;
  /** sclab dev123's presets: the Layout control leads the panel (UmapFields) */
  const presetPanel = $derived(umap && !!panel?.params.preset);
  /** Enrichment: its own line above Run (ORA "Under 5 s"; GSEA's contrasts × permutations, amber over 2 min) */
  const enStep = $derived(schema?.name === EN_STEP);
  const enEst = $derived(
    enStep && panel
      ? estimateLine({
          method: enrichUi.method(name),
          contrasts: enrichUi.nLists(name),
          perms: Number(String(enrichUi.of(name).raw.nperm).replace(/,/g, '')),
          seconds: panel.estimate?.seconds_hint ?? null,
          browser: runtime.backend.kind !== 'kernel',
        })
      : null,
  );
  /** Periodic genes: its own fields, and "Under 5 s" above Run */
  const periodicStep = $derived(schema?.name === PERIODIC_STEP);
  /** Attach gene info: "Downloads 2.5 MB" (hosted tables not in Files), else "Under 5 s" */
  const giStep = $derived(schema?.name === GENE_INFO_STEP);
  /** PCA's Genes mask and Integration's Genes read as the Genes choice ("All genes · 18,204", "Periodic genes · 412"; a
   *  tag with no genes off); Integration's also in its order */
  /** the steps that read the neighbors graph: their line says which PCs it was built on */
  const graphReader = $derived(['umap', 'cluster', 'transfer_metadata'].includes(schema?.name ?? '') || (!!sct && sctBy === 'cells'));
  const maskChoice = $derived(schema?.name === 'pca' || schema?.name === 'integration' ? genesChoice(dataset.summary?.n_vars ?? 0, dataset.summary?.gene_tags ?? []) : null);
  function maskState(ps: ParamState): ParamState {
    if (!maskChoice || !ps.options) return ps;
    const label = new Map(maskChoice.map((o) => [o.value, o.label]));
    const options = (ps.options as [string, unknown][]).map(([l, v]): [string, unknown] => [label.get(v as string | null) ?? l, v]);
    if (schema?.name === 'integration') options.sort((a, b) => genesRank(a[1]) - genesRank(b[1]));
    return { ...ps, options };
  }
  const maskOff = $derived<Record<string, string>>(Object.fromEntries((maskChoice ?? []).filter((o) => o.disabled && o.value !== null).map((o) => [o.value as string, ''])));
  const slow = $derived(est?.seconds != null && flavorSlow == null && !enStep && !periodicStep && !giStep ? `slow · about ${Math.max(1, Math.round(est.seconds / 60))}\u00a0min` : '');
  /** "Use harmony": switches the flavor, other values stay. */
  const useHarmony = () => steps.setValue(name, 'flavor', 'harmony');
  /** The size check's slot: the panel of the QC slot that ran and of the next slot in the row. */
  const sizeSlot = $derived.by(() => {
    if (!sizeCheck.qcKey) return false;
    if (name === sizeCheck.qcKey) return true;
    const row = steps.row;
    const at = row.findIndex((i) => i.key === sizeCheck.qcKey);
    return at >= 0 && row[at + 1]?.key === name;
  });
  /** The notice shows there... */
  const sizeHere = $derived(!!sizeCheck.notice && sizeSlot);
  /** ...and after its Keep only HVGs, once the notice is gone, a muted line stands in its place until Preprocess has run
   *  (not while the option is off again, nor on the Preprocess panel, which has the switch). */
  const hvgMark = $derived(
    sizeSlot && schema?.name !== 'preprocess' && steps.keepHvgsOn && sizeCheck.hvgMarked(dataset.summary?.history),
  );
  const memLine = $derived.by(() => {
    if (!est || est.peak_bytes == null) return '';
    if (est.level === 'over') return `Needs about ${gb(est.peak_bytes)}\u00a0GB · over ${LIMIT_GB}\u00a0GB limit`;
    // the size check's notice already says it on this panel
    if (est.level === 'warn' && !sizeHere) return `Peak about ${gb(est.peak_bytes)} / ${LIMIT_GB}\u00a0GB · may run out of memory`;
    return '';
  });
  /** After the size check's Continue anyway: a warning icon by Run on long steps. */
  const runWarn = $derived(sizeCheck.runWarn && steps.isLong(name) && est?.level !== 'warn' ? sizeCheck.runWarn : '');
  const subKey = $derived(steps.items.find((i) => i.step.name === SUBSAMPLE_STEP)?.key ?? '');
  /** "Subsample…": open the Subsample step's panel (its chip joins the row's right). */
  function pickSubsample() {
    if (subKey && !busy && !ui.viewOnly) steps.pick(subKey);
  }
  /** Preprocess's "Keep only HVGs": a note under the switch while on; with no HVG method selected it is disabled and
   *  shown off (the value is kept: selecting a method again shows it as it was), tooltip "Needs an HVG method". */
  function hvgField(p: { name: string }): { note: string | null; tip: string; disabled: boolean; value: unknown } | null {
    if (schema?.name !== 'preprocess' || p.name !== 'subset_hvg') return null;
    if (!hasHvgMethod(vals)) return { note: '', tip: 'Needs an HVG method', disabled: true, value: false };
    return {
      note: vals.subset_hvg === true ? 'Other genes dropped for this session' : '',
      tip: 'Other genes are dropped for this session · DE and gene plots see only kept genes',
      disabled: false,
      value: vals.subset_hvg,
    };
  }
  /** "Change" on the marker line: the Preprocess panel. */
  function pickPreprocess() {
    if (steps.hvgKey) steps.pick(steps.hvgKey);
  }
  const kernel = () => kernelUi.useKernel();
  const sizeLine = $derived([memLine, slow].filter(Boolean).join(' · '));
  const offer = $derived(steps.installOffer(name));
  /** UMAP with Keep alt-preset UMAPs and several presets: "Run 3 presets" */
  const several = $derived(presetPanel && umapPanel.count(name) > 1 ? UMAP_TEXT.run(umapPanel.count(name)) : '');
  const runLabel = $derived(genesStep ? 'Open in Genes tab' : offer ? 'Install and run' : several || (kd ? panel?.run_label : null) || schema?.run_label || 'Run');
  /** Run off because the listed genes aren't there: the reason is its tooltip too */
  const noMatch = $derived(panel?.no_match && reasons.blocked === panel.no_match ? panel.no_match : '');
  /** "Run · ⌘↵" (the shortcuts list's keys); while a step runs "Runs after PCA · ⌘↵" */
  const runTip = $derived(
    hostLocked || gpBlock || noMatch || (presetPanel && reasons.blocked === UMAP_TEXT.choose ? UMAP_TEXT.choose : '') || (mode === 'queue' ? `${QUEUE_TEXT.runsAfter(queue.last)} · ${NAV_TEXT.runKeys(mac)}` : withKeys(runLabel, 'run', mac)),
  );
  /** "Needs scrublet + 7 packages · 12.6 MB": the packages the install adds beyond the feature's own (Packages list) */
  const offerLine = $derived.by(() => {
    if (!offer) return '';
    const n = (packages.feature(offer.feature)?.packages.length ?? 1) - 1;
    // a kernel: its own manager installs it (nothing downloaded by the app)
    return `Needs ${offer.label}${n > 0 ? ` + ${fmtCount(n, 'package')}` : ''}${runtime.backend.kind === 'kernel' ? '' : ` · ${mb(offer.bytes)}`}`;
  });
  /** a kernel install of this step's package that failed: its card (the last error line, the output, the command) */
  const failedInstall = $derived(
    runtime.backend.kind === 'kernel' && offer && run?.install && packages.runs[offer.feature]?.state === 'failed' ? offer.feature : '',
  );
</script>

{#snippet field(p: ParamSchema)}
  {@const hvg = hvgField(p)}
  {#if genesStep && p.name === 'colorscale'}
    <!-- the Genes tab has no color scale (HANDOFF "Genes plot tab": Color scale is gone) -->
  {:else if det}
    <!-- Doublet detection: Methods (checkboxes, then each checked method's options) stand for Flavor and its options -->
    {#if p.name === 'flavor'}<DetectionMethods {name} locked={ctlOff} />{/if}
  {:else if umap && p.name === 'n_components'}
    <ParamField step={name} p={dimsParam} ps={dimsState} value={dims} locked={ctlOff} onchange={(v) => steps.setDims(name, v)} />
  {:else if p.type === 'File'}
    <!-- any File param (sclab dev74 schema.File; scType's Markers, a plugin's table): the Files picker, its kinds
         and suffixes from the param; Attach Metadata's Table with its match line (TableField) -->
    {@const ff = fileParamField(p)}
    {#if schema?.name === 'attach_metadata' && p.name === 'path'}
      <TableField step={name} label={p.label} values={vals} locked={ctlOff} accept={ff.accept} takes={ff.takes} resources={paramResources(p)} set={(k, v) => steps.setValue(name, k, v)} />
    {:else}
      <!-- keyed by the step: its kinds and suffixes are taken once; another step's param of the same name differs -->
      {#key name}
        <FileField step={name} param={p.name} label={panelParams[p.name]?.label ?? p.label} kind={ff.kinds} accept={ff.accept} takes={ff.takes} resources={paramResources(p)} value={vals[p.name]} locked={ctlOff} onchange={(v) => steps.setValue(name, p.name, v)} />
      {/key}
    {/if}
  {:else if sct && p.name === 'cluster_key'}
    <div class="param">
      <span class="lbl" id="p-{name}-annotate-by">Annotate by</span>
      <div class="seg" role="radiogroup" aria-labelledby="p-{name}-annotate-by">
        {#each ANNOTATE_BY as [l, m] (m)}
          <button type="button" role="radio" data-sc="seg" class:on={sctBy === m} aria-checked={sctBy === m} disabled={ctlOff} onclick={() => steps.setAnnotateBy(name, m)}>{l}</button>
        {/each}
      </div>
      {#if sctBy === 'cells'}<span class="cap">{SCTYPE_NOTES.cells}</span>{/if}
    </div>
    {#if sctBy === 'clusters' && sct.has_clusters}
      <ParamField step={name} {p} ps={panelParams[p.name]} value={vals[p.name]} locked={ctlOff} onchange={(v) => steps.setValue(name, p.name, v)} />
    {/if}
  {:else if p.name === MATCH_PARAM && MATCH_STEPS.includes(schema?.name ?? '')}
    {#if panel}<StepMatchOn key={name} {panel} values={vals} locked={ctlOff} />{/if}
  {:else if sct && p.name === 'neighbors_key' && sctBy === 'clusters'}
    <!-- Cells only -->
  {:else if schema?.name === 'gene_expression' && p.name === 'gene_input'}
    <GeneField step={name} label={p.label} value={vals[p.name]} locked={genesStep ? false : ctlOff} onchange={(v) => steps.setValue(name, p.name, v)} />
  {:else if rolesStep && p.name === 'roles'}
    <RolesTable
      matrices={roleMatrices}
      hasX={roleMatrices.some((m) => m.name === 'X')}
      form={rolesForm}
      rawOther={panel?.layer_roles?.raw_other ?? null}
      later={false}
      locked={ctlOff}
      counts={countsCheck.warning}
      keep={countsCheck.tag}
      onkeep={() => countsCheck.keep()}
      refused={urlArgs.stepRefused?.id === datasets.currentId ? urlArgs.stepRefused.refused : {}}
      prefix="step-roles"
      onchange={(f) => {
        steps.setValue(name, 'roles', f.roles);
        steps.setValue(name, 'analyze', f.analyze);
      }}
    />
  {:else if rolesStep && p.name === 'analyze'}
    <!-- in the table's Analyze with -->
  {:else if genesStep && p.name === 'time_key'}
    <GeneXField step={name} value={vals[p.name]} locked={false} onchange={(v) => steps.setValue(name, p.name, v)} />
  {:else}
  <ParamField
    step={name}
    {p}
    ps={p.name === 'mask_var' ? maskState(panelParams[p.name]) : panelParams[p.name]}
    value={hvg ? hvg.value : vals[p.name]}
    locked={ctlOff}
    onchange={(v) => steps.setValue(name, p.name, v)}
    promised={queue.promisedFor(name, p.name)}
    tip={sct && p.name === 'match_case' && typeof p.help === 'string' ? p.help : (hvg?.tip ?? '')}
    disabled={hvg?.disabled ?? false}
    offOptions={tf && p.name === 'operation' ? tfOff : p.name === 'mask_var' ? maskOff : {}}
    note={sct && p.name === 'save_scores' ? SCTYPE_NOTES.saveScores : sct && p.name === 'match_case' ? '' : (hvg?.note ?? null)}
  />
  {/if}
  {#if p.name === 'use_rep' && (schema?.name === 'neighbors' || schema?.name === 'integration')}
    <PcStepNotes at="rep" value={vals[p.name]} />
  {/if}
  {#if sct && p.name === 'markers_format' && panelParams[p.name]?.visible}
    {#if sct.unreadable}<p class="amber">{sct.unreadable}</p>{:else if sct.summary}<p class="cap">{sct.summary}</p>{/if}
  {:else if sct && p.name === 'threshold'}
    <p class="cap">{SCTYPE_NOTES.threshold}</p>
  {:else if sct && p.name === 'key_added' && sct.overwrites}
    <p class="amber">{sct.overwrites}</p>
  {/if}
  {#if sct && sct.match && p.name === (panelParams.weight_col?.visible ? 'weight_col' : panelParams.tissue?.visible ? 'tissue' : 'markers_format')}
    <p class:cap={!sct.match_low} class:amber={sct.match_low}>{sct.match}</p>
  {/if}
  {#if tf && p.name === 'operation' && tf.exact_note}
    <p class="cap">{tf.exact_note}</p>
  {:else if tf && p.name === 'target_sum' && tf.source_note && panelParams.target_sum?.visible}
    <p class="amber">{tf.source_note}</p>
  {/if}
  {#if p.name === 'flavor' && flavorHint}
    <div class="size warn flavor-hint">
      <Icon name="triangle-alert" size={14} style="color:var(--sc-warn);margin-top:2px" />
      <span>
        {flavorHint}
        <span class="links">
          {#if steps.flavor(name) !== 'harmony'}<button type="button" class="link" data-sc="link" disabled={busy || ui.viewOnly} onclick={useHarmony}>Use harmony</button>{/if}
          {#if flavorSlow != null && flavorSlow > 30 * 60}<button type="button" class="link" data-sc="link" onclick={kernel}>Use a kernel</button>{/if}
        </span>
      </span>
    </div>
  {/if}
{/snippet}

<svelte:document onkeydown={onKey} />

{#if !schema}
  <p class="pad muted">No step selected</p>
{:else}
  <div class="pad">
    {#if dataset.rolesPending}
      <div class="banner" role="status">
        <Icon name="info" size={14} />
        <span class="grow">{BANNER}</span>
        {#if rolesKey && !rolesStep}<button type="button" class="link" data-sc="link" onclick={() => rolesKey && steps.pick(rolesKey)}>{BANNER_BUTTON}</button>{/if}
      </div>
    {/if}
    <section class="panel" aria-label="{steps.label(name)} step">
      <div class="title">
        <div class="hrow">
          <h3><GlossaryText text={steps.label(name)} /></h3>
          {#if nav}
            <span class="nav">
              <button type="button" class="navbtn" data-nav="prev" aria-label={nav.prev.tip} title={nav.prev.tip} disabled={!nav.prev.item} onclick={() => nav.prev.item && steps.pick(nav.prev.item.key)}
                ><Icon name="chevron-left" size={16} /></button
              >
              <button type="button" class="navbtn" data-nav="next" aria-label={nav.next.tip} title={nav.next.tip} disabled={!nav.next.item} onclick={() => nav.next.item && steps.pick(nav.next.item.key)}
                ><Icon name="chevron-right" size={16} /></button
              >
            </span>
          {/if}
        </div>
        <!-- this step's state: its run, its place in the queue, why the queue left it out, its last run -->
        <StepStrip key={name} views={!kd} />
        {#if attaching}<MakeCategoricalHint />{/if}
        {#if mode === 'queued'}<p class="cap">{QUEUE_TEXT.applies}</p>{/if}
        {#if plugin}<p class="cap">{pluginText(plugin)}</p>{/if}
        {#if ranOn}<p class="cap">{ranLine(ranOn, dataset.summary?.n_obs ?? 0)}</p>{/if}
        {#if exprMarked}<p class="cap">{ROLES_TIP}</p>{/if}
        {#if reasons.unavailable}
          <p class="cap"><NeedsLoad message={reasons.unavailable} /></p>
        {:else if offer}
          <p class="cap">
            {offerLine} ·
            <button type="button" class="link" data-sc="link" onclick={() => ui.openSettings('packages')}>Packages</button>
          </p>
        {/if}
      </div>

      {#if hostLocked}
        <div class="locked">
          <Icon name="lock" size={14} />
          {hostLocked}
        </div>
      {:else if busy && !editable}
        <div class="locked">
          <Icon name="lock" size={14} />
          {job.export ? exportLockText(job.export) : mine || !job.step ? 'Locked while running' : `Locked while ${steps.label(job.step)} runs`}
        </div>
      {/if}

      {#if sizeHere}
        <SizeNotice />
      {:else if hvgMark}
        <p class="mark">
          <span>Preprocess · keep only HVGs on</span>
          <button type="button" class="link" data-sc="link" onclick={pickPreprocess}>Change</button>
        </p>
      {/if}

      {#if !panel}
        <p class="muted">Loading…</p>
      {:else}
        {#if gp}
          <PseudotimeSections key={name} />
        {:else if schema?.name === GENE_INFO_STEP}
          <GeneInfoFields key={name} {panel} values={vals} locked={ctlOff} />
        {:else if schema?.name === GS_STEP}
          <GeneSetsFields key={name} {panel} values={vals} locked={ctlOff} />
        {:else if enStep}
          <EnrichmentFields key={name} {panel} values={vals} locked={ctlOff} />
        {:else if periodicStep}
          <PeriodicFields key={name} {panel} values={vals} locked={ctlOff} />
        {:else if kdView}
          <div class="kd" role="group" aria-label="Filters">
            {#if kdCols}
              <KeepDropFilters {name} {panel} disabled={busy} onedit={() => (kdLive = true)} />
              {#each kdShape as l, i (i)}<p class="cap kdline">{l}</p>{/each}
            {:else}
              {#if kdView.head}<p class="cap">{kdView.head}</p>{/if}
              {#each kdView.lines as l, i (i)}<p class="cap kdline">{l}</p>{/each}
            {/if}
            <p class="kdcount">{kdLine}</p>
            <div>
              <button
                type="button"
                class="btn kdshow"
                class:on={kdOn}
                data-sc="btn-secondary"
                aria-pressed={kdOn}
                disabled={busy || !!panel.reason}
                onclick={() => void keepDropPreview.toggle(name)}
              >
                <Icon name="eye" size={16} />
                {KD.showOnPlot}
              </button>
            </div>
          </div>
        {:else}
        <div class="fields">
          {#if graphReader}<PcStepNotes at="top" />{/if}
          {#if presetPanel}
            <UmapFields {name} params={mainShown} panel={panel!} locked={ctlOff} {field} open={moreIsOpen} ontoggle={() => (moreOpen = { ...moreOpen, [name]: !moreIsOpen })} />
          {:else}
            {#each mainShown as p (p.name)}
              {@render field(p)}
            {/each}
          {/if}
          {#if moreShown.length}
            <div class="more" role="group" aria-label={PREPROCESS_TEXT.more}>
              <button type="button" class="morebtn" aria-expanded={moreIsOpen} onclick={() => (moreOpen = { ...moreOpen, [name]: !moreIsOpen })}>
                <Icon name={moreIsOpen ? 'chevron-down' : 'chevron-right'} size={14} />
                {moreLabel(moreSet)}
              </button>
              {#if moreIsOpen}
                {#each moreShown as p (p.name)}
                  {@render field(p)}
                {/each}
              {/if}
            </div>
          {/if}
          {#if !anyVisible}
            <p class="muted">No parameters</p>
          {/if}
          {#if schema?.name === 'qc'}<QcFilters key={name} locked={ctlOff} />{/if}
        </div>
        {/if}

        <div class="runarea">
          {#if tf?.adds && !mine}<p class="cap">{tf.adds}</p>{/if}
          {#if sizeLine && !mine}
            <div class="size" class:warn={est?.level === 'warn'} class:over={est?.level === 'over'}>
              {#if est?.level === 'warn' || est?.level === 'over'}
                <Icon name="triangle-alert" size={14} style="color:var({est.level === 'over' ? '--sc-danger' : '--sc-warn'});margin-top:2px" />
              {/if}
              <span>
                {sizeLine}
                {#if est?.level === 'over'}
                  <span class="links">
                    {#if subKey}<button type="button" class="link" data-sc="link" onclick={pickSubsample}>Subsample…</button>{/if}
                    <button type="button" class="link" data-sc="link" onclick={kernel}>Use a kernel</button>
                  </span>
                {/if}
              </span>
            </div>
          {/if}
          {#if enEst && !mine}
            <p class="size enest" class:warn={enEst.warn} role="status">
              {#if enEst.warn}<Icon name="triangle-alert" size={14} style="color:var(--sc-warn);margin-top:1px" />{/if}
              <span>{enEst.text}</span>
            </p>
          {/if}
          {#if periodicStep && !mine && !panel.reason}
            <p class="size enest" role="status"><span>{EN_TEXT.under5}</span></p>
          {/if}
          {#if giStep && !mine && !reasons.blocked && geneInfoPanel.estimateText}
            <p class="size enest" role="status" data-gi="estimate"><span>{geneInfoPanel.estimateText}</span></p>
          {/if}
          <div class="runrow">
            {#if mine && !(job.action in PREVIEWS)}
              <button type="button" class="btn running" disabled>
                <Icon name="loader-circle" size={16} spin />
                {job.phase === 'cancelling' ? 'Canceling…' : job.phase === 'installing' ? 'Installing' : 'Running'}
                {#if job.phase !== 'cancelling'}<span class="time sc-num">{clock.since(job.startedAt)}&nbsp;s</span>{/if}
              </button>
            {:else if mode === 'queued'}
              <button type="button" class="btn" data-sc="btn-primary" data-run-btn disabled>{QUEUE_TEXT.queued}</button>
            {:else if mode === 'run' && run?.st === 'failed' && !run.restored}
              <button type="button" class="btn failed" data-run-btn disabled={!canPrimary} title={runTip} onclick={primary}>
                <Icon name="x" size={16} style="color:var(--sc-danger)" />
                {run.install ? 'Retry' : 'Failed · run again'}
              </button>
            {:else}
              <button type="button" class="btn" data-run-btn data-sc={kdView?.drop ? 'btn-danger' : 'btn-primary'} disabled={!canPrimary} title={runTip} onclick={primary}>
                {#if est?.level === 'warn'}<Icon name="triangle-alert" size={16} />{/if}
                {mode === 'queue' ? QUEUE_TEXT.queue : runLabel}
              </button>
              {#if runWarn}
                <span class="runwarn" role="img" aria-label={runWarn} title={runWarn}><Icon name="triangle-alert" size={16} /></span>
              {/if}
            {/if}
            {#if !mine && st === 'failed' && run?.restored}
              <span class="result">Failed · restored to before {run.restored}</span>
            {/if}
            {#if !mine && st === 'cancelled'}
              <span class="result">{run?.restored ? `Canceled · restored to before ${run.restored}` : 'Canceled · data unchanged'}</span>
            {/if}
            {#if then && next}
              <!-- runs (or queues) this step, then opens the next one; once done with unchanged settings only navigates -->
              <button
                type="button"
                class="btn nextbtn"
                data-sc="btn-secondary"
                data-then-btn
                aria-label={then.label}
                title={then.tip || undefined}
                disabled={thenOff}
                onclick={runThen}
              >
                {then.label}
                <Icon name="arrow-right" size={16} />
              </button>
            {/if}
          </div>

          <!-- the error itself is in the strip (Details) -->
          {#if failedInstall && !mine && run?.st === 'failed'}<KernelInstallCard feature={failedInstall} head={false} />{/if}

          {#if blockedLine && !reasons.unavailable && !busy && !ui.tableFetching}
            <p class="cap"><NeedsLoad message={blockedLine} /></p>
          {/if}
          {#if countsLine}
            <p class="warn" data-counts-warning>
              <Icon name="triangle-alert" size={14} style="color:var(--sc-warn);margin-top:1px" />
              <span
                >{countsLine.head}{#if countsLine.layer}<code class="mono">{countsLine.layer}</code>{/if}{countsLine.tail}{#if rolesKey && !rolesStep}{' · '}<button type="button" class="linkbtn cclink" onclick={() => countsCheck.openRoles()}>{COUNTS_TEXT.layerRoles}</button>{/if}</span
              >
            </p>
          {/if}
          {#if warnRest}
            <p class="warn">
              <Icon name="triangle-alert" size={14} style="color:var(--sc-warn);margin-top:1px" />
              <span>Warning: {warnRest}</span>
            </p>
          {/if}
          {#if panel.error}
            <p class="err" role="alert">{panel.error}</p>
          {/if}

          {#if shownActions.length}
            <div class="actions">
              {#each shownActions as a (a.name)}
                {@const ast = panel.actions[a.name]}
                <button
                  type="button"
                  class="btn"
                  data-sc={a.style === 'danger' ? 'btn-danger' : 'btn-secondary'}
                  disabled={!steps.canAction(name, a.name)}
                  title={hostLocked || ast?.tooltip || a.tooltip || a.help || undefined}
                  onclick={() => steps.run(name, a.name)}
                >
                  {a.label}
                </button>
              {/each}
            </div>
          {/if}

          {#if gp}<PseudotimeActions key={name} />{/if}

          {#if schema.name === 'pca'}<PcStepNotes at="pca" />{/if}

          {#if schema.name === DETECTION_STEP}<CombineCalls />{/if}

          {#if det}
            {#each detTools as t (t)}<p class="tool mono">{t}</p>{/each}
          {:else if panel.tool}
            <p class="tool mono">{panel.tool}</p>
          {/if}
        </div>
      {/if}
    </section>
  </div>
{/if}

<style>
  .kd {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .kd .cap {
    margin: 0;
  }
  .kdline {
    overflow-wrap: anywhere;
  }
  .kdcount {
    margin: var(--sc-s-1) 0 0;
    color: var(--sc-ink);
    font-variant-numeric: tabular-nums;
  }
  .kdshow {
    margin-top: var(--sc-s-1);
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .kdshow.on {
    border-color: var(--sc-accent);
    color: var(--sc-accent-ink);
  }
  .linkbtn.cclink {
    margin-left: 0;
  }
  .warn code {
    font-size: inherit;
  }
  .linkbtn {
    border: 0;
    background: none;
    padding: 0;
    margin-left: 6px;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }
  .pad {
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .muted {
    color: var(--sc-muted);
  }
  .title {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .size {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  .size.warn {
    color: var(--sc-warn-ink);
  }
  .size.over {
    color: var(--sc-danger-ink);
  }
  .size.enest {
    margin: 0;
    gap: var(--sc-s-1-5);
  }
  .banner {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    margin-bottom: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-accent-soft);
    border-radius: var(--sc-r-md);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-ink-2);
  }
  .banner .grow {
    flex: 1;
  }
  /* scType's Annotate by (as PseudotimeSections' segmented controls) */
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(64px, auto));
    justify-self: start;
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
  .amber {
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .mark {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  .flavor-hint {
    padding-top: 0;
    margin-top: calc(-1 * var(--sc-s-1));
  }
  .links {
    display: inline-flex;
    gap: var(--sc-s-2);
    margin-left: var(--sc-s-2);
  }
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
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .hrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .hrow h3 {
    flex: 1 1 auto;
    min-width: 0;
  }
  .nav {
    display: inline-flex;
    gap: 2px;
    flex: 0 0 auto;
  }
  .navbtn {
    width: 20px;
    height: 20px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    border-radius: var(--sc-r-sm);
    background: none;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .navbtn:hover:not(:disabled) {
    border-color: var(--sc-line);
    background: var(--sc-surface-2);
  }
  .navbtn:disabled {
    color: var(--sc-faint);
    cursor: default;
  }
  h3 {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
  }
  .locked {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-md);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .fields {
    display: flex;
    flex-direction: column;
    gap: var(--sc-field-gap);
  }
  .more {
    display: flex;
    flex-direction: column;
    gap: var(--sc-field-gap);
  }
  .morebtn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .morebtn:hover {
    color: var(--sc-ink);
  }
  .runarea {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-1);
    border-top: 1px solid var(--sc-line-soft);
  }
  .runrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
    padding-top: var(--sc-s-2);
  }
  /* right-aligned; when the row wraps it drops to its own line, still at the right */
  .nextbtn {
    margin-left: auto;
    gap: var(--sc-s-1);
  }
  .runwarn {
    display: inline-flex;
    color: var(--sc-warn);
  }
  .btn.running {
    gap: var(--sc-s-2);
    background: var(--sc-run-soft);
    border-color: var(--sc-run-line);
    color: var(--sc-run-ink);
    cursor: progress;
  }
  .btn.running :global(svg) {
    color: var(--sc-run);
  }
  .time {
    font-weight: var(--sc-fw-medium);
  }
  .btn.failed {
    gap: var(--sc-s-2);
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .btn.failed:disabled {
    background: var(--sc-surface-sunk);
    color: var(--sc-faint);
  }
  .result {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .err {
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-danger-soft);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 1.55;
    color: var(--sc-danger-ink);
    overflow-wrap: anywhere;
  }
  .warn {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .actions {
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .tool {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
</style>
