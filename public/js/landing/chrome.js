/* Header behaviour and the scroll progress bar, shared by the landing and occasion pages. */
import { reduce, clamp, scroll, onFrame } from './core.js';

export function initChrome() {
  const header = document.getElementById('top');
  const progress = document.getElementById('progress');
  let lastY = window.scrollY;

  /* Hover opens the menu with a pointer; the button does it for touch. */
  const pill = header.querySelector('.nav-pill');
  const toggle = header.querySelector('.nav-toggle');
  const setOpen = (open) => {
    pill.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => setOpen(!pill.classList.contains('is-open')));
  pill.addEventListener('click', (event) => { if (event.target.closest('a')) setOpen(false); });
  document.addEventListener('click', (event) => { if (!pill.contains(event.target)) setOpen(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });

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
