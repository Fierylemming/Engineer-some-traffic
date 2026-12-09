/**
 * Entry point: styles + fonts, then the app.
 * The app itself lives in app.js so it can be imported by the smoke test
 * without dragging CSS through Node.
 */
import '@fontsource/oswald/latin-400.css';
import '@fontsource/oswald/latin-500.css';
import '@fontsource/oswald/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import './styles/main.css';

import { init } from './app.js';

document.documentElement.classList.add('js');

const boot = () => {
  try {
    init();
  } catch (error) {
    document.documentElement.classList.remove('js');
    console.error('[portfolio] failed to start', error);
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
