import '../src/styles/tokens.css';
import '../src/styles/base.css';
import { mount } from 'svelte';
import Scatter3DBench from './Scatter3DBench.svelte';

mount(Scatter3DBench, { target: document.getElementById('app')! });
