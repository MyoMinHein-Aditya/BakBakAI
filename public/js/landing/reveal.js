/* Scroll reveals: fade-ups, split-text headings, and the scrubbed closing headline. */
import { reduce, clamp, onFrame } from './core.js';
import { splitWords, splitScrub } from './split.js';

function observeReveals() {
  const targets = document.querySelectorAll('[data-reveal], [data-split="words"], [data-trigger]');
  if (reduce || !('IntersectionObserver' in window)) {
    targets.forEach((element) => element.classList.add('is-in'));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.2, rootMargin: '0px 0px -6% 0px' });
  targets.forEach((element) => observer.observe(element));
}

/* Words light up one by one as the headline crosses the middle of the screen. */
function initScrub() {
  const headline = document.querySelector('[data-scrub]');
  if (!headline) return;
  const words = splitScrub(headline);
  if (reduce) return;
  onFrame(() => {
    const rect = headline.getBoundingClientRect();
    const viewport = window.innerHeight;
    const progress = clamp((viewport * 0.85 - rect.top) / (viewport * 0.5 + rect.height * 0.6));
    words.forEach((word, i) => {
      const lit = clamp(progress * words.length * 1.1 - i);
      word.style.opacity = (0.13 + 0.87 * lit).toFixed(2);
    });
  });
}

export function initReveal() {
  document.querySelectorAll('[data-split="words"]').forEach(splitWords);
  initScrub();
  observeReveals();
}
