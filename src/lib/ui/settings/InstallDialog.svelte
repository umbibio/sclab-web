<!-- The kernel install confirm (state/packages `ask`): an install changes the user's environment, so it asks first.
     "Install scrublet?"; the exact command (packages.plan), copyable; where it goes ("Into .venv (uv)", "Into
     /opt/conda/envs/sc (conda, with pip)"; pixi: "Adds scrublet to pixi.toml in ~/projects/atlas"); Install, Cancel.
     Refusals keep the command to copy and have no Install: a system Python; a read-only environment ("Install for my
     user" when pip's user site works: then "Into ~/.local (pip --user)" and Install); read-only with no way out; no
     manager. Escape, the close button or Cancel install nothing. -->
<script lang="ts">
  import type { InstallRefusal } from '../../backend';
  import { manifestLine, packages, refusalText, targetLine } from '../../state/packages.svelte';
  import Icon from '../Icon.svelte';

  const ask = $derived(packages.ask);
  const plan = $derived(ask?.plan ?? null);
  /** the command and target shown: the install for this user once chosen, else the plan's */
  const shown = $derived(plan ? (ask?.user && plan.user ? plan.user : plan) : null);
  const refusal = $derived<InstallRefusal | null>(plan && !ask?.user ? plan.refusal : null);
  const canInstall = $derived(!!plan && (ask?.user ? !!plan.user : plan.ok));

  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(timer));
  function copy(text: string) {
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      /* clipboard refused */
    }
    copied = true;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = false), 1500);
  }

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && ask) {
      e.preventDefault();
      e.stopPropagation();
      packages.answer(null);
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if ask}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-inst-dlg-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-inst-dlg-title">Install {ask.feature}?</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => packages.answer(null)}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {#if ask.error}
        <p class="body err" role="alert">Can't install {ask.feature} · {ask.error}</p>
      {:else if !plan || !shown}
        <p class="note"><Icon name="loader-circle" size={14} spin style="color:var(--sc-run);vertical-align:-2px" /> Checking the environment…</p>
      {:else}
        {#if refusal}
          <p class="body" class:warn={refusal !== 'readonly-user'}>{refusalText(refusal, plan.reason)}</p>
        {/if}
        <div class="cmdrow">
          <code class="cmd">{shown.command}</code>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Copy {shown.command}" onclick={() => copy(shown.command)}
            >{copied ? 'Copied' : 'Copy'}</button
          >
        </div>
        {#if !refusal || refusal === 'readonly-user'}
          {#if !refusal}<p class="note">{targetLine(shown.target)}</p>{/if}
          {#if !ask.user && manifestLine(plan)}<p class="note">{manifestLine(plan)}</p>{/if}
        {/if}
      {/if}
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => packages.answer(null)}>Cancel</button>
        {#if refusal === 'readonly-user'}
          <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => packages.forUser()}>Install for my user</button>
        {:else if !refusal && !ask.error}
          <button type="button" class="btn" data-sc="btn-primary" disabled={!canInstall} bind:this={primary} onclick={() => packages.answer({ user: !!ask?.user })}
            >Install</button
          >
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 520px;
    max-width: calc(100% - 32px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    overflow-wrap: anywhere;
  }
  .body.warn {
    color: var(--sc-warn-ink);
  }
  .body.err {
    color: var(--sc-danger-ink);
  }
  .note {
    margin: 0;
    padding: var(--sc-s-1) var(--sc-s-4) 0;
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
  .note:first-of-type {
    padding-top: var(--sc-s-2);
  }
  .cmdrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    margin: var(--sc-s-3) var(--sc-s-4) 0;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
  }
  .cmd {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    overflow-wrap: anywhere;
    user-select: all;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
