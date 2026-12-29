<!-- `?session=<id>` (docs/contracts/sessions.md; spec §5 Progress, Failure states): the boot screen with the session's
     name as its title and, once Python is ready, "Loading pbmc-12k · 40 of 120 MB" as its sub-line; its way back to the
     start page stays. A Resume that failed: its text (danger, role="alert") and actions under the phases, focus on the
     first action. -->
<script lang="ts">
  import { datasets } from '../../state/datasets.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { SESSION_TEXT as T } from '../../sessions';
  import BootScreen from '../boot/BootScreen.svelte';

  const b = $derived(sessions.boot);
  const fail = $derived(b && sessions.failure?.id === b.id ? sessions.failure : null);
  /** the front dataset loading on its row */
  const loading = $derived.by(() => {
    const l = datasets.rowLoad;
    const r = l ? datasets.rec(l.id) : undefined;
    return l && r ? T.bootLoading(r.name, l.done, l.total) : '';
  });
  // a failure: no "sclab is ready" line beside it (its own text below says what happened)
  const sub = $derived(fail ? '' : runtime.status === 'ready' ? loading || (b ? T.bootLoading(b.name, null, null) : undefined) : undefined);

  let first = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    if (fail) first?.focus();
  });
</script>

{#if b}
  <BootScreen title={b.name || undefined} {sub} back dataFailed={!!fail}>
    {#if fail}
      <div class="fail" data-session-boot-fail>
        <p class="text" role="alert">{fail.text}</p>
        <div class="acts">
          {#each fail.actions as a, i (a.label)}
            {#if i === 0}
              <button type="button" class="btn btn-sm" data-sc={a.kind === 'primary' ? 'btn-primary' : 'btn-secondary'} bind:this={first} onclick={a.run}>{a.label}</button>
            {:else}
              <button type="button" class="btn btn-sm" data-sc={a.kind === 'primary' ? 'btn-primary' : 'btn-secondary'} onclick={a.run}>{a.label}</button>
            {/if}
          {/each}
        </div>
      </div>
    {/if}
  </BootScreen>
{/if}

<style>
  .fail {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-3);
  }
  .text {
    margin: 0;
    color: var(--sc-danger);
    font-size: var(--sc-fs-md);
  }
  .acts {
    display: flex;
    gap: var(--sc-s-2);
  }
</style>
