<!-- Root: Python boots on load; the picker shows first, with the boot strip beside it. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { runtime } from './lib/state/runtime.svelte';
  import { ui } from './lib/state/ui.svelte';
  import BootScreen from './lib/ui/boot/BootScreen.svelte';
  import Picker from './lib/ui/picker/Picker.svelte';
  import Workspace from './lib/ui/workspace/Workspace.svelte';

  onMount(() => {
    runtime.boot().catch(() => {
      /* shown in the boot strip and on Startup details */
    });
  });
</script>

{#if ui.screen === 'workspace'}
  <Workspace />
{:else if ui.screen === 'boot'}
  <BootScreen />
{:else}
  <Picker />
{/if}
