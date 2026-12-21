/* Themes. Ported from sclab-web-mockups/layouts/project/LayoutB.dc.html, the block between "sc-themes:begin" and "sc-themes:end"
   (ids, groups, ladders, chrome overrides and themeVars unchanged). When the designer updates the block, re-port the data
   tables; the resolution order lives in themeVars.
   A theme is two 12-step ladders (gray, accent) plus chrome overrides. themeVars() resolves the aliases the :root block derives
   from the ladders ('@token' = another token), then the chrome defaults (Graphite = today's look), then the surface roles (step row,
   inspector, plot tabs, workspace, rail; defaults = today's white strips and underline tabs), then the theme's overrides, then the
   pinned plot tokens. The result goes on the app root as custom properties, so every part inherits it.
   Never themed: --sc-cat-*, --sc-de-*, gene and numeric scales, status ladders (run, ok, warn, danger, view), plot chrome. */

export type Group = 'panels' | 'patterns';
/** Token name (without the --sc- prefix) to value; a value starting with '@' names another token. */
export type Chrome = Record<string, string>;
export interface Hue {
  name: string;
  scale: string[];
  job: string;
}
export interface Theme {
  id: string;
  name: string;
  /** undefined = the base themes (Settings lists them first) */
  group?: Group;
  gray: string[];
  accent: string[];
  chrome: Chrome;
  hues?: Hue[];
}

export const THEME_KEY = 'sclab.theme';
/** Used when localStorage `sclab.theme` is empty or names an unknown theme. */
export const DEFAULT_THEME = 'indigo-panels';

const THEME_ALIAS: Chrome = { 'ink': '@gray-12', 'ink-2': '@gray-11', 'muted': '@gray-11', 'faint': '@gray-10', 'canvas': '@gray-2', 'surface-2': '@gray-2',
    'surface-sunk': '@gray-3', 'line-soft': '@gray-6', 'line': '@gray-7', 'line-strong': '@gray-7', 'line-hover': '@gray-8', 'field': '@gray-9',
    'accent': '@accent-9', 'accent-hover': '@accent-10', 'accent-soft': '@accent-3', 'accent-soft-hover': '@accent-4', 'row-selected': '@accent-4', 'accent-line': '@accent-7', 'accent-ink': '@accent-11',
    'focus': '@accent-9', 'link': '@accent-11', 'link-hover': '@accent-12', 'run-track': '@gray-4', 'top-surface': '@gray-2', 'top-line': '@gray-7',
    'top-ink': '@gray-12', 'top-ink-2': '@gray-11', 'top-muted': '@gray-11', 'top-accent': '@accent-9', 'top-accent-soft': '@accent-3', 'top-accent-ink': '@accent-11' };
const THEME_CHROME: Chrome = { 'ink-hover': '#2F3339', 'ink-press': '#44484E', 'surface': '#FFFFFF', 'on-accent': '#FFFFFF', 'top-bg': '#FFFFFF', 'top-on-accent': '#FFFFFF',
    'top-run': '#007EAE', 'top-run-soft': '#E4F2FB', 'top-run-ink': '#005779', 'top-ok': '#0C7830', 'top-danger': '#AF283D', 'top-warn': '#714400', 'primary': '@ink',
    'primary-hover': '@ink-hover', 'primary-press': '@ink-press', 'on-primary': '#FFFFFF', 'rail-bg': '@gray-2', 'rail-line': '@gray-6', 'rail-active-bg': '@accent-3',
    'rail-active-ink': '@accent-11', 'step-done': '#FFFFFF', 'step-done-line': '@gray-7', 'step-current': '@accent-3', 'step-current-line': '@accent-9', 'highlight': '@accent-9',
    'top-mark': '@top-accent', 'top-mark-2': '@top-run', 'top-mark-3': '@top-ok', 'top-link': '@link', 'top-line-hover': '@gray-9', 'top-primary': '@primary',
    'top-primary-hover': '@primary-hover', 'top-on-primary': '@on-primary', 'top-on': '@ink', 'top-field': '@gray-9', 'top-faint': '@gray-10', 'top-dis': '@gray-8',
    'top-dis-line': '@gray-7', 'top-view': '#555F68', 'top-view-ink': '#3B444C', 'top-badge': '@ink', 'top-on-badge': '#FFFFFF', 'top-track': '@gray-4' };
/* Surface roles: the step row (band, chips, buttons on it), the inspector (tab strip, active tab, content), the plot tab strip, the workspace
   behind the plot card and inspector (work-bg), the result figure and tables in the inspector (insp-data-bg) and the rail items (rail-*).
   Defaults reproduce today's look in every theme. tab-shadow THEME_FOLDER draws the active tab as a folder tab: a tab-cap bar on top and
   tab-side hairlines (inset shadows, so no layout shift); with *-mark equal to the active fill, the active tab joins the area below it. */
