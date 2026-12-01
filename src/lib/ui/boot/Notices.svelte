<!-- About card with third-party notices (Boot.dc.html #notices). The mock's Source link is left out: no URL yet. -->
<script lang="ts">
  let { open = false }: { open?: boolean } = $props();
</script>

<section id="notices" class="about">
  <h2 class="panel-title">About</h2>
  <p class="text">sclab is free software (GPL-3).</p>
  <details {open}>
    <summary>Third-party notices</summary>
    <ul>
      <li>Pyodide, Mozilla Public License 2.0</li>
      <li>NumPy, SciPy, pandas, scikit-learn, BSD-3-Clause</li>
      <li>anndata, scanpy, BSD-3-Clause</li>
      <li>Plotly.js, MIT</li>
      <li>coi-serviceworker, MIT</li>
      <li>Inter, JetBrains Mono, SIL Open Font License 1.1</li>
      <li>Lucide icons, ISC</li>
    </ul>
  </details>
</section>

<style>
  .about {
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .text {
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    line-height: var(--sc-lh-body);
  }
  details {
    border-top: 1px solid var(--sc-line-soft);
    padding-top: var(--sc-s-2);
  }
  summary {
    cursor: pointer;
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-link);
  }
  ul {
    margin-top: var(--sc-s-2);
    padding-left: var(--sc-s-4);
    list-style: disc;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    line-height: var(--sc-lh-body);
  }
</style>
