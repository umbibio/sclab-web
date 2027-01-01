// The viewer tier's Layers picks (layouts/specs/viewer-first-slice.md §1.5, §1.6): which layer gene plots and
// cell-level tests read, which one pseudobulk reads, and the line under each select. Pure; state in layers.svelte.ts.
import type { LayerRole, ViewerLayerFacts } from '../backend/protocol';
import { misfit, SUGGESTED, suggestedTip } from '../state/expression';
import { URL_ARGS_TEXT, type LinkRole } from '../urlArgs';
import { VIEWER_TEXT as T } from './text';

export type Kind = 'counts' | 'lognorm' | 'scaled' | 'other';
export type Source = 'user' | 'link' | 'dataset' | 'suggested' | null;

export interface PickContext {
  /** the dataset's layers as the page lists them before the kinds are read: X first when it has one */
  names: string[];
  facts: ViewerLayerFacts | null;
  /** Python didn't start: no kinds will come */
  failed: boolean;
  /** the link's roles (§1.6), only the layers the dataset has */
  link: [string, LinkRole][];
  userPlot: string | null;
  /** undefined: not chosen; null: None */
  userCounts: string | null | undefined;
  /** a layer a gene was already drawn from: it stays the pick when the kinds arrive */
  used: string | null;
  /** view only: the layers one gene can be read from without loading; null: all (in memory, or unknown) */
  readable: string[] | null;
}

export interface Pick {
  layer: string | null;
  source: Source;
  /** the suggested tag's tooltip */
  tip: string;
  /** a link role the content contradicts ('' none): "counts doesn't fit X · not whole numbers" */
  misfit: string;
}

/** The names both selects list. */
export const pickNames = (c: PickContext): string[] => (c.facts ? c.facts.layers.map((l) => l.name) : c.names);

/** "X" when X is a reference to a layer: that layer. */
const real = (c: PickContext, name: string) => (name === 'X' && c.facts?.x_ref ? c.facts.x_ref : name);

/** Before the kinds are read, adata.raw's row isn't listed yet: a link naming it is kept. */
const has = (c: PickContext, name: string) => pickNames(c).includes(name) || (!c.facts && name === 'raw');

const linkRole = (c: PickContext, name: string): LinkRole | undefined => c.link.find(([n]) => real(c, n) === name)?.[1];

const entry = (c: PickContext, name: string) => c.facts?.layers.find((l) => l.name === name);

const detected = (c: PickContext, name: string): Kind | null => {
  const e = entry(c, name);
  if (!e) return null;
  if (e.kind === 'counts') return 'counts';
  if (e.kind === 'lognorm' || e.kind === 'lognorm_reversible') return 'lognorm';
  return e.negative ? 'scaled' : 'other';
};

/** The link's role for a layer the content contradicts, as the line shown ('' none, or the kinds aren't read). */
export function roleMisfit(c: PickContext, name: string): string {
  const e = entry(c, name);
  const role = linkRole(c, name);
  if (!e || !role || role === 'ignore') return '';
  const why = misfit(e, role);
  return why ? URL_ARGS_TEXT.roleRefused(role, name, why) : '';
}

/** The kind shown after a layer's name: the link's role when it fits (or before the kinds are read), else what was
 *  detected; null while unknown. */
export function kindOf(c: PickContext, name: string): Kind | null {
  const role = linkRole(c, name);
  if (role && role !== 'ignore' && !roleMisfit(c, name)) return role;
  return detected(c, name);
}

export const testsOnly = (c: PickContext, name: string | null): boolean => !!name && !!c.readable && !c.readable.includes(name);

const pick = (c: PickContext, layer: string | null, source: Source, role: LayerRole = 'lognorm'): Pick => {
  const hint = source === 'suggested' && layer ? entry(c, layer)?.hint : undefined;
  return {
    layer,
    source: layer === null && source === 'suggested' ? null : source,
    tip: source === 'suggested' ? suggestedTip(hint ?? 'content', role) : '',
    misfit: layer && source !== 'user' ? roleMisfit(c, layer) : '',
  };
};

