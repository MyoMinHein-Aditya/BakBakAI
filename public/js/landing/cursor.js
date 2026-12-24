/* Custom cursor: a dot that tracks the pointer and a ring that trails it.
   Elements can opt into a label with data-cursor="text". Only for fine pointers. */
import { reduce, finePointer, lerp, onFrame } from './core.js';

export function initCursor() {
  if (!finePointer || reduce) return;
  const cursor = document.getElementById('cursor');
  if (!cursor) return;
  const dot = cursor.querySelector('.cursor-dot');
  const ring = cursor.querySelector('.cursor-ring');
  const label = cursor.querySelector('.cursor-label');

  document.documentElement.classList.add('has-cursor');

  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  let ringX = x;
  let ringY = y;

  window.addEventListener('pointermove', (event) => {
    if (!cursor.classList.contains('is-visible')) {
      ringX = event.clientX;
      ringY = event.clientY;
      cursor.classList.add('is-visible');
    }
    x = event.clientX;
    y = event.clientY;

    const target = event.target.closest ? event.target.closest('[data-cursor], a, button') : null;
    const text = target ? target.dataset.cursor : '';
    label.textContent = text || '';
    cursor.classList.toggle('has-label', Boolean(text));
    cursor.classList.toggle('is-link', Boolean(target) && !text);
  });

  document.addEventListener('pointerleave', () => cursor.classList.remove('is-visible'));
  document.addEventListener('pointerenter', () => cursor.classList.add('is-visible'));

  onFrame(() => {
    ringX = lerp(ringX, x, 0.18);
    ringY = lerp(ringY, y, 0.18);
    dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    ring.style.transform = `translate3d(${ringX}px, ${ringY}px, 0)`;
  });
}
