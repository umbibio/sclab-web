<!-- Shows the first-visit hints (state/tips.svelte.ts): restarts the idle clock on every pointer, key and wheel event;
     once idle for IDLE_MS (and every 500 ms after), asks tips.idle for the next tip whose target is in the page and visible, and places its card under
     the target (above it when there is no room). The card follows the target on scroll and resize; it is withdrawn
     (not dismissed) when the target goes, the page changes, a job starts or tips turn off. Esc = "Got it" (unless something else took the
     key first). Mounted once, at the root. -->
<script lang="ts">
  import { createIdleWatcher } from '../../state/hintWatch';
  import { IDLE_MS, tips, tipText } from '../../state/tips.svelte';
  import Hint from './Hint.svelte';

  const GAP = 8;
  const MARGIN = 8;
  const CARD_W = 280;
  const CARD_H = 88;

  let place = $state<{ top: number; left: number; side: 'below' | 'above'; arrow: number } | null>(null);

  /** a visible element for a tip's target selector */
  function find(target: string): HTMLElement | null {
    let el: HTMLElement | null = null;
    try {
      el = document.querySelector<HTMLElement>(target);
    } catch {
      return null; // a bad selector: never shown
    }
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? el : null;
  }

  function locate() {
    const t = tips.current;
    const el = t ? find(t.target) : null;
    if (!t || !el) {
      if (t) tips.withdraw();
      place = null;
      return;
    }
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const below = r.bottom + GAP + CARD_H <= vh - MARGIN || r.top - GAP - CARD_H < MARGIN;
    const left = Math.max(MARGIN, Math.min(r.left, vw - CARD_W - MARGIN));
    const cx = r.left + Math.min(r.width / 2, 24);
    place = {
      top: below ? r.bottom + GAP : r.top - GAP - CARD_H,
      left,
      side: below ? 'below' : 'above',
      arrow: Math.max(12, Math.min(cx - left, CARD_W - 12)),
    };
  }

  // asks every POLL_MS once idle for IDLE_MS (not only once after the last input): a target that appears later, or a
  // boot or job that ends, is noticed without further input
  const watcher = createIdleWatcher({
    idleMs: IDLE_MS,
    tick: () => {
      if (!tips.current && tips.idle((s) => !!find(s))) locate();
    },
  });

  function activity() {
    if (tips.current) locate();
    watcher.activity();
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && tips.current && !e.defaultPrevented) tips.gotIt();
    activity();
  }

  // withdrawn when tips turn off, a job starts or the page changes
  $effect(() => {
    if ((!tips.enabled || tips.busy) && tips.current) tips.withdraw();
  });
  $effect(() => {
    if (tips.offPage) tips.withdraw();
  });
  $effect(() => {
    if (!tips.current) place = null;
  });
  $effect(() => {
    watcher.start();
    return () => watcher.stop();
  });
</script>

<svelte:window
  onpointerdown={activity}
  onpointermove={activity}
  onkeydown={key}
  onwheel={activity}
  onresize={() => tips.current && locate()}
  onscrollcapture={() => tips.current && locate()}
/>

{#if tips.current && place}
  <Hint id={tips.current.id} text={tipText(tips.current.text)} {...place} ongot={() => tips.gotIt()} onhideall={() => tips.hideAll()} />
{/if}
