<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- A step that comes from a plugin: a small muted puzzle piece after its label (step row chip, All steps), with the
     tooltip "Plugin · sclab-celltypist 0.1.0". Nothing for sclab's own steps. -->
<script lang="ts">
  import { runtime } from '../../state/runtime.svelte';
  import { pluginOf, pluginText } from '../../state/plugins';
  import Icon from '../Icon.svelte';

  /** the step's name (schema `name`, "celltypist") */
  let { name }: { name: string } = $props();

  const plugin = $derived(pluginOf(runtime.env?.plugins, name));
</script>

{#if plugin}<span class="plug" role="img" title={pluginText(plugin)} aria-label={pluginText(plugin)}><Icon name="puzzle" size={12} /></span>{/if}

<style>
  .plug {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--sc-faint);
  }
</style>
