/* Loading screen: counts to 100, waits for fonts, then lifts away and starts the hero. */
import { reduce } from './core.js';

const root = document.documentElement;

function reveal(preloader) {
  root.classList.remove('is-loading');
  root.classList.add('is-ready');
  if (preloader) preloader.hidden = true;
}

export function runPreloader() {
  return new Promise((resolve) => {
    const preloader = document.getElementById('preloader');
    const counter = document.getElementById('pre-num');

    if (!preloader || !counter || reduce) {
      reveal(preloader);
      resolve();
      return;
    }

    const minimum = 1900;
    const hardLimit = 4500;
    const started = performance.now();
    let fontsReady = false;
    let finished = false;

    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { fontsReady = true; });
    else fontsReady = true;

    function leave() {
      finished = true;
      counter.textContent = '100';
      preloader.classList.add('is-fading');
      setTimeout(() => preloader.classList.add('is-done'), 200);
      setTimeout(() => root.classList.add('is-ready'), 700);
      setTimeout(() => { reveal(preloader); resolve(); }, 1220);
    }

    function step(now) {
      if (finished) return;
      const elapsed = now - started;
      const t = Math.min(elapsed / minimum, 1);
      let progress = 1 - Math.pow(1 - t, 3);
      const stalled = !fontsReady && elapsed < hardLimit;
      if (stalled) progress = Math.min(progress, 0.94);
      counter.textContent = String(Math.round(progress * 100));
      if (progress >= 1 && !stalled) leave();
      else requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
}
