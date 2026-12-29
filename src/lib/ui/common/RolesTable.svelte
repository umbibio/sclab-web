<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Layer roles (designer's spec 2026-12-15): a table of the matrices (Matrix in monospace, Detected muted, Role) with at
     most 6 rows before it scrolls, then Analyze with. One Raw counts: the option is disabled in the other rows ("Raw
     counts · counts has it"); a Raw counts row whose values aren't whole numbers gets the amber "Not whole numbers".
     Analyze with a layer: the muted "Steps read <layer> · nothing is copied". Shared by the size check and the step
     Layer roles (state/expression holds the words and the rules).
     Inferred roles (designer's spec, cautious inference): an inferred row's muted "Suggested" tag after its select
     (tooltip: why) until the user changes or confirms it; an unset row's select reads "Choose a role" and, while any
     row is unset, "Matrices without a role are ignored" under the table; a name its content contradicts: the Detected
     cell amber ("Named counts · not whole numbers"); adata.raw with other genes: a muted row, "Not usable".
     The counts layer's caveat (sclab dev76, `counts`: the step Layer roles only): its row's Detected cell amber with the
     reason ("Scaled or other · not whole numbers"), and "Keep" (`onkeep`) to confirm it while the header's "Check
     counts" tag shows (`keep`).
     A link's refused role (`refused`, HANDOFF "?open= with roles…"): the row's amber note, "counts doesn't fit X · not
     whole numbers", while the row stays unset. -->
<script lang="ts">
  import type { CountsWarning, LayerRole, RawOther, RoleMatrix } from '../../backend';
  import { COUNTS_TEXT, countsDetected } from '../../state/countsCheck.svelte';
  import {
    ANALYZE_LABEL,
    analyzeNote,
    analyzeOptions,
    anyUnset,
    CHOOSE_ROLE,
    COL_DETECTED,
    COL_MATRIX,
    COL_ROLE,
    keepAnalyze,
    LATER,
    NOT_WHOLE,
    notWhole,
    RAW_NOT_USABLE,
    RAW_OTHER_TIP,
    rawOtherLabel,
    roleOptions,
    SUGGESTED,
    suggestedTip,
    UNSET_NOTE,
    type RolesForm,
  } from '../../state/expression';

  let {
    matrices,
    hasX,
    form,
    rawOther = null,
    later = true,
    locked = false,
    prefix,
    onchange,
    counts = null,
    keep = false,
    onkeep,
    refused = {},
  }: {
    matrices: RoleMatrix[];
    hasX: boolean;
    form: RolesForm;
    /** adata.raw with other genes: shown muted, not usable */
    rawOther?: RawOther | null;
    /** offer Decide later always (the size check); the step only while nothing qualifies */
    later?: boolean;
    locked?: boolean;
    /** the fields' name prefix ("size-roles", "step-roles") */
    prefix: string;
    onchange: (form: RolesForm) => void;
    /** the counts layer's caveat (sclab dev76): its row's Detected cell amber */
    counts?: CountsWarning | null;
    /** "Keep" shows in that row (the caveat isn't confirmed yet) */
    keep?: boolean;
    onkeep?: () => void;
    /** a link's roles the data contradicts (`?open=…&roles=`): the row's warning note while it stays unset */
    refused?: Record<string, string>;
  } = $props();

  const names = $derived(matrices.map((m) => m.name));
  const options = $derived(analyzeOptions(names, form.roles, hasX, later));
  const unset = $derived(anyUnset(names, form.roles));
  /** rows the user changed or confirmed (opened, then left): no "Suggested" tag */
  let seen = $state<Record<string, boolean>>({});
  let armed: Record<string, boolean> = {};

  function setRole(name: string, role: LayerRole) {
    seen[name] = true;
    const roles = { ...form.roles, [name]: role };
    onchange({ roles, analyze: keepAnalyze(names, roles, hasX, form.analyze) });
  }
  function setAnalyze(v: string) {
    onchange({ roles: form.roles, analyze: v === LATER ? null : v });
  }
  const tagged = (m: RoleMatrix): boolean => !!m.hint && form.roles[m.name] !== undefined && !seen[m.name];
</script>

<div class="wrap" class:scroll={matrices.length + (rawOther ? 1 : 0) > 6}>
  <table>
    <thead>
      <tr><th scope="col">{COL_MATRIX}</th><th scope="col">{COL_DETECTED}</th><th scope="col">{COL_ROLE}</th></tr>
    </thead>
    <tbody>
      {#each matrices as m (m.name)}
        <tr>
          <td class="mono">{m.name}</td>
          {#if m.conflict}<td class="amber-cell">{m.conflict}</td>{:else if counts && counts.layer === m.name}<td class="amber-cell" data-counts-cell
              >{countsDetected(m.label, counts)}</td
            >{:else}<td class="muted">{m.label}</td>{/if}
          <td>
            <div class="cell">
              <select
                name="{prefix}-{m.name}"
                class="field"
                data-sc="field"
                aria-label="{COL_ROLE}: {m.name}"
                disabled={locked}
                value={form.roles[m.name] ?? ''}
                onpointerdown={() => (armed[m.name] = true)}
                onkeydown={() => (armed[m.name] = true)}
                onblur={() => {
                  if (armed[m.name]) seen[m.name] = true;
                }}
                onchange={(e) => setRole(m.name, e.currentTarget.value as LayerRole)}
              >
                {#if form.roles[m.name] === undefined}<option value="" disabled>{CHOOSE_ROLE}</option>{/if}
                {#each roleOptions(form.roles, m.name) as o (o.value)}<option value={o.value} disabled={o.disabled}>{o.label}</option>{/each}
              </select>
              {#if tagged(m)}<span class="tag" title={suggestedTip(m.hint!, form.roles[m.name])}>{SUGGESTED}</span>{/if}
              {#if keep && onkeep && counts?.layer === m.name}<button type="button" class="btn btn-sm keep" data-sc="btn-secondary" disabled={locked} onclick={onkeep}
                  >{COUNTS_TEXT.keep}</button
                >{/if}
            </div>
            {#if notWhole(m.kind, form.roles[m.name])}<span class="amber">{NOT_WHOLE}</span>{/if}
            {#if Object.hasOwn(refused, m.name) && form.roles[m.name] === undefined}<span class="amber" data-role-refused={m.name}>{refused[m.name]}</span>{/if}
          </td>
        </tr>
      {/each}
      {#if rawOther}
        <tr class="off" title={RAW_OTHER_TIP}>
          <td class="mono">{rawOther.name}</td>
          <td>{rawOtherLabel(rawOther.n_vars)}</td>
          <td>{RAW_NOT_USABLE}</td>
        </tr>
      {/if}
    </tbody>
  </table>
</div>
{#if unset}<p class="unset">{UNSET_NOTE}</p>{/if}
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
    scrollbar-gutter: stable;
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
  .cell {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .cell select {
    flex: 1;
    min-width: 0;
  }
  .tag {
    flex: none;
    color: var(--sc-muted);
    font-size: 11px;
    white-space: nowrap;
  }
  .amber-cell {
    color: var(--sc-warn-ink);
  }
  .keep {
    flex: none;
  }
  tr.off td {
    color: var(--sc-muted);
  }
  .unset {
    margin-top: var(--sc-s-1);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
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
