// The embed's icons: Lucide (lucide-static 0.460.0, pinned, ISC), the few the control row and the messages draw.
// Only the inner markup is kept (static strings from the package, never data).
import { ChartColumn, ChartScatter, ChevronDown, CircleAlert, Ellipsis, ExternalLink, List, Maximize, Maximize2, Minimize, RotateCcw, SlidersHorizontal, X } from 'lucide-static';

const inner = (svg: string) => svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();

export const EMBED_ICONS = {
  chevron: inner(ChevronDown),
  close: inner(X),
  enlarge: inner(Maximize2),
  fullscreen: inner(Maximize),
  exitFullscreen: inner(Minimize),
  external: inner(ExternalLink),
  options: inner(SlidersHorizontal),
  more: inner(Ellipsis),
  legend: inner(List),
  cells: inner(ChartScatter),
  dist: inner(ChartColumn),
  reset: inner(RotateCcw),
  alert: inner(CircleAlert),
} as const;

export type EmbedIcon = keyof typeof EMBED_ICONS;
