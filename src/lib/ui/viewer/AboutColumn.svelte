<!-- The viewer's left column (url-args-viewer-ui.md §3; ~280 px, collapsible), in place of the pipeline: "About this
     dataset" (title, cells × genes, the description as safe markdown, the full citation with its DOI link and Copy
     citation), "Data" (the configuration's download and repository links, and Code: the generated script, read only),
     "Figures" (curated views; a click opens one in a new plot tab); the footer "Made with sclab · v<version>". About this
     dataset also shows the dataset's own info (docs/contracts/dataset-info.md, read from the data once open): its title
     and description where the configuration has none, the organism and genome, the DOI (unless the citation has one),
     the gene info releases attached (one line after the genome), the accessions and the license. The viewer tier's dataset by address (SPEC §3.10): its name and address, the rest
     "Waiting for Python" until Python has opened it (then the dataset's own info fills in). -->
<script lang="ts">
  import { appVersion } from '../../state/appVersion.svelte';
  import { viewLinks } from '../../state/viewLinks.svelte';
  import { doiUrl } from '../../viewer/config';
  import { renderMarkdown } from '../../viewer/markdown';
  import { viewerMode } from '../../viewer/mode';
  import { viewer, VIEWER_TEXT as T } from '../../viewer/viewer.svelte';
  import Icon from '../Icon.svelte';
  import { aboutLines } from '../../datasetInfo';
  import { dataset } from '../../state/dataset.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { needsPython, python } from '../../viewer/python.svelte';
  import { aboutGeneInfo, latestByGenome } from '../../state/geneInfoRecords';

  // the dataset's own info, once it is open
  $effect(() => {
    void dataset.summary;
    void dsInfo.ensure();
  });
  const info = $derived(dsInfo.data ? dsInfo.info : {});
  const about = $derived(aboutLines(info));
  /** "Gene info · Ensembl 116 · PlasmoDB 72" (specs gene-aliases.md §7), after the genome */
  const geneInfo = $derived(aboutGeneInfo(latestByGenome(dataset.summary?.history)));
  const ds = $derived(viewer.ds);
  /** the tier's address: About waits for Python for all but the name and address */
  const waiting = $derived(!!viewer.src && python.lazyOn && !python.ready);
  const title = $derived(ds?.title || (typeof info.title === 'string' ? info.title : ''));
  const desc = $derived(renderMarkdown(ds?.description_md || (typeof info.description === 'string' ? info.description : '')));
</script>

{#if ds}
  <aside class="left" aria-label={T.aboutDataset} data-viewer-left>
    <div class="lhead">
      <h2>{T.aboutDataset}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.collapse} title={T.collapse} onclick={() => (viewer.leftOpen = false)}>
        <Icon name="chevron-left" size={16} />
      </button>
    </div>
    <div class="scroll">
      <section class="about">
        <h3 class="title">{title}</h3>
        {#if viewer.src}
          <!-- a signed address: without its query, and the tag (SPEC §3.12) -->
          <p class="muted addr" data-about-address>{viewer.src.shown}{#if viewer.src.signed}<span class="signed" data-signed>{T.signed}</span>{/if}</p>
        {/if}
        {#if ds.cells}<p class="muted shape">{T.shape(ds)}</p>{/if}
        {#if waiting}<p class="muted" data-py-wait>{python.failed ? T.pyFailed : T.waitingPy}</p>{/if}
        {#if desc}<div class="md" data-md>{@html desc}</div>{/if}
        {#if about.organism || about.genome || geneInfo || (about.doi && !ds.citation.doi) || about.accessions.length || about.license}
          <ul class="facts" data-about-info>
            {#if about.organism || about.genome}<li data-about-organism>{[about.organism, about.genome].filter(Boolean).join(' · ')}</li>{/if}
            {#if geneInfo}<li data-about-gene-info>{geneInfo}</li>{/if}
            {#if about.doi && !ds.citation.doi}<li><a href={doiUrl(about.doi)} target="_blank" rel="noopener noreferrer" data-about-doi>{about.doi}</a></li>{/if}
            {#if about.accessions.length}<li data-about-accessions>{about.accessions.join(' · ')}</li>{/if}
            {#if about.license}<li data-about-license>{about.license}</li>{/if}
          </ul>
        {/if}
        {#if ds.citation.full}
          <p class="cite" data-full-cite>
            {ds.citation.full}
            {#if ds.citation.doi}
              <a href={doiUrl(ds.citation.doi)} target="_blank" rel="noopener noreferrer">{ds.citation.doi}</a>
            {/if}
          </p>
          <div>
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-copy-cite onclick={() => void viewer.copyCitation()}>
              <Icon name="copy" size={14} />{T.copyCitation}
            </button>
          </div>
        {/if}
      </section>

      <section aria-labelledby="vw-data">
        <h3 id="vw-data" class="sec">{T.data}</h3>
        <ul class="links">
          {#each ds.data_links as l (l.url + l.label)}
            <li><a href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a></li>
          {/each}
          <li>
            <button type="button" class="lnk" data-sc="link" data-code use:needsPython onclick={() => (viewer.codeOpen = true)}>{T.code}</button>
          </li>
        </ul>
      </section>

      {#if ds.figures.length}
        <section aria-labelledby="vw-figs">
          <h3 id="vw-figs" class="sec">{T.figures}</h3>
          <ul class="figs">
            {#each ds.figures as f (f.label)}
              <li>
                <button type="button" data-sc="row" class="fig" data-figure disabled={!viewLinks.ready} onclick={() => void viewer.openFigure(f)}>
                  <Icon name="chart-scatter" size={14} />
                  <span>{f.label}</span>
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
    <footer class="foot">
      {#if viewerMode.config?.sclab_site_url}
        <a href={viewerMode.config.sclab_site_url} target="_blank" rel="noopener noreferrer" data-made-with>{T.madeWith(appVersion.current)}</a>
      {:else}
        <span data-made-with>{T.madeWith(appVersion.current)}</span>
      {/if}
    </footer>
  </aside>
{/if}

<style>
  .signed {
    margin-left: var(--sc-s-1-5);
    font-family: var(--sc-font-ui);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .facts {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .left {
    flex: 0 0 280px;
    width: 280px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border-right: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-md);
  }
  .lhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-2) var(--sc-s-4);
  }
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-5);
    padding: 0 var(--sc-s-4) var(--sc-s-4);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .title {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .sec {
    margin: 0;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--sc-muted);
  }
  .md :global(p),
  .md :global(ul) {
    margin: 0 0 var(--sc-s-2);
  }
  .md :global(ul) {
    padding-left: var(--sc-s-5);
  }
  .md :global(code) {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .cite {
    color: var(--sc-ink-2);
    overflow-wrap: anywhere;
  }
  a,
  .lnk {
    color: var(--sc-link);
  }
  .lnk {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .fig {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: none;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .fig:hover:not(:disabled) {
    background: var(--sc-surface-2);
  }
  .fig:disabled {
    color: var(--sc-faint);
    cursor: default;
  }
  .foot {
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
  }
  .foot a {
    color: var(--sc-muted);
  }
  .addr {
    margin: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    overflow-wrap: anywhere;
  }
</style>
