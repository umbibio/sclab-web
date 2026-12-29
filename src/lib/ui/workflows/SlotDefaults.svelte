<!-- A slot's default values (StepPanel.dc.html mode "defaults", in the Workflows page): the step's schema controls, no
     run, status or footer; every param shows. A value that follows the dataset (a column, layer or batch key) is typed
     as text, empty = "Follow dataset" (the key is left out of the workflow), with this dataset's values as suggestions.
     A param set in the workflow has a reset to the step default; a value equal to the step default removes the key.
     A param with no control (a File or Data one) has a row only when the workflow sets it: its value as text, with the
     reset. validate() errors show under their field. -->
<script lang="ts">
  import type { ParamSchema, ParamState, StepSchema } from '../../backend';
  import { editor } from '../../state/editor.svelte';
  import { KEEP_DROP_STEP } from '../../state/keepDrop';
  import ParamField from '../workspace/ParamField.svelte';
  import FilterDefaults from './FilterDefaults.svelte';
  import { valueText } from './valueText';

  let {
    step,
    inst,
    values,
    errors,
    readOnly,
    onparam,
  }: {
    step: StepSchema;
    /** the slot's id (field ids) */
    inst: string;
    values: Record<string, unknown>;
    errors: Record<string, string>;
    readOnly: boolean;
    onparam: (name: string, value: unknown) => void;
  } = $props();

  $effect(() => {
    void editor.form(step.name);
  });

  const extras = $derived(new Map((editor.forms[step.name] ?? []).map((f) => [f.name, f])));
  const isSource = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x) && 'source' in (x as object);
  const literal = (x: unknown) => !(x && typeof x === 'object' && !Array.isArray(x));
  const has = (k: string) => Object.prototype.hasOwnProperty.call(values, k);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const fmt = (v: unknown) => (Array.isArray(v) ? v.join('–') : v === '' || v == null ? 'none' : String(v));
  /** the param types ParamField draws a control for */
  const CONTROLS = new Set(['Int', 'Float', 'Bool', 'Text', 'Choice', 'IntRange']);

  interface View {
    p: ParamSchema;
    shown: ParamSchema;
    ps: ParamState;
    value: unknown;
    def: unknown;
    follows: boolean;
    free: boolean;
    suggest: string[];
    /** a param with no control: its value as text (null: it has one) */
    text: string | null;
    /** validate()'s error for this param ('' when none) */
    error: string;
    /** set in the workflow: a reset to the step default (or Follow dataset) */
    reset: { tip: string; run: () => void } | null;
  }

  function view(p: ParamSchema): View {
    const x = extras.get(p.name);
    const follows = x ? x.follows : isSource(p.options) || isSource(p.default);
    const free = x ? x.free : isSource(p.options);
    const shown: ParamSchema = free
      ? { ...p, type: 'Text', placeholder: follows ? 'Follow dataset' : '' }
      : follows
        ? { ...p, placeholder: 'Follow dataset' }
        : p;
    const raw = p.options;
    const options =
      x?.options ??
      (Array.isArray(raw) ? raw : raw && typeof raw === 'object' && !isSource(raw) ? Object.entries(raw as Record<string, unknown>) : []);
    const def = x ? x.default : literal(p.default) ? p.default : null;
    let value = has(p.name) ? values[p.name] : follows ? null : def;
    if (free) value = Array.isArray(value) ? value.join(', ') : (value ?? '');
    const ps: ParamState = {
      value,
      visible: true,
      enabled: true,
      options: options as ParamState['options'],
      ...(typeof p.min === 'number' ? { min: p.min } : {}),
      ...(typeof p.max === 'number' ? { max: p.max } : {}),
    };
    const set = has(p.name);
    return {
      p,
      shown,
      ps,
      value,
      def,
      follows,
      free,
      suggest: free ? [...new Set(x?.suggest ?? [])] : [],
      text: CONTROLS.has(shown.type) || !set ? null : valueText(step.name, p, value, values),
      error: errors[p.name] ?? '',
      reset: set && !readOnly ? { tip: follows ? 'Follow dataset' : `Step default: ${fmt(def)}`, run: () => onparam(p.name, undefined) } : null,
    };
  }

  function change(v: View, raw: unknown) {
    const { p } = v;
    let out: unknown = raw;
    if (v.free) {
      const t = String(raw ?? '').trim();
      out = !t ? undefined : p.type === 'Choice' && p.multiple ? t.split(',').map((s) => s.trim()).filter(Boolean) : t;
    } else if (raw == null) {
      out = undefined; // an empty number: the step default (or Follow dataset)
    } else if (!v.follows && v.def != null && same(raw, v.def)) {
      out = undefined;
    }
    onparam(p.name, out);
  }

  // Keep / Drop's defaults are filters and a choice, not schema controls
  const keepDrop = $derived(step.name === KEEP_DROP_STEP);
  // a param with no control has a row only when set, however its value reads
  const views = $derived(keepDrop ? [] : step.params.map(view).filter((v) => CONTROLS.has(v.shown.type) || has(v.p.name)));
</script>

<div class="form">
  {#if keepDrop}
    <FilterDefaults {inst} {values} error={errors.filters ?? ''} {readOnly} {onparam} />
  {/if}
  {#each views as v (v.p.name)}
    <ParamField
      step="wf-{inst}"
      p={v.shown}
      ps={v.ps}
      value={v.value}
      locked={readOnly}
      error={v.error}
      suggest={v.suggest}
      reset={v.reset}
      text={v.text}
      onchange={(x) => change(v, x)}
    />
  {/each}
  {#if !views.length && !keepDrop}<p class="none">No parameters</p>{/if}
</div>

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .none {
    margin: 0;
    color: var(--sc-muted);
  }
</style>
