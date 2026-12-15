<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Layer roles (designer's spec 2026-12-15): a table of the matrices (Matrix in monospace, Detected muted, Role) with at
     most 6 rows before it scrolls, then Analyze with. One Raw counts: the option is disabled in the other rows ("Raw
     counts · counts has it"); a Raw counts row whose values aren't whole numbers gets the amber "Not whole numbers".
     Analyze with a layer: the muted "Steps read <layer> · nothing is copied". Shared by the size check and the step
     Layer roles (state/expression holds the words and the rules). -->
<script lang="ts">
  import type { LayerRole, MatrixKind } from '../../backend';
  import {
    ANALYZE_LABEL,
    analyzeNote,
    analyzeOptions,
    COL_DETECTED,
    COL_MATRIX,
    COL_ROLE,
    keepAnalyze,
    LATER,
    NOT_WHOLE,
    notWhole,
    roleOptions,
    type RolesForm,
  } from '../../state/expression';

  let {
    matrices,
    hasX,
    form,
    later = true,
    locked = false,
    prefix,
    onchange,
  }: {
    matrices: { name: string; kind: MatrixKind; label: string }[];
    hasX: boolean;
    form: RolesForm;
    /** offer Decide later always (the size check); the step only while nothing qualifies */
    later?: boolean;
    locked?: boolean;
    /** the fields' name prefix ("size-roles", "step-roles") */
    prefix: string;
    onchange: (form: RolesForm) => void;
  } = $props();

  const names = $derived(matrices.map((m) => m.name));
  const options = $derived(analyzeOptions(names, form.roles, hasX, later));

  function setRole(name: string, role: LayerRole) {
    const roles = { ...form.roles, [name]: role };
    onchange({ roles, analyze: keepAnalyze(names, roles, hasX, form.analyze) });
  }
  function setAnalyze(v: string) {
    onchange({ roles: form.roles, analyze: v === LATER ? null : v });
  }
</script>

<div class="wrap" class:scroll={matrices.length > 6}>
  <table>
    <thead>
      <tr><th scope="col">{COL_MATRIX}</th><th scope="col">{COL_DETECTED}</th><th scope="col">{COL_ROLE}</th></tr>
    </thead>
    <tbody>
      {#each matrices as m (m.name)}
        <tr>
          <td class="mono">{m.name}</td>
          <td class="muted">{m.label}</td>
          <td>
            <select
              name="{prefix}-{m.name}"
              class="field"
              data-sc="field"
              aria-label="{COL_ROLE}: {m.name}"
              disabled={locked}
              value={form.roles[m.name] ?? 'ignore'}
              onchange={(e) => setRole(m.name, e.currentTarget.value as LayerRole)}
            >
              {#each roleOptions(form.roles, m.name) as o (o.value)}<option value={o.value} disabled={o.disabled}>{o.label}</option>{/each}
            </select>
            {#if notWhole(m.kind, form.roles[m.name])}<span class="amber">{NOT_WHOLE}</span>{/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
<label class="analyze">
  <span class="lbl">{ANALYZE_LABEL}</span>
  <select
    name="{prefix}-analyze"
    class="field"
    data-sc="field"
    disabled={locked}
    value={form.analyze ?? LATER}
    onchange={(e) => setAnalyze(e.currentTarget.value)}
  >
    {#each options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
  </select>
</label>
{#if form.analyze && form.analyze !== 'X'}<p class="note">{analyzeNote(form.analyze)}</p>{/if}

<style>
  .wrap {
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  /* 6 rows (and the header) before it scrolls */
  .wrap.scroll {
    max-height: calc(7 * 36px);
    overflow-y: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--sc-fs-sm);
  }
  th {
    position: sticky;
    top: 0;
    background: var(--sc-surface);
    text-align: left;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
    padding: var(--sc-s-1) var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  td {
    padding: var(--sc-s-1) var(--sc-s-2);
    vertical-align: middle;
    height: 36px;
  }
  tr + tr td {
    border-top: 1px solid var(--sc-line-soft);
  }
  .mono {
    font-family: var(--sc-font-mono);
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--sc-muted);
  }
  td select {
    width: 100%;
  }
  .amber {
    display: block;
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
  }
  .analyze {
    display: grid;
    grid-template-columns: 90px minmax(0, 1fr);
    align-items: center;
    gap: var(--sc-s-2);
  }
  .analyze .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .note {
    margin-left: calc(90px + var(--sc-s-2));
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
</style>