const THEME_FOLDER = 'inset 0 2px 0 var(--sc-tab-cap), inset 1px 0 0 var(--sc-tab-side), inset -1px 0 0 var(--sc-tab-side)';
const THEME_SURFACE: Chrome = { 'top-edge': '@top-line',
    'steprow-bg': '@surface', 'steprow-line': '@line-soft', 'steprow-ink': '@ink', 'steprow-ink-2': '@ink-2', 'steprow-muted': '@muted',
    'steprow-divider': '@line-soft', 'steprow-hover': '@surface-sunk', 'steprow-press': '@gray-4', 'steprow-focus': '@focus', 'steprow-ok': '#0C7830',
    'steprow-connector': '@line', 'steprow-btn-bg': '@surface', 'steprow-btn-line': '@line-strong', 'steprow-btn-ink': '@ink', 'steprow-btn-hover': '@surface-2',
    'steprow-btn-hover-line': '@line-hover', 'steprow-btn-press': '@surface-sunk', 'steprow-primary': '@primary', 'steprow-on-primary': '@on-primary',
    'steprow-primary-hover': '@primary-hover', 'steprow-primary-press': '@primary-press',
    'chip-bg': '@surface', 'chip-line': '@line', 'chip-ink': '@ink', 'chip-num': '@muted', 'chip-hover': '@surface-2', 'chip-hover-line': '@line-hover',
    'chip-press': '@accent-soft-hover', 'chip-done-bg': '@step-done', 'chip-done-line': '@step-done-line', 'chip-done-ink': '@ink', 'chip-done-num': '@muted',
    'chip-done-hover': '@surface-2', 'chip-current-bg': '@step-current', 'chip-current-line': '@step-current-line', 'chip-current-ink': '@ink',
    'chip-current-num': '@accent-ink', 'chip-current-hover': '@accent-soft-hover', 'chip-off-bg': '@surface-2', 'chip-off-line': '@line-strong',
    'chip-off-ink': '@ink-2', 'chip-faint': '@faint', 'chip-ico': '@muted', 'chip-ico-blocked': '@ink-2', 'chip-ico-run': '#007EAE', 'chip-ico-danger': '#AF283D',
    'chip-ico-faint': '@faint', 'chip-ico-ok': '#0C7830',
    'insp-bg': '@surface', 'insp-tabs-bg': 'transparent', 'insp-tabs-line': '@line-soft', 'insp-tab-ink': '@muted', 'insp-tab-hover': '@surface-2',
    'insp-tab-active-bg': 'transparent', 'insp-tab-active-ink': '@ink', 'insp-tab-mark': '@accent', 'insp-strip-bg': '@surface-2',
    'plottabs-bg': '@surface', 'plottabs-line': '@line-soft', 'plottab-ink': '@muted', 'plottab-hover': '@surface-2', 'plottab-active-bg': 'transparent',
    'plottab-active-ink': '@ink', 'plottab-mark': '@accent', 'tab-cap': 'transparent', 'tab-side': 'transparent', 'tab-shadow': 'none',
    'work-bg': '@surface', 'insp-data-bg': '@insp-bg', 'rail-ink': '@ink-2', 'rail-faint': '@faint', 'rail-hover': '@surface-sunk', 'rail-press': '@gray-4' };
