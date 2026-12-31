<!-- A step panel's "Match on" (MatchOnField): the panel state's param, set and unset through the steps store. Renders
     nothing for an sclab whose step has no gene_key. -->
<script lang="ts">
  import type { PanelState, ParamSchema } from '../../backend';
  import { MATCH_PARAM } from '../../matchOn';
  import { steps } from '../../state/steps.svelte';
  import MatchOnField from './MatchOnField.svelte';

  let { key, panel, values, locked }: { key: string; panel: PanelState; values: Record<string, unknown>; locked: boolean } = $props();

  const p = $derived(steps.schema(key)?.params.find((q: ParamSchema) => q.name === MATCH_PARAM));
  const ps = $derived(panel.params[MATCH_PARAM]);

  function pick(v: string | null | undefined) {
    // shown at once; the panel's answer says the same
    const m = steps.panels[key]?.match_on;
    if (m) m.set = v !== undefined;
    if (v === undefined) steps.unsetValue(key, MATCH_PARAM);
    else steps.setValue(key, MATCH_PARAM, v);
  }
</script>

{#if p && ps}
  <MatchOnField step={key} {p} {ps} value={values[MATCH_PARAM]} match={panel.match_on} {locked} onpick={pick} />
{/if}
