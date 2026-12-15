<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- An error line or step reason that may come from a Zarr in view only: sclab's "Load the data into memory first" (a
     step that reads X, a layer without a gene-major copy in the store, a pseudobulk dot plot). When it fits, "Needs the
     dataset loaded · Load" (Load opens the same confirm as the View only switch); too large, "Too large to load · view
     only". The layer roles' reasons link to their steps: "Set layer roles first" (all of it, to Layer roles); "Needs raw
     counts · see Layer roles", "Needs log-normalized data · see Layer roles" (links Layer roles · Transform layer). Any
     other message shows as is. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { isLoadFirst, steps } from '../../state/steps.svelte';
  import { reasonLinks, ROLES_LINK, ROLES_STEP, SET_ROLES_FIRST, TRANSFORM_LINK, TRANSFORM_STEP } from '../../state/expression';

  let { message }: { message: string } = $props();

  const lazyErr = $derived(isLoadFirst(message) && !!dataset.lazy);
  const keyOf = (name: string) => steps.items.find((i) => i.step.name === name)?.key;
  /** the layer roles' reasons: their links, when the steps are there */
  const links = $derived(reasonLinks(message));
  const rolesKey = $derived(links ? keyOf(ROLES_STEP) : undefined);
  const transformKey = $derived(links?.kind === 'both' ? keyOf(TRANSFORM_STEP) : undefined);
</script>

{#if links && rolesKey && links.kind === 'roles'}<button type="button" class="load" onclick={() => steps.pick(rolesKey)}>{SET_ROLES_FIRST}</button
  >{:else if links && rolesKey}{links.head}<button type="button" class="load" onclick={() => steps.pick(rolesKey)}>{ROLES_LINK}</button
  >{#if transformKey} · <button type="button" class="load" onclick={() => steps.pick(transformKey)}>{TRANSFORM_LINK}</button
    >{/if}{:else if !lazyErr}{message}{:else if dataset.lazy?.tooLarge}Too large to load · view only{:else}Needs the dataset loaded · <button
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