const THEME_PINNED: Chrome = { 'plot-frame': '#E2E4E8', 'plot-axis': '#53575E', 'overlay': '#1B1E23' };
export const THEMES: Theme[] = [
  { id: 'graphite', name: 'Graphite',
    gray: ['#FCFDFE', '#F7F8FA', '#F0F1F4', '#E9EAEE', '#E2E4E8', '#D8DBDF', '#CDD0D5', '#BABEC4', '#858991', '#696D75', '#53575E', '#1B1E23'],
    accent: ['#FCFDFE', '#F6F8FC', '#ECEFF8', '#E3E7F2', '#DADFEC', '#CED4E4', '#BEC6DA', '#A8B1CB', '#616B86', '#545D78', '#474F67', '#272B36'],
    chrome: {  } },
  { id: 'indigo', name: 'Indigo',
    gray: ['#FDFDFF', '#F7F8FB', '#F0F1F5', '#E9EAF0', '#E3E3EA', '#D9DAE1', '#CECFD7', '#BCBDC7', '#878894', '#6B6C78', '#555661', '#1C1D25'],
    accent: ['#FCFDFF', '#F7F7FF', '#ECEEFF', '#E3E5FE', '#D9DCFD', '#CDD1FB', '#BDC1F7', '#A6AAF0', '#5149B9', '#453BA6', '#4A45A5', '#21204A'],
    chrome: { 'ink-hover': '#32333C', 'ink-press': '#454650', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#392B96',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '@accent-9', 'top-bg': '#282A5A',
      'top-surface': '#3A3D6C', 'top-line': '#50547B', 'top-line-hover': '#7C80A2', 'top-ink': '#F5F6FE', 'top-ink-2': '#CFD3E8',
      'top-muted': '#C5C9E2', 'top-faint': '#878AA2', 'top-field': '#A6A9C1', 'top-on': '#F5F6FE', 'top-dis': '#666A85',
      'top-dis-line': '#5A5E7D', 'top-accent': '#B1B8F7', 'top-accent-soft': '#3C3F71', 'top-accent-ink': '#DFE3FE', 'top-on-accent': '#282A5A',
      'top-mark': '@top-accent', 'top-link': '#CFD3E8', 'top-primary': '#F5F6FE', 'top-primary-hover': '#DCE0F6', 'top-on-primary': '#1F1F4E',
      'top-run': '#79BBE0', 'top-run-soft': '#29495C', 'top-run-ink': '#CAE3F2', 'top-ok': '#85C48D', 'top-danger': '#F59094', 'top-warn': '#F2C46A',
      'top-view': '#A9B3BD', 'top-view-ink': '#E2E4EF', 'top-badge': '#F5F6FE', 'top-on-badge': '#282A5A', 'top-track': '#4F5272' } },
  { id: 'apricot', name: 'Indigo + apricot',
    gray: ['#FDFDFF', '#F7F8FB', '#F0F1F5', '#E9EAF0', '#E3E3EA', '#D9DAE1', '#CECFD7', '#BCBDC7', '#878894', '#6B6C78', '#555661', '#1C1D25'],
    accent: ['#FCFDFF', '#F7F7FF', '#ECEEFF', '#E3E5FE', '#D9DCFD', '#CDD1FB', '#BDC1F7', '#A6AAF0', '#5149B9', '#453BA6', '#4A45A5', '#21204A'],
    chrome: { 'ink-hover': '#32333C', 'ink-press': '#454650', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#392B96',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '#F6BB70', 'top-bg': '#282A5A',
      'top-surface': '#3A3D6C', 'top-line': '#50547B', 'top-line-hover': '#7C80A2', 'top-ink': '#F5F6FE', 'top-ink-2': '#CFD3E8',
      'top-muted': '#C5C9E2', 'top-faint': '#878AA2', 'top-field': '#A6A9C1', 'top-on': '#F5F6FE', 'top-dis': '#666A85',
      'top-dis-line': '#5A5E7D', 'top-accent': '#B1B8F7', 'top-accent-soft': '#3C3F71', 'top-accent-ink': '#DFE3FE', 'top-on-accent': '#282A5A',
      'top-mark': '#F6BB70', 'top-link': '#CFD3E8', 'top-primary': '#F5F6FE', 'top-primary-hover': '#DCE0F6', 'top-on-primary': '#1F1F4E',
      'top-run': '#79BBE0', 'top-run-soft': '#29495C', 'top-run-ink': '#CAE3F2', 'top-ok': '#85C48D', 'top-danger': '#F59094', 'top-warn': '#F2C46A',
      'top-view': '#A9B3BD', 'top-view-ink': '#E2E4EF', 'top-badge': '#F5F6FE', 'top-on-badge': '#282A5A', 'top-track': '#4F5272',
      'top-mark-2': '#F8DDB5', 'top-mark-3': '#F6BB70' } },
  { id: 'spruce', name: 'Spruce',
    gray: ['#FBFDFE', '#F5F9F9', '#EDF2F3', '#E5ECED', '#DEE6E6', '#D5DDDD', '#C9D2D3', '#B5C0C2', '#7D8C8E', '#617072', '#4C5A5B', '#162021'],
    accent: ['#FAFEFE', '#F2FAFB', '#E2F3F5', '#D4EDEF', '#C6E6EA', '#B4DDE2', '#9DD1D7', '#7CBFC6', '#02585F', '#024C52', '#27686F', '#03272B'],
    chrome: { 'ink-hover': '#2C3637', 'ink-press': '#3F4A4B', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#013D43',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '@accent-9', 'top-bg': '#0D3739',
      'top-surface': '#24494B', 'top-line': '#425E5F', 'top-line-hover': '#71888A', 'top-ink': '#F0F9F9', 'top-ink-2': '#BEDBDC',
      'top-muted': '#B1D2D3', 'top-faint': '#749394', 'top-field': '#92B2B3', 'top-on': '#F0F9F9', 'top-dis': '#5D7071',
      'top-dis-line': '#4F6566', 'top-accent': '#71D0D5', 'top-accent-soft': '#254C4E', 'top-accent-ink': '#C7EDEF', 'top-on-accent': '#0D3739',
      'top-mark': '@top-accent', 'top-link': '#BEDBDC', 'top-primary': '#F0F9F9', 'top-primary-hover': '#CBE8E9', 'top-on-primary': '#012D2F',
      'top-run': '#79BBE0', 'top-run-soft': '#29495C', 'top-run-ink': '#CAE3F2', 'top-ok': '#85C48D', 'top-danger': '#F59094', 'top-warn': '#F2C46A',
      'top-view': '#A9B3BD', 'top-view-ink': '#DAE8E8', 'top-badge': '#F0F9F9', 'top-on-badge': '#0D3739', 'top-track': '#445A5B' } },
  { id: 'plum', name: 'Plum',
    gray: ['#FEFCFC', '#FAF7F7', '#F4F0F0', '#EEE9E9', '#E8E2E2', '#DFD9D9', '#D5CECE', '#C4BBBB', '#918685', '#756A69', '#5E5454', '#231C1C'],
    accent: ['#FFFCFD', '#FCF6F9', '#F8EBF1', '#F4E1E9', '#F0D8E2', '#E9CAD8', '#E1BACB', '#D3A1B8', '#753857', '#672E4C', '#844B67', '#341A27'],
    chrome: { 'ink-hover': '#3A3232', 'ink-press': '#4D4545', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#58203E',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '@accent-9', 'top-bg': '#402235',
      'top-surface': '#533447', 'top-line': '#664C5C', 'top-line-hover': '#8F7986', 'top-ink': '#FCF4F9', 'top-ink-2': '#E3CDDA',
      'top-muted': '#DCC2D1', 'top-faint': '#9C8492', 'top-field': '#BBA3B1', 'top-on': '#FCF4F9', 'top-dis': '#75636D',
      'top-dis-line': '#6B5663', 'top-accent': '#E7A7CE', 'top-accent-soft': '#57364B', 'top-accent-ink': '#F9DBEC', 'top-on-accent': '#402235',
      'top-mark': '@top-accent', 'top-link': '#E3CDDA', 'top-primary': '#FCF4F9', 'top-primary-hover': '#F0DAE7', 'top-on-primary': '#381B2E',
      'top-run': '#79BBE0', 'top-run-soft': '#264759', 'top-run-ink': '#CAE3F2', 'top-ok': '#85C48D', 'top-danger': '#F59094', 'top-warn': '#F2C46A',
      'top-view': '#A9B3BD', 'top-view-ink': '#ECE1E7', 'top-badge': '#FCF4F9', 'top-on-badge': '#402235', 'top-track': '#604C58' } },
  { id: 'light', name: 'Light tinted',
    gray: ['#FDFDFF', '#F7F8FB', '#F0F1F5', '#E9EAF0', '#E3E3EA', '#D9DAE1', '#CECFD7', '#BCBDC7', '#878894', '#6B6C78', '#555661', '#1C1D25'],
    accent: ['#FCFDFF', '#F7F7FF', '#ECEEFF', '#E3E5FE', '#D9DCFD', '#CDD1FB', '#BDC1F7', '#A6AAF0', '#5149B9', '#453BA6', '#4A45A5', '#21204A'],
    chrome: { 'ink-hover': '#32333C', 'ink-press': '#454650', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#392B96',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '@accent-9', 'top-bg': '@accent-3',
      'top-surface': '@accent-4', 'top-line': '@accent-6', 'top-line-hover': '@accent-8', 'top-ink': '@gray-12', 'top-ink-2': '@gray-11',
      'top-muted': '@gray-11', 'top-primary': '@primary', 'rail-bg': '@gray-2' } }
];
export function themeById(id: string | null | undefined): Theme | null { for (let i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i]; return null; }
/* Themes with tinted panels (Settings lists them second). The *-panels themes take a base theme's ladders and chrome and add
   THEME_PANELS: step row and plot tabs at accent 3, inspector tabs at accent 4, chips hollow / accent 5 (done) / white (current),
   active tabs white with an accent 9 cap, joined to the white area below. */
