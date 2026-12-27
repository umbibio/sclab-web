// The embed's entry (embed.html): the fonts and tokens, then the embed. No Pyodide, no worker, no app shell.
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '../styles/tokens.css';
import './embed.css';
import { mount } from 'svelte';
import { DEFAULT_THEME, themeVars } from '../lib/theme/themes';
import Embed from './Embed.svelte';
import { devFetch } from './devFixtures';

// the app's default theme (its accent, grays and plot colors), as the mocks draw it; set through CSSOM (the CSP allows no
// inline style element); the embed has no theme choice
const vars = themeVars(DEFAULT_THEME);
for (const k of Object.keys(vars)) document.documentElement.style.setProperty(`--sc-${k}`, vars[k]);

mount(Embed, { target: document.getElementById('embed')!, props: { fetchImpl: devFetch() } });
