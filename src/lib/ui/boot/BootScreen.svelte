<!-- Startup details (Boot.dc.html): the four boot phases with their state, measure and bar; the failure block
     with Retry and likely causes; versions and browser features when ready; aside with the way back to the picker,
     expected start times and About. The published viewer (viewer/viewer.svelte.ts) shows it while it loads: `title` the
     dataset's (in the header and as the headline), `sub` the dataset's phase once Python is ready, `children` below the
     phases (its error and Retry); no way to the picker. A session resumed from `?session=` (SessionBoot): the same with
     `back`, the way to the start page kept. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { version } from '../../../../package.json';
  import { BROWSERS, browser, browserFeatures, type BrowserId } from '../../state/browser';
  import { PHASES, runtime } from '../../state/runtime.svelte';
  import { ui } from '../../state/ui.svelte';
  import { troubleshoot } from '../../state/troubleshoot.svelte';
  import { TROUBLE_TEXT } from '../../troubleshoot';
  import { viewerMode } from '../../viewer/mode';
  import AppHeader from '../common/AppHeader.svelte';
  import ProgressBar from '../common/ProgressBar.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';
  import Icon from '../Icon.svelte';
  import { bootCauses, bootTotal, headline, phaseNum, phaseRows, phaseTitle } from './bootModel';
  import Notices from './Notices.svelte';

  /** `dataFailed`: what this screen was loading failed (its text and actions are the `children`): no "Ready" beside it,
   *  and the way back is to choose data, not to continue to it */
  let { title, sub, children, back = false, dataFailed = false }: { title?: string; sub?: string; children?: Snippet; back?: boolean; dataFailed?: boolean } = $props();

  const head = $derived(headline());
  const causes = $derived(bootCauses());
  const kernel = $derived(runtime.backend.kind === 'kernel');
  const rows = $derived(phaseRows());
  const ready = $derived(runtime.status === 'ready');
  const failed = $derived(runtime.status === 'failed');
  const failIdx = $derived(Math.max(0, runtime.failedIndex));
  const features = $derived(browserFeatures(runtime.backend.canInterrupt));
  const versions = $derived.by(() => {
    const env = runtime.env;
    if (!env) return [];
    const v: { label: string; value: string; id: boolean }[] = [
      { label: 'sclab-web', value: version, id: true },
      { label: 'sclab', value: env.sclab, id: true },
    ];
    if (env.pyodide) v.push({ label: 'Pyodide', value: env.pyodide, id: true });
    v.push({ label: 'Python', value: env.python, id: true }, { label: 'Start time', value: bootTotal(), id: false });
    return v;
  });
  const failText = $derived(runtime.error ? `${runtime.error.type}: ${runtime.error.message}` : '');

  let copied = $state(false);


  async function copyDetails() {
    const e = runtime.error;
    const text = [
      `Failed in phase ${phaseNum(PHASES[failIdx])}: ${phaseTitle(PHASES[failIdx])}`,
      e ? `${e.type}: ${e.message}` : '',
      e?.traceback ?? '',
      `Browser: ${BROWSERS[browser].name}`,
      `User agent: ${navigator.userAgent}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      copied = false;
    }
  }

  const stateColor: Record<string, string> = {
    running: 'var(--sc-run-ink)',
    failed: 'var(--sc-danger-ink)',
    ok: 'var(--sc-ok-ink)',
  };
  // only browsers with a measured boot time (others show live progress)
  const browserIds: BrowserId[] = (['chrome', 'safari', 'firefox'] as BrowserId[]).filter((k) => BROWSERS[k].range);
</script>

<div class="page">
  <AppHeader label={title ?? 'Starting'}>
    <a href="#notices">Third-party notices</a>
    {#if !viewerMode.on}
      <button type="button" class="link" data-troubleshoot-link onclick={() => (troubleshoot.panel = true)}>{TROUBLE_TEXT.title}</button>
    {/if}
  </AppHeader>


  <main>
    <section class="board" aria-label="Boot progress">
      <div class="headline">
        <div class="titles">
          <h1 class="screen-title">{title ?? head.title}</h1>
          {#if sub !== ''}<p class="sub">{sub ?? (title ? [head.title, head.subtitle].filter(Boolean).join(' · ') : head.subtitle)}</p>{/if}
        </div>
        {#if !dataFailed}
          <span class="overall {head.kind}">
            <StatusIcon st={head.kind} />
            {head.overall}
          </span>
        {/if}
      </div>

      <ol class="phases" aria-label="Boot phases">
        {#each rows as p (p.phase)}
          <li>
            <span class="ico"><StatusIcon st={p.status} /></span>
            <div class="body">
              <div class="line">
                <span class="num">{p.num}</span>
                <strong>{p.title}</strong>
                <span class="state" style="color:{stateColor[p.status] ?? 'var(--sc-muted)'}">{p.stateText}</span>
                <span class="measure sc-num">{p.measure}</span>
              </div>
              {#if p.detail}<span class="detail">{p.detail}</span>{/if}
              {#if p.bar === 'det'}
                <ProgressBar pct={p.pct} label={p.title} />
              {:else if p.bar === 'ind'}
                <ProgressBar label={p.title} />
              {/if}
            </div>
          </li>
        {/each}
      </ol>

      {@render children?.()}

      {#if runtime.phases.isolation.status === 'running'}
        <div class="first" role="status">
          <Icon name="info" size={16} style="color:var(--sc-muted)" />
          <span class="grow"><strong>Page reloads once</strong> after setup · first visit only</span>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => location.reload()}>Reload now</button>
        </div>
      {/if}

      {#if failed}
        <div class="failure">
          <div class="fail-box" role="alert">
            <div class="fail-head">
              <Icon name="x" size={16} style="color:var(--sc-danger)" />
              <span>{kernel ? 'Kernel connection failed' : `Failed in phase ${phaseNum(PHASES[failIdx])}: ${phaseTitle(PHASES[failIdx])}`}</span>
            </div>
            <pre>{failText}</pre>
            <div class="actions">
              <button type="button" class="btn" data-sc="btn-primary" onclick={() => runtime.retry()}>Retry</button>
              <button type="button" class="btn" data-sc="btn-secondary" onclick={copyDetails}>{copied ? 'Copied' : 'Copy details'}</button>
            </div>
          </div>
          <div>
            <h2 class="h-sm">Likely causes</h2>
            <ul class="causes">
              {#each causes as c (c.name)}
                <li>
                  <span class="grow"><strong>{c.name}</strong> · {c.text}</span>
                  {#if c.likely}<span class="tag">likely</span>{/if}
                </li>
              {/each}
            </ul>
          </div>
        </div>
      {/if}

      {#if ready}
        <div class="ready">
          <h2 class="panel-title">Versions</h2>
          <dl class="versions">
            {#each versions as v (v.label)}
              <div>
                <dt>{v.label}</dt>
                <dd class:mono={v.id}>{v.value}</dd>
              </div>
            {/each}
          </dl>
          <h2 class="panel-title">Browser features</h2>
          <div role="table" aria-label="Browser features" class="features">
            <div role="row" class="frow fhead">
              <span role="columnheader">Feature</span><span role="columnheader">State</span><span role="columnheader">Details</span>
            </div>
            <div role="rowgroup">
              {#each features as f (f.name)}
                <div role="row" class="frow">
                  <span role="cell" class="fname">{f.name}</span>
                  <span role="cell" class="fstate"><StatusIcon st={f.on ? 'ok' : 'skipped'} />{f.on ? 'On' : 'Off'}</span>
                  <span role="cell" class="fmeaning">{f.meaning}</span>
                </div>
              {/each}
            </div>
          </div>
        </div>
      {/if}
    </section>

    <aside aria-label="While you wait">
      {#if !title || back}
      <section class="side">
        <h2 class="panel-title">{ready ? 'Open data' : failed ? 'Data picker available' : 'Choose data while Python starts'}</h2>
        {#if !ready}<p class="sub">URL checks work without Python</p>{/if}
        <button type="button" class="btn" data-sc={dataFailed ? 'btn-secondary' : 'btn-primary'} onclick={() => (ui.screen = ui.bootReturn)}>
          {ready && !dataFailed ? 'Continue to data' : 'Choose data'}
        </button>
      </section>
      {/if}

      <section class="side">
        <h2 class="panel-title">Expected start time</h2>
        <p class="cap">Phase 3 · timed from the end of the download</p>
        <ul class="browsers">
          {#each browserIds as k (k)}
            <li class:here={k === browser}>
              <span class="bname">{BROWSERS[k].name}</span>
              <span>{BROWSERS[k].range}</span>
              <span class="bnote">{BROWSERS[k].note}</span>
              {#if k === browser}<span class="tag">this browser</span>{/if}
            </li>
          {/each}
        </ul>
      </section>

      <Notices />
    </aside>
  </main>
</div>

<style>
  .page {
    min-height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--sc-canvas);
  }
  .grow {
    flex: 1 1 280px;
    min-width: 0;
    line-height: var(--sc-lh-body);
  }
  main {
    flex: 1 1 auto;
    width: 100%;
    max-width: 1240px;
    margin: 0 auto;
    padding: var(--sc-s-6) var(--sc-s-4) 72px;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-4);
  }
  .board {
    flex: 999 1 560px;
    min-width: 0;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-6);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .headline {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-3);
  }
  .titles {
    flex: 1 1 320px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .sub {
    color: var(--sc-ink-2);
    line-height: var(--sc-lh-body);
  }
  .overall {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: 24px;
    padding: 0 var(--sc-s-2) 0 6px;
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .overall.running {
    background: var(--sc-run-soft);
    color: var(--sc-run-ink);
  }
  .overall.failed {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .overall.ok {
    background: var(--sc-ok-soft);
    color: var(--sc-ok-ink);
  }
  .phases {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--sc-line-soft);
  }
  .phases li {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3) 0;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .ico {
    display: flex;
    flex: 0 0 auto;
    padding-top: 2px;
  }
  .body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--sc-s-1) var(--sc-s-2);
  }
  .num {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  strong {
    font-weight: var(--sc-fw-semibold);
  }
  .state {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
  }
  .measure {
    margin-left: auto;
    font-weight: var(--sc-fw-medium);
  }
  .detail {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink-2);
  }
  .first {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: 6px 6px 6px var(--sc-s-3);
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-md);
  }
  .failure {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .fail-box {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
    border-radius: var(--sc-r-md);
  }
  .fail-head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-weight: var(--sc-fw-semibold);
  }
  pre {
    margin: 0;
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-code);
    color: var(--sc-ink);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    gap: var(--sc-s-2);
  }
  .h-sm {
    margin-bottom: var(--sc-s-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .causes {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .causes li {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .causes strong {
    color: var(--sc-ink);
  }
  .tag {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 16px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
  }
  .causes .tag {
    font-weight: var(--sc-fw-semibold);
    padding: 1px 6px;
  }
  .ready {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .versions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 0 var(--sc-s-4);
  }
  .versions div {
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  dt {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  dd {
    margin-top: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    overflow-wrap: anywhere;
  }
  .features {
    min-width: 520px;
  }
  .frow {
    display: grid;
    grid-template-columns: 190px 84px minmax(0, 1fr);
    gap: var(--sc-s-2);
    align-items: start;
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  .fhead {
    border-top: 0;
    border-bottom: 1px solid var(--sc-line);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .fname {
    font-weight: var(--sc-fw-semibold);
  }
  .fstate {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .fmeaning {
    color: var(--sc-ink-2);
    line-height: var(--sc-lh-body);
  }
  aside {
    flex: 1 1 300px;
    max-width: 380px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .side {
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .browsers {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .browsers li {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .browsers li.here {
    background: var(--sc-accent-soft);
  }
  .bname {
    font-weight: var(--sc-fw-semibold);
    min-width: 64px;
  }
  .bnote {
    flex: 1 1 140px;
    min-width: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
