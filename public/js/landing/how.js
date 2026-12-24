/* Interactive "How it works" stage: click or auto-play through three steps, cursor-reactive glow. */
export function initHowStage() {
  const section = document.getElementById('how');
  if (!section) return;
  const steps = Array.from(section.querySelectorAll('.step'));
  const panels = Array.from(section.querySelectorAll('.kpanel'));
  const badge = document.getElementById('kbadge');
  const stage = document.getElementById('kstage');
  const auto = document.getElementById('how-auto');
  const num = document.getElementById('kcount-n');
  const pct = document.getElementById('kcount-pct');
  const bar = document.getElementById('kcount-bar');
  const labels = ['01 / Guest list', '02 / Live call', '03 / RSVPs'];
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let current = 0;
  let playing = !reduce;
  let timer = null;
  let counting = null;

  const eq = section.querySelector('.eq');
  for (let i = 0; i < 28; i += 1) {
    const bit = document.createElement('span');
    bit.style.animationDelay = `${(i * 0.07) % 0.9}s`;
    eq.appendChild(bit);
  }

  function count() {
    clearInterval(counting);
    let value = 84;
    bar.style.width = '56%';
    counting = setInterval(() => {
      value = Math.min(value + 2, 112);
      num.textContent = String(value);
      pct.textContent = `${Math.round((value / 148) * 100)}% in`;
      if (value === 112) clearInterval(counting);
    }, 28);
    setTimeout(() => { bar.style.width = '76%'; }, 60);
  }

  function show(index) {
    current = index;
    steps.forEach((step, i) => {
      step.classList.toggle('is-active', i === index);
      step.setAttribute('aria-selected', String(i === index));
      const fill = step.querySelector('.step-bar i');
      fill.style.animation = 'none';
      void fill.offsetWidth;
      fill.style.animation = '';
    });
    panels.forEach((panel, i) => panel.classList.toggle('is-active', i === index));
    badge.textContent = labels[index];
    if (index === 2) count();
  }

  function stop() { clearInterval(timer); }
  function start() {
    stop();
    section.classList.toggle('is-paused', !playing);
    if (playing) timer = setInterval(() => show((current + 1) % steps.length), 4800);
  }

  steps.forEach((step, i) => step.addEventListener('click', () => { show(i); start(); }));
  auto.addEventListener('click', () => {
    playing = !playing;
    auto.textContent = playing ? 'Auto-play: on' : 'Auto-play: off';
    auto.setAttribute('aria-pressed', String(playing));
    start();
  });

  stage.addEventListener('mousemove', (event) => {
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    stage.style.setProperty('--mx', `${x}px`);
    stage.style.setProperty('--my', `${y}px`);
  });

  start();
}