const THEME_PANELS: Chrome = { 'steprow-bg': '@accent-3', 'steprow-line': '@accent-6', 'steprow-divider': '@accent-6', 'steprow-hover': '@accent-4',
    'steprow-press': '@accent-5', 'chip-bg': '@accent-3', 'chip-line': '@gray-8', 'chip-hover': '@accent-2', 'chip-hover-line': '@accent-8',
    'chip-done-bg': '@accent-5', 'chip-done-line': '@accent-7', 'chip-done-hover': '@accent-4', 'chip-current-bg': '#FFFFFF', 'chip-current-hover': '@accent-2',
    'insp-tabs-bg': '@accent-4', 'insp-tabs-line': '@accent-6', 'insp-tab-hover': '@accent-2', 'insp-tab-active-bg': '#FFFFFF', 'insp-tab-mark': '#FFFFFF',
    'insp-strip-bg': '@accent-4', 'plottabs-bg': '@accent-3', 'plottabs-line': '@accent-6', 'plottab-hover': '@accent-2', 'plottab-active-bg': '#FFFFFF',
    'plottab-mark': '#FFFFFF', 'tab-cap': '@accent-9', 'tab-side': '@accent-6', 'tab-shadow': THEME_FOLDER };
function themeDerive(id: string, name: string, baseId: string, extra: Chrome, group?: Group): Theme {
  const b = themeById(baseId)!, c: Chrome = {};
  [b.chrome, extra].forEach((m) => { Object.keys(m).forEach((k) => { c[k] = m[k]; }); });
  return { id: id, name: name, group: group || 'panels', gray: b.gray, accent: b.accent, chrome: c };
}
THEMES.push(
  themeDerive('indigo-panels', 'Indigo panels', 'indigo', THEME_PANELS),
  themeDerive('spruce-panels', 'Spruce panels', 'spruce', THEME_PANELS),
  themeDerive('plum-panels', 'Plum panels', 'plum', THEME_PANELS),
  /* Sand: espresso bar, beige strips, warm off-white inspector, walnut ink accent (clear of cat-8 and the oranges, see ThemeBoard). */
  { id: 'sand', name: 'Sand', group: 'panels',
    gray: ['#FDFCFA', '#F9F7F3', '#F3F0EA', '#EDE9E2', '#E6E1D9', '#DDD7CE', '#D2CBC0', '#C0B7AA', '#8B8275', '#6F675B', '#585145', '#221D17'],
    accent: ['#FEFCFA', '#FAF6F2', '#F4EDE5', '#EEE4D9', '#E7DACC', '#DDCDBB', '#D0BBA4', '#BDA185', '#584538', '#4A392D', '#634D3D', '#2E231B'],
    chrome: { 'ink-hover': '#38322B', 'ink-press': '#4B443C', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#3A2C22',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '@accent-9', 'top-bg': '#2F2924',
      'top-surface': '#423A33', 'top-line': '#574E46', 'top-line-hover': '#85796E', 'top-ink': '#FAF6F1', 'top-ink-2': '#DCD2C6',
      'top-muted': '#D2C6B8', 'top-faint': '#968A7D', 'top-field': '#B3A698', 'top-on': '#FAF6F1', 'top-dis': '#74695F',
      'top-dis-line': '#62574E', 'top-accent': '#E2C9A6', 'top-accent-soft': '#463C33', 'top-accent-ink': '#F2E3CF', 'top-on-accent': '#2F2924',
      'top-mark': '@top-accent', 'top-link': '#DCD2C6', 'top-primary': '#FAF6F1', 'top-primary-hover': '#EDE3D6', 'top-on-primary': '#2E231B',
      'top-run': '#79BBE0', 'top-run-soft': '#2B4250', 'top-run-ink': '#CAE3F2', 'top-ok': '#85C48D', 'top-danger': '#F59094', 'top-warn': '#F2C46A',
      'top-view': '#A9B3BD', 'top-view-ink': '#E9E2D9', 'top-badge': '#FAF6F1', 'top-on-badge': '#2F2924', 'top-track': '#5A5048',
      'steprow-bg': '#F2EDE5', 'steprow-line': '#D9D0C3', 'steprow-divider': '#D9D0C3', 'steprow-hover': '#E9E2D7', 'steprow-press': '#E1D8CA',
      'chip-bg': '#F2EDE5', 'chip-line': '#BFB5A7', 'chip-hover': '#F8F5F0', 'chip-hover-line': '#A89D8E', 'chip-done-bg': '#E5DACB',
      'chip-done-line': '#CDBBA5', 'chip-done-hover': '#ECE4D8', 'chip-current-bg': '#FFFFFF', 'chip-current-hover': '#F8F5F0',
      'insp-bg': '#FCFAF7', 'insp-tabs-bg': '#EBE4D9', 'insp-tabs-line': '#D9D0C3', 'insp-tab-hover': '#F5F1EB', 'insp-tab-active-bg': '#FCFAF7',
      'insp-tab-mark': '#FCFAF7', 'insp-strip-bg': '#EBE4D9', 'plottabs-bg': '#F2EDE5', 'plottabs-line': '#D9D0C3', 'plottab-hover': '#F8F5F0',
      'plottab-active-bg': '#FFFFFF', 'plottab-mark': '#FFFFFF', 'tab-cap': '@accent-9', 'tab-side': '#D9D0C3', 'tab-shadow': THEME_FOLDER } },
  /* Sage: light green-grey bar and strips, near-white inspector, moss ink accent (clear of ok green and the cluster greens). */
  { id: 'sage', name: 'Sage', group: 'panels',
    gray: ['#FCFDFC', '#F6F8F6', '#EEF2EF', '#E7ECE8', '#E0E6E1', '#D6DDD8', '#CAD3CD', '#B6C1B9', '#808C84', '#646F68', '#4E5852', '#19201B'],
    accent: ['#FCFDFB', '#F6F8F2', '#ECF0E5', '#E3E9DA', '#DAE2CF', '#CDD7BF', '#BCC8AA', '#A2B28C', '#3A4A30', '#2F3D27', '#46583A', '#1E271A'],
    chrome: { 'ink-hover': '#2C342E', 'ink-press': '#3F4842', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#243020',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '@accent-9', 'top-bg': '#F4F7F4',
      'top-surface': '#E8EEE9', 'top-line': '#CAD3CD', 'top-line-hover': '@gray-9', 'top-ink': '@gray-12', 'top-ink-2': '@gray-11',
      'top-muted': '@gray-11', 'top-primary': '@primary',
      'steprow-bg': '#E9EFEA', 'steprow-line': '#CCD6CF', 'steprow-divider': '#C6D0C9', 'steprow-hover': '#DFE7E1', 'steprow-press': '#D6DFD8',
      'chip-bg': '#E9EFEA', 'chip-line': '#B3BFB6', 'chip-faint': '#5C6760', 'chip-hover': '#F3F6F3', 'chip-hover-line': '#9AA89E', 'chip-done-bg': '#D8E1CC',
      'chip-done-line': '#B6C4A3', 'chip-done-hover': '#E3E9DA', 'chip-current-bg': '#FFFFFF', 'chip-current-hover': '#F6F8F2',
      'insp-bg': '#FAFBFA', 'insp-tabs-bg': '#E1E8E3', 'insp-tabs-line': '#CCD6CF', 'insp-tab-hover': '#F0F4F1', 'insp-tab-active-bg': '#FAFBFA',
      'insp-tab-mark': '#FAFBFA', 'insp-strip-bg': '#E1E8E3', 'plottabs-bg': '#E9EFEA', 'plottabs-line': '#CCD6CF', 'plottab-hover': '#F3F6F3',
      'plottab-active-bg': '#FFFFFF', 'plottab-mark': '#FFFFFF', 'tab-cap': '@accent-9', 'tab-side': '#CCD6CF', 'tab-shadow': THEME_FOLDER } }
);
/* Patterns (Settings lists them third): the same light roles, placed differently. Step rows and large panels stay light; data surfaces
   (plot, legends, result figure and tables) stay white.
   Indigo cards: tinted workspace, the plot card and inspector sit on it in white. Amber inspector: Graphite with the whole inspector in one
   amber tint. Slate frame: rail and step row share one light slate tint (an L around a white workspace), light bar. Spruce + sand: step row
   and plot tabs light spruce, inspector light sand. Plum bold: Plum panels at about twice the tint, inspector content lightly tinted.
   The multi-colour patterns follow below. */
