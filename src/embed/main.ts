// The embed's entry (embed.html): the fonts and tokens, then the embed. No Pyodide, no worker, no app shell.
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '../styles/tokens.css';
import './embed.css';
import { mount } from 'svelte';
import Embed from './Embed.svelte';
import { devFetch } from './devFixtures';

mount(Embed, { target: document.getElementById('embed')!, props: { fetchImpl: devFetch() } });
