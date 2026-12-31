/* Pinned scroll scenes. Each section is made tall, its content sticks, and scroll progress drives the motion. */
import { reduce, clamp, scroll, onFrame, onResize, pageTop } from './core.js';

function countUp(element) {
  const target = Number(element.dataset.count);
  const started = performance.now();
  function tick(now) {
    const t = Math.min((now - started) / 1300, 1);
    element.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function initHow() {
  const section = document.getElementById('how');
  if (!section || !section.querySelector('.pane')) return;
  const panes = Array.from(section.querySelectorAll('.pane'));
  const items = Array.from(section.querySelectorAll('.how-nav li'));
  const nav = section.querySelector('.how-nav');
  const counter = section.querySelector('[data-count]');
  const count = panes.length;
  let top = 0;
  let span = 1;
  let current = -1;
  let counted = false;

  section.classList.add('is-pinned');
  function measure() {
    section.style.height = `${window.innerHeight * (count + 1)}px`;
    top = pageTop(section);
    span = section.offsetHeight - window.innerHeight;
  }
  measure();
  onResize(measure);

  onFrame(() => {
    const progress = clamp((scroll.y - top) / span);
    const position = progress * count;
    panes.forEach((pane, i) => {
      const local = position - i;
      const enter = i === 0 ? 1 : clamp(local / 0.32);
      const exit = i === count - 1 ? 0 : clamp((local - 0.68) / 0.32);
      const visible = enter * (1 - exit);
      const shift = (1 - enter) * 110 - exit * 110;
      const tilt = (1 - enter) * 5 - exit * 5;
      pane.style.opacity = visible.toFixed(3);
      pane.style.transform = `translate3d(0, ${shift.toFixed(1)}px, 0) rotate(${tilt.toFixed(2)}deg) scale(${(0.94 + 0.06 * visible).toFixed(3)})`;
      pane.style.pointerEvents = visible > 0.6 ? 'auto' : 'none';
      pane.style.zIndex = String(Math.round(visible * 10));
    });

    const index = clamp(Math.floor(position), 0, count - 1);
    if (index !== current) {
      current = index;
      panes.forEach((pane, i) => pane.classList.toggle('is-current', i === index));
      items.forEach((item, i) => item.classList.toggle('is-active', i === index));
      if (index === count - 1 && counter && !counted) { counted = true; countUp(counter); }
    }
    nav.style.setProperty('--rail', ((current + 1) / count).toFixed(3));
  });
}

function initFeatures() {
  const section = document.getElementById('features');
  if (!section) return;
  const track = section.querySelector('.feat-track');
  const bar = section.querySelector('.feat-progress i');
  const cards = Array.from(section.querySelectorAll('.fcard'));
  let top = 0;
  let distance = 1;

  section.classList.add('is-pinned');
  function measure() {
    track.style.transform = 'none';
    distance = Math.max(1, track.scrollWidth - window.innerWidth);
    section.style.height = `${distance + window.innerHeight}px`;
    top = pageTop(section);
  }
  measure();
  onResize(measure);

  onFrame(() => {
    const progress = clamp((scroll.y - top) / distance);
    track.style.transform = `translate3d(${(-progress * distance).toFixed(1)}px, 0, 0)`;
    bar.style.transform = `scaleX(${progress.toFixed(4)})`;
    const lean = clamp(scroll.velocity * 0.18, -4, 4).toFixed(2);
    cards.forEach((card) => { card.style.rotate = `${lean}deg`; });
  });
}

export function initPinned() {
  if (reduce) return;
  initHow();
  initFeatures();
}