THEMES.push(
  themeDerive('indigo-cards', 'Indigo cards', 'indigo', { 'work-bg': '#E7E9F5', 'insp-strip-bg': '#E7E9F5' }, 'patterns'),
  themeDerive('amber-inspector', 'Amber inspector', 'graphite', { 'insp-bg': '#FAF1DC', 'insp-tabs-line': '#E5D4AC', 'insp-tab-hover': '#F4E7C6',
    'insp-tab-mark': '#6E5214', 'insp-strip-bg': '#FAF1DC', 'insp-data-bg': '#FFFFFF' }, 'patterns'),
  { id: 'slate-frame', name: 'Slate frame', group: 'patterns',
    gray: ['#FCFDFE', '#F6F8FB', '#EEF1F5', '#E7EBF0', '#E0E5EB', '#D6DCE3', '#CAD1DA', '#B6BFCA', '#7F8995', '#636D79', '#4D5763', '#18202A'],
    accent: ['#FBFDFF', '#F4F8FC', '#E8EFF7', '#DDE7F2', '#D2DFEE', '#C4D4E7', '#B1C5DE', '#95AFD0', '#2F5A88', '#284E77', '#3F6690', '#162B44'],
    chrome: { 'ink-hover': '#2B333D', 'ink-press': '#3E4650', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#1F4369',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4',
      'rail-bg': '#E3EAF3', 'rail-line': '#C6D2DF', 'rail-active-bg': '#FFFFFF', 'rail-hover': '#D8E1EC', 'rail-press': '#CDD8E5',
      'steprow-bg': '#E3EAF3', 'steprow-line': '#C6D2DF', 'steprow-divider': '#C6D2DF', 'steprow-hover': '#D8E1EC', 'steprow-press': '#CDD8E5',
      'chip-bg': '#E3EAF3', 'chip-line': '#A9B5C3', 'chip-faint': '#5E6874', 'chip-hover': '#EEF2F8', 'chip-hover-line': '#8E9BAB', 'chip-done-bg': '#CFDBEA',
      'chip-done-line': '#B1C2D7', 'chip-done-hover': '#DAE3EF', 'chip-current-bg': '#FFFFFF', 'chip-current-hover': '@accent-2' } },
  themeDerive('spruce-sand', 'Spruce + sand', 'spruce', { 'steprow-bg': '#DAEFF1', 'steprow-line': '#B4DDE2', 'steprow-divider': '#B4DDE2',
    'steprow-hover': '#CDE8EB', 'steprow-press': '@accent-5', 'chip-bg': '#DAEFF1', 'chip-line': '#93A5A7', 'chip-faint': '#56676A', 'chip-hover': '@accent-2', 'chip-hover-line': '@accent-8',
    'chip-done-bg': '#C3E4E8', 'chip-done-line': '@accent-7', 'chip-done-hover': '#D4ECEF', 'chip-current-bg': '#FFFFFF', 'chip-current-hover': '@accent-2',
    'plottabs-bg': '#DAEFF1', 'plottabs-line': '#B4DDE2', 'plottab-hover': '@accent-2', 'plottab-active-bg': '#FFFFFF', 'plottab-mark': '#FFFFFF',
    'insp-bg': '#F8F3EA', 'insp-tabs-bg': '#EDE4D4', 'insp-tabs-line': '#DACFBC', 'insp-tab-hover': '#F4EEE3', 'insp-tab-active-bg': '#F8F3EA',
    'insp-tab-mark': '#F8F3EA', 'insp-strip-bg': '#EDE4D4', 'insp-data-bg': '#FFFFFF',
    'tab-cap': '@accent-9', 'tab-side': '#C3CFCB', 'tab-shadow': THEME_FOLDER }, 'patterns'),
  themeDerive('plum-bold', 'Plum bold', 'plum', { 'steprow-bg': '@accent-5', 'steprow-line': '@accent-7', 'steprow-divider': '@accent-7',
    'steprow-hover': '@accent-6', 'steprow-press': '@accent-7', 'chip-bg': '@accent-5', 'chip-line': '#A99A9C', 'chip-faint': '#685C5E', 'chip-hover': '@accent-3',
    'chip-hover-line': '@accent-8', 'chip-done-bg': '@accent-7', 'chip-done-line': '@accent-8', 'chip-done-num': '#4E4446', 'chip-done-hover': '@accent-6', 'chip-current-bg': '#FFFFFF',
    'chip-current-hover': '@accent-2', 'insp-bg': '@accent-3', 'insp-tabs-bg': '@accent-6', 'insp-tabs-line': '@accent-7', 'insp-tab-hover': '@accent-4',
    'insp-tab-active-bg': '@accent-3', 'insp-tab-mark': '@accent-3', 'insp-strip-bg': '@accent-5', 'insp-data-bg': '#FFFFFF',
    'plottabs-bg': '@accent-5', 'plottabs-line': '@accent-7', 'plottab-hover': '@accent-3', 'plottab-active-bg': '#FFFFFF', 'plottab-mark': '#FFFFFF',
    'tab-cap': '@accent-9', 'tab-side': '@accent-7', 'tab-shadow': THEME_FOLDER }, 'patterns')
);
/* Multi-colour patterns: two or three hue families, each with one job. Hue A (the theme's accent ladder): top bar, primary actions,
   focus, the current step, tab underlines. Hue B: step row and plot tabs (light shades; done chips one step deeper). Hue C (or B in a
   two-hue scheme): the inspector column (light shades) and, where named, small highlights (new-result dot, pinned-view pin).
   Saturated shades stay on small elements; t.hues lists the extra ladders for the ThemeBoard. */
