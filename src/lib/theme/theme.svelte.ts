// The chosen theme (Settings → Appearance). The theme's custom properties go on <html> (inline, so they win over the :root
// defaults in tokens.css and every component inherits them). The choice is kept in localStorage `sclab.theme` (theme id; empty
// or unknown = DEFAULT_THEME); when storage is off it lasts the session.
import { DEFAULT_THEME, THEME_KEY, themeById, themeVars } from './themes';

function load(): string {
  try {
    const id = window.localStorage.getItem(THEME_KEY);
    return themeById(id) ? (id as string) : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function save(id: string) {
  try {
    window.localStorage.setItem(THEME_KEY, id);
  } catch {
    /* storage off: the choice lasts this session */
  }
}

/** Put every custom property of the theme on the root element. */
export function applyTheme(id: string, root: HTMLElement = document.documentElement) {
  const v = themeVars(id);
  for (const k of Object.keys(v)) root.style.setProperty('--sc-' + k, v[k]);
  root.dataset.theme = id;
}

class ThemeState {
  id = $state(DEFAULT_THEME);

  /** Read the saved choice and apply it. Called once, before the first mount, so the first paint is already themed. */
  init() {
    this.id = load();
    applyTheme(this.id);
  }

  set(id: string) {
    if (!themeById(id) || id === this.id) return;
    this.id = id;
    applyTheme(id);
    save(id);
  }
}

export const theme = new ThemeState();
