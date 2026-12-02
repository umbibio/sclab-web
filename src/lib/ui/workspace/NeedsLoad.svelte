<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- An error line that may come from a Zarr in view only ("… not loaded · view only" from the backend): when it fits,
     "Needs the dataset loaded · Load" (Load opens the same confirm as the View only switch); too large, "Too large to
     load · view only". Any other message shows as is. Stopgap until sclab reads layers and dot plots without loading. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { steps } from '../../state/steps.svelte';

  let { message }: { message: string } = $props();

  const lazyErr = $derived(/not loaded · view only/.test(message) && !!dataset.lazy);
</script>

{#if !lazyErr}{message}{:else if dataset.lazy?.tooLarge}Too large to load · view only{:else}Needs the dataset loaded · <button
    type="button"
    class="load"
    onclick={() => steps.askLoad({})}>Load</button
  >{/if}

<style>
  /* a plain link, clickable inside captions that ignore the pointer */
  .load {
    pointer-events: auto;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--sc-link);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
