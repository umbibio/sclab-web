// What a finished step does to the main plot (decided with Mockups: after PCA or UMAP the main plot shows the new
// embedding; Cluster and Doublet Detection color it by their output). Pure: the keys come from what sclab's steps
// declare in `outputs()` (sclab/examples/processor_steps), checked against the real backend by
// scripts/check-plot-effects.mjs.
//
//   PCA        obsm["X_pca"]                       (re-run: overwritten in place)
//   UMAP       obsm["X_{n_components}Dumap"]       ("X_2Dumap", "X_3Dumap"; never "X_umap"), an alt preset's run
//                                                  "X_2Dumap_tight" (params.presets, sclab dev123)
//   Integration obsm["{use_rep}_{flavor}"]
//   Cluster    obs["leiden"]
//   Doublets   obs["{flavor}_label"] (also _score, _cluster)
//   Combine    obs["doublet_label"], "doublet_n_calls" (Doublet Detection's Combine calls area)

type Params = Record<string, unknown> | null | undefined;

/** The obsm keys step `step` writes with `params` (the params of its history entry), most likely first. Empty for a
 *  step that writes no embedding. */
export function embeddingKeys(step: string, params: Params): string[] {
  const p = params ?? {};
  if (step === 'pca') return ['X_pca'];
  if (step === 'umap') {
    const n = Number(p.n_components);
    const own = Number.isInteger(n) && n >= 2 ? n : 2; // the params of an entry may not carry the default
    // the presets a run wrote: the main one (Default) when chosen, else the last one's copy
    const runs = (Array.isArray(p.presets) ? p.presets : []) as { name?: string; key?: string }[];
    const written = (runs.find((r) => r.name === 'default') ?? runs.at(-1))?.key;
    return [...(written ? [written] : []), `X_${own}Dumap`, ...[2, 3].filter((d) => d !== own).map((d) => `X_${d}Dumap`), 'X_umap'];
  }
  if (step === 'integration' && typeof p.flavor === 'string' && p.flavor) return [`${typeof p.use_rep === 'string' && p.use_rep ? p.use_rep : 'X_pca'}_${p.flavor}`];
  return [];
}

/**
 * The embedding the main plot switches to after a step: the one the step declares (new, or re-run in place: the key is
 * in `now` either way), else, for any other step, the embedding it added (a UMAP first). `before` / `now`: the plottable
 * embedding keys before and after the run. Null when the step wrote none.
 */
export function stepEmbedding(step: string, params: Params, before: string[], now: string[]): string | null {
  // AnnData's convention (X_pca, X_umap, X_pca_harmony): not a pseudotime's fitted path
  const added = now.filter((k) => k.startsWith('X_') && !before.includes(k));
  const find = (from: string[]) => {
    for (const k of embeddingKeys(step, params)) {
      const hit = from.find((x) => x.toLowerCase() === k.toLowerCase());
      if (hit) return hit;
    }
    return null;
  };
  // the step's own key first: a UMAP job of 2D and 3D shows 2D even when only the 3D one is new
  return find(now.filter((k) => k.toLowerCase() === embeddingKeys(step, params)[0]?.toLowerCase())) ?? find(added) ?? find(now) ?? added.find((k) => /umap/i.test(k)) ?? added[0] ?? null;
}

/** The obs column the main plot is colored by after a step (Cluster: leiden; Doublet Detection: the flavor's call; Combine
 *  calls: doublet_label), when the data has it. */
export function stepColor(step: string, params: Params, obs: string[]): string | null {
  const flavor = params?.flavor;
  const key = step === 'cluster' ? 'leiden' : step === 'combine_doublets' ? 'doublet_label' : step === 'doublet_detection' && typeof flavor === 'string' && flavor ? `${flavor}_label` : '';
  return key && obs.includes(key) ? key : null;
}
