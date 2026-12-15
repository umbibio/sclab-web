<!-- View only switch (TopBar.dc.html): eye icon, label, 26 × 16 track. Disabled with the reason as its tooltip. A Zarr in
     view only (opened lazily, not loaded): turning it off asks to load the dataset into memory first (LoadDialog). Layer
     roles not set: shown on, turning it off picks the step Layer roles (the steps but that one are blocked, not locked). -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { ROLES_STEP } from '../../state/expression';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';

  let { reason = '' }: { reason?: string } = $props();

  const pendingRoles = $derived(dataset.rolesPending && !ui.viewOnly);
  const on = $derived(ui.viewOnly || pendingRoles);
  const dis = $derived(!!reason);

  function toggle() {
    if (dis) return;
    if (pendingRoles) {
      const key = steps.items.find((i) => i.step.name === ROLES_STEP)?.key;
      if (key) steps.pick(key);
    } else if (on && dataset.lazy) steps.askLoad();
    else ui.setViewOnly(!on);
  }
</script>

<button
  type="button"
  data-sc="top-btn"
  role="switch"
  aria-checked={on}
  aria-disabled={dis}
  aria-label="View only"
  title={reason || (ui.narrow ? 'View only' : undefined)}
  class:on
  class:dis
  onclick={toggle}
>
  <Icon name="eye" size={16} class="eye" />
  {#if !ui.narrow}<span>View only</span>{/if}
  <span class="track" aria-hidden="true"><span class="knob"></span></span>
</button>

<style>
  button {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 6px;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-top-line);
    background: transparent;
    border-radius: var(--sc-r-md);
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    color: var(--sc-top-ink-2);
  }
  /* bar roles (TopBar.dc.html): the slate view tones, the field and disabled tones, all light on a dark bar */
  button.on {
    color: var(--sc-top-view-ink, var(--sc-view-ink));
  }
  button.on :global(.eye) {
    color: var(--sc-top-view, var(--sc-view));
  }
  button.dis {
    color: var(--sc-top-faint, var(--sc-faint));
    cursor: not-allowed;
  }
  .track {
    position: relative;
    display: block;
    flex: 0 0 auto;
    width: 26px;
    height: 16px;
    border-radius: 3px;
    border: 1px solid var(--sc-top-field, var(--sc-field));
    background: var(--sc-top-bg);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: var(--sc-top-field, var(--sc-field));
  }
  .on .track {
    border-color: var(--sc-top-on, var(--sc-ink));
    background: var(--sc-top-on, var(--sc-ink));
  }
  .on .knob {
    left: 12px;
    background: var(--sc-top-bg);
  }
  .dis .track {
    border-color: var(--sc-top-dis-line, var(--sc-line));
  }
  .dis .knob {
    background: var(--sc-top-dis-line, var(--sc-line));
  }
  .dis.on .track {
    border-color: var(--sc-top-dis, var(--sc-gray-8));
    background: var(--sc-top-dis, var(--sc-gray-8));
  }
  .dis.on .knob {
    background: var(--sc-top-bg);
  }
</style>
