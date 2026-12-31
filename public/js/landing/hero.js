/* Hero motion: letters that lift away from the pointer, scroll parallax, draggable cards. */
import { reduce, finePointer, clamp, lerp, scroll, onFrame } from './core.js';

function initLetterWave(hero) {
  if (!finePointer || reduce) return;
  const masks = Array.from(hero.querySelectorAll('.hero-title .mask')).map((element) => ({ element, value: 0 }));
  let pointerX = -9999;
  let pointerY = -9999;
  hero.addEventListener('pointermove', (event) => { pointerX = event.clientX; pointerY = event.clientY; });
  hero.addEventListener('pointerleave', () => { pointerX = -9999; pointerY = -9999; });

  onFrame(() => {
    if (scroll.y > window.innerHeight) return;
    masks.forEach((item) => {
      const rect = item.element.parentElement.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const distance = Math.hypot(pointerX - centerX, pointerY - centerY);
      const target = clamp(1 - distance / 240);
      item.value = lerp(item.value, target, 0.14);
      const lean = centerX < pointerX ? 1 : -1;
      item.element.style.translate = `0 ${(-item.value * 0.16).toFixed(3)}em`;
      item.element.style.rotate = `${(item.value * lean * 7).toFixed(2)}deg`;
    });
  });
}

function initParallax(hero) {
  if (reduce) return;
  const title = hero.querySelector('.hero-title');
  const layers = Array.from(hero.querySelectorAll('[data-depth]'));
  onFrame(() => {
    if (scroll.y > window.innerHeight * 1.3) return;
    title.style.setProperty('--ty', `${(scroll.y * -0.14).toFixed(1)}px`);
    layers.forEach((layer) => layer.style.setProperty('--py', `${(scroll.y * Number(layer.dataset.depth)).toFixed(1)}px`));
  });
}

function makeDraggable(element) {
  let offsetX = 0;
  let offsetY = 0;
  let velocityX = 0;
  let velocityY = 0;
  let dragging = false;
  let startX = 0;
  let startY = 0;

  const apply = () => {
    element.style.setProperty('--dx', `${offsetX.toFixed(1)}px`);
    element.style.setProperty('--dy', `${offsetY.toFixed(1)}px`);
  };

  element.addEventListener('pointerdown', (event) => {
    dragging = true;
    element.setPointerCapture(event.pointerId);
    startX = event.clientX - offsetX;
    startY = event.clientY - offsetY;
    element.classList.add('is-dragging');
  });
  element.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const nextX = event.clientX - startX;
    const nextY = event.clientY - startY;
    velocityX = nextX - offsetX;
    velocityY = nextY - offsetY;
    offsetX = nextX;
    offsetY = nextY;
    apply();
  });
  const release = () => { dragging = false; element.classList.remove('is-dragging'); };
  element.addEventListener('pointerup', release);
  element.addEventListener('pointercancel', release);

  onFrame(() => {
    if (dragging || (Math.abs(velocityX) < 0.1 && Math.abs(velocityY) < 0.1)) return;
    offsetX += velocityX;
    offsetY += velocityY;
    velocityX *= 0.93;
    velocityY *= 0.93;
    apply();
  });
}

export function initHero() {
  const hero = document.querySelector('.hero');
  if (!hero) return;
  initLetterWave(hero);
  initParallax(hero);
  if (finePointer && !reduce) hero.querySelectorAll('[data-drag]').forEach(makeDraggable);
}