/** A role's layer in a `{name: role}` map: X when X has it, else the first. */
const byRole = (roles: Record<string, string>, role: string): string | undefined => (roles.X === role ? 'X' : Object.keys(roles).find((n) => roles[n] === role));

/** `Plot and test with`. */
export function pickPlot(c: PickContext): Pick {
  const names = pickNames(c);
  if (c.userPlot && has(c, c.userPlot)) return pick(c, c.userPlot, 'user');
  const linked = c.link.filter(([, r]) => r === 'lognorm').map(([n]) => real(c, n));
  const fromLink = linked.includes(real(c, 'X')) && c.link.some(([n, r]) => n === 'X' && r === 'lognorm') ? real(c, 'X') : linked[0];
  if (fromLink && has(c, fromLink)) return pick(c, fromLink, 'link');
  const recorded = c.facts && byRole(c.facts.roles, 'lognorm');
  if (recorded && has(c, real(c, recorded))) return pick(c, real(c, recorded), 'dataset');
  if (!c.facts) return pick(c, names.includes('X') ? 'X' : null, null);
  if (c.used && names.includes(c.used)) return pick(c, c.used, 'suggested');
  const x = names.includes('X') ? detected(c, 'X') : null;
  if (x === 'lognorm') return pick(c, 'X', 'suggested');
  if (x === 'scaled' && c.facts.unscaled !== 'X' && names.includes(c.facts.unscaled)) return pick(c, c.facts.unscaled, 'suggested');
  const logs = names.filter((n) => n !== 'X' && detected(c, n) === 'lognorm');
  if (logs.length === 1) return pick(c, logs[0], 'suggested');
  return pick(c, names.includes('X') ? 'X' : null, 'suggested');
}

/** `Raw counts` (null: None). */
export function pickCounts(c: PickContext): Pick {
  const names = pickNames(c);
  if (c.userCounts !== undefined && (c.userCounts === null || has(c, c.userCounts))) return pick(c, c.userCounts, 'user', 'counts');
  const linked = c.link.find(([, r]) => r === 'counts');
  if (linked && has(c, real(c, linked[0]))) return pick(c, real(c, linked[0]), 'link', 'counts');
  if (!c.facts) return pick(c, null, null, 'counts');
  const recorded = byRole(c.facts.roles, 'counts');
  if (recorded && has(c, real(c, recorded))) return pick(c, real(c, recorded), 'dataset', 'counts');
  const s = byRole(c.facts.suggested, 'counts');
  if (s && names.includes(real(c, s)) && detected(c, real(c, s)) === 'counts') return pick(c, real(c, s), 'suggested', 'counts');
  return pick(c, null, 'suggested', 'counts');
}

export interface Caption {
  text: string;
  tone: 'muted' | 'amber' | 'tag' | '';
  tip?: string;
}

const sourceCaption = (p: Pick): Caption =>
  p.source === 'link' ? { text: T.fromLink, tone: 'muted' } : p.source === 'dataset' ? { text: T.fromDataset, tone: 'muted' } : p.source === 'suggested' ? { text: SUGGESTED, tone: 'tag', tip: p.tip } : { text: '', tone: '' };

const unread = (c: PickContext): Caption => ({ text: c.failed ? T.kindsFailed : T.waitingPy, tone: 'muted' });

export function plotCaption(c: PickContext, p: Pick): Caption {
  if (p.misfit) return { text: p.misfit, tone: 'amber' };
  if (testsOnly(c, p.layer)) {
    // not refused before Python has said what it reads
    return c.facts || c.failed ? { text: T.testsOnlyCaption, tone: 'amber' } : unread(c);
  }
  if (!c.facts && p.source === null) return unread(c);
  return sourceCaption(p);
}

export function countsCaption(c: PickContext, p: Pick): Caption {
  if (p.misfit) return { text: p.misfit, tone: 'amber' };
  if (!c.facts && p.layer === null && p.source !== 'user') return unread(c);
  if (p.layer === null && c.facts) return { text: pickNames(c).some((n) => detected(c, n) === 'counts') ? T.pseudobulkNeedCounts : T.noRawCounts, tone: 'muted' };
  return sourceCaption(p);
}
