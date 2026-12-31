/* Reusable scripted voice demo: scenario and language pickers, start/stop, live transcript.
   Used by every occasion page and by the featured demos on the landing page. */

const VOICE_URL = '/api/v1/public/demo-voice';

let availability;
export function voiceAvailable() {
  availability ??= fetch(VOICE_URL)
    .then((response) => response.json())
    .then((body) => body.data?.available === true)
    .catch(() => false);
  return availability;
}

export function voiceUrl(occasion, scenario, language, line) {
  return `${VOICE_URL}?${new URLSearchParams({ occasion, scenario, language, line })}`;
}

/* One audio element for the whole page, so two demos never talk over each other. */
const player = new Audio();
let stopActive = null;

/* Plays a clip to the end. Resolves 'ended', 'stopped' or 'failed'. */
export function playClip(url, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve('stopped');
    const finish = (result) => {
      player.onended = player.onerror = null;
      signal.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => { player.pause(); finish('stopped'); };
    signal.addEventListener('abort', onAbort);
    player.onended = () => finish('ended');
    player.onerror = () => finish('failed');
    player.src = url;
    player.play().catch(() => { if (!signal.aborted) finish('failed'); });
  });
}

/* Stops whatever is speaking now and returns a signal for the next speaker. */
export function claimAudio(onStopped) {
  stopActive?.();
  const controller = new AbortController();
  stopActive = () => { stopActive = null; controller.abort(); onStopped?.(); };
  return controller.signal;
}

export function stopAudio() { stopActive?.(); }

const wait = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pickerGroup(label, options, onPick) {
  const group = el('div', 'vd-picker');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  options.forEach(([value, text], index) => {
    const button = el('button', 'vd-chip', text);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(index === 0));
    button.addEventListener('click', () => {
      group.querySelectorAll('.vd-chip').forEach((chip) => chip.setAttribute('aria-pressed', String(chip === button)));
      onPick(value);
    });
    group.appendChild(button);
  });
  return group;
}

export function createTranscript(guestName) {
  const node = el('div', 'vd-transcript');
  node.setAttribute('role', 'log');
  node.setAttribute('aria-live', 'polite');
  node.setAttribute('aria-label', 'Conversation transcript');
  return {
    node,
    hint(text) { node.replaceChildren(el('p', 'vd-empty', text)); },
    clear() { node.replaceChildren(); },
    add(who, text, language) {
      const message = el('div', `vd-msg vd-msg-${who}`);
      message.append(el('small', '', who === 'ai' ? 'BakBak.ai assistant' : guestName));
      const body = el('p', '', text);
      body.lang = language;
      message.append(body);
      node.appendChild(message);
      node.scrollTop = node.scrollHeight;
    },
  };
}

export function mountVoiceDemo(container, demo, languages, { onClose } = {}) {
  let scenario = demo.scenarios[0];
  let language = languages[0].code;
  let signal = null;

  const root = el('div', 'vd');
  const badge = el('p', 'vd-badge', 'Simulated demo');
  const controls = el('div', 'vd-controls');
  const note = el('p', 'vd-note');
  const status = el('p', 'vd-status');
  status.setAttribute('role', 'status');
  const transcript = createTranscript(demo.guest);
  const choices = el('div', 'vd-choices');
  const start = el('button', 'vd-start', 'Start demo');
  start.type = 'button';

  if (demo.scenarios.length > 1) {
    controls.appendChild(pickerGroup('Conversation', demo.scenarios.map((s) => [s.id, s.label]), (id) => {
      scenario = demo.scenarios.find((s) => s.id === id);
      reset();
    }));
  }
  controls.appendChild(pickerGroup('Language', languages.map((l) => [l.code, l.native]), (code) => {
    language = code;
    reset();
  }));

  root.append(badge, controls, note, transcript.node, choices, status, start);
  if (onClose) {
    const close = el('button', 'vd-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close demo');
    close.addEventListener('click', () => {
      if (running()) stopAudio();
      container.replaceChildren();
      onClose();
    });
    root.prepend(close);
  }
  container.replaceChildren(root);

  voiceAvailable().then((available) => {
    badge.textContent = available
      ? 'Simulated call · real BakBak.ai voice (Sarvam AI) · not a live phone line'
      : 'Simulated call · text only, voice is not configured on this server';
  });

  const running = () => signal !== null && !signal.aborted;

  function idle(message) {
    signal = null;
    choices.replaceChildren();
    start.textContent = 'Start demo';
    status.textContent = message;
  }

  function reset() {
    if (running()) stopAudio();
    idle('');
    note.textContent = scenario.note;
    transcript.hint('Press “Start demo” to place the call.');
  }

  async function say(lineId, own) {
    const line = scenario.lines[language][lineId];
    transcript.add(line.who, line.text, language);
    status.textContent = line.who === 'ai' ? 'BakBak.ai is speaking…' : `${demo.guest} is speaking…`;
    root.classList.add('is-speaking');
    let result = 'failed';
    if (await voiceAvailable()) {
      result = await playClip(voiceUrl(demo.occasion, scenario.id, language, lineId), own);
      if (result === 'failed') status.textContent = 'Audio did not load. Continuing with text.';
    }
    /* Without audio, hold each line long enough to read it. */
    if (result === 'failed') await wait(Math.min(900 + line.text.length * 35, 4000), own);
    root.classList.remove('is-speaking');
  }

  async function runNode(id, own) {
    const node = scenario.nodes[id];
    for (const lineId of node.say) {
      if (own.aborted) return;
      await say(lineId, own);
    }
    if (own.aborted) return;
    if (!node.choices) {
      idle(`Call ended · ${node.outcome}`);
      start.textContent = 'Replay demo';
      return;
    }
    status.textContent = `Your turn: reply as ${demo.guest}.`;
    choices.replaceChildren(...node.choices.map((choice) => {
      const button = el('button', 'vd-choice', scenario.lines[language][choice.line].text);
      button.type = 'button';
      button.lang = language;
      button.addEventListener('click', async () => {
        choices.replaceChildren();
        await say(choice.line, own);
        if (!own.aborted) runNode(choice.next, own);
      });
      return button;
    }));
  }

  function begin() {
    signal = claimAudio(() => {
      root.classList.remove('is-speaking');
      idle('Demo stopped.');
    });
    transcript.clear();
    choices.replaceChildren();
    start.textContent = 'Stop demo';
    runNode('start', signal);
  }

  start.addEventListener('click', () => (running() ? stopAudio() : begin()));
  reset();

  return { start: () => { if (!running()) begin(); } };
}
