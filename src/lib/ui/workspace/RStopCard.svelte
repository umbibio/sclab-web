<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- A replay stopped at an entry that uses R while R methods are off, on a kernel with R (docs/contracts/sclab-dev76-ui.md
     §1): "Replay stopped at <label> · uses R", with "Turn on R methods" next to Cancel. The button turns the setting on
     (kept for this server) and goes on with the replay (rMethods.enableAndContinue); Cancel leaves the data where the
     replay stopped. Floats above the toasts (Toasts.svelte). Without R the stop is a toast with no button. -->
<script lang="ts">
  import { nb } from '../../nb';
  import { rMethods, R_TEXT } from '../../state/rMethods.svelte';
  import Icon from '../Icon.svelte';

  const stop = $derived(rMethods.stop);
  let working = $state(false);

  async function turnOn() {
    working = true;
    try {
      await rMethods.enableAndContinue();
    } finally {
      working = false;
    }
  }
</script>

{#if stop?.canEnable}
  <section class="card rstop" role="alert" data-r-stop>
    <div class="row">
      <Icon name="triangle-alert" size={16} style="flex:0 0 auto;margin-top:2px;color:var(--sc-warn)" />
      <span class="text">{nb(stop.text)}</span>
    </div>
    <div class="act">
      <button type="button" class="btn" data-sc="btn-primary" disabled={working || rMethods.busy} onclick={() => void turnOn()}>
        {#if working}<Icon name="loader-circle" size={16} spin />{/if}{R_TEXT.turnOn}
      </button>
      <button type="button" class="btn" data-sc="btn-secondary" disabled={working} onclick={() => rMethods.dismiss()}>{R_TEXT.cancel}</button>
    </div>
  </section>
{/if}

<style>
  .rstop {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    border-color: var(--sc-warn-line);
    background: var(--sc-surface);
    line-height: var(--sc-lh-body);
  }
  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--sc-ink);
  }
  .act {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
    padding-left: 24px;
  }
  .act .btn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
</style>
