/* BakBak.ai landing page entry. Wires the motion modules together. */
import { reduce, startLoop } from './core.js';
import { initChrome } from './chrome.js';
import { splitChars } from './split.js';
import { runPreloader } from './preloader.js';
import { initCursor } from './cursor.js';
import { initMagnetic, initRollingButtons, initTilt, initBars } from './interactions.js';
import { initHero } from './hero.js';
import { initMarquees } from './marquee.js';
import { initPinned } from './pinned.js';
import { initReveal } from './reveal.js';
import { initDemo } from './demo.js';
import { initOccasions } from './occasions.js';

const root = document.documentElement;
root.classList.toggle('reduce', reduce);

document.querySelectorAll('[data-split="chars"]').forEach((element) => splitChars(element));
initBars();
initRollingButtons();
initReveal();
initHero();
initMarquees();
initPinned();
initDemo();
initOccasions();
initTilt();
initMagnetic();
initCursor();
initChrome();
startLoop();
runPreloader();