const HUE_TEAL: string[] = ['#F9FDFC', '#F0F9F7', '#E0F2EE', '#D1EBE6', '#C2E3DD', '#AFD9D1', '#96CBC1', '#72B6AA', '#00564F', '#004A44', '#1E6B63', '#0A2B27'];
const HUE_CREAM: string[] = ['#FFFEFA', '#FDFAF0', '#FAF4E2', '#F6EDD3', '#F1E5C3', '#EADAAF', '#E0CB95', '#CFB36E', '#6E5214', '#5E4610', '#7D6124', '#2F240A'];
const HUE_APRICOT: string[] = ['#FFFCFA', '#FFF6F0', '#FDEDE2', '#FBE3D2', '#F8D8C1', '#F3C9AB', '#ECB590', '#E09B6C', '#A04F35', '#8C432C', '#A65F3E', '#3E1F14'];
/* Step row and plot tabs in ladder h (3 strip, 5 done chip, 6 lines), current chip white with the hue A ring, white active plot tab. */
function themeRowHue(h: string[], chipLine: string): Chrome {
  return { 'steprow-bg': h[2], 'steprow-line': h[5], 'steprow-divider': h[5], 'steprow-hover': h[3], 'steprow-press': h[4],
    'chip-bg': h[2], 'chip-line': chipLine, 'chip-hover': h[1], 'chip-hover-line': h[7], 'chip-done-bg': h[4], 'chip-done-line': h[6],
    'chip-done-hover': h[3], 'chip-current-bg': '#FFFFFF', 'chip-current-hover': h[1],
    'plottabs-bg': h[2], 'plottabs-line': h[5], 'plottab-hover': h[1], 'plottab-active-bg': '#FFFFFF' };
}
/* Inspector column in ladder h: content 2, tab strip 4, lines 6; the active tab takes the content shade; figures and tables white. */
function themeInspHue(h: string[]): Chrome {
  return { 'insp-bg': h[1], 'insp-tabs-bg': h[3], 'insp-tabs-line': h[5], 'insp-tab-hover': h[2], 'insp-tab-active-bg': h[1],
    'insp-strip-bg': h[3], 'insp-data-bg': '#FFFFFF' };
}
function themeMix(...maps: Chrome[]): Chrome { const c: Chrome = {}; maps.forEach((m) => { Object.keys(m).forEach((k) => { c[k] = m[k]; }); }); return c; }
THEMES.push(
  (() => { const t = themeDerive('indigo-teal-sand', 'Indigo + teal + sand', 'indigo',
      themeMix(themeRowHue(HUE_TEAL, '#8EA9A4'), themeInspHue(themeById('sand')!.accent), { 'highlight': '#584538', 'chip-faint': '#62636E' }), 'patterns');
    t.hues = [{ name: 'Teal', scale: HUE_TEAL, job: 'step row, plot tabs' }, { name: 'Sand', scale: themeById('sand')!.accent, job: 'inspector, highlights' }]; return t; })(),
  (() => { const t = themeDerive('spruce-plum-cream', 'Spruce + plum + cream', 'spruce',
      themeMix(themeRowHue(themeById('plum')!.accent, '#A99A9C'), themeInspHue(HUE_CREAM), { 'highlight': '#753857', 'chip-faint': '#5A6869' }), 'patterns');
    t.hues = [{ name: 'Plum', scale: themeById('plum')!.accent, job: 'step row, plot tabs, highlights' }, { name: 'Cream', scale: HUE_CREAM, job: 'inspector' }]; return t; })(),
  { id: 'slate-apricot', name: 'Slate + apricot', group: 'patterns',
    gray: themeById('slate-frame')!.gray, accent: themeById('slate-frame')!.accent,
    hues: [{ name: 'Apricot', scale: HUE_APRICOT, job: 'step row, plot tabs, highlights, logo' }],
    chrome: themeMix({ 'ink-hover': '#2B333D', 'ink-press': '#3E4650', 'primary': '@accent-9', 'primary-hover': '@accent-10', 'primary-press': '#1F4369',
      'step-done': '@accent-3', 'step-done-line': '@accent-6', 'step-current': '@accent-4', 'highlight': '#A04F35', 'top-bg': '#1E2A38',
      'top-surface': '#2E3B4B', 'top-line': '#46546A', 'top-line-hover': '#77859A', 'top-ink': '#F3F6FA', 'top-ink-2': '#C9D3DF',
      'top-muted': '#BDC8D6', 'top-faint': '#7F8C9D', 'top-field': '#9DA9B8', 'top-on': '#F3F6FA', 'top-dis': '#5F6B7B',
      'top-dis-line': '#526073', 'top-accent': '#9DBBE0', 'top-accent-soft': '#2F3E52', 'top-accent-ink': '#D6E3F3', 'top-on-accent': '#1E2A38',
      'top-mark': '#F3C9AB', 'top-link': '#C9D3DF', 'top-primary': '#F3F6FA', 'top-primary-hover': '#D9E1EB', 'top-on-primary': '#162B44',
      'top-run': '#79BBE0', 'top-run-soft': '#284556', 'top-run-ink': '#CAE3F2', 'top-ok': '#85C48D', 'top-danger': '#F59094', 'top-warn': '#F2C46A',
      'top-view': '#A9B3BD', 'top-view-ink': '#E1E6ED', 'top-badge': '#F3F6FA', 'top-on-badge': '#1E2A38', 'top-track': '#46546A' },
      themeRowHue(HUE_APRICOT, '#AC9C92'), themeInspHue(themeById('slate-frame')!.accent)) }
);

