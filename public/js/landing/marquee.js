/* Infinite marquee bands. Scrolling speeds them up and skews them; reversing scroll reverses the push. */
import { reduce, clamp, scroll, onFrame, onResize } from './core.js';

export function initMarquees() {
  if (reduce) return;
  document.querySelectorAll('[data-marquee]').forEach((band) => {
    const track = band.querySelector('.marquee-track');
    const group = track.firstElementChild;
    const base = Number(band.dataset.marquee) || 1;
    const sign = Math.sign(base);
    let groupWidth = 1;
    let x = 0;

    function fill() {
      while (track.children.length > 1) track.lastElementChild.remove();
      groupWidth = group.getBoundingClientRect().width || 1;
      const copies = Math.ceil((window.innerWidth * 1.4) / groupWidth) + 1;
      for (let i = 0; i < copies; i++) {
        const clone = group.cloneNode(true);
        clone.setAttribute('aria-hidden', 'true');
        track.appendChild(clone);
      }
    }
    fill();
    onResize(fill);

    onFrame((dt) => {
      x -= (base * 1.4 + scroll.velocity * 0.45 * sign) * dt;
      if (x <= -groupWidth) x += groupWidth;
      if (x >= 0) x -= groupWidth;
      const skew = clamp(scroll.velocity * 0.3 * sign, -9, 9);
      track.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0) skewX(${(-skew).toFixed(2)}deg)`;
    });
  });
}
