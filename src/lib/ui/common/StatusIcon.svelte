<!-- Status by icon shape (design tokens v2 §3): ok check, running loader-circle, failed x, ready play,
     cancelled square, unavailable circle-dashed, todo circle, skipped minus. -->
<script lang="ts" module>
  export type Status = 'ok' | 'running' | 'failed' | 'ready' | 'cancelled' | 'unavailable' | 'todo' | 'skipped';
</script>

<script lang="ts">
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';

  /** chip: the step row's chips draw their icons in the theme's chip-ico roles (light on a dark band); the current chip keeps
   *  the status colours. */
  let { st, size = 16, chip }: { st: Status; size?: number; chip?: 'current' | 'other' } = $props();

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
  // chip roles (LayoutB.dc.html CHIP_ICO); statuses without a role of their own use chip-ico
  const CHIP: Record<Status, string> = {
    ok: 'var(--sc-chip-ico-ok, var(--sc-ok))',
    running: 'var(--sc-chip-ico-run, var(--sc-run))',
    failed: 'var(--sc-chip-ico-danger, var(--sc-danger))',
    ready: 'var(--sc-chip-ico, var(--sc-muted))',
    cancelled: 'var(--sc-chip-ico, var(--sc-muted))',
    unavailable: 'var(--sc-chip-ico-faint, var(--sc-faint))',
    todo: 'var(--sc-chip-ico, var(--sc-muted))',
    skipped: 'var(--sc-chip-ico, var(--sc-muted))',
  };
  const m = $derived(MAP[st]);
  const color = $derived(chip === 'other' ? CHIP[st] : m[1]);
</script>

<Icon name={m[0]} {size} spin={st === 'running'} style="color:{color}" />
