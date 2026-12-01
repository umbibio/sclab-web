<script lang="ts">
  import { ICONS, type IconName } from './icons';

  let {
    name,
    size,
    spin = false,
    class: cls = '',
    style = '',
  }: { name: IconName; size?: number; spin?: boolean; class?: string; style?: string } = $props();

  const dims = $derived(size ? `width:${size}px;height:${size}px;` : '');
</script>

<svg
  class="sc-i {cls}"
  class:sc-spin={spin}
  viewBox="0 0 24 24"
  aria-hidden="true"
  style="{dims}{style}"
>
  {@html ICONS[name]}
</svg>
