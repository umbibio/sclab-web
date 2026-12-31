<!-- The "Match on" param (`gene_key`) of the steps that look genes up: the generic select, its first option "Auto" (the
     column the step would use and its count, from the panel's match_on), then the var_names and var's text columns with
     their counts. Auto holds nothing (the param is unset, so sclab's default follows the genes). src/lib/matchOn.ts;
     docs/contracts/enrichment.md, "Match on". -->
<script lang="ts">
  import type { MatchOn, ParamSchema, ParamState } from '../../backend';
  import { isAuto, matchField, MATCH_PARAM, MATCH_TEXT } from '../../matchOn';
  import ParamField from './ParamField.svelte';

  let {
    step,
    p = undefined,
    ps,
    value,
    match = undefined,
    held = !!match?.set,
    locked,
    onpick,
  }: {
    step: string;
    /** the schema's param; a view without one (PCA enrichment) has the app's words */
    p?: ParamSchema;
    ps: ParamState;
    value: unknown;
    match?: MatchOn;
    held?: boolean;
    locked: boolean;
    /** a column (null: the var_names), or `undefined` for Auto */
    onpick: (v: string | null | undefined) => void;
  } = $props();

  const schema = $derived(p ?? ({ name: MATCH_PARAM, label: MATCH_TEXT.label, type: 'Choice', help: MATCH_TEXT.help } as unknown as ParamSchema));
  const field = $derived(matchField(ps, value, match, held));
</script>

<ParamField {step} p={schema} ps={field.ps} value={field.value} {locked} onchange={(v) => onpick(isAuto(v) ? undefined : (v as string | null))} />
