<!-- Settings page (LayoutB.dc.html "Settings"): a 200 px sub-nav (General, Packages, Backend, Appearance, Keyboard, Storage, Memory, Troubleshoot, About) and one
     section at a time, content at most 880 px. Reached from the rail's Settings item, the top bar's Settings button and
     the step panel's "Packages" link. Built: General (tips), Packages, Backend (where Python runs), Appearance (themes), Keyboard (the shortcuts list), Storage (S3 connections), Files (the library steps read), Preview features, Memory (what holds memory, what
     frees it), Troubleshoot (cache
     and app resets, also on the start page), About. -->
<script lang="ts">
  import { SET_SECS, ui, type SetSection } from '../../state/ui.svelte';
  import AboutSection from './AboutSection.svelte';
  import AppearanceSection from './AppearanceSection.svelte';
  import BackendSection from './BackendSection.svelte';
  import GeneralSection from './GeneralSection.svelte';
  import KeyboardSection from './KeyboardSection.svelte';
  import MemorySection from './MemorySection.svelte';
  import PackagesSection from './PackagesSection.svelte';
  import PreviewSection from './PreviewSection.svelte';
  import StorageSection from './StorageSection.svelte';
  import TroubleshootSection from './TroubleshootSection.svelte';

  const LATER: Partial<Record<SetSection, string>> = {};
  const title = $derived(SET_SECS.find(([id]) => id === ui.setSec)?.[1] ?? '');

  function onKey(e: KeyboardEvent, i: number) {
    const k = e.key;
    if (k !== 'ArrowUp' && k !== 'ArrowDown' && k !== 'Home' && k !== 'End') return;
    e.preventDefault();
    const n = SET_SECS.length;
    const j = k === 'Home' ? 0 : k === 'End' ? n - 1 : (i + (k === 'ArrowDown' ? 1 : -1) + n) % n;
    ui.setSec = SET_SECS[j][0];
    document.getElementById(`setnav-${SET_SECS[j][0]}`)?.focus();
  }
</script>

<div class="page">
  <nav aria-label="Settings sections">
    <h2 class="screen-title">Settings</h2>
    {#each SET_SECS as [id, label], i (id)}
      <button
        type="button"
        id="setnav-{id}"
        data-sc={ui.setSec === id ? undefined : 'btn-ghost'}
        class:on={ui.setSec === id}
        aria-current={ui.setSec === id ? 'page' : undefined}
        onclick={() => (ui.setSec = id)}
        onkeydown={(e) => onKey(e, i)}>{label}</button
      >
    {/each}
  </nav>
  <div class="main">
    <div class="col">
      {#if ui.setSec === 'general'}
        <GeneralSection />
      {:else if ui.setSec === 'packages'}
        <PackagesSection />
      {:else if ui.setSec === 'backend'}
        <BackendSection />
      {:else if ui.setSec === 'appearance'}
        <AppearanceSection />
      {:else if ui.setSec === 'keyboard'}
        <KeyboardSection />
      {:else if ui.setSec === 'storage'}
        <StorageSection />
      {:else if ui.setSec === 'memory'}
        <MemorySection />
      {:else if ui.setSec === 'troubleshoot'}
        <TroubleshootSection />
      {:else if ui.setSec === 'preview'}
        <PreviewSection />
      {:else if ui.setSec === 'about'}
        <AboutSection />
      {:else}
        <section aria-labelledby="set-sec">
          <h3 id="set-sec">{title}</h3>
          <p class="muted">{LATER[ui.setSec]}</p>
        </section>
      {/if}
    </div>
  </div>
</div>

<style>
  .page {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    background: var(--sc-surface);
  }
  nav {
    flex: 0 0 200px;
    box-sizing: border-box;
    padding: var(--sc-s-6) var(--sc-s-3) var(--sc-s-6) var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: 2px;
    border-right: 1px solid var(--sc-line-soft);
    overflow: auto;
    scrollbar-gutter: stable;
  }
  nav h2 {
    margin: 0 0 var(--sc-s-3) var(--sc-s-2);
  }
  nav button {
    display: flex;
    align-items: center;
    width: 100%;
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-ink-2);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    text-align: left;
    cursor: pointer;
  }
  nav button.on {
    background: var(--sc-rail-active-bg, var(--sc-accent-soft));
    color: var(--sc-rail-active-ink, var(--sc-accent-ink));
    font-weight: var(--sc-fw-semibold);
  }
  .main {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    box-sizing: border-box;
    padding: var(--sc-s-6) 32px 48px;
  }
  .col {
    max-width: 880px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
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
  .muted {
    margin: 0;
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
</style>
