/* Small pointer interactions: magnetic buttons, rolling button labels, card tilt, voice bars. */
import { reduce, finePointer } from './core.js';

export function initMagnetic() {
  if (!finePointer || reduce) return;
  document.querySelectorAll('[data-magnetic]').forEach((element) => {
    const strength = Number(element.dataset.magnetic) || 0.3;
    element.addEventListener('pointermove', (event) => {
      const rect = element.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      element.style.translate = `${dx * strength}px ${dy * strength}px`;
    });
    element.addEventListener('pointerleave', () => { element.style.translate = ''; });
  });
}

/* Wraps a button's label in two stacked copies so it can roll on hover. */
export function setLabel(button, text) {
  let roll = button.querySelector('.roll');
  if (!roll) {
    roll = document.createElement('span');
    roll.className = 'roll';
    const top = document.createElement('span');
    top.className = 'roll-a';
    const bottom = document.createElement('span');
    bottom.className = 'roll-b';
    bottom.setAttribute('aria-hidden', 'true');
    roll.append(top, bottom);
    button.textContent = '';
    button.appendChild(roll);
  }
  roll.querySelector('.roll-a').textContent = text;
  roll.querySelector('.roll-b').textContent = text;
}

export function initRollingButtons() {
  document.querySelectorAll('.btn').forEach((button) => setLabel(button, button.textContent.trim()));
}

export function initTilt() {
  if (!finePointer || reduce) return;
  document.querySelectorAll('[data-tilt]').forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const rect = card.getBoundingClientRect();
      const px = (event.clientX - rect.left) / rect.width - 0.5;
      const py = (event.clientY - rect.top) / rect.height - 0.5;
      card.style.setProperty('--ry', `${px * 10}deg`);
      card.style.setProperty('--rx', `${-py * 10}deg`);
    });
    card.addEventListener('pointerleave', () => {
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    });
  });
}

/* Fills every [data-bars="n"] with n voice bars that each pulse on their own beat. */
export function initBars() {
  document.querySelectorAll('[data-bars]').forEach((container) => {
    const count = Number(container.dataset.bars);
    for (let i = 0; i < count; i++) {
      const bar = document.createElement('span');
      bar.style.setProperty('--bd', `${(-Math.random() * 1.4).toFixed(2)}s`);
      bar.style.setProperty('--bs', `${(1 + Math.random() * 0.9).toFixed(2)}s`);
      container.appendChild(bar);
    }
  });
}
