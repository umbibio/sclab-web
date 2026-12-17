// Results viewers in the Results tab (docs/contracts/sclab-dev76-ui.md §3): the registry of view types (what draws a
// table, a figure, markdown) next to the result kinds' (state/resultKinds), and a Results entry's views laid out as
// sections. A group's children stack as sections with headings, in order; a nested group gets smaller headings;
// deeper than 2 levels is flattened (state/resultViews `sections`). An entry with several views shows each as a
// section headed by its label. More than JUMP_AFTER sections: a jump list at the top.
import type { Component } from 'svelte';
import type { ResultView, ResultViewEntry } from '../../../backend';
import { sections, type ResultsEntry, type ViewPath } from '../../../state/resultViews.svelte';
import type { IconName } from '../../icons';
import ViewFigure from './ViewFigure.svelte';
import ViewMarkdown from './ViewMarkdown.svelte';
import ViewTable from './ViewTable.svelte';

/** A jump list shows above this many sections. */
export const JUMP_AFTER = 4;

/** The strings of the pane ("invented": the spec gave none). */
export const PANE_TEXT = {
  jump: 'Sections',
};

export type LeafView = Exclude<ResultView, { type: 'group' }>;

/** One section of a Results entry: a view (or a nested group's heading, `view` null) with its heading. */
export interface PaneSection {
  /** element id (the jump list's target) */
  id: string;
  title: string | null;
  level: 1 | 2;
  view: LeafView | null;
  /** the view's entry and its place in it (Download all) */
  e: ResultViewEntry;
  path: ViewPath;
}

/** A Results entry's sections, in order. */
export function paneSections(entry: ResultsEntry): PaneSection[] {
  const id = (i: number) => `rv-${entry.entry}-${i}`;
  const out: Omit<PaneSection, 'id'>[] = [];
  if (entry.views.length === 1) {
    const e = entry.views[0];
    for (const s of sections(e.view)) out.push({ ...s, e });
  } else {
    for (const e of entry.views) {
      if (e.view.type !== 'group') {
        out.push({ title: e.view.type === 'markdown' ? e.label : (e.view.title ?? e.label), level: 1, view: e.view, e, path: [] });
        continue;
      }
      out.push({ title: e.label, level: 1, view: null, e, path: [] });
      for (const s of sections(e.view)) out.push({ ...s, level: 2, e });
    }
  }
  return out.map((s, i) => ({ ...s, id: id(i) }));
}

/** The sections a jump list offers (titled ones), or [] with JUMP_AFTER sections or fewer. */
export const jumpList = (secs: PaneSection[]) => (secs.length > JUMP_AFTER ? secs.filter((s) => s.title) : []);

/** What draws each view type, and its icon in the Results list. */
export const VIEWERS: { [T in LeafView['type']]: { icon: IconName; component: Component<any>; props: (s: PaneSection & { view: Extract<LeafView, { type: T }> }, fill: boolean) => Record<string, unknown> } } = {
  table: { icon: 'layout-grid', component: ViewTable, props: (s, fill) => ({ entry: s.e, path: s.path, view: s.view, fill }) },
  figure: { icon: 'chart-column', component: ViewFigure, props: (s) => ({ view: s.view, label: s.e.label }) },
  markdown: { icon: 'file-text', component: ViewMarkdown, props: (s) => ({ text: s.view.text }) },
};

/** A Results entry's icon in the list: its first view's type (a group: its first leaf's). */
export function entryIcon(entry: ResultsEntry): IconName {
  const leaf = paneSections(entry).find((s) => s.view)?.view;
  return leaf ? VIEWERS[leaf.type].icon : 'layout-grid';
}

/** The props for a section's viewer. */
export function viewerOf(s: PaneSection, fill: boolean): { component: Component<any>; props: Record<string, unknown> } | null {
  if (!s.view) return null;
  const v = VIEWERS[s.view.type] as { component: Component<any>; props: (s: PaneSection, fill: boolean) => Record<string, unknown> };
  return { component: v.component, props: v.props(s, fill) };
}