/** Every custom property of a theme, without the --sc- prefix: ladders, then aliases, chrome defaults, surface roles, the theme's
 *  own overrides and the pinned plot tokens; '@name' references resolved. An unknown id gives Graphite (THEMES[0]). */
export function themeVars(id: string): Record<string, string> {
  const t = themeById(id) || THEMES[0];
  const v: Chrome = {};
  const out: Record<string, string> = {};
  for (let i = 0; i < 12; i++) {
    v['gray-' + (i + 1)] = t.gray[i];
    v['accent-' + (i + 1)] = t.accent[i];
  }
  [THEME_ALIAS, THEME_CHROME, THEME_SURFACE, t.chrome, THEME_PINNED].forEach((m) => {
    Object.keys(m).forEach((k) => {
      v[k] = m[k];
    });
  });
  Object.keys(v).forEach((k) => {
    let x = v[k];
    let n = 0;
    while (x.charAt(0) === '@' && n++ < 8) x = v[x.slice(1)];
    out[k] = x;
  });
  return out;
}

/** The theme as an inline style declaration list: "--sc-x:v;..." */
export function themeStyle(id: string): string {
  const v = themeVars(id);
  return Object.keys(v)
    .map((k) => '--sc-' + k + ':' + v[k] + ';')
    .join('');
}

