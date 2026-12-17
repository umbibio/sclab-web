// Glossary hover (docs/contracts/feedback-2026-12-17-ui.md 1c): the terms the app explains on hover, and the search
// that finds them in a label. The tooltip reads "HVG · highly variable genes", with an optional muted second line (the
// meaning). The texts here are DRAFTS until Mockups writes them (docs/contracts/glossary-draft.md has the full list).

export interface GlossaryEntry {
  /** the term as shown in the tooltip's first part ("HVG") */
  term: string;
  /** what it stands for ("highly variable genes") */
  expansion: string;
  /** one muted line: what it means here (optional) */
  meaning?: string;
  /** how it appears in labels; whole words only. Default: the term, case as written, an optional plural "s". */
  match?: RegExp;
  /** the texts are drafts, not Mockups' yet */
  draft?: boolean;
}

/** The terms wired in so far (feedback-2026-12-17 1c: HVG in Preprocess, UMAP, PCA, DE). Drafts. */
export const GLOSSARY: GlossaryEntry[] = [
  {
    term: 'HVG',
    expansion: 'highly variable genes',
    meaning: 'Genes that vary most between cells · used for PCA and clustering',
    match: /\bHVGs?\b/,
    draft: true,
  },
  {
    term: 'PCA',
    expansion: 'principal component analysis',
    meaning: 'Compresses the genes into a few components that keep most of the variation',
    draft: true,
  },
  {
    term: 'UMAP',
    expansion: 'uniform manifold approximation and projection',
    meaning: 'A 2D or 3D map of the cells in which similar cells sit close together',
    draft: true,
  },
  {
    term: 'DE',
    expansion: 'differential expression',
    meaning: 'Genes whose expression differs between groups of cells',
    match: /\bDE\b/,
    draft: true,
  },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patternOf = (e: GlossaryEntry): RegExp => e.match ?? new RegExp(`\\b${escape(e.term)}s?\\b`);

/** The entry of a term ("HVG"), or undefined. */
export const glossaryEntry = (term: string, list: readonly GlossaryEntry[] = GLOSSARY): GlossaryEntry | undefined =>
  list.find((e) => e.term === term);

/** The tooltip's first line: "HVG · highly variable genes". */
export const glossaryLine = (e: GlossaryEntry): string => `${e.term} · ${e.expansion}`;

/** The whole tooltip as plain text (a native title, a label): the line, then the meaning after " · ". */
export const glossaryTitle = (e: GlossaryEntry): string => (e.meaning ? `${glossaryLine(e)} · ${e.meaning}` : glossaryLine(e));

export type GlossarySegment = { text: string; entry?: GlossaryEntry };

/** `text` cut into plain runs and glossary terms, in order (the earliest match wins; a term found inside another's
 *  match is not). */
export function splitTerms(text: string, list: readonly GlossaryEntry[] = GLOSSARY): GlossarySegment[] {
  const out: GlossarySegment[] = [];
  let rest = text;
  while (rest) {
    let best: { at: number; len: number; entry: GlossaryEntry } | null = null;
    for (const e of list) {
      const m = patternOf(e).exec(rest);
      if (m && m[0] && (!best || m.index < best.at || (m.index === best.at && m[0].length > best.len))) best = { at: m.index, len: m[0].length, entry: e };
    }
    if (!best) {
      out.push({ text: rest });
      break;
    }
    if (best.at > 0) out.push({ text: rest.slice(0, best.at) });
    out.push({ text: rest.slice(best.at, best.at + best.len), entry: best.entry });
    rest = rest.slice(best.at + best.len);
  }
  return out;
}

/** The first glossary term in `text` (a button's or header's label), or undefined. */
export const firstTerm = (text: string, list: readonly GlossaryEntry[] = GLOSSARY): GlossaryEntry | undefined =>
  splitTerms(text, list).find((s) => s.entry)?.entry;
