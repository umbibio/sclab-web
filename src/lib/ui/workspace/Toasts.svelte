<!-- Toast stack (LayoutB.dc.html, HANDOFF "Messages"): 360 px, radius 8, shadow-2; status icon, one-line message,
     optional action link, close. In Analyze it sits at the bottom-right of the plot area (left of the inspector,
     the strip, or the floating tab: `inset`); elsewhere at the page's bottom-right (`page`). `top`: a card floating
     above the stack (the job card of an Excel export outside Analyze). A replay stopped for want of R on a kernel with R
     floats there too (RStopCard: "Turn on R methods" next to Cancel). -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { nb } from '../../nb';
  import { toasts } from '../../state/toasts.svelte';
  import { rMethods } from '../../state/rMethods.svelte';
  import Icon from '../Icon.svelte';
  import RStopCard from './RStopCard.svelte';
  import { TOAST_ICON } from './toastIcons';

  let { page = false, inset = 0, top }: { page?: boolean; inset?: number; top?: Snippet } = $props();

  import { ui } from '../../state/ui.svelte';

  let host = $state<HTMLDivElement>();
  /** While drawing a path (Analyze): the stack's bottom 8 px above the drawing pill. */
  const lift = $derived.by(() => {
    const ceil = ui.toastCeil;
    const box = host?.offsetParent?.getBoundingClientRect();
    if (page || ceil == null || !box) return null;
    return Math.max(16, box.bottom - ceil + 8);
  });

  const ICON = TOAST_ICON;
</script>

{#if toasts.items.length || top || rMethods.stop?.canEnable}
  <div
    class="host"
    class:page
    bind:this={host}
    style={page ? undefined : `right:${16 + inset}px;max-width:calc(100% - ${32 + inset}px)${lift != null ? `;bottom:${lift}px` : ''}`}
  >
    {#if top}<div class="top">{@render top()}</div>{/if}
    {#if rMethods.stop?.canEnable}<div class="top"><RStopCard /></div>{/if}
    <div
      class="list"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      onpointerenter={() => toasts.hold(true)}
      onpointerleave={() => toasts.hold(false)}
      onfocusin={() => toasts.hold(true)}
      onfocusout={() => toasts.hold(false)}
    >
      {#each toasts.items as t (t.id)}
        <div class="toast" role={t.kind === 'info' || t.kind === 'success' ? 'status' : 'alert'}>
          <Icon name={ICON[t.kind][0]} size={16} style="flex:0 0 auto;margin-top:8px;color:{ICON[t.kind][1]}" />
          <!-- long paths (s3://bucket/folder/name.h5ad) break after a slash, not mid-word -->
          <span class="text">{#each nb(t.text).split(/(?<=\/)/) as part, i (i)}{#if i}<wbr />{/if}{part}{/each}</span>
          {#if t.act}
            <button type="button" class="act" data-sc="link" onclick={() => toasts.act(t.id)}>{t.act.label}</button>
          {/if}
          <button
            type="button"
            class="icon-btn"
            data-sc="btn-icon"
            aria-label="Close message: {nb(t.text)}"
            title="Close"
            onclick={() => toasts.close(t.id, true)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .host {
    position: absolute;
    z-index: 6;
    bottom: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    pointer-events: none;
  }
  .host.page {
    position: fixed;
    z-index: 40;
    right: var(--sc-s-4);
    max-width: calc(100% - 32px);
  }
  .top {
    pointer-events: auto;
    width: 360px;
    max-width: 100%;
    margin-bottom: var(--sc-s-2);
    border-radius: var(--sc-r-lg);
    box-shadow: var(--sc-shadow-2);
  }
  .list {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--sc-s-2);
    max-width: 100%;
  }
  .toast {
    pointer-events: auto;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    width: 360px;
    max-width: 100%;
    padding: var(--sc-s-1) var(--sc-s-1) var(--sc-s-1) var(--sc-s-3);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    line-height: 20px;
    animation: toast-in var(--sc-dur-2) ease-out;
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
    padding: 6px 0;
    overflow-wrap: break-word;
  }
  .act {
    flex: 0 0 auto;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
    white-space: nowrap;
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .toast {
      animation: none;
    }
  }
</style>
