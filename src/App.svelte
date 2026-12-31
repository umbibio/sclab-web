<!-- Root: Python boots on load; the start page shows first (the picker, with the boot strip beside it), in the
     workspace's frame with its rail (docs/contracts/start-page.md); nothing open again (the last dataset unloaded or
     closed) is the start page again. The Connect to S3 dialog floats above any screen (the picker, Browse S3, Settings,
     Export open it). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { runtime } from './lib/state/runtime.svelte';
  // the kernel connection's toasts, its lock and the dataset check before a backend switch
  import './lib/state/kernel.svelte';
  import { storagePersist } from './lib/state/storagePersist.svelte';
  import { ui } from './lib/state/ui.svelte';
  import BootScreen from './lib/ui/boot/BootScreen.svelte';
  import Workspace from './lib/ui/workspace/Workspace.svelte';
  import S3ConnectDialog from './lib/ui/s3/S3ConnectDialog.svelte';
  import InstallDialog from './lib/ui/settings/InstallDialog.svelte';
  import RestartDialog from './lib/ui/settings/RestartDialog.svelte';
  import AddFileDialog from './lib/ui/files/AddFileDialog.svelte';
  import LabCancelDialog from './lib/ui/workspace/LabCancelDialog.svelte';
  import Toasts from './lib/ui/workspace/Toasts.svelte';
  import { viewLinks } from './lib/state/viewLinks.svelte';
  import { examples } from './lib/state/examples.svelte';
  import { urlArgs } from './lib/state/urlArgs.svelte';
  import UrlArgsDialog from './lib/ui/workspace/UrlArgsDialog.svelte';
  import KernelConfirmDialog from './lib/ui/settings/KernelConfirmDialog.svelte';
  import ServerSetupDialog from './lib/ui/settings/ServerSetupDialog.svelte';
  import KernelOfferDialog from './lib/ui/settings/KernelOfferDialog.svelte';
  import ReloadDialog from './lib/ui/workspace/ReloadDialog.svelte';
  import GeneInfoDialogs from './lib/ui/geneinfo/GeneInfoDialogs.svelte';
  import { appVersion } from './lib/state/appVersion.svelte';
  import HintHost from './lib/ui/common/HintHost.svelte';
  import GlossaryTip from './lib/ui/common/GlossaryTip.svelte';
  import ShortcutsDialog from './lib/ui/common/ShortcutsDialog.svelte';
  import ReportDialog from './lib/ui/common/ReportDialog.svelte';
  import { debugFlags } from './lib/state/debugFlags.svelte';
  import { troubleshoot } from './lib/state/troubleshoot.svelte';
  import TroubleshootDialog from './lib/ui/settings/TroubleshootDialog.svelte';
  import { datasets } from './lib/state/datasets.svelte';
  import { localFolders } from './lib/state/localFolders.svelte';
  import { storagePlace } from './lib/state/storagePlace.svelte';
  import PlaceDialogs from './lib/ui/datasets/PlaceDialogs.svelte';
  import { sessions } from './lib/state/sessions.svelte';
  import SessionBoot from './lib/ui/sessions/SessionBoot.svelte';
  import SessionDeleteDialog from './lib/ui/sessions/SessionDeleteDialog.svelte';

  // the stored-data place goes to every backend this page starts (a switch makes a new one)
  $effect(() => {
    void runtime.backend;
    if (storagePlace.ready) storagePlace.push();
  });

  // nothing open once the work is over: the start page (rail on)
  $effect(() => {
    datasets.toStartPage();
  });

  // this tab's session (docs/contracts/sessions.md): begun with the first dataset, written a second after any change,
  // closed with the last; the browser tab's title names it
  $effect(() => sessions.watch());
  $effect(() => {
    if (sessions.enabled && typeof document !== 'undefined') document.title = sessions.title;
  });

  onMount(() => {
    // debug tools (?debug=umap): read once, the address bar cleaned, kept for this tab's session
    debugFlags.start();
    // the deployed version: the live address's notice, a pinned address's "latest is" (none on other hosts)
    appVersion.start();
    // ?server=<address> and ?open=<https URL> (docs/contracts/url-args.md): read once, first (?demo wins over ?open), the
    // address bar cleaned; ?server's dialog (or the Kernel connect panel filled), then ?open's after one check of the
    // URL; a view link waits for the ?open dataset. Nothing runs by itself.
    void urlArgs.start();
    // an example in the address (?demo=<id>): read once, before the view link (which waits for it), the address bar
    // cleaned; the deploy's examples (demo/demo.json) load for the picker's Example datasets
    void examples.start();
    // a view link in the address (#v=1&view=…): read once, the address bar cleaned; again on hashchange
    viewLinks.start();
    // the folder kept from the last visit (storage/place.ts): its access read without a prompt, given to the worker
    void storagePlace.init();
    // the folders added on the Open page's This computer tab: their access read without a prompt
    void localFolders.init();
    // sessions: the list, and `?session=<id>` resumed on the boot screen once Python is ready
    void sessions.start();
    // mock switches for the Genomes genes view (?backend=mock&genes=set|rule|term|component; shots)
    if (/[?&]genes=/.test(location.search)) void import('./lib/state/genesViewMock').then((m) => m.startGenesViewMock(location.search));
    runtime
      .boot()
      .catch(() => {
        /* shown in the boot strip and on Startup details */
      })
      // the runtime cache is filled: ask to keep this site's storage (once; see storagePersist)
      .finally(() => storagePersist.request());
  });
</script>

<PlaceDialogs />
<!-- Delete a session (the start page, Datasets › Sessions) -->
<SessionDeleteDialog />

{#if ui.screen === 'boot' && sessions.boot}
  <!-- `?session=<id>`: the session's name, its front dataset loading, a failure and its actions under the phases -->
  <SessionBoot />
  <Toasts page />
{:else if ui.screen === 'boot'}
  <BootScreen />
  <Toasts page />
{:else}
  <!-- the start page too (ui.screen 'picker'): the start header, the rail, Analyze the picker; its kernel banner, a view
       link waiting for its dataset and the toasts are the frame's -->
  <Workspace />
{/if}
<S3ConnectDialog />
<!-- Settings › Troubleshoot over the start page and Startup details -->
{#if troubleshoot.panel && ui.screen !== 'workspace'}<TroubleshootDialog />{/if}
<!-- a kernel install's confirm and Restart kernel's (Settings → Packages, a step's Install and run) -->
<InstallDialog />
<RestartDialog />
<AddFileDialog />
<!-- Cancel of a job while a notebook's code runs in the kernel -->
<LabCancelDialog />
<!-- Kernel connect form's "Set up a local server": the commands, then Connect (a switch's confirm goes above it) -->
<ServerSetupDialog />
<!-- Running kernels: Attach / Take over / Shut down confirms; "Attach to a running kernel?" on start -->
<KernelConfirmDialog />
<KernelOfferDialog />
<!-- Make gene table, Add gene info (docs/contracts/gene-info.md) -->
<GeneInfoDialogs />
<!-- the new-version notice's "Reload now?" -->
<ReloadDialog />
<!-- first-visit hints (state/tips.svelte.ts) -->
<HintHost />
<!-- the glossary's tooltip (state/glossary.svelte.ts) -->
<GlossaryTip />
<!-- "Keyboard shortcuts" (the ? key, the step catalog's item, the rail) -->
<ShortcutsDialog />
<!-- ?open's "Open this dataset?", ?server's "Connect to this server?" and their refusals -->
<UrlArgsDialog />
<!-- "Report a problem" (the step catalog's item, Settings › About, the start page) -->
<ReportDialog />
