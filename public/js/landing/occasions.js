/* Landing page: occasion cards, featured demos and the language showcase, all from one catalog. */
import { mountVoiceDemo, voiceAvailable, voiceUrl, playClip, claimAudio, stopAudio } from '../parties/voice-demo.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderCards(grid, occasions) {
  grid.replaceChildren(...occasions.map((occasion, index) => {
    const card = el('a', 'occ-card');
    card.href = `/parties/${occasion.slug}`;
    const art = el('span', 'occ-art');
    art.innerHTML = occasion.art; /* Our own SVG from the build, never user input. */
    const body = el('span', 'occ-body');
    body.append(
      el('i', '', String(index + 1).padStart(2, '0')),
      el('strong', '', occasion.name),
      el('span', '', occasion.blurb),
      el('em', '', occasion.preview),
      el('b', '', 'Explore demo →'),
    );
    card.append(art, body);
    return card;
  }));
}

function renderFeatured(tabs, stage, occasions, languages) {
  const featured = occasions.filter((occasion) => occasion.demo);
  const press = (slug) => tabs.querySelectorAll('button').forEach((tab) => tab.setAttribute('aria-pressed', String(tab.dataset.slug === slug)));
  function show(occasion) {
    stopAudio();
    press(occasion.slug);
    mountVoiceDemo(stage, occasion.demo, languages, { onClose: () => press(null) }).start();
  }
  tabs.replaceChildren(...featured.map((occasion) => {
    const tab = el('button', 'vd-chip', occasion.name);
    tab.type = 'button';
    tab.dataset.slug = occasion.slug;
    tab.setAttribute('aria-pressed', 'false');
    tab.addEventListener('click', () => show(occasion));
    return tab;
  }));
}

async function renderLanguages(list, status, greetings) {
  const available = await voiceAvailable();
  status.textContent = available
    ? 'Tap a language to hear BakBak.ai’s voice greet a guest.'
    : 'Voice is not configured on this server, so greetings are shown as text.';

  list.replaceChildren(...greetings.map((greeting) => {
    const item = el('li', 'lang-card');
    const text = el('p', '', greeting.text);
    text.lang = greeting.code;
    item.append(el('strong', '', greeting.native), el('small', '', greeting.name), text);
    if (!available) return item;

    const button = el('button', 'lang-play', 'Play');
    button.type = 'button';
    button.setAttribute('aria-label', `Play ${greeting.name} greeting`);
    button.addEventListener('click', async () => {
      if (button.textContent === 'Stop') return stopAudio();
      const signal = claimAudio(() => { button.textContent = 'Play'; });
      button.textContent = 'Stop';
      const result = await playClip(voiceUrl('languages', 'greeting', greeting.code, 'hello'), signal);
      if (result === 'stopped') return;
      button.textContent = 'Play';
      if (result === 'failed') status.textContent = `The ${greeting.name} audio did not load. Please try again.`;
    });
    item.appendChild(button);
    return item;
  }));
}

export async function initOccasions() {
  const grid = document.getElementById('occ-grid');
  if (!grid) return;
  let catalog;
  try {
    const response = await fetch('/parties/catalog.json');
    if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
    catalog = await response.json();
  } catch (error) {
    console.error(error);
    grid.replaceChildren(el('p', '', 'The occasions could not be loaded. Please refresh the page.'));
    return;
  }
  renderCards(grid, catalog.occasions);
  renderFeatured(document.getElementById('featured-tabs'), document.getElementById('featured-demo'), catalog.occasions, catalog.callLanguages);
  renderLanguages(document.getElementById('lang-list'), document.getElementById('lang-status'), catalog.greetings);
}
