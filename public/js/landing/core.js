/* Shared motion state: one animation loop, one smoothed scroll value, one resize hook. */

export const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const finePointer = window.matchMedia('(pointer: fine)').matches;

export const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
export const lerp = (a, b, t) => a + (b - a) * t;

/* y is the smoothed scroll position that all scroll-driven motion reads.
   velocity is px moved this frame; direction is 1 when scrolling down. */
export const scroll = { y: window.scrollY, velocity: 0, direction: 1 };

const frameCallbacks = new Set();
const resizeCallbacks = new Set();

export function onFrame(callback) { frameCallbacks.add(callback); }
export function onResize(callback) { resizeCallbacks.add(callback); }

let lastTime = performance.now();

function loop(now) {
  const dt = Math.min((now - lastTime) / 16.667, 3);
  lastTime = now;
  const previous = scroll.y;
  const target = window.scrollY;
  scroll.y = reduce ? target : lerp(scroll.y, target, 1 - Math.pow(0.88, dt));
  scroll.velocity = scroll.y - previous;
  if (Math.abs(target - scroll.y) > 0.5) scroll.direction = target > scroll.y ? 1 : -1;
  frameCallbacks.forEach((callback) => callback(dt, now));
  requestAnimationFrame(loop);
}

export function startLoop() {
  requestAnimationFrame(loop);

  let pending = false;
  const runResize = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; resizeCallbacks.forEach((callback) => callback()); });
  };
  window.addEventListener('resize', runResize);
  if ('ResizeObserver' in window) new ResizeObserver(runResize).observe(document.body);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(runResize);
}

/* Document-space top of an element, independent of the current scroll. */
export function pageTop(element) {
  return element.getBoundingClientRect().top + window.scrollY;
}
