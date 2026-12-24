/* BakBak.ai landing page entry. Wires the motion modules together. */
import { reduce, clamp, scroll, onFrame, startLoop } from './core.js';
import { splitChars } from './split.js';
import { runPreloader } from './preloader.js';
import { initCursor } from './cursor.js';
import { initMagnetic, initRollingButtons, initTilt, initBars } from './interactions.js';
import { initHero } from './hero.js';
import { initMarquees } from './marquee.js';
import { initPinned } from './pinned.js';
import { initReveal } from './reveal.js';
import { initDemo } from './demo.js';
import { initHowStage } from './how.js';

const root = document.documentElement;
root.classList.toggle('reduce', reduce);

function initChrome() {
  const header = document.getElementById('top');
  const progress = document.getElementById('progress');
  let lastY = window.scrollY;

  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    header.classList.toggle('is-scrolled', y > 8);
    header.classList.toggle('is-hidden', y > lastY && y > 480);
    lastY = y;
  }, { passive: true });

  if (reduce) return;
  onFrame(() => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.transform = `scaleX(${clamp(scroll.y / Math.max(max, 1)).toFixed(4)})`;
  });
}

document.querySelectorAll('[data-split="chars"]').forEach((element) => splitChars(element));
initBars();
initRollingButtons();
initReveal();
initHero();
initHowStage();
initMarquees();
initPinned();
initDemo();
initTilt();
initMagnetic();
initCursor();
initChrome();
startLoop();
runPreloader();
