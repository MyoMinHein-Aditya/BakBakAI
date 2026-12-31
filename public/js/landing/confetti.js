/* A burst of paper pieces from a point on screen, driven by the Web Animations API. */
import { reduce } from './core.js';

const COLORS = ['#721c2a', '#0c0c0d', '#f5f4ef', '#e3bcc3', '#ffffff', '#a9a8a2'];

export function burst(originX, originY) {
  if (reduce) return;
  for (let i = 0; i < 56; i++) {
    const piece = document.createElement('i');
    const size = 6 + Math.random() * 8;
    piece.style.cssText = `position:fixed;left:${originX}px;top:${originY}px;width:${size}px;height:${size * (Math.random() > 0.5 ? 0.45 : 1)}px;` +
      `background:${COLORS[i % COLORS.length]};border-radius:${Math.random() > 0.7 ? '50%' : '2px'};z-index:250;pointer-events:none;`;
    document.body.appendChild(piece);

    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const power = 140 + Math.random() * 300;
    const dx = Math.cos(angle) * power;
    const dy = Math.sin(angle) * power;
    const spin = (Math.random() - 0.5) * 900;
    const animation = piece.animate([
      { transform: 'translate(0, 0) rotate(0deg)', opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) rotate(${spin * 0.6}deg)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx * 1.15}px, ${dy + 340}px) rotate(${spin}deg)`, opacity: 0 }
    ], { duration: 1500 + Math.random() * 700, easing: 'cubic-bezier(.2,.7,.3,1)' });
    animation.onfinish = () => piece.remove();
  }
}
