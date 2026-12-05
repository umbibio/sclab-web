<!-- Settings > About (LayoutB.dc.html): key and value rows. App version from package.json (build define), the rest from the
     running Python (env.info at boot, packages.list). -->
<script lang="ts">
  import { packages } from '../../state/packages.svelte';
  import { runtime } from '../../state/runtime.svelte';

  const env = $derived(packages.info ?? runtime.env);
  const rows = $derived<[string, string][]>([
    ['App', `sclab-web ${__APP_VERSION__}`],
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
  .row {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: var(--sc-s-3);
    align-items: baseline;
    padding: var(--sc-s-2) 0;
    border-bottom: 1px solid var(--sc-line-soft);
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
