<!-- Status by icon shape (design tokens v2 §3): ok check, running loader-circle, failed x, ready play,
     cancelled square, unavailable circle-dashed, todo circle, skipped minus. -->
<script lang="ts" module>
  export type Status = 'ok' | 'running' | 'failed' | 'ready' | 'cancelled' | 'unavailable' | 'todo' | 'skipped';
</script>

<script lang="ts">
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';

  let { st, size = 16 }: { st: Status; size?: number } = $props();

  const MAP: Record<Status, [IconName, string]> = {
    ok: ['check', 'var(--sc-ok)'],
    running: ['loader-circle', 'var(--sc-run)'],
    failed: ['x', 'var(--sc-danger)'],
    ready: ['play', 'var(--sc-muted)'],
    cancelled: ['square', 'var(--sc-muted)'],
    unavailable: ['circle-dashed', 'var(--sc-faint)'],
    todo: ['circle', 'var(--sc-muted)'],
    skipped: ['minus', 'var(--sc-muted)'],
  };
  const m = $derived(MAP[st]);
</script>

<Icon name={m[0]} {size} spin={st === 'running'} style="color:{m[1]}" />
