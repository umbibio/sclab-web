import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles/tokens.css';
import './styles/base.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { theme } from './lib/theme/theme.svelte';

// the saved theme goes on <html> before anything renders, so the first paint is already themed
theme.init();

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
