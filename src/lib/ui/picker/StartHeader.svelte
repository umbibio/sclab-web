<!-- The start page's header (Picker.dc.html): the logo, the page's label, then "Back to <dataset>" (an open that failed
     after leaving one), Startup details, Third-party notices, Report a problem and Troubleshoot. Over the rail and every
     page with nothing open (docs/contracts/start-page.md), and on the Picker alone. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { troubleshoot } from '../../state/troubleshoot.svelte';
  import { TROUBLE_TEXT } from '../../troubleshoot';
  import { ui } from '../../state/ui.svelte';
  import AppHeader from '../common/AppHeader.svelte';
  import { REPORT_TEXT } from '../../reportProblem';
  import { reportProblem } from '../../state/reportProblem.svelte';

  let { label }: { label: string } = $props();

  /** the dataset Back returns to: the current one, else the one left for an open that failed */
  const backTo = $derived(datasets.current ?? datasets.rec(datasets.lastId) ?? null);

  function details(hash = '') {
    ui.bootReturn = 'picker';
    ui.screen = 'boot';
    if (hash) requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView());
  }
</script>

<AppHeader {label}>
  {#if backTo}
    <button type="button" class="link" disabled={!!dataset.pending} onclick={() => datasets.back()}>Back to {backTo.name}</button>
  {/if}
  <button type="button" class="link" onclick={() => details()}>Startup details</button>
  <button type="button" class="link" onclick={() => details('notices')}>Third-party notices</button>
  <button type="button" class="link" data-report-link onclick={() => reportProblem.show()}>{REPORT_TEXT.title}</button>
  <button type="button" class="link" data-troubleshoot-link onclick={() => (troubleshoot.panel = true)}>{TROUBLE_TEXT.title}</button>
</AppHeader>
