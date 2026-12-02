// Lucide icons from lucide-static@0.460.0 (pinned, ISC), the set named in
// sclab-web-mockups/layouts/project/_icons-lucide.txt plus the ones the boards draw.
// Only the inner markup is kept; Icon.svelte wraps it in the v2 `svg.sc-i` frame (1.5 px non-scaling stroke).
import {
  Archive,
  ChartColumn,
  ChartScatter,
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
  Download,
  Eye,
  FileText,
  History,
  Info,
  LayoutGrid,
  Lasso,
  LoaderCircle,
  Lock,
  Maximize,
  MemoryStick,
  Minimize,
  Minus,
  Monitor,
  Palette,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  Play,
  Search,
  Settings2,
  SlidersHorizontal,
  Square,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-static';

const RAW = {
  archive: Archive,
  'chart-column': ChartColumn,
  'chart-scatter': ChartScatter,
  check: Check,
  'chevron-down': ChevronDown,
  circle: Circle,
  'circle-check': CircleCheck,
  'circle-dashed': CircleDashed,
  'circle-slash': CircleSlash,
  'circle-x': CircleX,
  download: Download,
  eye: Eye,
  'file-text': FileText,
  history: History,
  info: Info,
  'layout-grid': LayoutGrid,
  lasso: Lasso,
  'loader-circle': LoaderCircle,
  lock: Lock,
  maximize: Maximize,
  'memory-stick': MemoryStick,
  minimize: Minimize,
  minus: Minus,
  monitor: Monitor,
  palette: Palette,
  'panel-right': PanelRight,
  'panel-right-close': PanelRightClose,
  'panel-right-open': PanelRightOpen,
  pin: Pin,
  play: Play,
  search: Search,
  'settings-2': Settings2,
  'sliders-horizontal': SlidersHorizontal,
  square: Square,
  'triangle-alert': TriangleAlert,
  upload: Upload,
  x: X,
} as const;

export type IconName = keyof typeof RAW;

const inner = (svg: string) =>
  svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>[\s\S]*$/, '')
    .trim();

export const ICONS: Record<IconName, string> = Object.fromEntries(
  Object.entries(RAW).map(([k, v]) => [k, inner(v)]),
) as Record<IconName, string>;
