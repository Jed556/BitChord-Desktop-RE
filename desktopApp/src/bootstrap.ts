import { mount } from 'svelte';
import App from './App.svelte';
import './styles/global.css';
import './desktop/desktop.css';
import './styles/desktop.css';
import './desktop/glass.css';

export function mountApplication() {
  const target = document.getElementById('app');
  if (!target) throw new Error('The application root is missing');
  return mount(App, { target });
}