export interface ThumbBlock {
  tip: string;
  style: string;
}
/* Layout thumbnail for a theme picker card: top bar (logo mark), rail (current item), step row (a done and the current chip), workspace with
   the plot card (white, its tab strip on top) and the inspector (tab strip, content), each in the theme's colours. Blocks are absolute, in % of the card. */
export function themeThumb(id: string): ThumbBlock[] {
  const v = themeVars(id);
  const B = 'position:absolute;display:block;box-sizing:border-box;';
  const tabs = v['insp-tabs-bg'] === 'transparent' ? v['insp-bg'] : v['insp-tabs-bg'];
  return [
    { tip: 'Top bar', style: B + 'left:0;top:0;right:0;height:10px;background:' + v['top-bg'] + ';border-bottom:1px solid ' + v['top-edge'] + ';' },
    { tip: 'Logo mark', style: B + 'left:5px;top:3px;width:4px;height:4px;border-radius:50%;background:' + v['top-mark'] + ';' },
    { tip: 'Rail', style: B + 'left:0;top:10px;bottom:0;width:10%;background:' + v['rail-bg'] + ';border-right:1px solid ' + v['rail-line'] + ';' },
    { tip: 'Current section', style: B + 'left:2%;top:13px;width:6%;height:7px;border-radius:1px;background:' + v['rail-active-bg'] + ';' },
    { tip: 'Step row', style: B + 'left:10%;top:10px;right:0;height:10px;background:' + v['steprow-bg'] + ';border-bottom:1px solid ' + v['steprow-line'] + ';' },
    { tip: 'Done step', style: B + 'left:13%;top:12px;width:10%;height:6px;border-radius:1px;background:' + v['chip-done-bg'] + ';border:1px solid ' + v['chip-done-line'] + ';' },
    { tip: 'Current step', style: B + 'left:25%;top:12px;width:10%;height:6px;border-radius:1px;background:' + v['chip-current-bg'] + ';border:1px solid ' + v['chip-current-line'] + ';' },
    { tip: 'Workspace', style: B + 'left:10%;top:20px;right:30%;bottom:0;background:' + v['work-bg'] + ';' },
    { tip: 'Plot', style: B + 'left:calc(10% + 4px);top:24px;right:calc(30% + 4px);bottom:4px;border-radius:2px;background:#FFFFFF;border:1px solid ' + v['line-soft'] + ';' },
    { tip: 'Plot tabs', style: B + 'left:calc(10% + 5px);top:25px;right:calc(30% + 5px);height:5px;background:' + v['plottabs-bg'] + ';border-bottom:1px solid ' + v['plottabs-line'] + ';' },
    { tip: 'Inspector', style: B + 'right:0;top:20px;bottom:0;width:30%;background:' + v['insp-bg'] + ';border-left:1px solid ' + v['line-soft'] + ';' },
    { tip: 'Inspector tabs', style: B + 'right:0;top:20px;width:calc(30% - 1px);height:7px;background:' + tabs + ';border-bottom:1px solid ' + v['insp-tabs-line'] + ';' },
  ];
}
