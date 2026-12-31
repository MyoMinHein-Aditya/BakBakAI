/* Occasion page entry: the landing page's motion, plus a demo that stays hidden until asked for. */
import { reduce, startLoop } from '../landing/core.js';
import { splitChars } from '../landing/split.js';
import { initCursor } from '../landing/cursor.js';
import { initMagnetic, initRollingButtons, initBars } from '../landing/interactions.js';
import { initHero } from '../landing/hero.js';
import { initReveal } from '../landing/reveal.js';
import { initChrome } from '../landing/chrome.js';
import { mountVoiceDemo } from './voice-demo.js';

const root = document.documentElement;
root.classList.add('js');
root.classList.toggle('reduce', reduce);

document.querySelectorAll('[data-split="chars"]').forEach((element) => splitChars(element));
initBars();
initRollingButtons();
initReveal();
initHero();
initMagnetic();
initCursor();
initChrome();
startLoop();
root.classList.add('is-ready');

const data = JSON.parse(document.getElementById('party-data').textContent);
const section = document.getElementById('demo');
const opener = document.querySelector('[data-play-demo]');
let demo = null;

function open() {
  section.hidden = false;
  opener.setAttribute('aria-expanded', 'true');
  demo ??= mountVoiceDemo(document.getElementById('voice-demo'), data.demo, data.languages, { onClose: close });
  section.scrollIntoView();
}

function close() {
  demo = null;
  section.hidden = true;
  opener.setAttribute('aria-expanded', 'false');
  opener.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

opener.addEventListener('click', () => {
  open();
  demo.start();
});

/* A shared link to #demo counts as asking for it. */
if (location.hash === '#demo') open();
