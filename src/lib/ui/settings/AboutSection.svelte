<!-- Settings > About (LayoutB.dc.html): key and value rows. App version from package.json (build define), the rest from the
     running Python (env.info at boot, packages.list). "Copy versions" copies them as plain lines; on a pinned address
     "Pinned version · Open latest" links the live one (" · latest is <v>" when it is newer; state/appVersion.svelte.ts). -->
<script lang="ts">
  import { appVersion, VERSION_TEXT } from '../../state/appVersion.svelte';
  import { REPORT_TEXT } from '../../reportProblem';
  import { packages } from '../../state/packages.svelte';
  import { reportProblem } from '../../state/reportProblem.svelte';
  import { runtime } from '../../state/runtime.svelte';

  const env = $derived(packages.info ?? runtime.env);
  const rows = $derived<[string, string][]>([
    ['App', `sclab-web ${appVersion.current}`],
    ['sclab', env?.sclab ?? '—'],
    ['Pyodide', env?.pyodide ?? '—'],
    ['Python', env?.python ?? '—'],
    ['License', 'AGPL-3.0-or-later'],
  ]);
</script>

<section aria-labelledby="set-about">
  <h3 id="set-about">About</h3>
  <dl>
    {#each rows as [key, value] (key)}
      <div class="row"><dt>{key}</dt><dd>{value}</dd></div>
    {/each}
  </dl>
  {#if appVersion.pinned}
    <p class="pin" data-pinned>
      {VERSION_TEXT.pinned} · <a href={appVersion.live}>{VERSION_TEXT.openLatest}</a>{#if appVersion.newer}{' · '}{VERSION_TEXT.latestIs(appVersion.newer)}{/if}
    </p>
  {/if}
  <div class="actions">
    <button type="button" class="btn" data-sc="btn-secondary" data-copy-versions onclick={() => appVersion.copyVersions(env)}>{VERSION_TEXT.copy}</button>
    <button type="button" class="btn" data-sc="btn-secondary" data-report-about onclick={() => reportProblem.show()}>{REPORT_TEXT.title}</button>
  </div>
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  dl {
    margin: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .row {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: var(--sc-s-3);
    align-items: baseline;
    padding: var(--sc-s-2) 0;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .pin {
    margin: 0;
    color: var(--sc-muted);
  }
  .pin a {
    color: var(--sc-link);
  }
  dt {
    color: var(--sc-muted);
  }
  dd {
    margin: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
</style>
